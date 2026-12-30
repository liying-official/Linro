import { newTestSecret } from './fixture-credentials.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, createLink, call } from './harness.mjs';
import { stats, rollup } from '../.build/apps/admin/src/worker/analytics.js';
const configured = { ANALYTICS_ENABLED: 'true', ANALYTICS_DATASET: 'fixture_clicks', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), ANALYTICS_API_TOKEN: newTestSecret() };
function mockFetch(t, handler) { const original = globalThis.fetch; globalThis.fetch = handler; t.after(() => { globalThis.fetch = original; }); }
const previousDate = () => new Date((Math.floor(Date.now() / 86400000) - 1) * 86400000).toISOString().slice(0, 10);
test('unconfigured analytics is unavailable, not a fabricated zero-click success', async t => {
  const { env } = await setup(); t.after(() => env.DB.close());
  assert.equal((await stats(env, 7, null)).available, false);
});
test('analytics generates sample-weighted SQL, UTC date grouping and a scoped filter', async t => {
  const { env, domain } = await setup(configured); t.after(() => env.DB.close()); const link = await createLink(env, domain); const sqls = [];
  mockFetch(t, async (url, options) => {
    assert.equal(String(url), `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/analytics_engine/sql`);
    assert.equal(options.headers.Authorization, 'Bearer ' + configured.ANALYTICS_API_TOKEN); sqls.push(options.body);
    return Response.json({ data: options.body.includes('GROUP BY date') ? [{ date: '2026-11-01', clicks: 17 }] : [] });
  });
  const result = await stats(env, 7, link.id);
  assert.equal(result.available, true); assert.equal(result.sampled, true); assert.equal(result.clicks, 17); assert.equal(sqls.length, 7);
  assert.ok(sqls.every(sql => sql.includes('sum(_sample_interval * double1)') && sql.includes(`index1='${link.id}'`)));
  assert.ok(sqls.some(sql => sql.includes("formatDateTime(timestamp, '%Y-%m-%d')")));
});
test('provider query failures produce a visible 502 response', async t => {
  const { env } = await setup(configured); t.after(() => env.DB.close()); mockFetch(t, async () => new Response('Forbidden', { status: 403 }));
  const result = await call(env, '/stats?days=7'); assert.equal(result.status, 502); assert.equal(result.error.code, 'analytics_query_failed');
});
test('daily rollup executes actual UPSERT SQL, excludes deleted links and retries idempotently', async t => {
  const { env, domain } = await setup(configured); t.after(() => env.DB.close()); const link = await createLink(env, domain); const date = previousDate(); let clicks = 12;
  mockFetch(t, async () => Response.json({ data: [{ link_id: link.id, date, clicks }, { link_id: crypto.randomUUID(), date, clicks: 99 }] }));
  await rollup(env); clicks = 18;
  const later = Date.now() + 6 * 3600000;
  t.mock.method(Date, 'now', () => later);
  await rollup(env);
  const rows = env.DB.sqlite.prepare('SELECT * FROM daily_stats').all(); assert.equal(rows.length, 1); assert.equal(rows[0].clicks, 18);
  assert.ok(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key='analytics_rollup_last_success'").get());
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM settings WHERE key='analytics_rollup_cursor'").get().n, 0);
});
test('401-group archive checkpoints at 400 and completes next invocation without over 50 D1 statements', async t => {
  const { env, domain, user } = await setup(configured); t.after(() => env.DB.close()); const date = previousDate(); const ids = Array.from({ length: 401 }, () => crypto.randomUUID()).sort();
  const insert = env.DB.sqlite.prepare('INSERT INTO links(id,domain_id,slug,target_url,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?)');
  ids.forEach((id, i) => insert.run(id, domain.id, 'item-' + i, 'https://example.org/', user.id, 1, 1));
  let requests = 0;
  mockFetch(t, async (_url, options) => { requests++; if (requests === 2) assert.ok(options.body.includes(`index1 > '${ids[399]}'`)); return Response.json({ data: (requests === 1 ? ids : [ids[400]]).map(link_id => ({ link_id, date, clicks: 1 })) }); });
  env.DB.queries.length = 0; await rollup(env); assert.ok(env.DB.queries.length <= 43, env.DB.queries.length); assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM daily_stats').get().n, 400);
  assert.equal(JSON.parse(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key='analytics_rollup_cursor'").get().value).link_id, ids[399]);
  env.DB.queries.length = 0; await rollup(env); assert.ok(env.DB.queries.length <= 43); assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM daily_stats').get().n, 401);
  assert.equal(env.DB.sqlite.prepare("SELECT count(*) AS n FROM settings WHERE key='analytics_rollup_cursor'").get().n, 0);
});
test('bad archive rows fail without partially committing daily aggregates', async t => {
  const { env, domain } = await setup(configured); t.after(() => env.DB.close()); const link = await createLink(env, domain);
  mockFetch(t, async () => Response.json({ data: [{ link_id: link.id, date: previousDate(), clicks: -1 }] }));
  await assert.rejects(() => rollup(env)); assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM daily_stats').get().n, 0);
});
test('unwritten Analytics Engine dataset diagnostics yield empty stats and clean rollup without extra queries', async t => {
  const cases = [
    () => new Response('Input was invalid: unknown table: fixture_clicks', { status: 422 }),
    () => new Response("Code: 60, Text: DB::Exception: Table default.fixture_clicks doesn't exist. (UNKNOWN_TABLE)", { status: 400 }),
    () => new Response('Table `fixture_clicks` not found.', { status: 404 }),
    () => Response.json({ error: { message: "Code: 60, Text: DB::Exception: Table default.fixture_clicks doesn't exist. (UNKNOWN_TABLE)", code: 60 } }, { status: 400 }),
    () => Response.json({ success: false, errors: [{ code: 10000, message: "Dataset 'fixture_clicks' does not exist" }] }, { status: 404 }),
  ];
  for (const [index, makeResponse] of cases.entries()) {
    const { env, domain } = await setup(configured);
    t.after(() => env.DB.close());
    const bodies = [];
    mockFetch(t, async (_url, options) => {
      bodies.push(options.body);
      return makeResponse();
    });
    const dash = await call(env, '/stats?days=7&view=dashboard');
    assert.equal(dash.status, 200, `case ${index}`);
    assert.equal(dash.data.available, true);
    assert.equal(dash.data.clicks, 0);
    assert.deepEqual(dash.data.timeline, []);
    const live = await call(env, '/stats/live?minutes=15');
    assert.equal(live.status, 200, `case ${index}`);
    assert.deepEqual(live.data.events, []);
    assert.equal(live.data.estimates.total, 0);
    await rollup(env);
    assert.equal(env.DB.sqlite.prepare("SELECT value FROM settings WHERE key='analytics_rollup_last_success'").get(), undefined);
    assert.ok(bodies.every(sql => sql !== 'SHOW TABLES FORMAT JSON'));
    if (index === 0) {
      const link = await createLink(env, domain);
      mockFetch(t, async () => Response.json({ data: [{ link_id: link.id, date: previousDate(), clicks: 2 }] }));
      await rollup(env);
      assert.equal(env.DB.sqlite.prepare('SELECT clicks FROM daily_stats WHERE link_id=?').get(link.id).clicks, 2);
    }
  }
});
test('unrecognized table diagnostics confirm dataset absence via SHOW TABLES and fail closed otherwise', async t => {
  const { env } = await setup(configured);
  t.after(() => env.DB.close());
  let probes = 0;
  mockFetch(t, async (_url, options) => {
    if (options.body === 'SHOW TABLES FORMAT JSON') {
      probes++;
      assert.equal(options.redirect, 'manual');
      return Response.json({ meta: [{ name: 'table', type: 'String' }], data: [{ table: 'other_dataset' }], rows: 1 });
    }
    return new Response('Input was invalid: dataset fixture_clicks has no schema yet', { status: 422 });
  });
  const emptyNamed = await call(env, '/stats?days=7&view=dashboard');
  assert.equal(emptyNamed.status, 200);
  assert.equal(emptyNamed.data.clicks, 0);
  assert.equal(probes, 1);

  mockFetch(t, async (_url, options) => {
    if (options.body === 'SHOW TABLES FORMAT JSON') {
      probes++;
      return Response.json({ meta: [{ name: 'table', type: 'String' }], data: [], rows: 0 });
    }
    return new Response('Input was invalid: table not found', { status: 422 });
  });
  const emptyGeneric = await call(env, '/stats?days=14&view=dashboard');
  assert.equal(emptyGeneric.status, 200);
  assert.equal(emptyGeneric.data.clicks, 0);
  assert.equal(probes, 2);

  mockFetch(t, async (_url, options) => {
    if (options.body === 'SHOW TABLES FORMAT JSON') {
      return Response.json({ meta: [{ name: 'table', type: 'String' }], data: [{ table: 'fixture_clicks' }], rows: 1 });
    }
    return new Response('Input was invalid: dataset fixture_clicks has no schema yet', { status: 422 });
  });
  const existingTable = await call(env, '/stats?days=21&view=dashboard');
  assert.equal(existingTable.status, 502);
  assert.equal(existingTable.error.code, 'analytics_query_failed');

  let cancelled = 0;
  mockFetch(t, async (_url, options) => {
    if (options.body === 'SHOW TABLES FORMAT JSON') {
      return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status: 429, headers: { 'Retry-After': '23' } });
    }
    return new Response('Input was invalid: dataset fixture_clicks has no schema yet', { status: 422 });
  });
  const rateLimited = await call(env, '/stats?days=28&view=dashboard');
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.error.code, 'analytics_rate_limited');
  assert.equal(rateLimited.response.headers.get('Retry-After'), '23');
  assert.equal(cancelled, 1);

  mockFetch(t, async (_url, options) => {
    if (options.body === 'SHOW TABLES FORMAT JSON') return Response.json({ data: [{ ok: 1 }] });
    return new Response('Input was invalid: dataset fixture_clicks has no schema yet', { status: 422 });
  });
  assert.equal((await call(env, '/stats?days=29&view=dashboard')).status, 502);
});
test('only table diagnostics can use a complete successful table catalog', async t => {
  const { env } = await setup(configured);
  t.after(() => env.DB.close());
  const meta = [{ name: 'table', type: 'String' }];
  const emptyCatalog = { meta, data: [], rows: 0 };
  const unrelated = [
    () => new Response('Unsupported expression referring to fixture_clicks', { status: 422 }),
    () => new Response("Unknown table 'Fixture_clicks'.", { status: 422 }),
    () => Response.json({ errors: [
      { message: "Table 'fixture_clicks' does not exist." },
      { message: 'Invalid query expression' },
    ] }, { status: 422 }),
    () => Response.json({ success: false, data: [] }),
  ];
  let catalogReads = 0;
  for (const [i, failure] of unrelated.entries()) {
    mockFetch(t, async (_url, options) => {
      if (options.body !== 'SHOW TABLES FORMAT JSON') return failure();
      catalogReads++;
      return Response.json(emptyCatalog);
    });
    assert.equal((await call(env, `/stats?days=${i + 1}&view=dashboard`)).status, 502);
  }
  assert.equal(catalogReads, 0);

  for (const [i, catalog] of [
    { data: [] },
    { ...emptyCatalog, rows: 1 },
    { ...emptyCatalog, success: false },
    { meta, data: [{ state: 'loading' }], rows: 1 },
    { meta, data: [{ table: 'default.fixture_clicks' }], rows: 1 },
  ].entries()) {
    mockFetch(t, async (_url, options) => options.body === 'SHOW TABLES FORMAT JSON'
      ? Response.json(catalog)
      : new Response('Table not found', { status: 422 }));
    assert.equal((await call(env, `/stats?days=${i + 30}&view=dashboard`)).status, 502);
  }
});
test('a full stats request verifies a missing dataset once and rejects inconsistent results', async t => {
  const { env } = await setup(configured);
  t.after(() => env.DB.close());
  const reads = [];
  mockFetch(t, async (_url, options) => {
    reads.push(options.body);
    return options.body === 'SHOW TABLES FORMAT JSON'
      ? Response.json({ meta: [{ name: 'name', type: 'String' }], data: [], rows: 0 })
      : new Response('Table not found', { status: 422 });
  });
  const empty = await call(env, '/stats?days=7');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.clicks, 0);
  assert.deepEqual(empty.data.timeline, []);
  assert.deepEqual(empty.data.devices, []);
  assert.equal(reads.length, 3);
  assert.equal(reads.filter(sql => sql === 'SHOW TABLES FORMAT JSON').length, 1);

  mockFetch(t, async (_url, options) => options.body.includes('suspected_vpn_visits')
    ? Response.json({ data: [{ clicks: 2 }] })
    : new Response("Unknown table 'fixture_clicks'.", { status: 422 }));
  const inconsistent = await call(env, '/stats?days=8');
  assert.equal(inconsistent.status, 502);
  assert.equal(inconsistent.error.code, 'analytics_query_failed');
});
test('Analytics Engine honors a Retry-After longer than the fallback delay', async t => {
  const { env } = await setup(configured);
  t.after(() => env.DB.close());
  mockFetch(t, async () => new Response(null, { status: 429, headers: { 'Retry-After': '600' } }));
  const result = await call(env, '/stats?days=7&view=dashboard');
  assert.equal(result.status, 429);
  assert.equal(result.response.headers.get('Retry-After'), '600');
});
test('non-missing-table analytics errors fail closed without probing SHOW TABLES and cancel unread bodies', async t => {
  const { env } = await setup(configured);
  t.after(() => env.DB.close());
  let htmlCancelled = 0;
  let bigCancelled = 0;
  const failures = [
    () => new Response('Input was invalid: cannot select unknown column: blob14', { status: 422 }),
    () => new Response('Input was invalid: unknown table: other_clicks', { status: 422 }),
    () => new Response('Input was invalid: unknown table: fixture_clicks_2', { status: 422 }),
    () => new Response('Table default.fixture_clicks exists, unknown column blob14', { status: 422 }),
    () => new Response("Unknown table 'fixture_clicks'.", { status: 403 }),
    () => new Response("Unknown table 'fixture_clicks'.", { status: 500 }),
    () => new Response(new ReadableStream({ cancel() { htmlCancelled++; } }), { status: 404, headers: { 'Content-Type': 'text/html' } }),
    () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(5000).fill(65)); },
      cancel() { bigCancelled++; },
    }), { status: 422, headers: { 'Content-Type': 'text/plain' } }),
  ];
  for (const [index, makeResponse] of failures.entries()) {
    let showTablesCalls = 0;
    mockFetch(t, async (_url, options) => {
      if (options.body === 'SHOW TABLES FORMAT JSON') showTablesCalls++;
      return makeResponse();
    });
    const res = await call(env, `/stats?days=${index + 1}&view=dashboard`);
    assert.equal(res.status, 502, `failure case ${index}`);
    assert.equal(res.error.code, 'analytics_query_failed');
    assert.equal(showTablesCalls, 0, `unexpected SHOW TABLES on case ${index}`);
  }
  assert.equal(htmlCancelled, 1);
  assert.equal(bigCancelled, 1);
});

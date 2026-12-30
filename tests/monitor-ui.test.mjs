// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { webController } from './web-controller.mjs';
import { admin, setup, call, createLink, redirect } from './harness.mjs';
import { newTestSecret } from './fixture-credentials.mjs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('monitor i18n dictionary has matching zh-CN and en keys', () => {
  const { monitorLabels } = webController().module('monitor/monitor-i18n.ts');
  assert.deepEqual(
    Object.keys(monitorLabels['zh-CN']).sort(),
    Object.keys(monitorLabels.en).sort(),
  );
  assert.equal(monitorLabels['zh-CN'].title, '实时监控');
  assert.equal(monitorLabels.en.title, 'Live Monitor');
});

test('astronomical subsolar point accurately tracks real UTC time and seasons', () => {
  const { getSubsolarPoint } = webController().module('monitor/solar-math.ts');

  const juneSolsticeNoon = getSubsolarPoint(new Date('2026-06-21T12:00:00Z'));
  assert.ok(juneSolsticeNoon.lat > 22 && juneSolsticeNoon.lat < 24.5, String(juneSolsticeNoon.lat));
  assert.ok(Math.abs(juneSolsticeNoon.lon) < 5, String(juneSolsticeNoon.lon));

  const decSolsticeNoon = getSubsolarPoint(new Date('2026-12-21T12:00:00Z'));
  assert.ok(decSolsticeNoon.lat < -22 && decSolsticeNoon.lat > -24.5, String(decSolsticeNoon.lat));

  const tokyoNoonEquinox = getSubsolarPoint(new Date('2026-03-20T03:00:00Z'));
  assert.ok(Math.abs(tokyoNoonEquinox.lat) < 2, String(tokyoNoonEquinox.lat));
  assert.ok(
    tokyoNoonEquinox.lon > 128 && tokyoNoonEquinox.lon < 142,
    String(tokyoNoonEquinox.lon),
  );
});

test('unknown or missing map coordinates preserve Cloudflare visits without fabricating a route', () => {
  const web = webController();
  const data = web.module('monitor/monitor-data.ts');
  const { hasMapRoute } = web.module('monitor/monitor-types.ts');

  const valid = data.normalizeCloudflareEvent({
    city: 'Yokohama',
    country: 'JP',
    slug: 'guide',
    agent: 'Chrome',
    device: 'mobile',
    lat: 35.4437,
    lon: 139.638,
    colo: 'nrt',
    timestamp: 1733670000000,
  });
  assert.ok(valid);
  assert.equal(valid.colo, 'NRT');
  assert.equal(valid.slug, 'guide');
  assert.equal(valid.agent, 'Chrome');
  assert.equal(valid.device, 'mobile');
  assert.equal(valid.outcome, 'ok');
  assert.equal(valid.edgeCountry, 'JP');
  assert.ok(Math.abs(valid.edgeLat - 35.772) < 0.01);
  assert.ok(hasMapRoute(valid));
  assert.equal(hasMapRoute(data.normalizeCloudflareEvent({ colo: 'NRT', lat: null, lon: null })), false);
  assert.equal(hasMapRoute(data.normalizeCloudflareEvent({ colo: 'NRT', lat: '', lon: ' ' })), false);
  assert.ok(hasMapRoute(data.normalizeCloudflareEvent({ colo: 'NRT', lat: 0, lon: 0 })));
  assert.equal(data.normalizeCloudflareEvent({}), null);

  const blocked = data.normalizeCloudflareEvent({
    city: 'Munich',
    country: 'DE',
    lat: 48.1351,
    lon: 11.582,
    colo: 'FRA',
    status_code: 403,
    event_type: 'vpn_blocked',
    timestamp: 1733670001000,
  });
  assert.ok(blocked);
  assert.equal(blocked.outcome, 'blocked');
  assert.equal(blocked.statusCode, 403);

  const failed = data.normalizeCloudflareEvent({
    city: 'Boston',
    country: 'US',
    lat: 42.3601,
    lon: -71.0589,
    colo: 'EWR',
    status_code: 404,
    timestamp: 1733670002000,
  });
  assert.ok(failed);
  assert.equal(failed.outcome, 'error');

  const colos = webController().module('monitor/cf-colos.ts');
  assert.equal(colos.CLOUDFLARE_COLOS.size, colos.CLOUDFLARE_COLO_LIST.length);
  for (const sampleCode of ['NRT', 'ACC', 'GRU', 'LHR', 'DXB', 'SYD', 'EWR', 'KTM', 'KEF']) {
    assert.ok(colos.CLOUDFLARE_COLOS.has(sampleCode), sampleCode);
  }
  assert.equal(colos.CLOUDFLARE_COLOS.get('JAI')?.city, 'Jaipur');
  for (const code of ['ACX', 'HAK', 'XIY', 'TXL']) assert.equal(colos.CLOUDFLARE_COLOS.has(code), false);
  const catalogue = JSON.parse(read('packages/shared/data/cloudflare-colos.json'));
  assert.match(catalogue.checkedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(catalogue.coordinateLicense, /Public domain/);
  assert.equal(catalogue.statusSource, 'https://www.cloudflarestatus.com/api/v2/components.json');
  assert.match(catalogue.coordinateSource, /ourairports-data\/[a-f0-9]{40}\/airports\.csv$/);
  assert.ok(catalogue.locations.every((edge) => edge.country !== 'CN'));
  const burst = data.generatePreviewCloudflareBatch(1000, 1000);
  assert.equal(burst.length, 1000);
  assert.equal(new Set(burst.map((ev) => ev.id)).size, 1000);
  assert.ok(burst.every((event) => colos.CLOUDFLARE_COLOS.has(event.colo) && hasMapRoute(event)));
  assert.ok(burst.every((event) => /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/.test(event.ip)));
  assert.ok(burst.some((ev) => ev.outcome === 'ok'));
  assert.ok(burst.some((ev) => ev.outcome !== 'ok'));

  const paris = { city: 'Paris', country: 'FR', lat: 48.85, lon: 2.35 };
  assert.equal(hasMapRoute(data.normalizeCloudflareEvent(paris)), false);
  const unknown = data.normalizeCloudflareEvent({ ...paris, colo: 'ZZZ' });
  assert.equal(unknown.colo, 'ZZZ');
  assert.equal(unknown.edgeLat, null);
  assert.equal(hasMapRoute(unknown), false);
  const explicit = data.normalizeCloudflareEvent({ ...paris, colo: 'ZZZ', edge_lat: 48.83, edge_lon: 2.45 });
  assert.equal(explicit.edgeLat, 48.83);
  assert.equal(hasMapRoute(explicit), true);

  assert.equal(data.maskIP('203.0.113.42'), '203.0.***.42');
  assert.equal(
    data.validateSameOriginPath('/traffic/live?since=1', 'https://admin.example.com'),
    '/traffic/live?since=1',
  );
  for (const unsafe of [
    'https://evil.example/traffic',
    '//evil.example/traffic',
    'javascript:alert(1)',
    '/traffic/bad path',
    'relative/no-slash',
  ]) {
    assert.equal(data.validateSameOriginPath(unsafe, 'https://admin.example.com'), null, unsafe);
  }
});

test('live stats retains unmapped and identical legacy samples and estimates volume independently of the feed limit', async (t) => {
  const points = [];
  const { env, domain } = await setup({
    ANALYTICS_ENABLED: 'true',
    ANALYTICS_DATASET: 'fixture_clicks',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    ANALYTICS_API_TOKEN: newTestSecret(),
    ANALYTICS: { writeDataPoint: (pt) => points.push(pt) },
  });
  t.after(() => env.DB.close());
  await createLink(env, domain, { slug: 'edge-check' });

  const visit = async (latitude, longitude) => {
    const req = new Request('https://go.example.com/edge-check', {
      headers: { 'cf-connecting-ip': '203.0.113.99' },
    });
    Object.defineProperty(req, 'cf', {
      value: { country: 'JP', city: 'Yokohama', colo: 'NRT', latitude, longitude },
    });
    assert.equal((await redirect.fetch(req, env)).status, 301);
  };
  await visit('35.4437', '139.6380');
  await visit('35.4437', '139.6380');
  await visit(null, null);
  assert.equal(points.length, 3);
  assert.equal(points[0].blobs[11], 'Yokohama');
  assert.equal(points[0].blobs[12], 'NRT');
  assert.equal(points[0].doubles[7], 35.4437);
  assert.equal(points[0].doubles[8], 139.638);
  assert.equal(points[0].doubles[9], 1);
  assert.equal(points[2].doubles[9], 0);
  const ids = points.map((point) => point.blobs[13]);
  assert.ok(ids.every((id) => /^[0-9a-f-]{36}$/.test(id)));
  assert.equal(new Set(ids).size, 3);
  assert.ok(!JSON.stringify(points).includes('203.0.113.99'));

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  let calls = 0;
  const sample = {
    ts: 1733670000000,
    hostname: 'go.example.com',
    slug: 'edge-check',
    country: 'JP',
    city: 'Yokohama',
    colo: 'NRT',
    event_type: 'success',
    ok: 1,
    status_code: 301,
    lat: 35.4437,
    lon: 139.638,
    has_coords: 1,
  };
  globalThis.fetch = async (_url, opts) => {
    calls++;
    if (opts.body.includes('SUM(_sample_interval)')) {
      const endSecond = Number(/timestamp < toDateTime\((\d+)\)/.exec(opts.body)[1]) - 1;
      assert.match(opts.body, /GROUP BY pulse_second, country/);
      assert.doesNotMatch(opts.body, /LIMIT 20/);
      return Response.json({ data: [
        { country: 'JP', pulse_second: endSecond, requests: 1200 },
        { country: 'DE', pulse_second: endSecond, requests: 50 },
        { country: 'JP', pulse_second: 0, requests: 2500 },
      ]});
    }
    assert.match(opts.body, /blob13 AS colo/);
    assert.match(opts.body, /blob14 AS event_id/);
    assert.match(opts.body, /timestamp AS raw_timestamp,/);
    assert.match(opts.body, /ORDER BY raw_timestamp DESC, event_id DESC/);
    assert.match(opts.body, /LIMIT (?:10|20)/);
    assert.doesNotMatch(opts.body, /AND double10 = 1|blob13 != ''/);
    return Response.json({
      data: [
        { ...sample, event_id: ids[0] },
        { ...sample, event_id: ids[1] },
        { ...sample, has_coords: 0, colo: '', event_id: ids[2] },
        { ...sample, colo: 'ZZZ' },
        { ...sample, colo: 'ZZZ' },
        { ...sample, ts: null },
        {
          ts: 1733670001000,
          hostname: 'go.example.com',
          slug: 'edge-check',
          country: 'DE',
          city: 'Munich',
          colo: 'FRA',
          event_type: 'vpn_blocked',
          ok: 0,
          status_code: 403,
          lat: 48.1351,
          lon: 11.582,
          has_coords: 1,
        },
      ],
    });
  };
  const live = await call(env, '/stats/live?minutes=15&limit=20');
  assert.equal(live.status, 200);
  assert.equal(live.data.available, true);
  assert.equal(live.data.sampled, true);
  assert.equal(live.data.events.length, 6);
  assert.equal(live.data.events[0].colo, 'NRT');
  assert.equal(live.data.events[0].outcome, 'ok');
  const normalize = webController().module('monitor/monitor-data.ts').normalizeCloudflareEvent;
  assert.deepEqual(live.data.events.slice(0, 3).map((row) => normalize(row)?.id), ids);
  assert.equal(live.data.events[2].lat, null);
  assert.equal(live.data.events[3].colo, 'ZZZ');
  assert.match(live.data.events[3].id, /^legacy-/);
  assert.notEqual(live.data.events[3].id, live.data.events[4].id);
  assert.equal(live.data.events[5].colo, 'FRA');
  assert.equal(live.data.events[5].outcome, 'blocked');
  assert.equal(live.data.events[5].status_code, 403);
  assert.equal(live.data.estimates.total, 3750);
  assert.equal(live.data.estimates.pulse.requests.length, 30);
  assert.equal(live.data.estimates.pulse.requests.at(-1), 1250);
  assert.deepEqual(live.data.estimates.countries, [
    { country: 'JP', requests: 3700 }, { country: 'DE', requests: 50 },
  ]);
  assert.equal(live.data.viewer_edge, null);

  const viewer = new Request(env.ADMIN_ORIGIN + '/Linro/v1/stats/live?minutes=15&limit=20', {
    headers: { 'X-Linro-Dev': env.LOCAL_DEV_TOKEN },
  });
  Object.defineProperty(viewer, 'cf', { value: { colo: 'FRA', latitude: null, longitude: null } });
  const cached = await (await admin.fetch(viewer, env)).json();
  assert.deepEqual(cached.data.viewer_edge, { colo: 'FRA', country: 'XX', city: '', lat: null, lon: null });
  assert.deepEqual(cached.data.events, live.data.events);
  assert.equal(calls, 2);
  const shorterFeed = await call(env, '/stats/live?minutes=15&limit=10');
  assert.equal(shorterFeed.status, 200);
  assert.deepEqual(shorterFeed.data.estimates, live.data.estimates);
  assert.equal(calls, 3);
});

test('live analytics preserves Cloudflare Retry-After and rejects malformed result rows', async (t) => {
  const { env } = await setup({
    ANALYTICS_ENABLED: 'true',
    ANALYTICS_DATASET: 'fixture_clicks',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    ANALYTICS_API_TOKEN: newTestSecret(),
  });
  t.after(() => env.DB.close());
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async () => new Response(null, { status: 429, headers: { 'Retry-After': '17' } });
  const throttled = await call(env, '/stats/live');
  assert.equal(throttled.status, 429);
  assert.equal(throttled.error.code, 'analytics_rate_limited');
  assert.equal(throttled.response.headers.get('Retry-After'), '17');
  let released = 0;
  globalThis.fetch = async () => new Response(
    new ReadableStream({ cancel() { released++; } }),
    { status: 429, headers: { 'Retry-After': new Date(Date.now() + 120_000).toUTCString() } },
  );
  const byDate = await call(env, '/stats/live');
  assert.equal(byDate.status, 429);
  assert.ok(Number(byDate.response.headers.get('Retry-After')) >= 118);
  assert.ok(released > 0);
  globalThis.fetch = async () => new Response('Unknown table \'fixture_clicks\'.', { status: 422 });
  const empty = await call(env, '/stats/live');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.events, []);
  assert.equal(empty.data.estimates.total, 0);
  globalThis.fetch = async () => new Response('Unknown column blob14', { status: 422 });
  assert.equal((await call(env, '/stats/live?minutes=20')).status, 502);
  globalThis.fetch = async () => Response.json({ data: [null] });
  const malformed = await call(env, '/stats/live?minutes=25');
  assert.equal(malformed.status, 502);
  assert.equal(malformed.error.code, 'analytics_query_failed');
});

test('Recharts monitor charts render bilingual accessible tables, globe.gl MIT license is preserved, and theme colors stay unified', () => {
  const { TrafficPulseChart, TopRegionsChart, VisitsSparkBarChart } = webController().module(
    'monitor/MonitorCharts.tsx',
  );
  const sparkHtml = renderToStaticMarkup(
    React.createElement(VisitsSparkBarChart, {
      locale: 'zh-CN',
      data: [
        { second: '-2s', requests: 3 },
        { second: '现在', requests: 5 },
      ],
    }),
  );
  assert.match(sparkHtml, /访问量/);
  const pulseHtml = renderToStaticMarkup(
    React.createElement(TrafficPulseChart, {
      locale: 'zh-CN',
      data: [
        { second: '-2s', requests: 2 },
        { second: '现在', requests: 4 },
      ],
    }),
  );
  assert.match(pulseHtml, /实时吞吐脉冲/);
  assert.match(pulseHtml, /查看图表数据/);

  const regionsHtml = renderToStaticMarkup(
    React.createElement(TopRegionsChart, {
      locale: 'en',
      rows: [{ code: 'JP', name: '<img src=x onerror=alert(1)>', requests: 12, share: 50 }],
    }),
  );
  assert.match(regionsHtml, /Top 5 Regions/);
  assert.match(regionsHtml, /&lt;img/);
  assert.doesNotMatch(regionsHtml, /<img/);

  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies['globe.gl']);
  assert.ok(pkg.dependencies.recharts);
  assert.match(read('LICENSES/GlobeGL-MIT.txt'), /Vasco Asturiano/);

  const css = read('apps/admin/src/web/tailadmin/theme.css');
  const foregrounds = [...css.matchAll(/(?<![\w-])color:\s*(#[0-9a-f]{6})\b/gi)].map((m) =>
    m[1].toUpperCase(),
  );
  assert.ok(foregrounds.length > 0);
  assert.deepEqual([...new Set(foregrounds)], ['#0D394A']);
});

import type { AdminEnv } from '../../../../packages/shared/src/platform.js';
import { fail, HttpError, nowSeconds } from '../../../../packages/shared/src/http.js';
import { sha256 } from '../../../../packages/shared/src/crypto.js';
import { cloudflareColo, coordinates } from '../../../../packages/shared/src/geo.js';
import {
  ANALYTICS_DEADLINE_MS,
  analyticsConfigured,
  queryAnalytics,
  type AnalyticsQueryState,
} from './analytics-provider.js';
export { analyticsConfigured, queryAnalytics } from './analytics-provider.js';
export { rollup } from './analytics-rollup.js';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const MAX_STATS_LINKS = 50;
/** null means ALL; an explicit empty/invalid selection must never expand to all. */
export function validateStatsIds(ids: string[] | string | null): string[] | null {
  if (ids === null) return null;
  const values = typeof ids === 'string' ? [ids] : ids;
  if (
    !Array.isArray(values) ||
    !values.length ||
    values.length > MAX_STATS_LINKS ||
    values.some((id) => typeof id !== 'string' || !UUID.test(id))
  )
    fail(400, 'invalid_link_id', 'Select 1–50 valid link IDs.');
  return [...new Set(values)];
}
export function statsSelection(url: URL): string[] | null {
  const single = url.searchParams.getAll('link_id');
  const multi = url.searchParams.getAll('link_ids');
  if (single.length > 1 || multi.length > 1 || (single.length && multi.length))
    fail(400, 'invalid_link_id', 'Use link_id or comma-separated link_ids, not both.');
  if (single.length) return validateStatsIds(single[0]!);
  if (multi.length) return validateStatsIds(multi[0]!.split(','));
  return null;
}
export async function checkStatsSelection(env: AdminEnv, ids: string[] | null): Promise<void> {
  if (!ids) return;
  // The existing workspace-wide analytics:read scope is retained. Do not
  // silently omit deleted/unknown IDs: that could change the requested scope.
  const found = await env.DB.prepare(
    `SELECT id FROM links WHERE id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(...ids)
    .all();
  if (found.results.length !== ids.length)
    fail(
      404,
      'stats_link_not_found',
      'One or more selected links no longer exist. Refresh the selection.',
    );
}
function dimensionRows(
  rows: Record<string, unknown>[],
  key: string,
  normalize: (s: unknown) => string,
) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const name = normalize(row[key]);
    const count = Number(row.clicks);
    if (!Number.isFinite(count) || count < 0)
      fail(502, 'analytics_query_failed', 'Invalid analytics counts.');
    totals.set(name, (totals.get(name) ?? 0) + count);
  }
  return [...totals].sort((a, b) => b[1] - a[1]).map(([name, clicks]) => ({ [key]: name, clicks }));
}
type StatsView = 'dashboard' | 'full';
type ResultData = Record<string, unknown>;
interface StatsCache {
  token: string;
  results: Map<string, { until: number; data: ResultData }>;
}
// Only completed plain data is reused. Streams and promises belong to the
// originating Workers request. Every caller still passes auth and the D1 ID check.
const resultCaches = new WeakMap<AdminEnv, StatsCache>();
const CACHE_MS = 15000;
const LIVE_CACHE_MS = 20_000;
const MAX_CACHED_SELECTIONS = 16;
export function statsView(url: URL): StatsView {
  const values = url.searchParams.getAll('view');
  if (!values.length) return 'full';
  if (values.length !== 1 || (values[0] !== 'full' && values[0] !== 'dashboard'))
    fail(400, 'invalid_stats_view', 'Use dashboard or full for the statistics view.');
  return values[0] as StatsView;
}

export async function stats(
  env: AdminEnv,
  days: number,
  linkIds: string[] | string | null,
  view: StatsView = 'full',
  caller?: AbortSignal,
): Promise<ResultData> {
  const ids = validateStatsIds(linkIds);
  if (!Number.isSafeInteger(days) || days < 1 || days > 90)
    fail(400, 'invalid_field', 'Invalid days.');
  if (caller?.aborted) fail(408, 'request_aborted', 'The request was cancelled.');
  await checkStatsSelection(env, ids);
  if (caller?.aborted) fail(408, 'request_aborted', 'The request was cancelled.');
  if (!analyticsConfigured(env))
    return {
      available: false,
      reason: 'Analytics Engine is disabled or the Analytics Read secret is not configured.',
      sampled: true,
      link_ids: ids,
    };
  const data = await cachedStats(
    env,
    ['summary', env.CLOUDFLARE_DEVICE_TYPE_ENABLED, days, view, ids && [...ids].sort()],
    CACHE_MS,
    (signal) => loadStats(env, days, ids, view, signal),
    caller,
  );
  return { ...data, link_ids: ids };
}

async function cachedStats(
  env: AdminEnv,
  selection: readonly unknown[],
  ttl: number,
  load: (signal: AbortSignal) => Promise<ResultData>,
  caller?: AbortSignal,
): Promise<ResultData> {
  if (caller?.aborted) fail(408, 'request_aborted', 'The request was cancelled.');
  let cache = resultCaches.get(env);
  if (!cache || cache.token !== env.ANALYTICS_API_TOKEN) {
    cache = { token: env.ANALYTICS_API_TOKEN!, results: new Map() };
    resultCaches.set(env, cache);
  }
  const key = JSON.stringify([env.CLOUDFLARE_ACCOUNT_ID, env.ANALYTICS_DATASET, ...selection]);
  const hit = cache.results.get(key);
  if (hit && hit.until > Date.now()) return hit.data;
  const controller = new AbortController();
  const cancel = () =>
    controller.abort(new HttpError(408, 'request_aborted', 'The request was cancelled.'));
  caller?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(new HttpError(504, 'analytics_timeout', 'The analytics request timed out.')),
    ANALYTICS_DEADLINE_MS,
  );
  try {
    const data = await load(controller.signal);
    controller.signal.throwIfAborted();
    cache.results.delete(key);
    if (cache.results.size >= MAX_CACHED_SELECTIONS)
      cache.results.delete(cache.results.keys().next().value!);
    cache.results.set(key, { until: Date.now() + ttl, data });
    return data;
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
    controller.abort();
  }
}

function countValue(raw: unknown): number {
  const value = Number(raw ?? 0);
  if (!Number.isFinite(value) || value < 0)
    fail(502, 'analytics_query_failed', 'Invalid analytics counts.');
  return value;
}

async function loadStats(
  env: AdminEnv,
  days: number,
  ids: string[] | null,
  view: StatsView,
  signal: AbortSignal,
): Promise<ResultData> {
  const dataset = env.ANALYTICS_DATASET!;
  const filter = !ids
    ? ''
    : ids.length === 1
      ? ` AND index1='${ids[0]}'`
      : ` AND index1 IN (${ids.map((id) => `'${id}'`).join(',')})`;
  const where = `timestamp >= now() - INTERVAL '${days}' DAY${filter}`;
  const sum = 'sum(_sample_interval * double1)';
  const successWhere = `${where} AND double1 > 0`;
  const timelineSQL = `SELECT formatDateTime(timestamp, '%Y-%m-%d') AS date, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY date ORDER BY date FORMAT JSON`;
  if (view === 'dashboard') {
    const timeline = await queryAnalytics(env, timelineSQL, signal);
    return {
      available: true,
      sampled: true,
      timezone: 'UTC',
      days,
      timeline,
      clicks: timeline.reduce((n, row) => n + countValue(row.clicks), 0),
    };
  }
  // Existing double1 remains successful GETs only. New terminal rejection
  // events have zero double1 and independent counters, so they cannot inflate
  // clicks, traffic charts, rankings or the legacy daily archive.
  const vpnSum = 'sum(_sample_interval * double3)';
  const queries = [
    `SELECT formatDateTime(timestamp, '%Y-%m-%d') AS date, ${sum} AS clicks,
      ${vpnSum} AS suspected_vpn_visits,
      sum(_sample_interval * double1 * double3) AS suspected_vpn_successes,
      sum(_sample_interval * double4) AS blocked_vpn_visits,
      sum(_sample_interval * double5) AS unknown_timezone_blocks,
      sumIf(_sample_interval, blob11 = 'unknown_blocked') AS unverifiable_blocks,
      sum(_sample_interval * double6) AS unknown_timezone_successes,
      sum(_sample_interval * double7) AS tor_visits
      FROM ${dataset} WHERE ${where} GROUP BY date ORDER BY date FORMAT JSON`,
    `SELECT index1 AS link_id, blob1 AS hostname, blob2 AS slug, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY link_id,hostname,slug ORDER BY clicks DESC LIMIT 50 FORMAT JSON`,
    `SELECT blob3 AS country, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY country ORDER BY clicks DESC LIMIT 20 FORMAT JSON`,
    `SELECT blob4 AS referrer, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY referrer ORDER BY clicks DESC LIMIT 20 FORMAT JSON`,
    `SELECT blob9 AS timezone, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY timezone ORDER BY clicks DESC LIMIT 1000 FORMAT JSON`,
    `SELECT blob6 AS timezone, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY timezone ORDER BY clicks DESC LIMIT 1000 FORMAT JSON`,
    `SELECT blob7 AS device, ${sum} AS clicks FROM ${dataset} WHERE ${successWhere} GROUP BY device ORDER BY clicks DESC LIMIT 32 FORMAT JSON`,
  ];
  // Each pair shares the invocation deadline. A failed pair stops further queries.
  const result: Record<string, unknown>[][] = [];
  const state: AnalyticsQueryState = {};
  for (let i = 0; i < queries.length; i += 2) {
    signal.throwIfAborted();
    result.push(
      ...(await Promise.all(
        queries.slice(i, i + 2).map((sql) => queryAnalytics(env, sql, signal, state)),
      )),
    );
  }
  const [daily = [], top, countries, referrers, timezones, ipTimezones, devices] = result;
  // Denial-only days contribute to the totals but never to the success timeline.
  const count = (key: string): number => daily.reduce((n, row) => n + countValue(row[key]), 0);
  const timeline = daily
    .filter((row) => countValue(row.clicks) > 0)
    .map(({ date, clicks }) => ({ date, clicks }));
  return {
    available: true,
    sampled: true,
    timezone: 'UTC',
    days,
    link_ids: ids,
    suspected_vpn_visits: count('suspected_vpn_visits'),
    suspected_vpn_successes: count('suspected_vpn_successes'),
    blocked_vpn_visits: count('blocked_vpn_visits'),
    unknown_timezone_blocks: count('unknown_timezone_blocks'),
    unverifiable_blocks: count('unverifiable_blocks'),
    unknown_timezone_successes: count('unknown_timezone_successes'),
    tor_visits: count('tor_visits'),
    vpn_scope: 'terminal_successes_and_policy_denials_not_unique_users',
    clicks: count('clicks'),
    timeline,
    top,
    countries,
    referrers,
    timezones: dimensionRows(timezones ?? [], 'timezone', (value) =>
      typeof value === 'string' && value.length > 0 ? value : 'none',
    ),
    ip_timezones: dimensionRows(ipTimezones ?? [], 'timezone', (value) =>
      typeof value === 'string' && value.length > 0 ? value : 'none',
    ),
    devices: dimensionRows(devices ?? [], 'device', (value) =>
      value === 'mobile' || value === 'pc' ? value : 'none',
    ),
    dimension_sources: {
      timezone: 'javascript_client_reported',
      ip_timezone: 'cloudflare_ip_geolocation',
      device: 'cloudflare_generated_header',
      browser_timezone: 'javascript_client_reported_untrusted',
      tor: 'cloudflare_request_cf_country_T1',
      device_header_enabled: env.CLOUDFLARE_DEVICE_TYPE_ENABLED === 'true',
    },
    success_scope: 'authorized_get_redirect_or_text',
  };
}

interface RequestCfLike {
  country?: string;
  city?: string;
  colo?: string;
  latitude?: string | number | null;
  longitude?: string | number | null;
}

function liveCountry(value: unknown): string {
  return typeof value === 'string' && /^(?:[a-z]{2}|T1)$/i.test(value) ? value.toUpperCase() : 'XX';
}

export async function liveStats(
  env: AdminEnv,
  request: Request,
  minutes = 15,
  limit = 50,
  caller?: AbortSignal,
  link: string | null = null,
): Promise<ResultData> {
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 60)
    fail(400, 'invalid_field', 'Invalid minutes.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    fail(400, 'invalid_field', 'Invalid limit.');
  if (caller?.aborted) fail(408, 'request_aborted', 'The request was cancelled.');
  const selected = link === null ? null : /^([a-z0-9.-]{0,253})\/([A-Za-z0-9_-]{1,64})$/.exec(link);
  if (link !== null && !selected) fail(400, 'invalid_field', 'Invalid monitor link.');
  const filter = selected ? ` AND blob1 = '${selected[1]}' AND blob2 = '${selected[2]}'` : '';

  const cf = (request as Request & { cf?: RequestCfLike }).cf;
  const viewerLocation = coordinates(cf?.latitude, cf?.longitude);
  const viewerColo = cloudflareColo(cf?.colo);
  const viewer_edge =
    cf && (viewerColo || viewerLocation)
      ? {
          colo: viewerColo,
          country: liveCountry(cf.country),
          city: typeof cf.city === 'string' ? cf.city.slice(0, 64) : '',
          lat: viewerLocation?.lat ?? null,
          lon: viewerLocation?.lon ?? null,
        }
      : null;

  if (!analyticsConfigured(env)) {
    return {
      available: false,
      reason: 'Analytics Engine is disabled or the Analytics Read secret is not configured.',
      events: [],
      viewer_edge,
    };
  }

  const where = `FROM ${env.ANALYTICS_DATASET} WHERE timestamp >= now() - INTERVAL '${minutes}' MINUTE${filter}`;
  const [samples, totals] = await Promise.all([
    cachedStats(
      env,
      ['live-samples', minutes, limit, link],
      LIVE_CACHE_MS,
      (signal) => loadLiveSamples(env, where, limit, signal),
      caller,
    ),
    cachedStats(
      env,
      ['live-estimates', minutes, link],
      LIVE_CACHE_MS,
      (signal) => loadLiveEstimates(env, where, signal),
      caller,
    ),
  ]);
  // This metadata belongs to the current caller, so it stays outside the cache.
  return {
    available: true,
    source: 'cloudflare_analytics_engine',
    sampled: true,
    minutes,
    ...samples,
    ...totals,
    viewer_edge,
  };
}

async function loadLiveSamples(
  env: AdminEnv,
  where: string,
  limit: number,
  signal: AbortSignal,
): Promise<ResultData> {
  const eventsSQL = `SELECT timestamp AS raw_timestamp, toUnixTimestamp(timestamp) * 1000 AS ts,
      blob1 AS hostname,
      blob2 AS slug,
      blob3 AS country,
      blob5 AS agent,
      blob7 AS device,
      blob11 AS event_type,
      blob12 AS city,
      blob13 AS colo,
      blob14 AS event_id,
      double1 AS ok,
      double2 AS status_code,
      double8 AS lat,
      double9 AS lon,
      double10 AS has_coords
      ${where}
      ORDER BY raw_timestamp DESC, event_id DESC
      LIMIT ${limit}
      FORMAT JSON`;
  const rows = await queryAnalytics(env, eventsSQL, signal);

  const legacyCounts = new Map<string, number>();
  const events = (
    await Promise.all(
      rows.map(async (row) => {
        const location = Number(row.has_coords) === 1 ? coordinates(row.lat, row.lon) : null;
        const timestamp = Number(row.ts);
        if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > 8.64e15) return null;
        const rawStatus = Number(row.status_code);
        const statusCode =
          Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
            ? rawStatus
            : Number(row.ok ?? 1) > 0
              ? 301
              : 403;
        const eventType = typeof row.event_type === 'string' ? row.event_type : '';
        const isOk =
          Number(row.ok ?? 1) > 0 && statusCode < 400 && (!eventType || eventType === 'success');
        const outcome = isOk
          ? 'ok'
          : eventType.includes('blocked') || statusCode === 403
            ? 'blocked'
            : 'error';
        const event = {
          timestamp,
          hostname: typeof row.hostname === 'string' ? row.hostname : '',
          slug: typeof row.slug === 'string' ? row.slug : '',
          country: liveCountry(row.country),
          agent: typeof row.agent === 'string' ? row.agent : '',
          device: typeof row.device === 'string' ? row.device : '',
          event_type: eventType || (isOk ? 'success' : outcome),
          status_code: statusCode,
          outcome,
          city: typeof row.city === 'string' && row.city ? row.city : 'Unknown',
          colo: cloudflareColo(row.colo),
          lat: location?.lat ?? null,
          lon: location?.lon ?? null,
        };
        if (typeof row.event_id === 'string' && UUID.test(row.event_id))
          return { ...event, id: row.event_id };
        // Older data points lack an event ID. Preserve identical rows as separate
        // samples while assigning repeatable IDs across overlapping snapshots.
        const key = JSON.stringify(event);
        const occurrence = (legacyCounts.get(key) ?? 0) + 1;
        legacyCounts.set(key, occurrence);
        return { ...event, id: `legacy-${await sha256(key)}-${occurrence}` };
      }),
    )
  ).filter((item): item is NonNullable<typeof item> => item !== null);
  return { events };
}

async function loadLiveEstimates(
  env: AdminEnv,
  where: string,
  signal: AbortSignal,
): Promise<ResultData> {
  // Keep the trailing partial second out of the chart. Aggregate older events
  // by country without materializing every second in the selected time range.
  const endSecond = nowSeconds() - 2;
  const startSecond = endSecond - 29;
  const totals = await queryAnalytics(
    env,
    `SELECT if(
        timestamp >= toDateTime(${startSecond}) AND timestamp < toDateTime(${endSecond + 1}),
        toUnixTimestamp(timestamp), 0
      ) AS pulse_second,
      blob3 AS country,
      SUM(_sample_interval) AS requests
      ${where}
      GROUP BY pulse_second, country
      FORMAT JSON`,
    signal,
  );
  const pulse = new Array<number>(30).fill(0);
  const countries = new Map<string, number>();
  let total = 0;
  for (const row of totals) {
    const count = countValue(row.requests);
    const country = liveCountry(row.country);
    const second = Number(row.pulse_second);
    if (second !== 0) {
      if (!Number.isSafeInteger(second) || second < startSecond || second > endSecond)
        fail(502, 'analytics_query_failed', 'Invalid traffic pulse bucket.');
      const index = second - startSecond;
      pulse[index] = (pulse[index] ?? 0) + count;
    }
    countries.set(country, (countries.get(country) ?? 0) + count);
    total += count;
  }

  return {
    estimates: {
      total,
      countries: [...countries].map(([country, requests]) => ({ country, requests })),
      pulse: { end_second: endSecond, requests: pulse },
    },
  };
}

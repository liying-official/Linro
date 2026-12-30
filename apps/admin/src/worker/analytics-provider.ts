import type { AdminEnv } from '../../../../packages/shared/src/platform.js';
import { fail, HttpError } from '../../../../packages/shared/src/http.js';
import { readBoundedBody } from '../../../../packages/shared/src/body.js';
import { retryAfterMs } from '../../../../packages/shared/src/retry-after.js';

export const ANALYTICS_DEADLINE_MS = 10000;
const DEFAULT_RETRY_MS = 300_000;
// Keep the rounded Retry-After value representable by a browser timer.
const MAX_RETRY_MS = 2_147_483_000;
const MAX_ERROR_BODY_BYTES = 4096;
const MAX_SHOW_TABLES_BYTES = 65536;
const SHOW_TABLES_SQL = 'SHOW TABLES FORMAT JSON';

/** Create one state object per group of queries within an invocation. */
export interface AnalyticsQueryState {
  dataset?: 'present' | 'missing';
  catalogCheck?: Promise<boolean>;
}

function recordDatasetState(state: AnalyticsQueryState, reported: 'present' | 'missing'): void {
  if (state.dataset && state.dataset !== reported)
    fail(502, 'analytics_query_failed', 'Analytics Engine reported inconsistent dataset state.');
  state.dataset = reported;
}

function analyticsUrl(env: AdminEnv): string {
  return `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`;
}

async function rateLimitError(response: Response): Promise<HttpError> {
  const delay = retryAfterMs(response.headers.get('Retry-After'), MAX_RETRY_MS);
  await response.body?.cancel();
  return new HttpError(
    429,
    'analytics_rate_limited',
    'Analytics Engine is rate limiting queries.',
    Math.max(1, Math.ceil((delay ?? DEFAULT_RETRY_MS) / 1000)),
  );
}

function extractErrorMessages(type: string, raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (type === 'text/plain') return [trimmed];
  try {
    const parsed = JSON.parse(trimmed) as {
      success?: unknown;
      error?: unknown;
      message?: unknown;
      errors?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.success === true)
      return [];
    const messages: string[] = [];
    if (typeof parsed.error === 'string' && parsed.error.trim()) messages.push(parsed.error.trim());
    else if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      !Array.isArray(parsed.error) &&
      typeof (parsed.error as { message?: unknown }).message === 'string'
    ) {
      const msg = (parsed.error as { message: string }).message.trim();
      if (!msg) return [];
      messages.push(msg);
    } else if (parsed.error != null) return [];
    if (typeof parsed.message === 'string' && parsed.message.trim())
      messages.push(parsed.message.trim());
    if (Array.isArray(parsed.errors)) {
      for (const entry of parsed.errors) {
        if (
          entry &&
          typeof entry === 'object' &&
          !Array.isArray(entry) &&
          typeof (entry as { message?: unknown }).message === 'string'
        ) {
          const msg = (entry as { message: string }).message.trim();
          if (!msg) return [];
          messages.push(msg);
        } else return [];
      }
    } else if (parsed.errors != null) return [];
    return messages;
  } catch {
    return [];
  }
}

function stripErrorEnvelope(message: string): string {
  return message
    .trim()
    .replace(
      /^(?:(?:(?:input was invalid|invalid (?:input|query|sql)|query error|error|db::exception)\s*:|code:\s*\d+(?:,\s*text:|\.))\s*)+/i,
      '',
    )
    .replace(/(?:\.|\s*\((?:unknown_table|version [^)]+)\))+$/gi, '')
    .trim();
}

const TABLE_NAME_PATTERN =
  '(?:[\'"\x60]?default[\'"\x60]?\\.)?[\'"\x60]?([A-Za-z_][A-Za-z0-9_]{0,63})[\'"\x60]?';
const MISSING_TABLE = [
  new RegExp(
    `^(?:unknown|no such|cannot find|can't find|could not find|missing|there is no) (?:table|dataset)(?:\\s+named)?\\s*:?\\s*${TABLE_NAME_PATTERN}$`,
    'i',
  ),
  new RegExp(
    `^(?:table|dataset)\\s+${TABLE_NAME_PATTERN}\\s+(?:does(?:n't| not) exist|(?:was |is )?not found)$`,
    'i',
  ),
];
const TABLE_WITHOUT_SCHEMA = new RegExp(
  `^(?:table|dataset)(?:\\s+named)?\\s+${TABLE_NAME_PATTERN}\\s+(?:has no schema yet|has not been created yet)$`,
  'i',
);

function classifyDiagnostic(message: string, dataset: string): 'missing' | 'check' | 'other' {
  const core = stripErrorEnvelope(message);
  if (MISSING_TABLE.some((pattern) => pattern.exec(core)?.[1] === dataset)) return 'missing';
  if (
    TABLE_WITHOUT_SCHEMA.exec(core)?.[1] === dataset ||
    /^(?:no (?:tables|datasets)(?: exist| found| available)?|unknown (?:table|dataset)|(?:table|dataset) (?:not found|does(?:n't| not) exist)|no such (?:table|dataset))$/i.test(
      core,
    )
  )
    return 'check';
  return 'other';
}

function hasProviderError({ success, error, errors, exception }: Record<string, unknown>): boolean {
  return (
    success === false ||
    error != null ||
    exception != null ||
    (errors != null && (!Array.isArray(errors) || errors.length !== 0))
  );
}

function validTableCatalog(result: unknown, dataset: string): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const payload = result as Record<string, unknown>;
  const { meta, data, rows } = payload;
  if (
    hasProviderError(payload) ||
    !Array.isArray(meta) ||
    meta.length !== 1 ||
    !Array.isArray(data) ||
    rows !== data.length
  )
    return false;
  const column = meta[0];
  if (
    !column ||
    typeof column !== 'object' ||
    !['table', 'name', 'dataset'].includes(column.name) ||
    column.type !== 'String'
  )
    return false;
  for (const row of data) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).length !== 1 ||
      !Object.hasOwn(row, column.name)
    )
      return false;
    const name = row[column.name];
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name === dataset ||
      name === `default.${dataset}`
    )
      return false;
  }
  return true;
}

async function datasetAbsentInShowTables(
  env: AdminEnv,
  dataset: string,
  signal: AbortSignal,
): Promise<boolean> {
  const response = await fetch(analyticsUrl(env), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.ANALYTICS_API_TOKEN}`,
      'Content-Type': 'text/plain',
    },
    body: SHOW_TABLES_SQL,
    signal,
    redirect: 'manual',
  });
  if (response.status === 429) throw await rateLimitError(response);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return false;
  }
  const bytes = await readBoundedBody(response, {
    maxBytes: MAX_SHOW_TABLES_BYTES,
    emptyCode: 'analytics_query_failed',
    emptyMessage: 'Analytics Engine returned an empty table list.',
  });
  try {
    return validTableCatalog(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      dataset,
    );
  } catch {
    return false;
  }
}

async function datasetNotWritten(
  env: AdminEnv,
  response: Response,
  dataset: string,
  sql: string,
  signal: AbortSignal,
  state: AnalyticsQueryState,
): Promise<boolean> {
  const type = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (
    ![400, 404, 422].includes(response.status) ||
    (type !== 'text/plain' && type !== 'application/json') ||
    !response.body
  ) {
    await response.body?.cancel();
    return false;
  }
  const bytes = await readBoundedBody(response, {
    maxBytes: MAX_ERROR_BODY_BYTES,
    emptyCode: 'analytics_query_failed',
    emptyMessage: 'Analytics Engine returned an empty error.',
  });
  // A generic 4xx can mean invalid SQL or credentials. Require an explicit
  // missing-table diagnostic naming the exact configured dataset, or confirm
  // absence via SHOW TABLES when the provider reports a table-level diagnostic.
  const messages = extractErrorMessages(
    type,
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  );
  const diagnostics = messages.map((message) => classifyDiagnostic(message, dataset));
  if (!diagnostics.length || diagnostics.includes('other')) return false;
  if (diagnostics.every((diagnostic) => diagnostic === 'missing')) return true;
  if (sql.trim().toUpperCase() === SHOW_TABLES_SQL) return false;
  // Share this probe only within the caller's invocation and deadline.
  return (state.catalogCheck ??= datasetAbsentInShowTables(env, dataset, signal));
}

export function analyticsConfigured(env: AdminEnv): boolean {
  return (
    env.ANALYTICS_ENABLED === 'true' &&
    /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(env.ANALYTICS_DATASET ?? '') &&
    /^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID ?? '') &&
    !!env.ANALYTICS_API_TOKEN
  );
}

export async function queryAnalytics(
  env: AdminEnv,
  sql: string,
  signal = AbortSignal.timeout(ANALYTICS_DEADLINE_MS),
  state: AnalyticsQueryState = {},
): Promise<Record<string, unknown>[]> {
  if (!analyticsConfigured(env))
    fail(503, 'analytics_not_configured', 'Analytics Engine querying is not configured.');
  try {
    signal.throwIfAborted();
    if (state.dataset === 'missing') return [];
    const response = await fetch(analyticsUrl(env), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.ANALYTICS_API_TOKEN}`,
        'Content-Type': 'text/plain',
      },
      body: sql,
      signal,
      redirect: 'manual',
    });
    if (response.status === 429) throw await rateLimitError(response);
    if (!response.ok) {
      if (await datasetNotWritten(env, response, env.ANALYTICS_DATASET!, sql, signal, state)) {
        signal.throwIfAborted();
        recordDatasetState(state, 'missing');
        return [];
      }
      fail(
        502,
        'analytics_query_failed',
        'Analytics provider query failed. Check the account, dataset and Analytics Read token.',
      );
    }
    const result = (await response.json()) as Record<string, unknown> | null;
    if (
      !Array.isArray(result?.data) ||
      hasProviderError(result) ||
      result.data.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
    )
      fail(502, 'analytics_query_failed', 'Analytics provider returned an invalid response.');
    signal.throwIfAborted();
    recordDatasetState(state, 'present');
    return result.data;
  } catch (error) {
    if (error instanceof HttpError && error.status !== 400 && error.status !== 413) throw error;
    if (signal.aborted) {
      if (signal.reason instanceof HttpError) throw signal.reason;
      fail(504, 'analytics_timeout', 'The analytics request timed out.');
    }
    return fail(502, 'analytics_query_failed', 'Analytics provider query failed.');
  }
}

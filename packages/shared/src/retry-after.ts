/** Cap values before using them with a JavaScript timer. */
export function retryAfterMs(value: string | null, maximum: number): number | undefined {
  if (value === null) return undefined;
  const text = value.trim();
  const delay = /^\d+$/.test(text)
    ? Number(text) * 1000
    : /^[A-Z][a-z]{2}, /.test(text)
      ? Date.parse(text) - Date.now()
      : NaN;
  return Number.isNaN(delay) ? undefined : Math.max(0, Math.min(maximum, delay));
}

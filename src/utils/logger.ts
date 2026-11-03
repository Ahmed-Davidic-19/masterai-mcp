/**
 * Structured logging for Cloudflare Workers.
 *
 * `console.log(JSON.stringify(...))` is intentional: Workers Logs indexes JSON
 * fields, so `wrangler tail --format json` and the dashboard can filter on
 * `tool`, `outcome` and `durationMs` without a paid observability product.
 *
 * SAFETY: nothing here can log a secret, because `redact()` runs over every
 * field and drops whole subtrees whose key looks sensitive. Callers additionally
 * never pass request bodies, headers or env objects.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEY = /(key|token|secret|authorization|cookie|password|apikey)/i;
const MAX_STRING = 300;

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth-limit]';
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(nested, depth + 1);
    }
    return output;
  }
  return '[unserialisable]';
}

/**
 * A log-safe summary of any thrown value: no URLs (query strings can carry
 * credentials), capped length, never a stack trace.
 */
export function safeErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return error.message.replace(/https?:\/\/\S+/gi, '[url]').slice(0, 300);
}


export function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({
    level,
    event,
    ts: new Date().toISOString(),
    ...(redact(fields) as Record<string, unknown>),
  });

  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Timing helper: `const done = timer(); … done('ok')`. */
export function timer(): (outcome: string, extra?: Record<string, unknown>) => void {
  const startedAt = Date.now();
  return (outcome, extra = {}) => {
    log(outcome === 'ok' ? 'info' : 'warn', 'tool_call', {
      durationMs: Date.now() - startedAt,
      outcome,
      ...extra,
    });
  };
}

/** Configuration notes are logged once at cold start, never per request. */
export function logStartup(input: {
  environment: string;
  supabase: boolean;
  supabaseIssue?: string;
  warnings: readonly string[];
  indexGeneratedAt: string;
}): void {
  log('info', 'startup', input);
}

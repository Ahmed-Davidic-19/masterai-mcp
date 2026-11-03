import { SUPPORTED_LOCALES, type Locale } from '../content/types';

/**
 * Environment parsing.
 *
 * Two rules, both security-relevant:
 *
 *  1. **Never echo a value.** Every failure message names the variable, never its
 *     content — a Worker log line must be safe to paste into a ticket.
 *  2. **Closed by default.** A missing Supabase key is not fatal: the server keeps
 *     serving the bundled static content and reports Supabase-backed results as
 *     degraded. That is what "graceful degradation" means here.
 */

/** Bindings this Worker may receive (vars in wrangler.jsonc + `wrangler secret put`). */
export interface AppEnv {
  PUBLIC_SITE_URL?: string;
  MCP_ENVIRONMENT?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_READONLY_KEY?: string;
  SUPABASE_CONTENT_SCHEMA?: string;
  SUPABASE_TABLE?: string;
  /**
   * OpenAI domain-verification token, served verbatim at
   * `/.well-known/openai-apps-challenge`. A Worker **secret**, set with
   * `wrangler secret put OPENAI_APPS_CHALLENGE_TOKEN`; never committed and never
   * logged. Unset means the route answers 404 instead of inventing a value.
   */
  OPENAI_APPS_CHALLENGE_TOKEN?: string;
  MCP_RATE_LIMIT_PER_MINUTE?: string;
  MCP_RATE_LIMIT_BURST?: string;
  MCP_SUPABASE_TIMEOUT_MS?: string;
  MCP_SEARCH_CACHE_TTL_SECONDS?: string;
  MCP_CONTENT_CACHE_TTL_SECONDS?: string;
  MCP_MAX_BODY_BYTES?: string;
}

export interface SupabaseConfig {
  url: string;
  /** Anon or dedicated read-only key. NEVER a service_role key. */
  key: string;
  /** `public` today. Sent as `Accept-Profile`. */
  schema: string;
  /** `posts` today. Allow-listed — it is interpolated into a URL path. */
  table: string;
  /** Which secret produced the key, for logs (`anon` | `readonly`). */
  keyKind: 'anon' | 'readonly';
}

export interface Limits {
  perMinute: number;
  burst: number;
  supabaseTimeoutMs: number;
  searchCacheTtlSeconds: number;
  contentCacheTtlSeconds: number;
  maxBodyBytes: number;
}

export interface AppConfig {
  siteUrl: string;
  environment: string;
  defaultLocale: Locale;
  supabase: SupabaseConfig | null;
  /** Present only when Supabase is unavailable; explains the degradation. */
  supabaseIssue?: string;
  limits: Limits;
  /** Non-fatal configuration notes, safe to log (never contain values). */
  warnings: string[];
}

/** Tables this server is allowed to read. Anything else is a configuration error. */
export const ALLOWED_TABLES = new Set(['posts']);

export const ALLOWED_SCHEMAS = new Set(['public']);

const DEFAULT_SITE_URL = 'https://masterainow.com';
const DEFAULT_LIMITS: Limits = {
  perMinute: 60,
  burst: 20,
  supabaseTimeoutMs: 4_000,
  searchCacheTtlSeconds: 60,
  contentCacheTtlSeconds: 300,
  maxBodyBytes: 256 * 1024,
};

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Positive integer with a hard ceiling, so a typo cannot disable a limit. */
function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/**
 * Rejects the one credential that must never appear here.
 *
 * A Supabase service-role JWT carries `"role":"service_role"` in its payload, so
 * decoding the middle segment is enough to detect it. The key itself is never
 * logged or returned — only the boolean outcome is used.
 */
export function looksLikeServiceRoleKey(key: string): boolean {
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = parts[1] ?? '';
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const json =
      typeof atob === 'function' ? atob(padded) : Buffer.from(padded, 'base64').toString('binary');
    const parsed = JSON.parse(json) as { role?: unknown };
    return parsed.role === 'service_role';
  } catch {
    return false;
  }
}

export function readConfig(env: AppEnv | undefined | null): AppConfig {
  const warnings: string[] = [];

  const rawSiteUrl = text(env?.PUBLIC_SITE_URL) ?? DEFAULT_SITE_URL;
  let siteUrl = DEFAULT_SITE_URL;
  try {
    const parsed = new URL(rawSiteUrl);
    if (parsed.protocol !== 'https:') {
      warnings.push('PUBLIC_SITE_URL is not https; canonical links may break.');
    }
    siteUrl = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
  } catch {
    warnings.push('PUBLIC_SITE_URL is not a valid URL; falling back to the default origin.');
  }

  const limits: Limits = {
    perMinute: positiveInt(env?.MCP_RATE_LIMIT_PER_MINUTE, DEFAULT_LIMITS.perMinute, 600),
    burst: positiveInt(env?.MCP_RATE_LIMIT_BURST, DEFAULT_LIMITS.burst, 200),
    supabaseTimeoutMs: positiveInt(
      env?.MCP_SUPABASE_TIMEOUT_MS,
      DEFAULT_LIMITS.supabaseTimeoutMs,
      15_000,
    ),
    searchCacheTtlSeconds: positiveInt(
      env?.MCP_SEARCH_CACHE_TTL_SECONDS,
      DEFAULT_LIMITS.searchCacheTtlSeconds,
      600,
    ),
    contentCacheTtlSeconds: positiveInt(
      env?.MCP_CONTENT_CACHE_TTL_SECONDS,
      DEFAULT_LIMITS.contentCacheTtlSeconds,
      3_600,
    ),
    maxBodyBytes: positiveInt(env?.MCP_MAX_BODY_BYTES, DEFAULT_LIMITS.maxBodyBytes, 1_048_576),
  };

  const supabaseUrl = text(env?.SUPABASE_URL);
  const readonlyKey = text(env?.SUPABASE_READONLY_KEY);
  const anonKey = text(env?.SUPABASE_ANON_KEY);
  const key = readonlyKey ?? anonKey;
  const schema = text(env?.SUPABASE_CONTENT_SCHEMA) ?? 'public';
  const table = text(env?.SUPABASE_TABLE) ?? 'posts';

  let supabase: SupabaseConfig | null = null;
  let supabaseIssue: string | undefined;

  const reject = (issue: string): void => {
    supabaseIssue = issue;
    warnings.push(issue);
  };

  if (!supabaseUrl || !key) {
    reject(
      'Supabase is not configured (SUPABASE_URL / SUPABASE_ANON_KEY missing); serving static content only.',
    );
  } else if (!ALLOWED_TABLES.has(table)) {
    reject(`SUPABASE_TABLE is not allow-listed; serving static content only.`);
  } else if (!ALLOWED_SCHEMAS.has(schema)) {
    reject('SUPABASE_CONTENT_SCHEMA is not allow-listed; serving static content only.');
  } else if (looksLikeServiceRoleKey(key)) {
    reject('Refusing a service_role Supabase key. Use the anon key or a dedicated read-only role.');
  } else {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.protocol !== 'https:') throw new Error('not https');
      supabase = {
        url: parsed.origin,
        key,
        schema,
        table,
        keyKind: readonlyKey ? 'readonly' : 'anon',
      };
    } catch {
      reject('SUPABASE_URL is not a valid https URL; serving static content only.');
    }
  }

  return {
    siteUrl,
    environment: text(env?.MCP_ENVIRONMENT) ?? 'development',
    defaultLocale: SUPPORTED_LOCALES[0],
    supabase,
    ...(supabaseIssue ? { supabaseIssue } : {}),
    limits,
    warnings,
  };
}

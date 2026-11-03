import { afterEach, describe, expect, it, vi } from 'vitest';
import { looksLikeServiceRoleKey, readConfig } from '../src/config/environment';
import {
  clampLimit,
  clampOffset,
  decodeCursor,
  encodeCursor,
  fingerprint,
  isValidIdentifier,
  LIMITS,
  normaliseQuery,
  resolveLocale,
} from '../src/security/validation';
import { RateLimiter, clientKey } from '../src/security/rate-limit';
import { log, safeErrorMessage } from '../src/utils/logger';

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`;
}

describe('environment validation', () => {
  it('refuses a service_role key instead of silently using it', () => {
    expect(looksLikeServiceRoleKey(jwt({ role: 'service_role' }))).toBe(true);
    expect(looksLikeServiceRoleKey(jwt({ role: 'anon' }))).toBe(false);
    expect(looksLikeServiceRoleKey('not-a-jwt')).toBe(false);

    const config = readConfig({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: jwt({ role: 'service_role' }),
    });
    expect(config.supabase).toBeNull();
    expect(config.supabaseIssue).toContain('service_role');
    // The message names the problem, never the credential.
    expect(JSON.stringify(config.warnings)).not.toContain('signature');
  });

  it('degrades to static-only when Supabase is absent', () => {
    const config = readConfig({});
    expect(config.supabase).toBeNull();
    expect(config.siteUrl).toBe('https://masterainow.com');
    expect(config.supabaseIssue).toBeTruthy();
  });

  it('rejects a table outside the allow-list', () => {
    const config = readConfig({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'key',
      SUPABASE_TABLE: 'profiles',
    });
    expect(config.supabase).toBeNull();
    expect(config.supabaseIssue).toContain('allow-listed');
  });

  it('clamps limits so a typo cannot disable them', () => {
    const config = readConfig({ MCP_RATE_LIMIT_PER_MINUTE: '99999', MCP_RATE_LIMIT_BURST: '-5' });
    expect(config.limits.perMinute).toBe(600);
    expect(config.limits.burst).toBe(20);
  });

  it('prefers a dedicated read-only key when present', () => {
    const config = readConfig({
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'anon',
      SUPABASE_READONLY_KEY: 'readonly',
    });
    expect(config.supabase?.keyKind).toBe('readonly');
  });
});

describe('input validation', () => {
  it('resolves locales and reports fallback', () => {
    expect(resolveLocale('de')).toEqual({ locale: 'de', fallback: false });
    expect(resolveLocale('de-AT')).toEqual({ locale: 'de', fallback: false });
    expect(resolveLocale('pt-BR')).toEqual({ locale: 'en', fallback: true });
    expect(resolveLocale(undefined)).toEqual({ locale: 'en', fallback: false });
  });

  it('caps queries and page sizes', () => {
    expect(normaliseQuery('  a\n\n b  ')).toBe('a b');
    expect(normaliseQuery('x'.repeat(500)).length).toBe(LIMITS.query);
    expect(clampLimit(undefined)).toBe(LIMITS.defaultPage);
    expect(clampLimit(1000)).toBe(LIMITS.maxPage);
    expect(clampLimit(0)).toBe(1);
  });

  it('only allows identifier-shaped ids and slugs', () => {
    expect(isValidIdentifier('stage:7')).toBe(true);
    expect(isValidIdentifier('what-is-a-loss-function')).toBe(true);
    expect(isValidIdentifier('../../etc/passwd')).toBe(false);
    expect(isValidIdentifier('a b')).toBe(false);
    expect(isValidIdentifier('')).toBe(false);
  });

  it('round-trips cursors and rejects tampering', () => {
    const hash = fingerprint('attention|en||');
    const cursor = encodeCursor(8, hash);
    expect(decodeCursor(cursor, hash)).toEqual({ o: 8, h: hash });
    expect(decodeCursor(cursor, fingerprint('other'))).toBeNull();
    expect(decodeCursor('not-a-cursor', hash)).toBeNull();
    expect(decodeCursor(undefined, hash)).toBeNull();
    expect(clampOffset(-3)).toBe(0);
    expect(clampOffset(100000)).toBe(500);
  });
});

describe('rate limiting', () => {
  it('allows the burst then refuses with a retry hint', () => {
    const limiter = new RateLimiter(60, 3);
    const now = 1_000_000;
    expect(limiter.check('ip', now).allowed).toBe(true);
    expect(limiter.check('ip', now).allowed).toBe(true);
    expect(limiter.check('ip', now).allowed).toBe(true);
    const blocked = limiter.check('ip', now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('refills over time and isolates keys', () => {
    const limiter = new RateLimiter(60, 1);
    const now = 2_000_000;
    expect(limiter.check('a', now).allowed).toBe(true);
    expect(limiter.check('a', now).allowed).toBe(false);
    expect(limiter.check('b', now).allowed).toBe(true);
    expect(limiter.check('a', now + 1_000).allowed).toBe(true);
  });

  it('identifies clients by Cloudflare header', () => {
    const request = new Request('https://masterai-mcp.eternalgamedevs.workers.dev/mcp', {
      headers: { 'cf-connecting-ip': '203.0.113.9' },
    });
    expect(clientKey(request)).toBe('203.0.113.9');
    expect(clientKey(new Request('https://x.test/mcp'))).toBe('unknown');

    // Client-supplied proxy headers must not create a fresh rate-limit bucket.
    const spoofed = new Request('https://x.test/mcp', {
      headers: { 'x-forwarded-for': '198.51.100.1', 'x-real-ip': '198.51.100.2' },
    });
    expect(clientKey(spoofed)).toBe('unknown');
  });
});

describe('logging', () => {
  afterEach(() => vi.restoreAllMocks());

  it('redacts credential-shaped fields', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log('info', 'test', { siteUrl: 'https://masterainow.com', supabaseKey: 'secret-value' });
    const line = String(spy.mock.calls[0]![0]);
    expect(line).toContain('https://masterainow.com');
    expect(line).not.toContain('secret-value');
    expect(line).toContain('[redacted]');
  });

  it('keeps URLs and stack traces out of error log summaries', () => {
    expect(safeErrorMessage(new Error('GET https://db.test/rest?apikey=secret failed'))).toBe(
      'GET [url] failed',
    );
    expect(safeErrorMessage(new Error('x'.repeat(1000))).length).toBe(300);
    expect(safeErrorMessage('not an error')).toBe('unknown');
  });
});

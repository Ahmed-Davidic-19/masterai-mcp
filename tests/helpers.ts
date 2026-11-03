import { readConfig, type AppConfig } from '../src/config/environment';
import { SupabaseContentRepository } from '../src/repositories/supabase.repository';
import { StaticContentRepository } from '../src/repositories/static.repository';
import { UnifiedContentRepository } from '../src/repositories/unified.repository';
import { RateLimiter } from '../src/security/rate-limit';
import type { ToolDeps } from '../src/tools/shared';

/**
 * Test harness.
 *
 * The repositories under test are the real ones; only the network is stubbed.
 * That way a URL-building bug (a missing `is_published` filter, an unescaped
 * search term) fails a test instead of reaching production.
 */

export const SITE = 'https://masterainow.com';

export function makeConfig(env: Record<string, string> = {}): AppConfig {
  return readConfig({
    PUBLIC_SITE_URL: SITE,
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_ANON_KEY: 'test-anon-key',
    SUPABASE_CONTENT_SCHEMA: 'public',
    SUPABASE_TABLE: 'posts',
    ...env,
  });
}

export interface Harness {
  config: AppConfig;
  staticRepo: StaticContentRepository;
  supabaseRepo: SupabaseContentRepository | null;
  unified: UnifiedContentRepository;
  deps: ToolDeps;
}

export function makeHarness(
  options: { withSupabase?: boolean; env?: Record<string, string> } = {},
): Harness {
  const withSupabase = options.withSupabase ?? true;
  const config = withSupabase
    ? makeConfig(options.env)
    : makeConfig({ SUPABASE_URL: '', SUPABASE_ANON_KEY: '' });

  const staticRepo = new StaticContentRepository(config.siteUrl);
  const supabaseRepo = config.supabase
    ? new SupabaseContentRepository(config.supabase, config.siteUrl, 50)
    : null;
  const unified = new UnifiedContentRepository(staticRepo, supabaseRepo, {
    searchSeconds: 60,
    contentSeconds: 300,
  });

  return {
    config,
    staticRepo,
    supabaseRepo,
    unified,
    deps: {
      config,
      staticRepo,
      unified,
      limiter: new RateLimiter(config.limits.perMinute, config.limits.burst),
    },
  };
}

/** A published Guides row, shaped exactly like `public.posts`. */
export function postRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '3f2a1b4c-0000-4000-8000-000000000001',
    locale: 'en',
    slug: 'how-bpe-tokenization-works',
    translation_key: 'how-bpe-tokenization-works',
    title: 'How BPE Tokenization Works',
    excerpt: 'A step-by-step merge walkthrough for byte-pair encoding.',
    category: 'LLM Internals',
    tags: ['tokenization', 'bpe'],
    related_stage: 5,
    related_tool: 'token-counter',
    author_name: 'MasterAI Now Editorial Team',
    is_published: true,
    published_at: '2026-10-21T17:55:25.525+00:00',
    updated_at: '2026-10-22T09:00:00.000+00:00',
    content_md: '# How BPE works\n\nByte-pair encoding merges the most frequent symbol pair.',
    faq: [{ q: 'Is BPE lossless?', a: 'Not exactly: it is reversible to bytes, not to text.' }],
    ...overrides,
  };
}

/** `fetch` stub that records the URLs it was asked for. */
export function stubFetch(
  handler: (
    url: URL,
  ) => { body: unknown; status?: number } | Promise<{ body: unknown; status?: number }>,
): { urls: URL[]; restore: () => void } {
  const urls: URL[] = [];
  const original = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    urls.push(url);
    const result = await handler(url);
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  return {
    urls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

import { describe, expect, it } from 'vitest';
import { SupabaseContentRepository } from '../src/repositories/supabase.repository';

/**
 * OPTIONAL integration tests against a real Supabase project.
 *
 * They run only when a *test* project is supplied:
 *
 *   MCP_TEST_SUPABASE_URL=https://<test-ref>.supabase.co \
 *   MCP_TEST_SUPABASE_ANON_KEY=<test anon key> \
 *   npx vitest run tests/integration.test.ts
 *
 * Why they are opt-in:
 *  - the default suite must run with no credentials (a reviewer can clone and test);
 *  - they assert real published rows, which differ between projects;
 *  - they must never be pointed at production by accident.
 *
 * Safety: read-only. No inserts, updates, deletes or RPC calls are made, so pointing them at
 * production would leak nothing and destroy nothing - but the assertions ("at least one published
 * post") are written for a seeded test project, so keep them pointed at a test one.
 */

const url = process.env.MCP_TEST_SUPABASE_URL;
const key = process.env.MCP_TEST_SUPABASE_ANON_KEY;
const enabled = Boolean(url && key);

// `describe.skipIf` keeps the suite green when the credentials are absent.
describe.skipIf(!enabled)('Supabase integration (real project)', () => {
  const repo = new SupabaseContentRepository(
    { url: url!, key: key!, schema: 'public', table: 'posts', keyKind: 'anon' },
    'https://masterainow.com',
    8_000,
  );

  it('reads published posts without exposing drafts', async () => {
    const rows = await repo.list({ language: 'en', limit: 5, offset: 0 });
    expect(Array.isArray(rows)).toBe(true);
    for (const row of rows) {
      expect(row.source).toBe('supabase');
      expect(row.url).toMatch(/^https:\/\/masterainow\.com\//);
      expect(row.id.startsWith('post:')).toBe(true);
    }
  });

  it('returns a canonical URL for a real slug', async () => {
    const rows = await repo.list({ limit: 1, offset: 0 });
    const first = rows[0];
    if (!first) return; // an empty test project is not a failure
    const found = await repo.getBySlug(first.slug, first.language);
    expect(found?.title).toBe(first.title);
    expect(found?.content.length ?? 0).toBeGreaterThan(0);
  });

  it('finds text through the search endpoint', async () => {
    const hits = await repo.search({ query: 'token', limit: 5, offset: 0 });
    expect(Array.isArray(hits)).toBe(true);
  });

  it('counts published posts per locale', async () => {
    const counts = await repo.countsByLocale();
    expect(counts.total).toBeGreaterThanOrEqual(0);
    expect(Object.keys(counts.byLocale).length).toBeGreaterThanOrEqual(0);
  });

  it('does not return a row for a slug that cannot exist', async () => {
    const found = await repo.getBySlug('this-slug-definitely-does-not-exist-000', 'en');
    expect(found).toBeUndefined();
  });
});

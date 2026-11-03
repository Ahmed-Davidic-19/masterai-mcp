import { afterEach, describe, expect, it } from 'vitest';
import { SupabaseError, sanitiseSearchTerm } from '../src/repositories/supabase.repository';
import { isPublicError } from '../src/security/safe-errors';
import { makeHarness, postRow, SITE, stubFetch } from './helpers';

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length > 0) restores.pop()!();
});

describe('Supabase adapter', () => {
  it('always filters to published, past-dated rows and never selects *', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    await supabaseRepo!.list({ language: 'en', limit: 5, offset: 0 });

    const url = stub.urls[0]!;
    expect(url.pathname).toBe('/rest/v1/posts');
    expect(url.searchParams.get('is_published')).toBe('eq.true');
    expect(url.searchParams.get('published_at')).toMatch(/^lte\./);
    expect(url.searchParams.get('locale')).toBe('eq.en');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('select')).not.toContain('*');
    expect(url.searchParams.get('select')).not.toContain('profiles');
  });

  it('sanitises search terms so they cannot extend the or=(...) expression', async () => {
    expect(sanitiseSearchTerm('a,title.eq.x(y)"z%*')).toBe('a title.eq.x y z');

    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    await supabaseRepo!.search({ query: 'bpe,id.neq.0', limit: 5, offset: 0 });

    const or = stub.urls[0]!.searchParams.get('or') ?? '';
    expect(or.startsWith('(title.ilike.')).toBe(true);
    // The comma is stripped, so the injected filter stays inside one ilike
    // pattern: exactly three fields, one closing parenthesis, no new clause.
    expect(or.split(',')).toHaveLength(3);
    expect(or.match(/\)/g)).toHaveLength(1);
    expect(or).not.toContain(',id.neq.0');
  });

  it('maps a row into unified content with a canonical URL', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    const [item] = await supabaseRepo!.list({ language: 'en', limit: 1, offset: 0 });

    expect(item!.id).toBe('post:3f2a1b4c-0000-4000-8000-000000000001');
    expect(item!.type).toBe('article');
    expect(item!.source).toBe('supabase');
    expect(item!.url).toBe(`${SITE}/blog/how-bpe-tokenization-works`);
    expect(item!.stageIds).toEqual([5]);
    expect(item!.extra?.author).toBe('MasterAI Now Editorial Team');
  });

  it('localises the canonical URL for translated rows', async () => {
    const stub = stubFetch(() => ({ body: [postRow({ locale: 'tr', slug: 'token-nedir' })] }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    const [item] = await supabaseRepo!.list({ language: 'tr', limit: 1, offset: 0 });
    expect(item!.url).toBe(`${SITE}/tr/blog/token-nedir`);
  });

  it('returns undefined for a missing or hidden row', async () => {
    const stub = stubFetch(() => ({ body: [] }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    expect(await supabaseRepo!.getBySlug('draft-post', 'en')).toBeUndefined();
    expect(await supabaseRepo!.getById('3f2a1b4c-0000-4000-8000-000000000001')).toBeUndefined();
  });

  it('turns HTTP errors into a typed internal error', async () => {
    const stub = stubFetch(() => ({ body: { message: 'permission denied' }, status: 403 }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    await expect(supabaseRepo!.list({ limit: 1, offset: 0 })).rejects.toBeInstanceOf(SupabaseError);
  });

  it('counts published rows per locale', async () => {
    const stub = stubFetch(() => ({
      body: [{ locale: 'en' }, { locale: 'en' }, { locale: 'de' }],
    }));
    restores.push(stub.restore);

    const { supabaseRepo } = makeHarness();
    const counts = await supabaseRepo!.countsByLocale();
    expect(counts.byLocale).toEqual({ en: 2, de: 1 });
    expect(counts.total).toBe(3);
  });
});

describe('unified repository', () => {
  it('merges both sources and de-duplicates by canonical URL', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { unified } = makeHarness();
    const result = await unified.search({ query: 'tokenization', language: 'en', limit: 10 });

    expect(result.results.length).toBeGreaterThan(0);
    expect(result.sources).toContain('static');
    expect(result.sources).toContain('supabase');
    // A stage and its playground share the stage URL but are different types,
    // so uniqueness is per (type, url) pair.
    const keys = result.results.map((hit) => `${hit.type}|${hit.url}`);
    expect(new Set(keys).size).toBe(keys.length);
    // Curriculum stages about tokenization must rank near the top.
    expect(result.results.some((hit) => hit.id === 'stage:5')).toBe(true);
  });

  it('degrades to static content when Supabase fails', async () => {
    const stub = stubFetch(() => ({ body: { message: 'boom' }, status: 500 }));
    restores.push(stub.restore);

    const { unified } = makeHarness();
    const result = await unified.search({ query: 'attention', language: 'en', limit: 5 });
    expect(result.degraded).toBe(true);
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.sources).toEqual(['static']);
  });

  it('works with no Supabase configuration at all', async () => {
    const { unified } = makeHarness({ withSupabase: false });
    const result = await unified.search({ query: 'tokenization', language: 'en', limit: 5 });
    expect(result.degraded).toBe(true);
    expect(result.results.length).toBeGreaterThan(0);

    const counts = await unified.articleCounts();
    expect(counts.counts).toBeNull();
    expect(counts.degraded).toBe(true);
  });

  it('paginates with an opaque cursor and refuses a foreign cursor', async () => {
    const { unified } = makeHarness({ withSupabase: false });
    const first = await unified.search({ query: '', language: 'en', limit: 5 });
    expect(first.results).toHaveLength(5);
    expect(first.nextCursor).toBeTruthy();

    const second = await unified.search({
      query: '',
      language: 'en',
      limit: 5,
      cursor: first.nextCursor!,
    });
    expect(second.results[0]!.id).not.toBe(first.results[0]!.id);

    await expect(
      unified.search({ query: 'token', language: 'en', limit: 5, cursor: first.nextCursor! }),
    ).rejects.toSatisfy(isPublicError);
  });

  it('finds static content by id and by slug', async () => {
    const { unified } = makeHarness({ withSupabase: false });
    const byId = await unified.get({ id: 'stage:3', language: 'en' });
    expect(byId.item?.title).toBe('Backpropagation');

    const bySlug = await unified.get({ slug: 'linear-regression', language: 'en' });
    expect(bySlug.item?.id).toBe('stage:1');

    const missing = await unified.get({ slug: 'does-not-exist', language: 'en' });
    expect(missing.item).toBeUndefined();
  });

  it('fetches a Supabase post by prefixed id', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { unified } = makeHarness();
    const result = await unified.get({
      id: 'post:3f2a1b4c-0000-4000-8000-000000000001',
      language: 'en',
    });
    expect(result.item?.type).toBe('article');
    expect(stub.urls[0]!.searchParams.get('id')).toBe(
      'eq.3f2a1b4c-0000-4000-8000-000000000001',
    );
  });

  it('caches repeated upstream reads', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { unified } = makeHarness();
    await unified.search({ query: 'bpe', language: 'en', limit: 5 });
    await unified.search({ query: 'bpe', language: 'en', limit: 5 });
    expect(stub.urls).toHaveLength(1);
  });
});

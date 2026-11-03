import type {
  ContentSource,
  ContentType,
  Locale,
  MasterAIContent,
  SearchHit,
} from '../content/types';
import { dedupeContent, dedupeHits, sortHits } from '../content/deduplicate';
import { clampLimit, clampOffset, decodeCursor, encodeCursor, fingerprint } from '../security/validation';
import { invalid } from '../security/safe-errors';
import { SupabaseError, SupabaseContentRepository } from './supabase.repository';
import { StaticContentRepository } from './static.repository';
import { TtlCache } from '../utils/cache';
import { log } from '../utils/logger';

/**
 * The one content interface every MCP tool talks to.
 *
 * It composes the bundled static index with the Supabase Guides table, applies
 * the documented de-duplication rule, paginates deterministically, and degrades
 * honestly: if Supabase is down or unconfigured, static results are still
 * returned with `degraded: true` instead of failing the whole call.
 */

export interface UnifiedSearchInput {
  query: string;
  language: Locale;
  type?: ContentType;
  category?: string;
  limit: number;
  cursor?: string;
}

export interface UnifiedSearchResult {
  results: SearchHit[];
  total: number;
  nextCursor?: string;
  degraded: boolean;
  /** Which backends contributed to this page. */
  sources: ContentSource[];
}

export interface UnifiedGetInput {
  id?: string;
  slug?: string;
  language: Locale;
  type?: ContentType;
}

export interface UnifiedGetResult {
  item?: MasterAIContent;
  degraded: boolean;
}

/** Empty-query browsing order: curriculum first, then answers, posts, tools. */
const TYPE_ORDER: Record<ContentType, number> = {
  stage: 0,
  lesson: 1,
  article: 2,
  tool: 3,
  simulation: 4,
  quiz: 5,
};

export class UnifiedContentRepository {
  private readonly searchCache: TtlCache<SearchHit[]>;
  private readonly contentCache: TtlCache<MasterAIContent | null>;
  private readonly countsCache: TtlCache<Record<string, number> | null>;

  constructor(
    private readonly staticRepo: StaticContentRepository,
    private readonly supabaseRepo: SupabaseContentRepository | null,
    cacheTimes: { searchSeconds: number; contentSeconds: number },
  ) {
    this.searchCache = new TtlCache<SearchHit[]>(cacheTimes.searchSeconds * 1000, 128);
    this.contentCache = new TtlCache<MasterAIContent | null>(cacheTimes.contentSeconds * 1000, 128);
    this.countsCache = new TtlCache<Record<string, number> | null>(cacheTimes.contentSeconds * 1000, 4);
  }

  get supabaseEnabled(): boolean {
    return this.supabaseRepo !== null;
  }

  /**
   * Runs a Supabase call without ever throwing. A failure is logged with a safe
   * message and reported to the caller as `degraded`.
   */
  private async attempt<T>(
    label: string,
    run: (repository: SupabaseContentRepository) => Promise<T>,
  ): Promise<{ value?: T; degraded: boolean }> {
    if (!this.supabaseRepo) return { degraded: true };
    try {
      return { value: await run(this.supabaseRepo), degraded: false };
    } catch (error) {
      const kind = error instanceof SupabaseError ? error.kind : 'unknown';
      const message = error instanceof Error ? error.message : 'unknown error';
      log('warn', 'supabase_degraded', { label, kind, message });
      return { degraded: true };
    }
  }

  async search(input: UnifiedSearchInput): Promise<UnifiedSearchResult> {
    const limit = clampLimit(input.limit);
    const queryFingerprint = fingerprint(
      `${input.query}|${input.language}|${input.type ?? ''}|${input.category ?? ''}`,
    );

    let offset = 0;
    if (input.cursor) {
      const parsed = decodeCursor(input.cursor, queryFingerprint);
      if (!parsed) {
        throw invalid(
          'This cursor does not belong to this search, or it is malformed.',
          'Repeat the call without `cursor` to start from the first page.',
        );
      }
      offset = clampOffset(parsed.o);
    }

    const wantsStatic =
      !input.type ||
      input.type === 'stage' ||
      input.type === 'lesson' ||
      input.type === 'tool' ||
      input.type === 'simulation';
    const wantsArticles = !input.type || input.type === 'article';

    const staticHits = wantsStatic
      ? await this.staticRepo.search({
          query: input.query,
          locale: input.language,
          ...(input.type ? { type: input.type } : {}),
          ...(input.category ? { category: input.category } : {}),
        })
      : [];

    const supabaseResult =
      wantsArticles && this.supabaseRepo
        ? await this.attempt('search', (repository) =>
            this.searchCache.wrap(`${queryFingerprint}|${input.language}`, () =>
              repository.search({
                query: input.query,
                language: input.language,
                // Fetch a wider window than one page so de-duplication against
                // static content cannot leave the caller with a short page.
                limit: Math.min(limit * 3, 60),
                offset: 0,
              }),
            ),
          )
        : { degraded: !this.supabaseRepo };

    const deduped = dedupeHits([...staticHits, ...(supabaseResult.value ?? [])]);
    const merged = input.query
      ? sortHits(deduped)
      : deduped.sort(
          (a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title),
        );

    const page = merged.slice(offset, offset + limit);
    const more = offset + limit < merged.length;

    return {
      results: page,
      total: merged.length,
      ...(more ? { nextCursor: encodeCursor(offset + limit, queryFingerprint) } : {}),
      degraded: supabaseResult.degraded,
      sources: [...new Set(merged.map((hit) => hit.source))],
    };
  }

  /**
   * Published Guides counts per locale.
   *
   * `null` counts mean "unknown because Supabase is unavailable" — a language
   * tool must never report 0 articles when the truth is "we could not ask".
   */
  async articleCounts(): Promise<{
    counts: Record<string, number> | null;
    total: number | null;
    degraded: boolean;
  }> {
    const result = await this.attempt('countsByLocale', (repository) =>
      this.countsCache.wrap('counts', async () => {
        const counts = await repository.countsByLocale();
        return counts.byLocale;
      }),
    );

    if (result.degraded || !result.value) {
      return { counts: null, total: null, degraded: true };
    }

    const counts = result.value;
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    return { counts, total, degraded: false };
  }

  /**
   * Full content by id or slug.
   *
   * Priority: an explicit id first (it names its source), then a slug across both
   * backends. A Supabase outage never turns a static lesson into a 404, and a
   * draft that RLS hides is reported as "not found", not as an outage.
   */
  async get(input: UnifiedGetInput): Promise<UnifiedGetResult> {
    const items: MasterAIContent[] = [];
    let degraded = false;

    if (input.id) {
      const staticItem = await this.staticRepo.getById(input.id, input.language);
      if (staticItem) items.push(staticItem);

      if (input.id.startsWith('post:')) {
        const uuid = input.id.slice('post:'.length);
        const result = await this.attempt('getById', (repository) =>
          this.contentCache.wrap(`post:${uuid}`, async () =>
            (await repository.getById(uuid)) ?? null,
          ),
        );
        if (result.degraded) degraded = true;
        else if (result.value) items.push(result.value);
      }
    }

    if (items.length === 0 && input.slug) {
      const staticItem = await this.staticRepo.getBySlug(input.slug, input.language, input.type);
      if (staticItem) items.push(staticItem);

      if (!input.type || input.type === 'article') {
        const slug = input.slug;
        const result = await this.attempt('getBySlug', (repository) =>
          this.contentCache.wrap(`slug:${input.language}:${slug}`, async () =>
            (await repository.getBySlug(slug, input.language)) ?? null,
          ),
        );
        if (result.degraded) degraded = true;
        else if (result.value) items.push(result.value);
      }
    }

    const deduped = dedupeContent(items);
    return { ...(deduped[0] ? { item: deduped[0] } : {}), degraded };
  }
}

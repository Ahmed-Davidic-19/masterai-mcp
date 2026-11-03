import type { SupabaseConfig } from '../config/environment';
import type { ContentType, Locale, MasterAIContent, SearchHit } from '../content/types';
import { postUrl } from '../content/normalize';
import { scoreDocument, toDocument, toHit, type SearchDocument } from '../content/search';

/**
 * Read-only Supabase (PostgREST) adapter for the Guides table.
 *
 * SECURITY MODEL
 * --------------
 *  - The key is the **anon** key (or a dedicated read-only role), never
 *    service_role. `readConfig()` refuses a service_role JWT outright.
 *  - Row Level Security is the real gate: `posts` exposes only rows where
 *    `is_published = true AND published_at <= now()` (migration
 *    `20261021130000_blog_posts.sql`). The explicit filters below repeat that
 *    predicate as defence in depth, exactly like `src/lib/blog.ts` on the site.
 *  - There is no arbitrary SQL: every query is built through URLSearchParams
 *    against one allow-listed table and a fixed column list.
 *  - Every request has a timeout, so a slow database cannot exhaust a Worker.
 */

export interface SupabaseCounts {
  byLocale: Record<string, number>;
  total: number;
}

/** Internal error type: never surfaced to a client verbatim. */
export class SupabaseError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'http' | 'network' | 'parse',
  ) {
    super(message);
    this.name = 'SupabaseError';
  }
}

const LIST_COLUMNS =
  'id,locale,slug,translation_key,title,excerpt,category,tags,related_stage,related_tool,author_name,is_published,published_at,updated_at';

const FULL_COLUMNS = `${LIST_COLUMNS},content_md,faq`;

export type PostRow = {
  id: string;
  locale: string;
  slug: string;
  translation_key: string;
  title: string;
  excerpt: string;
  category: string;
  tags: string[];
  related_stage: number | null;
  related_tool: string | null;
  author_name: string;
  is_published: boolean;
  published_at: string | null;
  updated_at: string;
  content_md?: string;
  faq?: { q: string; a: string }[];
};

/**
 * PostgREST pattern sanitisation.
 *
 * `ilike` values end up inside an `or=(...)` expression, where `,` `(` `)` and
 * `"` are structural. Stripping them (plus `%`, PostgREST's SQL wildcard) means
 * a user string can never add a filter or close a group. This is whitelisting by
 * construction rather than escaping-by-hope.
 */
export function sanitiseSearchTerm(value: string): string {
  return value
    .replace(/[,()"'\\%*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export class SupabaseContentRepository {
  private readonly baseUrl: string;

  constructor(
    private readonly config: SupabaseConfig,
    private readonly siteUrl: string,
    private readonly timeoutMs: number,
  ) {
    this.baseUrl = `${config.url}/rest/v1/${config.table}`;
  }

  private headers(): HeadersInit {
    return {
      apikey: this.config.key,
      authorization: `Bearer ${this.config.key}`,
      accept: 'application/json',
      'accept-profile': this.config.schema,
      'x-application-name': 'masterainow-mcp',
    };
  }

  private async request(params: URLSearchParams): Promise<unknown> {
    const url = `${this.baseUrl}?${params.toString()}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: this.headers(),
        signal: controller.signal,
      });

      if (!response.ok) {
        // The body may contain Postgres detail: keep it for the log, never
        // forward it to the client.
        let detail = '';
        try {
          detail = (await response.text()).slice(0, 300);
        } catch {
          detail = '';
        }
        throw new SupabaseError(
          `Supabase responded ${response.status}${detail ? `: ${detail}` : ''}`,
          'http',
        );
      }

      return (await response.json()) as unknown;
    } catch (error) {
      if (error instanceof SupabaseError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new SupabaseError('Supabase request timed out', 'timeout');
      }
      throw new SupabaseError('Supabase request failed', 'network');
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Published-and-past-dated filter, mirroring the RLS policy. */
  private publishedParams(): URLSearchParams {
    const params = new URLSearchParams();
    params.set('is_published', 'eq.true');
    params.set('published_at', `lte.${new Date().toISOString()}`);
    return params;
  }

  private mapRow(row: PostRow): MasterAIContent {
    const locale = (asString(row.locale, 'en') as Locale) ?? 'en';
    const faq = Array.isArray(row.faq)
      ? row.faq.filter((item) => item && typeof item.q === 'string' && typeof item.a === 'string')
      : [];

    return {
      id: `post:${asString(row.id)}`,
      slug: asString(row.slug),
      title: asString(row.title),
      description: asString(row.excerpt),
      content: asString(row.content_md),
      type: 'article' satisfies ContentType,
      language: locale,
      category: asString(row.category, 'guides'),
      tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === 'string') : [],
      url: postUrl(this.siteUrl, locale, asString(row.slug)),
      source: 'supabase',
      ...(asString(row.updated_at) ? { updatedAt: asString(row.updated_at) } : {}),
      stageIds: typeof row.related_stage === 'number' ? [row.related_stage] : [],
      extra: {
        publishedAt: asString(row.published_at) || null,
        author: asString(row.author_name),
        translationKey: asString(row.translation_key),
        relatedTool: asString(row.related_tool) || null,
        faq,
      },
    };
  }

  private toDocuments(rows: PostRow[]): SearchDocument[] {
    return rows.map((row) => {
      const item = this.mapRow(row);
      return toDocument({
        id: item.id,
        type: item.type,
        language: item.language,
        title: item.title,
        description: item.description,
        ...(item.category ? { category: item.category } : {}),
        tags: item.tags ?? [],
        url: item.url,
        source: item.source,
        ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
        body: item.content,
      });
    });
  }

  /** Keyword search over title, excerpt and markdown body (never SELECT *). */
  async search(input: {
    query: string;
    language?: Locale;
    limit: number;
    offset: number;
  }): Promise<SearchHit[]> {
    const term = sanitiseSearchTerm(input.query);
    const params = this.publishedParams();
    params.set('select', LIST_COLUMNS);
    params.set('order', 'published_at.desc');
    params.set('limit', String(input.limit));
    params.set('offset', String(input.offset));
    if (input.language) params.set('locale', `eq.${input.language}`);
    if (term) {
      const pattern = `*${term}*`;
      params.set(
        'or',
        `(title.ilike.${pattern},excerpt.ilike.${pattern},content_md.ilike.${pattern})`,
      );
    }

    const data = await this.request(params);
    if (!Array.isArray(data)) throw new SupabaseError('Unexpected Supabase payload', 'parse');

    return this.toDocuments(data as PostRow[]).map((document) =>
      toHit(document, input.query, scoreDocument(document, input.query)),
    );
  }

  /** One page of published posts, without a text filter. */
  async list(input: {
    language?: Locale;
    limit: number;
    offset: number;
  }): Promise<MasterAIContent[]> {
    const params = this.publishedParams();
    params.set('select', LIST_COLUMNS);
    params.set('order', 'published_at.desc');
    params.set('limit', String(input.limit));
    params.set('offset', String(input.offset));
    if (input.language) params.set('locale', `eq.${input.language}`);

    const data = await this.request(params);
    if (!Array.isArray(data)) throw new SupabaseError('Unexpected Supabase payload', 'parse');
    return (data as PostRow[]).map((row) => this.mapRow(row));
  }

  async getById(id: string): Promise<MasterAIContent | undefined> {
    const params = this.publishedParams();
    params.set('select', FULL_COLUMNS);
    params.set('id', `eq.${id}`);
    params.set('limit', '1');

    const data = await this.request(params);
    if (!Array.isArray(data) || data.length === 0) return undefined;
    return this.mapRow(data[0] as PostRow);
  }

  async getBySlug(slug: string, language?: Locale): Promise<MasterAIContent | undefined> {
    const params = this.publishedParams();
    params.set('select', FULL_COLUMNS);
    params.set('slug', `eq.${slug}`);
    if (language) params.set('locale', `eq.${language}`);
    params.set('order', 'published_at.desc');
    params.set('limit', '1');

    const data = await this.request(params);
    if (!Array.isArray(data) || data.length === 0) return undefined;
    return this.mapRow(data[0] as PostRow);
  }

  /** Published-post counts per locale, for `list_supported_languages`. */
  async countsByLocale(): Promise<SupabaseCounts> {
    const params = this.publishedParams();
    params.set('select', 'locale');

    const data = await this.request(params);
    if (!Array.isArray(data)) throw new SupabaseError('Unexpected Supabase payload', 'parse');

    const byLocale: Record<string, number> = {};
    for (const row of data as { locale?: unknown }[]) {
      const locale = asString(row.locale, 'en');
      byLocale[locale] = (byLocale[locale] ?? 0) + 1;
    }
    return { byLocale, total: data.length };
  }
}

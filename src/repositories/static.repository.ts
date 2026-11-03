import type { ContentType, Locale, MasterAIContent, SearchHit } from '../content/types';
import { contentIndex, findStaticById, findStaticBySlug, staticContentFor } from '../content/static-index';
import { scoreDocument, staticCorpus, toHit } from '../content/search';

/**
 * Bundled-content adapter.
 *
 * Synchronous underneath, async on the surface: the unified repository awaits
 * both adapters, and keeping one shape means a future remote static source (R2,
 * KV) needs no tool changes.
 */
export class StaticContentRepository {
  constructor(private readonly siteUrl: string) {}

  /** Every stage, simulation, answer and tool page available in a locale. */
  async all(locale: Locale): Promise<MasterAIContent[]> {
    return staticContentFor(locale, this.siteUrl);
  }

  async getById(id: string, locale: Locale): Promise<MasterAIContent | undefined> {
    return findStaticById(id, locale, this.siteUrl);
  }

  async getBySlug(
    slug: string,
    locale: Locale,
    type?: ContentType,
  ): Promise<MasterAIContent | undefined> {
    return findStaticBySlug(slug, locale, this.siteUrl, type);
  }

  /**
   * Scored search over the bundled corpus.
   *
   * Filtering happens before scoring, so `type` and `category` are cheap and a
   * query can never see an item the caller did not ask for.
   */
  async search(input: {
    query: string;
    locale: Locale;
    type?: ContentType;
    category?: string;
  }): Promise<SearchHit[]> {
    const corpus = staticCorpus(input.locale, this.siteUrl);
    const category = input.category?.trim().toLowerCase();

    const filtered = corpus.filter((document) => {
      if (input.type && document.type !== input.type) return false;
      if (category) {
        const haystack = `${document.category ?? ''} ${document.tagHaystack}`.toLowerCase();
        if (!haystack.includes(category)) return false;
      }
      return true;
    });

    // An empty query is browse mode: return the filtered catalogue untouched so a
    // client can enumerate the curriculum without inventing a keyword.
    if (!input.query.trim()) {
      return filtered.map((document) => toHit(document, '', 0));
    }

    return filtered
      .map((document) => ({ document, score: scoreDocument(document, input.query) }))
      .filter((entry) => entry.score > 0)
      .map(({ document, score }) => toHit(document, input.query, score));
  }

  /** Stage records for `list_learning_stages`. */
  stages(): typeof contentIndex.stages {
    return contentIndex.stages;
  }

  questions(): typeof contentIndex.questions {
    return contentIndex.questions;
  }

  tools(): typeof contentIndex.tools {
    return contentIndex.tools;
  }

  modules(): typeof contentIndex.modules {
    return contentIndex.modules;
  }

  locales(): typeof contentIndex.locales {
    return contentIndex.locales;
  }

  meta(): typeof contentIndex.source & { generatedAt: string } {
    return { ...contentIndex.source, generatedAt: contentIndex.generatedAt };
  }
}

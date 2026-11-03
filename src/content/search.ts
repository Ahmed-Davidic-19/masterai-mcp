import type {
  ContentSource,
  ContentType,
  Locale,
  MasterAIContent,
  SearchHit,
} from './types';
import { excerpt } from './normalize';
import { contentIndex, staticContentFor } from './static-index';

/**
 * Keyword search over the static corpus.
 *
 * Deliberately deterministic and dependency-free: no embeddings, no paid model
 * call, nothing that can fail at request time. `scoreDocument` is the seam — a
 * semantic scorer can replace it later without touching a single tool.
 */

export interface SearchDocument {
  id: string;
  type: ContentType;
  language: Locale;
  title: string;
  description: string;
  category?: string;
  tags: string[];
  url: string;
  source: ContentSource;
  updatedAt?: string;
  /** Lower-cased, accent-stripped text used for matching. */
  haystack: string;
  titleHaystack: string;
  tagHaystack: string;
  /** Plain body, kept so an excerpt can be cut without re-reading the index. */
  body: string;
}

/**
 * Query normalisation — the same rules as the website's `normalizeQuery()` in
 * `src/lib/questions-core.ts`: lower-case, strip diacritics and punctuation,
 * collapse whitespace. Arabic and Hindi text passes through unchanged.
 */
export function normalise(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toDocument(input: {
  id: string;
  type: ContentType;
  language: Locale;
  title: string;
  description: string;
  category?: string;
  tags: string[];
  url: string;
  source: ContentSource;
  updatedAt?: string;
  body: string;
}): SearchDocument {
  const tagHaystack = input.tags.join(' ');
  return {
    ...input,
    haystack: normalise(
      `${input.title} ${input.description} ${input.category ?? ''} ${tagHaystack} ${input.body}`,
    ),
    titleHaystack: normalise(input.title),
    tagHaystack: normalise(tagHaystack),
  };
}

const WEIGHTS = { title: 8, tags: 5, description: 3, body: 1 } as const;

/**
 * Deterministic scoring.
 *
 * A document scores when at least one query term appears; each term contributes
 * its best field weight once, and an exact title match adds a large bonus.
 * Matching *every* term is rewarded but is not required, so a three-word query
 * still returns the two-word match instead of an empty page.
 */
export function scoreDocument(document: SearchDocument, query: string): number {
  const normalised = normalise(query);
  if (!normalised) return 0;
  const terms = [...new Set(normalised.split(' ').filter(Boolean))];
  if (terms.length === 0) return 0;

  const description = normalise(document.description);
  let score = 0;
  let matched = 0;

  for (const term of terms) {
    let termScore = 0;
    if (document.titleHaystack.includes(term)) termScore += WEIGHTS.title;
    if (document.tagHaystack.includes(term)) termScore += WEIGHTS.tags;
    if (description.includes(term)) termScore += WEIGHTS.description;
    if (termScore === 0 && document.haystack.includes(term)) termScore += WEIGHTS.body;
    if (termScore > 0) {
      matched += 1;
      score += termScore;
    }
  }

  if (matched === 0) return 0;
  score *= matched / terms.length;
  if (document.titleHaystack === normalised) score += 25;
  else if (document.titleHaystack.includes(normalised)) score += 12;

  return score;
}

export function toHit(document: SearchDocument, query: string, score: number): SearchHit {
  return {
    id: document.id,
    title: document.title,
    description: document.description,
    excerpt: excerpt(document.body, query),
    type: document.type,
    language: document.language,
    ...(document.category ? { category: document.category } : {}),
    ...(document.tags.length > 0 ? { tags: document.tags.slice(0, 8) } : {}),
    url: document.url,
    source: document.source,
    ...(document.updatedAt ? { updatedAt: document.updatedAt } : {}),
    score: Math.round(score * 100) / 100,
  };
}

/** Locale-aware static corpus. Built once per locale per Worker isolate. */
const corpusCache = new Map<string, SearchDocument[]>();

export function staticCorpus(locale: Locale, baseUrl: string): SearchDocument[] {
  const key = `${baseUrl}|${locale}`;
  const cached = corpusCache.get(key);
  if (cached) return cached;

  const documents = staticContentFor(locale, baseUrl).map((item: MasterAIContent) =>
    toDocument({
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
    }),
  );

  corpusCache.set(key, documents);
  return documents;
}

/** Number of static documents available per locale (used by list_supported_languages). */
export function staticCorpusSize(locale: Locale, baseUrl: string): number {
  return staticCorpus(locale, baseUrl).length;
}

export const STATIC_INDEX_META = {
  generatedAt: contentIndex.generatedAt,
  source: contentIndex.source,
  locales: contentIndex.locales,
  stages: contentIndex.stages.length,
  questions: contentIndex.questions.length,
  tools: contentIndex.tools.length,
} as const;

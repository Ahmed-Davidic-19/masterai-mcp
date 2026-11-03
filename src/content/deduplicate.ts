import type { ContentSource, MasterAIContent, SearchHit } from './types';

/**
 * Duplicate suppression across the two content sources.
 *
 * THE RULE (documented in docs/CONTENT_INTEGRATION.md):
 *
 *   1. Items are the same content when they share a canonical URL, or when they
 *      share an id (`post:<uuid>`, `stage:7`, …).
 *   2. The winner is the highest search score; ties are broken by source
 *      priority **static before supabase**, then alphabetically by id.
 *
 * Why static wins a tie: the bundled index is what the website renders at build
 * time, so it is the canonical copy of a lesson. Supabase currently only holds
 * the Guides (`posts`) table, which has no static counterpart — so in practice
 * this rule never discards a real article; it exists so a future static mirror
 * of the blog cannot produce two links to the same page.
 */

const SOURCE_PRIORITY: Record<ContentSource, number> = { static: 0, supabase: 1 };

export function sourcePriority(source: ContentSource): number {
  return SOURCE_PRIORITY[source] ?? 9;
}

function better<T extends { id: string; source: ContentSource; score?: number }>(a: T, b: T): T {
  const scoreA = a.score ?? 0;
  const scoreB = b.score ?? 0;
  if (scoreA !== scoreB) return scoreA > scoreB ? a : b;

  const priorityA = sourcePriority(a.source);
  const priorityB = sourcePriority(b.source);
  if (priorityA !== priorityB) return priorityA < priorityB ? a : b;

  return a.id <= b.id ? a : b;
}

/** Deduplicate search results by canonical URL, then by id. */
export function dedupeHits(hits: readonly SearchHit[]): SearchHit[] {
  const byUrl = new Map<string, SearchHit>();

  for (const hit of hits) {
    const key = `${hit.type}|${hit.url.toLowerCase()}`;
    const existing = byUrl.get(key);
    byUrl.set(key, existing ? better(existing, hit) : hit);
  }

  const byId = new Map<string, SearchHit>();
  for (const hit of byUrl.values()) {
    const existing = byId.get(hit.id);
    byId.set(hit.id, existing ? better(existing, hit) : hit);
  }

  return [...byId.values()];
}

/** Deduplicate full content items (no scores involved). */
export function dedupeContent(items: readonly MasterAIContent[]): MasterAIContent[] {
  const seenUrls = new Map<string, MasterAIContent>();
  for (const item of items) {
    const key = `${item.type}|${item.url.toLowerCase()}`;
    const existing = seenUrls.get(key);
    seenUrls.set(key, existing ? better(existing, item) : item);
  }

  const seenIds = new Map<string, MasterAIContent>();
  for (const item of seenUrls.values()) {
    const existing = seenIds.get(item.id);
    seenIds.set(item.id, existing ? better(existing, item) : item);
  }

  return [...seenIds.values()];
}

/** Stable ordering for search output: score desc, then static first, then id. */
export function sortHits(hits: readonly SearchHit[]): SearchHit[] {
  return [...hits].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const priority = sourcePriority(a.source) - sourcePriority(b.source);
    if (priority !== 0) return priority;
    return a.id.localeCompare(b.id);
  });
}

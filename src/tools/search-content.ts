import { z } from 'zod';
import {
  CONTENT_TYPE_DESCRIPTION,
  LANGUAGE_DESCRIPTION,
  LANGUAGE_TAG_MAX,
  LIMITS,
  normaliseQuery,
  resolveLocale,
  TOOL_CONTENT_TYPES,
} from '../security/validation';
import type { ContentType } from '../content/types';
import {
  capText,
  degradedNote,
  emptyHint,
  linkLine,
  shortDate,
  toolResponse,
  typeLabel,
  type ToolDeps,
  type ToolResponse,
} from './shared';

/**
 * TOOL 1 - search_content
 *
 * Searches both real content sources through the unified repository: the bundled
 * curriculum (stages, answer-hub lessons, free tools, simulations) and the
 * published Guides rows in Supabase. Nothing here is example data.
 */

export const searchContentInput = z.object({
  query: z
    .string()
    .max(LIMITS.query)
    .optional()
    .describe(
      'Keywords, e.g. "bpe tokenization", "self-attention", "kv cache", "rlhf" (max 200 characters). Omit or pass an empty string to browse the catalogue in curriculum-first order.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
  type: z
    .enum(TOOL_CONTENT_TYPES as unknown as [string, ...string[]])
    .optional()
    .describe(`Restrict results to one content type: ${CONTENT_TYPE_DESCRIPTION}.`),
  category: z
    .string()
    .max(64)
    .optional()
    .describe(
      'Optional category filter, e.g. "llms", "machine-learning", "LLM Internals", "free-tools". Must match a category the content actually uses.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(LIMITS.maxPage)
    .optional()
    .describe('Page size, 1-25. Defaults to 8.'),
  cursor: z
    .string()
    .max(LIMITS.cursor)
    .optional()
    .describe(
      'Opaque cursor from a previous search_content response. Reuse it only with the same query, language, type and category.',
    ),
});

export type SearchContentInput = z.infer<typeof searchContentInput>;

export async function runSearchContent(
  deps: ToolDeps,
  input: SearchContentInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const query = normaliseQuery(input.query);

  const result = await deps.unified.search({
    query,
    language: locale,
    ...(input.type ? { type: input.type as ContentType } : {}),
    ...(input.category ? { category: input.category } : {}),
    limit: input.limit ?? 8,
    ...(input.cursor ? { cursor: input.cursor } : {}),
  });

  const note = degradedNote(result.degraded, result.sources);
  const lines = result.results.map((hit) => {
    const meta = [
      typeLabel[hit.type],
      hit.category ? `category: ${hit.category}` : '',
      `source: ${hit.source}`,
      shortDate(hit.updatedAt) ? `updated ${shortDate(hit.updatedAt)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const excerpt = capText(hit.excerpt, 400).text;
    return `${linkLine(hit.title, hit.url, meta)}\n  ${excerpt}`;
  });

  const header = query
    ? `Found ${result.total} result${result.total === 1 ? '' : 's'} for "${query}" in ${locale} (showing ${result.results.length}).`
    : `Browsing public MasterAI Now content in ${locale} (${result.total} items, showing ${result.results.length}).`;

  const markdown = [
    header,
    fallback ? `\n_Note: "${input.language}" is not a supported locale, so English was used._` : '',
    lines.length > 0 ? `\n${lines.join('\n')}` : `\n${emptyHint('content')}`,
    note ? `\n_${note}_` : '',
    result.nextCursor
      ? `\nMore results available — call \`search_content\` again with cursor \`${result.nextCursor}\`.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return toolResponse(
    {
      query,
      language: locale,
      languageFallback: fallback,
      type: input.type ?? null,
      category: input.category ?? null,
      count: result.results.length,
      total: result.total,
      nextCursor: result.nextCursor ?? null,
      degraded: result.degraded,
      note: note ?? null,
      results: result.results,
    },
    markdown,
  );
}

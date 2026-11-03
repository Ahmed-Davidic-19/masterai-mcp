import { z } from 'zod';
import {
  CONTENT_TYPE_DESCRIPTION,
  LANGUAGE_DESCRIPTION,
  LANGUAGE_TAG_MAX,
  LIMITS,
  isValidIdentifier,
  resolveLocale,
  TOOL_CONTENT_TYPES,
} from '../security/validation';
import { invalid, notFound } from '../security/safe-errors';
import type { ContentType } from '../content/types';
import {
  capText,
  degradedNote,
  shortDate,
  toolResponse,
  typeLabel,
  type ToolDeps,
  type ToolResponse,
} from './shared';

/**
 * TOOL 2 - get_content
 *
 * One complete public item by stable id or by slug. Ids come from
 * `search_content` (stage:7, question:what-is-top-p-sampling, post:<uuid>).
 * Private metadata is never returned: the Supabase adapter only ever selects the
 * public columns, and RLS hides drafts before this code runs.
 */

export const getContentInput = z.object({
  id: z
    .string()
    .max(LIMITS.identifier)
    .optional()
    .describe(
      'Stable id returned by search_content, e.g. "stage:2", "question:training-vs-inference" or "post:<uuid>". Provide this or `slug` (not neither).',
    ),
  slug: z
    .string()
    .max(LIMITS.identifier)
    .optional()
    .describe(
      'URL slug, e.g. "linear-regression" (stage), "what-is-a-loss-function" (lesson) or "token-counter" (tool). Ignored when `id` is set.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
  type: z
    .enum(TOOL_CONTENT_TYPES as unknown as [string, ...string[]])
    .optional()
    .describe(
      `Narrows a slug lookup when two content types share a slug: ${CONTENT_TYPE_DESCRIPTION}.`,
    ),
});

export type GetContentInput = z.infer<typeof getContentInput>;

export async function runGetContent(deps: ToolDeps, input: GetContentInput): Promise<ToolResponse> {
  if (!input.id && !input.slug) {
    throw invalid(
      'Provide either `id` or `slug`.',
      'Call search_content first to obtain a stable id, or pass a slug from a masterainow.com URL.',
    );
  }

  const identifier = (input.id ?? input.slug ?? '').trim();
  if (!isValidIdentifier(identifier)) {
    throw invalid(
      'That identifier contains characters an id or slug cannot contain.',
      'Ids look like stage:3; slugs look like linear-regression.',
    );
  }

  const { locale, fallback } = resolveLocale(input.language);
  const looked = await deps.unified.get({
    ...(input.id ? { id: identifier } : { slug: identifier }),
    language: locale,
    ...(input.type ? { type: input.type as ContentType } : {}),
  });

  const item = looked.item;
  if (!item) {
    throw notFound(
      input.id ? 'No public content matches that id.' : 'No public content matches that slug.',
      looked.degraded
        ? 'The Guides source was unreachable, so a guide may exist but could not be checked. Retry shortly.'
        : 'Check the slug, or call search_content to find the right id. Draft and scheduled guides are never exposed.',
    );
  }

  const body = capText(item.content);
  const note = degradedNote(looked.degraded, [item.source]);
  const meta = [
    typeLabel[item.type],
    'language: ' + item.language,
    item.category ? 'category: ' + item.category : '',
    'source: ' + item.source,
    shortDate(item.updatedAt) ? 'updated ' + shortDate(item.updatedAt) : '',
  ]
    .filter(Boolean)
    .join(' \u00b7 ');

  const markdown = [
    '# ' + item.title,
    meta,
    '',
    item.description,
    '',
    body.text,
    '',
    'Canonical URL: ' + item.url,
    item.tags && item.tags.length > 0 ? 'Tags: ' + item.tags.join(', ') : '',
    item.stageIds && item.stageIds.length > 0
      ? 'Curriculum stages: ' + item.stageIds.join(', ')
      : '',
    fallback ? 'Note: that language is not supported, so English was used.' : '',
    note ? note : '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return toolResponse(
    {
      id: item.id,
      slug: item.slug,
      title: item.title,
      description: item.description,
      content: body.text,
      truncated: body.truncated,
      type: item.type,
      language: item.language,
      category: item.category ?? null,
      tags: item.tags ?? [],
      url: item.url,
      source: item.source,
      updatedAt: item.updatedAt ?? null,
      stageIds: item.stageIds ?? [],
      extra: item.extra ?? {},
      degraded: looked.degraded,
      note: note ?? null,
    },
    markdown,
  );
}

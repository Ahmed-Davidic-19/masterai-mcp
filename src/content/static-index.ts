import type { ContentIndex, ContentType, Locale, MasterAIContent } from './types';
import indexJson from '../index/generated/content-index.json';
import {
  questionToContent,
  simulationToContent,
  stageToContent,
  toolToContent,
} from './normalize';

/**
 * The frozen static content index, plus the lookups built on top of it.
 *
 * Everything here is pure and synchronous: the index is bundled at deploy time,
 * so `tools/list` and any static-only tool call never touch the network.
 */

export const contentIndex = indexJson as unknown as ContentIndex;

/** Every static document in a given locale, in a deterministic order. */
export function staticContentFor(locale: Locale, baseUrl: string): MasterAIContent[] {
  const items: MasterAIContent[] = [];

  for (const stage of contentIndex.stages) {
    items.push(stageToContent(contentIndex, stage, locale, baseUrl));
    items.push(simulationToContent(contentIndex, stage, stage.playground, locale, baseUrl));
  }
  for (const question of contentIndex.questions) {
    items.push(questionToContent(question, baseUrl));
  }
  for (const tool of contentIndex.tools) {
    items.push(toolToContent(tool, baseUrl));
  }

  return items;
}

export function splitId(id: string): [string | undefined, string | undefined] {
  const at = id.indexOf(':');
  if (at <= 0) return [undefined, undefined];
  return [id.slice(0, at), id.slice(at + 1)];
}

/** One item by stable id. `id` is the only key unique across sources and types. */
export function findStaticById(
  id: string,
  locale: Locale,
  baseUrl: string,
): MasterAIContent | undefined {
  const [kind, key] = splitId(id);
  if (!kind || !key) return undefined;

  switch (kind) {
    case 'stage': {
      const stage = contentIndex.stages.find((candidate) => String(candidate.id) === key);
      return stage ? stageToContent(contentIndex, stage, locale, baseUrl) : undefined;
    }
    case 'question': {
      const question = contentIndex.questions.find((candidate) => candidate.slug === key);
      return question ? questionToContent(question, baseUrl) : undefined;
    }
    case 'tool': {
      const tool = contentIndex.tools.find((candidate) => candidate.slug === key);
      return tool ? toolToContent(tool, baseUrl) : undefined;
    }
    case 'simulation': {
      const stage = contentIndex.stages.find((candidate) => candidate.playground.key === key);
      return stage
        ? simulationToContent(contentIndex, stage, stage.playground, locale, baseUrl)
        : undefined;
    }
    default:
      return undefined;
  }
}

/** Slug lookup. Slugs are only unique per type, so callers may narrow with `type`. */
export function findStaticBySlug(
  slug: string,
  locale: Locale,
  baseUrl: string,
  type?: ContentType,
): MasterAIContent | undefined {
  const wanted = slug.trim().toLowerCase();

  if (!type || type === 'stage') {
    const stage = contentIndex.stages.find(
      (candidate) => candidate.slug === wanted || String(candidate.id) === wanted,
    );
    if (stage) return stageToContent(contentIndex, stage, locale, baseUrl);
  }
  if (!type || type === 'lesson') {
    const question = contentIndex.questions.find((candidate) => candidate.slug === wanted);
    if (question) return questionToContent(question, baseUrl);
  }
  if (!type || type === 'tool') {
    const tool = contentIndex.tools.find((candidate) => candidate.slug === wanted);
    if (tool) return toolToContent(tool, baseUrl);
  }
  if (!type || type === 'simulation') {
    const stage = contentIndex.stages.find((candidate) => candidate.playground.key === wanted);
    if (stage) {
      return simulationToContent(contentIndex, stage, stage.playground, locale, baseUrl);
    }
  }
  return undefined;
}

export const indexedLocales = (): Locale[] => contentIndex.locales.map((locale) => locale.code);

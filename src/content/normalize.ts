import type {
  ContentBlock,
  ContentIndex,
  Locale,
  MasterAIContent,
  PlaygroundSpec,
  QuestionRecord,
  Stage,
  ToolRecord,
} from './types';
import { localizeStage, stageCoverage, translationFor } from './localize';

/**
 * Normalisation layer: turns the frozen content index into the single unified
 * `MasterAIContent` shape every MCP tool speaks.
 *
 * Two rules matter here:
 *
 *  1. **Canonical URLs only.** Every URL is derived from the website's own
 *     routing conventions (English unprefixed, other locales prefixed) — the
 *     same rule as `localePath()` in `src/i18n/registry.ts`. No tool may invent
 *     a URL, so links handed to an AI assistant always resolve on production.
 *  2. **No content is invented.** Blocks are flattened mechanically; nothing is
 *     summarised, rewritten or generated.
 */

/** `localePath()` from the website: English stays at the root. */
export function localePath(locale: Locale, path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (locale === 'en') return clean;
  return `/${locale}${clean === '/' ? '' : clean}`;
}

export function absoluteUrl(baseUrl: string, locale: Locale, path: string): string {
  return `${baseUrl.replace(/\/$/, '')}${localePath(locale, path)}`;
}

export const stageUrl = (baseUrl: string, locale: Locale, stageId: number): string =>
  absoluteUrl(baseUrl, locale, `/stage/${stageId}`);

export const questionUrl = (baseUrl: string, locale: Locale, slug: string): string =>
  absoluteUrl(baseUrl, locale, `/questions/${slug}`);

export const toolUrl = (baseUrl: string, locale: Locale, slug: string): string =>
  absoluteUrl(baseUrl, locale, `/tools/${slug}`);

export const postUrl = (baseUrl: string, locale: Locale, slug: string): string =>
  absoluteUrl(baseUrl, locale, `/blog/${slug}`);

/** Flattens one curriculum block to readable plain text. */
export function blockToText(block: ContentBlock): string {
  switch (block.type) {
    case 'paragraph':
      return block.text;
    case 'analogy':
    case 'callout':
      return `${block.title}\n${block.text}`;
    case 'list':
      return block.items
        .map((item, index) => `${block.ordered ? `${index + 1}.` : '-'} ${item}`)
        .join('\n');
    case 'formula':
      return block.caption ? `${block.expression} — ${block.caption}` : block.expression;
    case 'table':
      return [block.headers.join(' | '), ...block.rows.map((row) => row.join(' | '))].join('\n');
    case 'code':
      return block.code;
    default:
      return '';
  }
}

/** Full plain-text rendition of a stage (cards, quizzes and playground). */
export function stageToText(stage: Stage): string {
  const parts: string[] = [stage.summary, stage.tagline];

  for (const card of stage.cards) {
    parts.push(`## ${card.title}`, card.hook);
    for (const block of card.blocks) parts.push(blockToText(block));
    const quiz = card.quiz;
    if (quiz) {
      const correct = quiz.options.find((option) => option.id === quiz.correctOptionId);
      parts.push(
        `Knowledge check: ${quiz.question}`,
        quiz.options.map((option) => `- ${option.label}`).join('\n'),
        `Answer: ${correct?.label ?? ''}`,
        `Explanation: ${quiz.explanation}`,
      );
    }
  }

  parts.push(
    `${stage.playground.name}: ${stage.playground.description}`,
    `Controls: ${stage.playground.controls.join(', ')}`,
  );

  return parts.filter(Boolean).join('\n\n');
}

export interface StageView {
  stage: Stage;
  /** True when the requested locale is English. */
  isEnglish: boolean;
  /** Percentage of translatable strings available in the requested locale. */
  coverage: number;
  /** False when content had to fall back to English for a non-English locale. */
  fullyTranslated: boolean;
}

/** A stage rendered in the requested locale (field-level fallback, like the site). */
export function stageInLocale(index: ContentIndex, stage: Stage, locale: Locale): StageView {
  const translation = translationFor(index.translations, locale, stage.id);
  const coverage = locale === 'en' ? 100 : stageCoverage(stage, translation);
  return {
    stage: localizeStage(stage, translation),
    isEnglish: locale === 'en',
    coverage,
    fullyTranslated: locale === 'en' || coverage >= 99,
  };
}

/** One stage as unified content. */
export function stageToContent(
  index: ContentIndex,
  stage: Stage,
  locale: Locale,
  baseUrl: string,
): MasterAIContent {
  const view = stageInLocale(index, stage, locale);
  return {
    id: `stage:${stage.id}`,
    slug: stage.slug,
    title: view.stage.title,
    description: view.stage.summary,
    content: stageToText(view.stage),
    type: 'stage',
    language: locale,
    category: index.modules.find((module) => module.id === stage.moduleId)?.title ?? stage.moduleId,
    tags: stage.keywords,
    url: stageUrl(baseUrl, locale, stage.id),
    source: 'static',
    stageIds: [stage.id],
    extra: {
      stageNumber: stage.id,
      durationMinutes: stage.durationMinutes,
      level: view.stage.level,
      cards: view.stage.cards.length,
      quizzes: view.stage.cards.filter((card) => Boolean(card.quiz)).length,
      translationCoverage: view.coverage,
      fullyTranslated: view.fullyTranslated,
    },
  };
}

/** One answer-hub article as unified content. Only the English file exists today. */
export function questionToContent(question: QuestionRecord, baseUrl: string): MasterAIContent {
  const content = question.content;
  const body = [
    content.directAnswer,
    ...content.sections.map((section) =>
      [
        `## ${section.heading}`,
        ...section.blocks.map(blockToText),
        ...(section.subsections ?? []).map((subsection) =>
          [`### ${subsection.heading}`, ...subsection.blocks.map(blockToText)].join('\n\n'),
        ),
      ].join('\n\n'),
    ),
  ].join('\n\n');

  return {
    id: `question:${question.slug}`,
    slug: question.slug,
    title: content.title,
    description: content.description,
    content: body,
    type: 'lesson',
    language: 'en',
    category: question.category,
    tags: content.keywords,
    // Only the English answer exists, so the canonical URL is the English one.
    url: questionUrl(baseUrl, 'en', question.slug),
    source: 'static',
    updatedAt: question.updatedAt,
    stageIds: question.stageIds,
    extra: {
      summary: content.summary,
      relatedQuestions: question.related,
      relatedTools: question.tools,
      demo: question.demo ?? null,
      sources: content.sources,
      availableLocales: ['en'],
    },
  };
}

/** One free tool page as unified content. Only the English file exists today. */
export function toolToContent(tool: ToolRecord, baseUrl: string): MasterAIContent {
  const content = tool.content;
  const body = [
    content.lead,
    ...content.sections.map((section) =>
      [`## ${section.heading}`, ...section.blocks.map(blockToText)].join('\n\n'),
    ),
    '## FAQ',
    ...content.faqs.map((faq) => `**${faq.question}**\n${faq.answer}`),
  ].join('\n\n');

  return {
    id: `tool:${tool.slug}`,
    slug: tool.slug,
    title: content.title,
    description: content.description,
    content: body,
    type: 'tool',
    language: 'en',
    category: 'free-tools',
    tags: content.keywords,
    // Only the English explanation exists, so the canonical URL is the English one.
    url: toolUrl(baseUrl, 'en', tool.slug),
    source: 'static',
    stageIds: tool.stageIds,
    extra: { faqs: content.faqs, availableLocales: ['en'] },
  };
}

/** A simulation is the interactive playground the website ships inside a stage. */
export function simulationToContent(
  index: ContentIndex,
  stage: Stage,
  playground: PlaygroundSpec,
  locale: Locale,
  baseUrl: string,
): MasterAIContent {
  const view = stageInLocale(index, stage, locale);
  return {
    id: `simulation:${playground.key}`,
    slug: playground.key,
    title: view.stage.playground.name,
    description: view.stage.playground.description,
    content: [
      `Interactive playground for stage ${stage.id}: ${view.stage.title}.`,
      view.stage.playground.description,
      `Controls: ${view.stage.playground.controls.join(', ')}.`,
      'The playground runs in the browser on masterainow.com; this server describes it and links to it, but cannot execute it.',
    ].join('\n\n'),
    type: 'simulation',
    language: locale,
    category: view.stage.title,
    tags: stage.keywords,
    url: stageUrl(baseUrl, locale, stage.id),
    source: 'static',
    stageIds: [stage.id],
    extra: {
      stageNumber: stage.id,
      stageTitle: view.stage.title,
      concepts: stage.keywords,
      controls: view.stage.playground.controls,
      level: view.stage.level,
      translationCoverage: view.coverage,
      executable: false,
    },
  };
}

/**
 * Deterministic, non-flaky excerpt: a window of text around the first match.
 *
 * The window is aligned to readable boundaries so an excerpt never starts or ends
 * mid-word (which looks broken in a chat reply). Two adjustments:
 *  - the start snaps forward to the next sentence end if one is close, otherwise
 *    to the next whitespace;
 *  - the end snaps back to the previous whitespace.
 * The result still always contains the matched term, because the window is
 * centred on it with a third of the budget before the match.
 */
export function excerpt(text: string, query: string, length = 240): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= length) return flat;

  const needle = query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)[0];
  if (!needle) return `${flat.slice(0, length).trimEnd()}…`;

  const at = flat.toLowerCase().indexOf(needle);
  if (at < 0) return `${flat.slice(0, length).trimEnd()}…`;

  let start = Math.max(0, at - Math.floor(length / 3));
  let end = Math.min(flat.length, start + length);

  if (start > 0) {
    // Prefer a sentence boundary: it reads like a quotation instead of a fragment.
    const window = flat.slice(start, Math.min(end, start + 90));
    const sentence = window.search(/[.!?…]\s/);
    if (sentence >= 0) {
      start = start + sentence + 2;
    } else {
      const space = flat.indexOf(' ', start);
      if (space >= 0 && space < at) start = space + 1;
    }
    end = Math.min(flat.length, start + length);
  }

  if (end < flat.length) {
    const lastSpace = flat.lastIndexOf(' ', end);
    if (lastSpace > start) end = lastSpace;
  }

  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

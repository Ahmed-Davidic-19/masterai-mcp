import { z } from 'zod';
import { LANGUAGE_DESCRIPTION, LANGUAGE_TAG_MAX, resolveLocale } from '../security/validation';
import { questionUrl, stageInLocale, stageUrl, toolUrl } from '../content/normalize';
import { contentIndex } from '../content/static-index';
import type { Stage } from '../content/types';
import { emptyHint, toolResponse, typeLabel, type ToolDeps, type ToolResponse } from './shared';

/**
 * TOOL 4 - get_learning_path
 *
 * Builds an ordered path from real curriculum resources.
 *
 * HONESTY RULES
 *  - Only stages that exist are returned, ordered by their authored id, so every
 *    URL resolves and no lesson is invented.
 *  - `officialOrder` is true only when the returned stages form a contiguous run
 *    of the published curriculum; a level/topic filter marks the path as a
 *    *recommendation*, never as an official course sequence.
 *  - `estimatedDurationMinutes` is the sum of the authored `durationMinutes`
 *    values - not a guess. Support material is listed separately so it cannot be
 *    mistaken for part of the timed track.
 */

export const learningPathInput = z.object({
  level: z
    .enum(['beginner', 'intermediate', 'advanced'])
    .describe('Difficulty band to build the path from. Required. Use beginner for new learners.'),
  topic: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      'Optional focus, e.g. "attention", "tokenization", "fine-tuning", "cost". Matching stages are ordered by curriculum position and the response is labelled a recommendation.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
});

export type LearningPathInput = z.infer<typeof learningPathInput>;

const LEVEL_LABEL = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
} as const;

/** Term overlap over the fields a learner would recognise. No fuzzy magic. */
function topicScore(stage: Stage, terms: readonly string[]): number {
  const haystack = [
    stage.title,
    stage.summary,
    stage.tagline,
    stage.keywords.join(' '),
    stage.playground.name,
    stage.playground.description,
    stage.cards.map((card) => `${card.title} ${card.hook}`).join(' '),
  ]
    .join(' ')
    .toLowerCase();

  let score = 0;
  for (const term of terms) {
    if (!term) continue;
    if (stage.title.toLowerCase().includes(term)) score += 5;
    else if (stage.keywords.some((keyword) => keyword.toLowerCase().includes(term))) score += 4;
    else if (haystack.includes(term)) score += 1;
  }
  return score;
}

export async function runGetLearningPath(
  deps: ToolDeps,
  input: LearningPathInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const baseUrl = deps.config.siteUrl;
  const allStages = [...deps.staticRepo.stages()].sort((a, b) => a.id - b.id);
  const questions = deps.staticRepo.questions();
  const tools = deps.staticRepo.tools();
  const wantedLevel = LEVEL_LABEL[input.level];
  const terms = (input.topic ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  let selected: Stage[] = allStages.filter((stage) => stage.level === wantedLevel);
  let filteredByTopic = false;
  let topicMatched = true;

  if (terms.length > 0) {
    filteredByTopic = true;
    const scored = allStages
      .map((stage) => ({ stage, score: topicScore(stage, terms) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.stage.id - b.stage.id);

    if (scored.length === 0) {
      topicMatched = false;
      selected = [];
    } else {
      const sameLevel = scored.filter((entry) => entry.stage.level === wantedLevel);
      const otherLevels = scored.filter((entry) => entry.stage.level !== wantedLevel);
      // Prefer the requested level, but a topic that only lives in another band is
      // still useful - so it is appended, clearly ordered, rather than dropped.
      selected = [...sameLevel, ...otherLevels].slice(0, 6).map((entry) => entry.stage);
    }
  }

  selected.sort((a, b) => a.id - b.id);

  const contiguous =
    selected.length > 0 &&
    selected.every((stage, index) => index === 0 || stage.id === selected[index - 1]!.id + 1);

  const items = selected.map((stage) => {
    const view = stageInLocale(contentIndex, stage, locale);
    const previous = allStages.find((candidate) => candidate.id === stage.id - 1);
    const supporting = [
      ...questions
        .filter((question) => question.stageIds.includes(stage.id))
        .slice(0, 3)
        .map((question) => ({
          type: 'lesson' as const,
          title: question.content.title,
          url: questionUrl(baseUrl, 'en', question.slug),
        })),
      ...tools
        .filter((tool) => tool.stageIds.includes(stage.id))
        .slice(0, 2)
        .map((tool) => ({
          type: 'tool' as const,
          title: tool.content.title,
          url: toolUrl(baseUrl, 'en', tool.slug),
        })),
    ];

    return {
      number: stage.id,
      title: view.stage.title,
      tagline: view.stage.tagline,
      level: view.stage.level,
      module: stage.moduleId,
      durationMinutes: stage.durationMinutes,
      url: stageUrl(baseUrl, locale, stage.id),
      objectives: view.stage.cards.map((card) => card.title),
      prerequisites:
        previous === undefined
          ? []
          : [
              {
                number: previous.id,
                title: previous.title,
                url: stageUrl(baseUrl, locale, previous.id),
                includedInThisPath: selected.some((candidate) => candidate.id === previous.id),
              },
            ],
      supports: supporting,
    };
  });

  const estimatedDurationMinutes = items.reduce((sum, item) => sum + item.durationMinutes, 0);
  const note = filteredByTopic
    ? 'This is a recommended study path assembled from the official curriculum, ordered by stage number. It is not a separate official course sequence.'
    : 'These are the stages the curriculum labels at this difficulty band, in official order; the prerequisite links show the stages that come before them.';

  const markdown = topicMatched
    ? [
        input.level.toUpperCase() + ' path' + (input.topic ? ' for "' + input.topic + '"' : ''),
        items.length + ' stages - about ' + estimatedDurationMinutes + ' minutes of reading.',
        fallback ? 'Note: that language is not supported, so English was used.' : '',
        '',
        ...items.map((item) =>
          [
            item.number + '. ' + item.title + ' (' + item.level + ', ~' + item.durationMinutes + ' min)',
            '   ' + item.tagline,
            '   Objectives: ' + item.objectives.join(' | '),
            '   Prerequisite: ' +
              (item.prerequisites[0]
                ? item.prerequisites[0].title +
                  (item.prerequisites[0].includedInThisPath ? ' (included above)' : ' (earlier stage)')
                : 'none - entry stage'),
            item.supports.length > 0
              ? '   Support: ' +
                item.supports
                  .map((support) => typeLabel[support.type] + ': ' + support.title + ' - ' + support.url)
                  .join(' | ')
              : '',
            '   ' + item.url,
            '',
          ]
            .filter((line) => line !== '')
            .join('\n'),
        ),
        note,
        contiguous
          ? ''
          : 'These stages are not contiguous in the curriculum, so read the prerequisites before starting one.',
      ]
        .filter((line) => line !== '')
        .join('\n')
    : [
        'No published stage matches that topic at the requested level.',
        emptyHint('stages'),
        'Known stage topics: ' +
          allStages
            .map((stage) => stage.title)
            .join(', ') +
          '.',
      ].join('\n');

  return toolResponse(
    {
      level: input.level,
      topic: input.topic ?? null,
      language: locale,
      languageFallback: fallback,
      count: items.length,
      estimatedDurationMinutes,
      officialOrder: contiguous && !filteredByTopic,
      filteredByLevel: true,
      filteredByTopic,
      note,
      items,
    },
    markdown,
  );
}

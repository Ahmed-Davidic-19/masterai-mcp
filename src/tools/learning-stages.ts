import { z } from 'zod';
import { LANGUAGE_DESCRIPTION, LANGUAGE_TAG_MAX, resolveLocale } from '../security/validation';
import { questionUrl, stageInLocale, stageUrl } from '../content/normalize';
import { notFound } from '../security/safe-errors';
import { toolResponse, type ToolDeps, type ToolResponse } from './shared';
import { contentIndex } from '../content/static-index';


/**
 * TOOL 3 - list_learning_stages
 *
 * The eleven real AI-lifecycle stages of MasterAI Now, in their authored order.
 *
 * IMPORTANT: the website has no separate "learning objectives" field. Rather than
 * invent one, this tool returns the authored card titles as `objectives` and says
 * where they come from, plus the micro-quiz count. Prerequisites are the previous
 * stage in the published sequence - the site gates each stage behind the one
 * before it (StageReader -> StagePlayground -> next stage).
 */

export const learningStagesInput = z.object({
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
  includeCards: z
    .boolean()
    .optional()
    .describe(
      'Include every reading card title and hook per stage (default true). Set false for a compact outline.',
    ),
});

export type LearningStagesInput = z.infer<typeof learningStagesInput>;

export async function runLearningStages(
  deps: ToolDeps,
  input: LearningStagesInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const includeCards = input.includeCards ?? true;
  const stages = [...deps.staticRepo.stages()].sort((a, b) => a.id - b.id);
  const modules = deps.staticRepo.modules();
  const questions = deps.staticRepo.questions();
  const baseUrl = deps.config.siteUrl;

  if (stages.length === 0) {
    throw notFound('The curriculum index is empty; the deployment is misconfigured.');
  }

  const items = stages.map((stage, index) => {
    const view = stageInLocale(contentIndex, stage, locale);
    const previous = index > 0 ? stages[index - 1] : undefined;
    const module = modules.find((candidate) => candidate.id === stage.moduleId);
    const related = questions.filter((question) => question.stageIds.includes(stage.id));

    return {
      number: stage.id,
      slug: stage.slug,
      title: view ? view.stage.title : stage.title,
      tagline: view ? view.stage.tagline : stage.tagline,
      description: view ? view.stage.summary : stage.summary,
      level: view ? view.stage.level : stage.level,
      durationMinutes: stage.durationMinutes,
      module: module ? { id: module.id, title: module.title } : { id: stage.moduleId, title: stage.moduleId },
      url: stageUrl(baseUrl, locale, stage.id),
      translationCoverage: view?.coverage ?? 0,
      fullyTranslated: view?.fullyTranslated ?? false,
      objectives: view ? view.stage.cards.map((card) => card.title) : [],
      objectivesSource: 'Authored card titles from the published stage.',
      quizCount: view ? view.stage.cards.filter((card) => Boolean(card.quiz)).length : 0,
      prerequisites:
        previous === undefined
          ? []
          : [
              {
                number: previous.id,
                title: previous.title,
                url: stageUrl(baseUrl, locale, previous.id),
              },
            ],
      simulation: {
        key: stage.playground.key,
        name: view?.stage.playground.name ?? stage.playground.name,
        description: view?.stage.playground.description ?? stage.playground.description,
        controls: view?.stage.playground.controls ?? stage.playground.controls,
        executableInBrowser: true,
        executableByMcp: false,
      },
      relatedLessons: related.map((question) => ({
        slug: question.slug,
        title: question.content.title,
        url: questionUrl(baseUrl, 'en', question.slug),
      })),
      ...(includeCards && view
        ? {
            cards: view.stage.cards.map((card) => ({
              id: card.id,
              title: card.title,
              hook: card.hook,
              hasQuiz: Boolean(card.quiz),
            })),
          }
        : {}),
    };
  });

  const markdown = [
    'MasterAI Now teaches the ML & LLM lifecycle in ' + items.length + ' stages across ' + modules.length + ' modules.',
    fallback ? 'Note: that language is not supported, so English was used.' : '',
    '',
    ...items.map((item) =>
      [
        item.number + '. ' + item.title + ' (' + item.level + ', ~' + item.durationMinutes + ' min)',
        '   ' + item.tagline,
        '   Module: ' + item.module.title,
        '   Objectives: ' + item.objectives.join(' | '),
        '   Prerequisite: ' +
          (item.prerequisites[0] ? item.prerequisites[0].title : 'none - this is the entry stage'),
        '   Simulation: ' + item.simulation.name + ' - ' + item.simulation.description,
        '   ' + item.url,
        locale !== 'en' ? '   Translation coverage: ' + item.translationCoverage + '%' : '',
        '',
      ]
        .filter((line) => line !== '')
        .join('\n'),
    ),
    'The sequence above is the official curriculum order. Each stage page contains the reading cards, the micro-quizzes and the browser simulation.',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return toolResponse(
    {
      language: locale,
      languageFallback: fallback,
      stageCount: items.length,
      modules,
      totalMinutes: items.reduce((sum, item) => sum + item.durationMinutes, 0),
      stages: items,
    },
    markdown,
  );
}

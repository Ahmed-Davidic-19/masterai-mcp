import { z } from 'zod';
import { LANGUAGE_DESCRIPTION, LANGUAGE_TAG_MAX, resolveLocale } from '../security/validation';
import { notFound } from '../security/safe-errors';
import { questionUrl, stageInLocale, stageUrl } from '../content/normalize';
import { contentIndex } from '../content/static-index';
import type { Stage } from '../content/types';
import { emptyHint, linkLine, toolResponse, type ToolDeps, type ToolResponse } from './shared';

/**
 * TOOL 6 & 7 - get_simulations and get_simulation_details
 *
 * A "simulation" on MasterAI Now is the interactive playground shipped inside a
 * curriculum stage (canvas line fitter, BPE tokenizer, QKV heat-map, VRAM budget
 * sandbox, ...). Eleven stages, eleven distinct playground keys - verified in the
 * generated index, not assumed.
 *
 * The server describes simulations and links to them. It does NOT claim it can
 * run them: the playgrounds are client-side React/WebGL widgets, and no execution
 * API exists on the website.
 */

export const simulationsInput = z.object({
  topic: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      'Optional keyword filter, e.g. "attention", "tokenizer", "embeddings", "vram". Omit to list all simulations.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
});

export type SimulationsInput = z.infer<typeof simulationsInput>;

export const simulationDetailsInput = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(
      'Simulation key from get_simulations, e.g. "attention-heatmap" or "line-fitter". A stage slug ("linear-regression") or stage number ("7") is also accepted.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
});

export type SimulationDetailsInput = z.infer<typeof simulationDetailsInput>;

function matches(stage: Stage, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = [
    stage.title,
    stage.summary,
    stage.keywords.join(' '),
    stage.playground.name,
    stage.playground.description,
    stage.playground.controls.join(' '),
  ]
    .join(' ')
    .toLowerCase();
  return terms.some((term) => haystack.includes(term));
}
export async function runGetSimulations(
  deps: ToolDeps,
  input: SimulationsInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const baseUrl = deps.config.siteUrl;
  const terms = (input.topic ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const stages = [...deps.staticRepo.stages()].sort((a, b) => a.id - b.id);
  const selected = stages.filter((stage) => matches(stage, terms));

  const simulations = selected.map((stage) => {
    const view = stageInLocale(contentIndex, stage, locale);
    const previous = stages.find((candidate) => candidate.id === stage.id - 1);
    return {
      slug: stage.playground.key,
      title: view.stage.playground.name,
      description: view.stage.playground.description,
      concepts: stage.keywords,
      difficulty: view.stage.level,
      requiredKnowledge: previous ? previous.title : null,
      stageNumber: stage.id,
      stageTitle: view.stage.title,
      controls: view.stage.playground.controls,
      url: stageUrl(baseUrl, locale, stage.id),
      executableByMcp: false,
    };
  });

  const markdown =
    simulations.length > 0
      ? [
          simulations.length + ' interactive simulation(s)' + (input.topic ? ' for "' + input.topic + '"' : '') + '.',
          fallback ? 'Note: that language is not supported, so English was used.' : '',
          '',
          ...simulations.map((simulation) =>
            [
              linkLine(
                simulation.title,
                simulation.url,
                'stage ' + simulation.stageNumber + ' · ' + simulation.difficulty,
              ),
              '  ' + simulation.description,
              '  Concepts: ' + simulation.concepts.join(', '),
              '  Controls: ' + simulation.controls.join(', '),
              simulation.requiredKnowledge
                ? '  Builds on: ' + simulation.requiredKnowledge
                : '  No prior stage required',
              '',
            ].join('\n'),
          ),
          'These run in the browser on masterainow.com; this server describes them and links to the stage page.',
        ]
          .filter((line) => line !== '')
          .join('\n')
      : emptyHint('simulations') +
        ' Known playgrounds: ' +
        stages.map((stage) => stage.playground.key).join(', ') +
        '.';

  return toolResponse(
    {
      language: locale,
      languageFallback: fallback,
      topic: input.topic ?? null,
      count: simulations.length,
      executableByMcp: false,
      simulations,
    },
    markdown,
  );
}

export async function runGetSimulationDetails(
  deps: ToolDeps,
  input: SimulationDetailsInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const baseUrl = deps.config.siteUrl;
  const wanted = input.slug.trim().toLowerCase();
  const stages = [...deps.staticRepo.stages()].sort((a, b) => a.id - b.id);

  const stage =
    stages.find((candidate) => candidate.playground.key.toLowerCase() === wanted) ??
    stages.find((candidate) => candidate.slug.toLowerCase() === wanted) ??
    stages.find((candidate) => String(candidate.id) === wanted);

  if (!stage) {
    throw notFound(
      'No simulation matches that slug.',
      'Call get_simulations to list the real playground keys, e.g. line-fitter, bpe-tokenizer, attention-heatmap, lora-lab.',
    );
  }

  const view = stageInLocale(contentIndex, stage, locale);
  const previous = stages.find((candidate) => candidate.id === stage.id - 1);
  const questions = deps.staticRepo
    .questions()
    .filter((question) => question.stageIds.includes(stage.id));

  const parameters = view.stage.playground.controls;
  const instructions = [
    'Open ' + stageUrl(baseUrl, locale, stage.id) + ' and finish the reading cards to unlock the playground.',
    ...parameters.map((control, index) => (index + 1) + '. Adjust "' + control + '".'),
    'Compare what you see with the card explanations above the playground.',
  ];

  const markdown = [
    '# ' + view.stage.playground.name,
    'Stage ' + stage.id + ' - ' + view.stage.title + ' (' + view.stage.level + ')',
    '',
    view.stage.playground.description,
    '',
    'Concepts: ' + stage.keywords.join(', '),
    'Parameters: ' + parameters.join(', '),
    'Expected outcomes: ' + view.stage.cards.map((card) => card.title).join(' | '),
    previous ? 'Required knowledge: ' + previous.title : 'Required knowledge: none (entry stage)',
    '',
    'How to use it:',
    ...instructions.map((line) => '- ' + line),
    '',
    questions.length > 0
      ? 'Related answers: ' + questions.map((question) => question.content.title).join(' | ')
      : '',
    questions.length > 0 ? questions.map((question) => questionUrl(baseUrl, 'en', question.slug)).join('\n') : '',
    '',
    'Canonical URL: ' + stageUrl(baseUrl, locale, stage.id),
    'This playground runs in the browser; the MCP server cannot execute it.',
    fallback ? 'Note: that language is not supported, so English was used.' : '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return toolResponse(
    {
      slug: stage.playground.key,
      title: view.stage.playground.name,
      purpose: view.stage.playground.description,
      concepts: stage.keywords,
      instructions,
      parameters,
      expectedOutcomes: view.stage.cards.map((card) => card.title),
      difficulty: view.stage.level,
      requiredKnowledge: previous ? previous.title : null,
      stage: {
        number: stage.id,
        title: view.stage.title,
        url: stageUrl(baseUrl, locale, stage.id),
      },
      relatedLessons: questions.map((question) => ({
        slug: question.slug,
        title: question.content.title,
        url: questionUrl(baseUrl, 'en', question.slug),
      })),
      url: stageUrl(baseUrl, locale, stage.id),
      executableByMcp: false,
      language: locale,
      languageFallback: fallback,
    },
    markdown,
  );
}

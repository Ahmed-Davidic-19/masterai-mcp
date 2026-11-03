import { z } from 'zod';
import { LANGUAGE_DESCRIPTION, LANGUAGE_TAG_MAX, resolveLocale } from '../security/validation';
import { stageInLocale, stageUrl } from '../content/normalize';
import { contentIndex } from '../content/static-index';
import type { MicroQuiz, Stage } from '../content/types';
import { toolResponse, type ToolDeps, type ToolResponse } from './shared';

/**
 * TOOL 5 - generate_quiz
 *
 * Returns the REAL micro-quizzes that gate each reading card on masterainow.com.
 *
 * Why there is no model call: the tool brief forbids silently adding a paid AI
 * dependency, and a generated question cannot be trusted to match the published
 * lesson. Instead this tool selects original questions deterministically - the
 * same topic always yields the same set - and labels every item with its origin,
 * its stage, its card and a citation URL.
 *
 * Answer keys are included because they are already public: the website
 * server-renders the correct option and the explanation into the crawlable
 * transcript (src/components/StageTranscript.tsx). No private assessment data
 * exists in this repository.
 */

export const generateQuizInput = z.object({
  topic: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(
      'Subject to quiz on, e.g. "attention", "tokenization", "overfitting", "kv cache". Matching is keyword-based against published stages.',
    ),
  language: z.string().max(LANGUAGE_TAG_MAX).optional().describe(LANGUAGE_DESCRIPTION),
  difficulty: z
    .enum(['beginner', 'intermediate', 'advanced'])
    .optional()
    .describe('Restrict to stages labelled at this level. Omit to search the whole curriculum.'),
  questionCount: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe('How many questions to return, 1-10. Defaults to 5.'),
});

export type GenerateQuizInput = z.infer<typeof generateQuizInput>;

const LEVEL_LABEL = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
} as const;

interface QuizEntry {
  stage: Stage;
  cardId: string;
  cardTitle: string;
  quiz: MicroQuiz;
  score: number;
}

/** Stable 32-bit hash so `topic` selects a deterministic rotation. */
function hash(value: string): number {
  let result = 0;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) >>> 0;
  }
  return result;
}

export async function runGenerateQuiz(
  deps: ToolDeps,
  input: GenerateQuizInput,
): Promise<ToolResponse> {
  const { locale, fallback } = resolveLocale(input.language);
  const baseUrl = deps.config.siteUrl;
  const wantedLevel = input.difficulty ? LEVEL_LABEL[input.difficulty] : undefined;
  const terms = input.topic.toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = input.questionCount ?? 5;

  const stages = [...deps.staticRepo.stages()].sort((a, b) => a.id - b.id);
  const pool: QuizEntry[] = [];

  for (const stage of stages) {
    if (wantedLevel && stage.level !== wantedLevel) continue;
    const view = stageInLocale(contentIndex, stage, locale);

    for (const card of view.stage.cards) {
      if (!card.quiz) continue;
      const haystack = [
        view.stage.title,
        view.stage.summary,
        view.stage.keywords.join(' '),
        card.title,
        card.hook,
        card.quiz.question,
        card.quiz.explanation,
      ]
        .join(' ')
        .toLowerCase();

      let score = 0;
      for (const term of terms) {
        if (view.stage.title.toLowerCase().includes(term)) score += 5;
        else if (view.stage.keywords.some((keyword) => keyword.toLowerCase().includes(term))) score += 4;
        else if (haystack.includes(term)) score += 2;
      }

      if (score > 0) {
        pool.push({ stage, cardId: card.id, cardTitle: card.title, quiz: card.quiz, score });
      }
    }
  }

  const topicMatched = pool.length > 0;

  // Score decides relevance; a topic-seeded hash only breaks ties, so the same
  // topic always produces the same set while two topics can surface different
  // questions from the same stage.
  const tieBreak = (entry: QuizEntry): number => hash(input.topic + '|' + entry.quiz.id) % 1000;
  const ordered = [...pool].sort(
    (a, b) =>
      b.score - a.score ||
      tieBreak(a) - tieBreak(b) ||
      a.stage.id - b.stage.id ||
      a.cardId.localeCompare(b.cardId),
  );
  let selected = ordered.slice(0, wanted);

  if (selected.length === 0) {
    // No stage covers this topic: fall back to the requested level (or the whole
    // curriculum) and say so, instead of returning nothing after a long call.
    const fallbackPool: QuizEntry[] = [];
    for (const stage of stages) {
      if (wantedLevel && stage.level !== wantedLevel) continue;
      const view = stageInLocale(contentIndex, stage, locale);
      for (const card of view.stage.cards) {
        if (!card.quiz) continue;
        fallbackPool.push({ stage, cardId: card.id, cardTitle: card.title, quiz: card.quiz, score: 0 });
      }
    }
    selected = fallbackPool.sort((a, b) => a.stage.id - b.stage.id || a.cardId.localeCompare(b.cardId)).slice(0, wanted);
  }

  const questions = selected.map((entry) => {
    const correct = entry.quiz.options.find((option) => option.id === entry.quiz.correctOptionId);
    return {
      id: entry.quiz.id,
      question: entry.quiz.question,
      options: entry.quiz.options,
      correctOptionId: entry.quiz.correctOptionId,
      correctAnswer: correct ? correct.label : null,
      explanation: entry.quiz.explanation,
      difficulty: entry.stage.level,
      origin: 'masterai-now-original' as const,
      stage: {
        number: entry.stage.id,
        title: entry.stage.title,
        url: stageUrl(baseUrl, locale, entry.stage.id),
      },
      card: { id: entry.cardId, title: entry.cardTitle },
      citation: stageUrl(baseUrl, locale, entry.stage.id) + '#cards',
    };
  });

  const note = !topicMatched
    ? 'No published stage covers "' +
      input.topic +
      '" directly, so these questions come from ' +
      (input.difficulty ? input.difficulty + '-level stages' : 'the curriculum') +
      '. They are still original MasterAI Now questions.'
    : 'Every question is an original MasterAI Now knowledge check copied from a published stage card; no question was generated by a model.';

  const markdown = [
    'Quiz: ' + questions.length + ' question(s) on "' + input.topic + '"' + (input.difficulty ? ' (' + input.difficulty + ')' : ''),
    fallback ? 'Note: that language is not supported, so English was used.' : '',
    '',
    ...questions.map((question, index) =>
      [
        'Q' + (index + 1) + '. ' + question.question,
        ...question.options.map((option) => '   [' + option.id + '] ' + option.label),
        '   Answer: [' + question.correctOptionId + '] ' + (question.correctAnswer ?? ''),
        '   Why: ' + question.explanation,
        '   Source: stage ' + question.stage.number + ' (' + question.stage.title + ') - ' + question.stage.url,
        '',
      ].join('\n'),
    ),
    note,
  ]
    .filter((line) => line !== '')
    .join('\n');

  return toolResponse(
    {
      topic: input.topic,
      difficulty: input.difficulty ?? null,
      language: locale,
      languageFallback: fallback,
      count: questions.length,
      requestedCount: wanted,
      topicMatched,
      generatedQuestions: [],
      generationNote: 'No paid model API is used. Original MasterAI Now questions only.',
      note,
      questions,
    },
    markdown,
  );
}

import type {
  BlockTranslation,
  CardTranslation,
  ContentBlock,
  LocaleContentMap,
  ReaderCard,
  Stage,
  StageTranslation,
} from './types';

/**
 * Locale merging — a faithful port of `src/lib/localize.ts` from the website.
 *
 * The rules are the product behaviour, not an implementation detail:
 *
 *  - **Field-level fallback**: a translated card title with no translated body
 *    still shows the English body. A partially translated stage is always safe
 *    to serve, which is exactly why the MCP server can answer in German for
 *    stage 2 while telling the client the real coverage is 40%.
 *  - **Structural safety**: arrays (lists, tables, quiz options) are only taken
 *    from the translation when their length matches the English source, so a
 *    truncated translation can never desync `options` from `correctOptionId`.
 *  - `code`, `formula.expression`, ids and keys are never translated.
 */

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const mergeBlock = (block: ContentBlock, translation?: BlockTranslation): ContentBlock => {
  if (!translation) return block;

  switch (block.type) {
    case 'paragraph':
      return {
        ...block,
        text: isNonEmptyString(translation.text) ? translation.text : block.text,
      };

    case 'analogy':
      return {
        ...block,
        text: isNonEmptyString(translation.text) ? translation.text : block.text,
        title: isNonEmptyString(translation.title) ? translation.title : block.title,
      };

    case 'callout':
      return {
        ...block,
        text: isNonEmptyString(translation.text) ? translation.text : block.text,
        title: isNonEmptyString(translation.title) ? translation.title : block.title,
      };

    case 'list': {
      const items =
        Array.isArray(translation.items) && translation.items.length === block.items.length
          ? translation.items
          : block.items;
      return { ...block, items };
    }

    case 'table': {
      const headers =
        Array.isArray(translation.headers) && translation.headers.length === block.headers.length
          ? translation.headers
          : block.headers;
      const rows =
        Array.isArray(translation.rows) &&
        translation.rows.length === block.rows.length &&
        translation.rows.every((row, index) => row.length === block.rows[index]?.length)
          ? translation.rows
          : block.rows;
      return { ...block, headers, rows };
    }

    case 'formula':
      return {
        ...block,
        caption: isNonEmptyString(translation.caption) ? translation.caption : block.caption,
      };

    default:
      // Code stays as written: identifiers and syntax are language agnostic.
      return block;
  }
};

const mergeCard = (card: ReaderCard, translation?: CardTranslation): ReaderCard => {
  if (!translation) return card;

  const blocks = card.blocks.map((block, index) =>
    mergeBlock(block, translation.blocks?.[String(index)]),
  );

  const quiz = card.quiz
    ? {
        ...card.quiz,
        question: isNonEmptyString(translation.quiz?.question)
          ? translation.quiz.question
          : card.quiz.question,
        options:
          Array.isArray(translation.quiz?.options) &&
          translation.quiz.options.length === card.quiz.options.length
            ? card.quiz.options.map((option, index) => ({
                ...option,
                label: translation.quiz?.options?.[index] ?? option.label,
              }))
            : card.quiz.options,
        explanation: isNonEmptyString(translation.quiz?.explanation)
          ? translation.quiz.explanation
          : card.quiz.explanation,
      }
    : undefined;

  return {
    ...card,
    eyebrow: isNonEmptyString(translation.eyebrow) ? translation.eyebrow : card.eyebrow,
    title: isNonEmptyString(translation.title) ? translation.title : card.title,
    hook: isNonEmptyString(translation.hook) ? translation.hook : card.hook,
    blocks,
    ...(quiz ? { quiz } : {}),
  };
};

/** The full stage with every available translation applied. */
export function localizeStage(stage: Stage, translation?: StageTranslation): Stage {
  if (!translation) return stage;

  const translatedControls = translation.playground?.controls;
  const controls =
    Array.isArray(translatedControls) && translatedControls.length === stage.playground.controls.length
      ? translatedControls
      : stage.playground.controls;

  return {
    ...stage,
    title: isNonEmptyString(translation.title) ? translation.title : stage.title,
    tagline: isNonEmptyString(translation.tagline) ? translation.tagline : stage.tagline,
    summary: isNonEmptyString(translation.summary) ? translation.summary : stage.summary,
    level: translation.level ?? stage.level,
    cards: stage.cards.map((card) => mergeCard(card, translation.cards?.[card.id])),
    playground: {
      ...stage.playground,
      name: isNonEmptyString(translation.playground?.name)
        ? translation.playground.name
        : stage.playground.name,
      description: isNonEmptyString(translation.playground?.description)
        ? translation.playground.description
        : stage.playground.description,
      controls,
    },
  };
}

export function translationFor(
  translations: Partial<Record<string, LocaleContentMap>>,
  locale: string,
  stageId: number,
): StageTranslation | undefined {
  return translations[locale]?.[String(stageId)];
}

/**
 * Percentage (0-100) of translatable strings present for one stage.
 *
 * Same accounting as the website's `stageCoverage`, so the number this server
 * reports is the number the learner sees in the curriculum grid.
 */
export function stageCoverage(stage: Stage, translation?: StageTranslation): number {
  let total = 0;
  let translated = 0;

  const check = (candidate: unknown): void => {
    total += 1;
    if (isNonEmptyString(candidate)) translated += 1;
  };

  check(translation?.title);
  check(translation?.tagline);
  check(translation?.summary);

  for (const card of stage.cards) {
    const cardTranslation = translation?.cards?.[card.id];
    check(cardTranslation?.eyebrow);
    check(cardTranslation?.title);
    check(cardTranslation?.hook);

    card.blocks.forEach((block, blockIndex) => {
      const blockTranslation = cardTranslation?.blocks?.[String(blockIndex)];
      switch (block.type) {
        case 'paragraph':
          check(blockTranslation?.text);
          break;
        case 'analogy':
        case 'callout':
          check(blockTranslation?.text);
          check(blockTranslation?.title);
          break;
        case 'list':
          block.items.forEach((_, itemIndex) => check(blockTranslation?.items?.[itemIndex]));
          break;
        case 'table':
          block.headers.forEach((_, cellIndex) => check(blockTranslation?.headers?.[cellIndex]));
          block.rows.forEach((row, rowIndex) =>
            row.forEach((_, cellIndex) =>
              check(blockTranslation?.rows?.[rowIndex]?.[cellIndex]),
            ),
          );
          break;
        case 'formula':
          if (block.caption) check(blockTranslation?.caption);
          break;
        default:
          break;
      }
    });

    if (card.quiz) {
      check(cardTranslation?.quiz?.question);
      check(cardTranslation?.quiz?.explanation);
      card.quiz.options.forEach((_, optionIndex) =>
        check(cardTranslation?.quiz?.options?.[optionIndex]),
      );
    }
  }

  check(translation?.playground?.name);
  check(translation?.playground?.description);
  stage.playground.controls.forEach((_, index) =>
    check(translation?.playground?.controls?.[index]),
  );

  return total === 0 ? 100 : Math.round((translated / total) * 100);
}

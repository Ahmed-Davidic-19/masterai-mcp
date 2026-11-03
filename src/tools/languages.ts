import { z } from 'zod';
import { stageCoverage, translationFor } from '../content/localize';
import { contentIndex } from '../content/static-index';
import { toolResponse, type ToolDeps, type ToolResponse } from './shared';

/**
 * TOOL 8 - list_supported_languages
 *
 * The eight locales the website actually ships, with per-locale content counts.
 *
 * This tool exists because "supported" means different things per content type:
 *
 *  - Curriculum stage text: every locale has a translation file, but coverage is
 *    partial and falls back to English field by field (the website shows the same
 *    percentage). `averageStageCoverage` reports that honestly.
 *  - Answer-hub lessons and free-tool pages: English only. Only `en.ts` is
 *    registered in the website's content loaders today.
 *  - Guides (Supabase posts): counts come from the database. `null` means the
 *    database was unreachable - never 0, which would be a lie.
 */

export const languagesInput = z.object({});

export type LanguagesInput = z.infer<typeof languagesInput>;

export async function runListLanguages(
  deps: ToolDeps,
  _input: LanguagesInput,
): Promise<ToolResponse> {
  const articles = await deps.unified.articleCounts();
  const questions = deps.staticRepo.questions();
  const tools = deps.staticRepo.tools();
  const stages = deps.staticRepo.stages();

  const languages = contentIndex.locales.map((locale) => {
    const coverages = stages.map((stage) =>
      locale.code === 'en'
        ? 100
        : stageCoverage(stage, translationFor(contentIndex.translations, locale.code, stage.id)),
    );
    const average =
      coverages.length === 0
        ? 0
        : Math.round(coverages.reduce((sum, value) => sum + value, 0) / coverages.length);

    return {
      code: locale.code,
      name: locale.label,
      bcp47: locale.bcp47,
      direction: locale.dir,
      counts: {
        stages: stages.length,
        stagesFullyTranslated: coverages.filter((value) => value >= 99).length,
        stagesPartiallyTranslated: coverages.filter((value) => value > 0 && value < 99).length,
        simulations: stages.length,
        lessons: locale.code === 'en' ? questions.length : 0,
        tools: locale.code === 'en' ? tools.length : 0,
        articles: articles.counts ? (articles.counts[locale.code] ?? 0) : null,
      },
      averageStageCoverage: locale.code === 'en' ? 100 : average,
      note:
        locale.code === 'en'
          ? 'Source language: every content type is available.'
          : 'Stage text is translated with field-level English fallback; lessons and tool pages are English only.',
    };
  });

  const note = articles.degraded
    ? 'Guide (article) counts are unknown because the Guides database was unreachable; all other numbers come from the bundled index.'
    : null;

  const markdown = [
    'MasterAI Now supports ' + languages.length + ' locales.',
    '',
    '| Locale | Language | Stages | Avg. stage coverage | Lessons | Tools | Guides |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...languages.map(
      (language) =>
        '| ' +
        language.code +
        ' | ' +
        language.name +
        ' | ' +
        language.counts.stages +
        ' | ' +
        language.averageStageCoverage +
        '% | ' +
        language.counts.lessons +
        ' | ' +
        language.counts.tools +
        ' | ' +
        (language.counts.articles === null ? 'unknown' : language.counts.articles) +
        ' |',
    ),
    '',
    'English is the source language. Every other locale falls back to English field by field, which is why a partially translated stage is still readable and reports its real coverage.',
    note ? note : '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return toolResponse(
    {
      languageCount: languages.length,
      sourceLanguage: 'en',
      defaultLocale: 'en',
      articlesKnown: !articles.degraded,
      totalArticles: articles.total,
      languages,
      note,
    },
    markdown,
  );
}

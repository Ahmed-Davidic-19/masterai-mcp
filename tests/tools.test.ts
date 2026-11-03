import { afterEach, describe, expect, it } from 'vitest';
import { isPublicError } from '../src/security/safe-errors';
import { runSearchContent } from '../src/tools/search-content';
import { runGetContent } from '../src/tools/get-content';
import { runLearningStages } from '../src/tools/learning-stages';
import { runGetLearningPath } from '../src/tools/learning-path';
import { runGenerateQuiz } from '../src/tools/generate-quiz';
import { runGetSimulations, runGetSimulationDetails } from '../src/tools/simulations';
import { runListLanguages } from '../src/tools/languages';
import { makeHarness, postRow, stubFetch } from './helpers';

/** Every tool is exercised directly, with only the network stubbed. */

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length > 0) restores.pop()!();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = Record<string, any>;
const data = (response: { structuredContent: Record<string, unknown> }): Data =>
  response.structuredContent as Data;

describe('search_content', () => {
  it('finds real curriculum content and returns canonical URLs', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const response = await runSearchContent(deps, { query: 'tokenization', limit: 5 });
    const payload = data(response);

    expect(payload.count).toBeGreaterThan(0);
    expect(payload.results[0].url).toMatch(/^https:\/\/masterainow\.com\//);
    expect(payload.results.some((hit: Data) => hit.id === 'stage:5')).toBe(true);
    expect(response.content[0]!.text).toContain('masterainow.com');
  });

  it('filters by type and by language', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const simulations = data(
      await runSearchContent(deps, { query: 'attention', type: 'simulation' }),
    );
    expect(simulations.results.every((hit: Data) => hit.type === 'simulation')).toBe(true);

    const german = data(await runSearchContent(deps, { query: 'neuron', language: 'de' }));
    expect(german.language).toBe('de');
    expect(german.results.every((hit: Data) => hit.url.includes('/de/') || hit.language === 'en')).toBe(true);
  });

  it('reports an unsupported language as a fallback instead of failing', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runSearchContent(deps, { query: 'neuron', language: 'pt-BR' }));
    expect(payload.language).toBe('en');
    expect(payload.languageFallback).toBe(true);
  });

  it('returns a helpful empty response for nonsense', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const response = await runSearchContent(deps, { query: 'zzzzqqqq' });
    expect(data(response).count).toBe(0);
    expect(response.content[0]!.text.toLowerCase()).toContain('no content matched');
  });

  it('browses the catalogue when the query is empty', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runSearchContent(deps, { limit: 10 }));
    // 11 stages + 11 simulations + 12 answers + 6 tools = 40 static documents.
    expect(payload.total).toBe(40);
    expect(payload.results[0].type).toBe('stage');
  });

  it('includes published Guides and flags degradation when Supabase is down', async () => {
    const stub = stubFetch(() => ({ body: { message: 'down' }, status: 503 }));
    restores.push(stub.restore);

    const { deps } = makeHarness();
    const payload = data(await runSearchContent(deps, { query: 'tokenization' }));
    expect(payload.degraded).toBe(true);
    expect(payload.results.length).toBeGreaterThan(0);
    expect(payload.note).toContain('temporarily unavailable');
  });
});

describe('get_content', () => {
  it('returns a full stage by id', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetContent(deps, { id: 'stage:1' }));
    expect(payload.title).toBe('Linear Regression');
    expect(payload.content.length).toBeGreaterThan(500);
    expect(payload.url).toBe('https://masterainow.com/stage/1');
    expect(payload.type).toBe('stage');
    expect(payload.truncated).toBe(false);
  });

  it('returns an answer by slug', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetContent(deps, { slug: 'what-is-a-loss-function' }));
    expect(payload.type).toBe('lesson');
    expect(payload.language).toBe('en');
    expect(payload.url).toContain('/questions/what-is-a-loss-function');
  });

  it('returns an English answer for a non-English locale, with the English URL', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetContent(deps, { slug: 'what-is-a-loss-function', language: 'de' }));
    expect(payload.language).toBe('en');
    expect(payload.url).not.toContain('/de/');
  });

  it('fetches a Supabase guide', async () => {
    const stub = stubFetch(() => ({ body: [postRow()] }));
    restores.push(stub.restore);

    const { deps } = makeHarness();
    const payload = data(await runGetContent(deps, { slug: 'how-bpe-tokenization-works' }));
    expect(payload.source).toBe('supabase');
    expect(payload.content).toContain('Byte-pair encoding');
  });

  it('rejects a call with neither id nor slug', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    await expect(runGetContent(deps, {})).rejects.toSatisfy(isPublicError);
  });

  it('rejects a traversal-shaped identifier', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    await expect(runGetContent(deps, { slug: '../../secret' })).rejects.toSatisfy(isPublicError);
  });

  it('reports a missing item as NOT_FOUND', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    await expect(runGetContent(deps, { slug: 'no-such-lesson' })).rejects.toSatisfy(
      (error: unknown) => isPublicError(error) && error.code === 'NOT_FOUND',
    );
  });
});

describe('list_learning_stages', () => {
  it('returns the eleven stages in authored order with real objectives', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runLearningStages(deps, {}));

    expect(payload.stageCount).toBe(11);
    expect(payload.stages.map((stage: Data) => stage.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(payload.stages[0].title).toBe('Linear Regression');
    expect(payload.stages[0].prerequisites).toEqual([]);
    expect(payload.stages[1].prerequisites[0].title).toBe('Linear Regression');
    expect(payload.stages[0].objectives.length).toBeGreaterThan(3);
    expect(payload.stages[0].simulation.key).toBe('line-fitter');
    expect(payload.stages[0].simulation.executableByMcp).toBe(false);
    expect(payload.stages[0].url).toBe('https://masterainow.com/stage/1');
  });

  it('localises titles and reports coverage for a translated locale', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runLearningStages(deps, { language: 'de' }));
    expect(payload.stages[0].title).toBe('Lineare Regression');
    expect(payload.stages[0].translationCoverage).toBeGreaterThan(0);
    expect(payload.stages[0].url).toBe('https://masterainow.com/de/stage/1');
  });

  it('can omit the per-card detail', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runLearningStages(deps, { includeCards: false }));
    expect(payload.stages[0].cards).toBeUndefined();
  });
});

describe('get_learning_path', () => {
  it('builds a beginner path in curriculum order', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetLearningPath(deps, { level: 'beginner' }));

    expect(payload.count).toBeGreaterThan(0);
    expect(payload.estimatedDurationMinutes).toBeGreaterThan(0);
    expect(payload.items.every((item: Data) => item.level === 'Beginner')).toBe(true);
    expect(payload.items.map((item: Data) => item.number)).toEqual(
      [...payload.items.map((item: Data) => item.number)].sort((a: number, b: number) => a - b),
    );
  });

  it('narrows by topic and marks the path as a recommendation', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetLearningPath(deps, { level: 'advanced', topic: 'attention' }));
    expect(payload.count).toBeGreaterThan(0);
    expect(payload.filteredByTopic).toBe(true);
    expect(payload.officialOrder).toBe(false);
    expect(payload.items[0].url).toMatch(/^https:\/\/masterainow\.com\/(de\/)?stage\/\d+$/);
  });

  it('returns an honest empty answer for an unknown topic', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const response = await runGetLearningPath(deps, { level: 'beginner', topic: 'quantumchromodynamics' });
    expect(data(response).count).toBe(0);
    expect(response.content[0]!.text).toContain('Known stage topics');
  });
});

describe('generate_quiz', () => {
  it('returns original questions with a valid answer key and citation', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGenerateQuiz(deps, { topic: 'attention', questionCount: 3 }));

    expect(payload.count).toBe(3);
    expect(payload.generatedQuestions).toEqual([]);
    for (const question of payload.questions) {
      expect(question.origin).toBe('masterai-now-original');
      expect(question.options.map((option: Data) => option.id)).toContain(question.correctOptionId);
      expect(question.explanation.length).toBeGreaterThan(10);
      expect(question.stage.url).toContain('/stage/');
    }
  });

  it('is deterministic for the same topic', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const first = data(await runGenerateQuiz(deps, { topic: 'tokenization', questionCount: 4 }));
    const second = data(await runGenerateQuiz(deps, { topic: 'tokenization', questionCount: 4 }));
    expect(first.questions.map((question: Data) => question.id)).toEqual(
      second.questions.map((question: Data) => question.id),
    );
  });

  it('respects the difficulty filter', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(
      await runGenerateQuiz(deps, { topic: 'model', difficulty: 'advanced', questionCount: 5 }),
    );
    expect(payload.questions.every((question: Data) => question.difficulty === 'Advanced')).toBe(
      true,
    );
  });

  it('falls back to the level instead of returning nothing', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(
      await runGenerateQuiz(deps, { topic: 'quantumchromodynamics', difficulty: 'beginner' }),
    );
    expect(payload.topicMatched).toBe(false);
    expect(payload.count).toBeGreaterThan(0);
    expect(payload.note).toContain('No published stage covers');
  });
});

describe('get_simulations', () => {
  it('lists all eleven playgrounds with concepts and stage URLs', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetSimulations(deps, {}));

    expect(payload.count).toBe(11);
    expect(payload.executableByMcp).toBe(false);
    expect(payload.simulations.every((simulation: Data) => simulation.executableByMcp === false)).toBe(
      true,
    );
    const keys = payload.simulations.map((simulation: Data) => simulation.slug);
    expect(keys).toContain('line-fitter');
    expect(keys).toContain('inference-vram');
  });

  it('filters by topic', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetSimulations(deps, { topic: 'attention' }));
    expect(payload.count).toBeGreaterThan(0);
    expect(payload.simulations[0].slug).toBe('attention-heatmap');
  });

  it('explains an empty result', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const response = await runGetSimulations(deps, { topic: 'quantumchromodynamics' });
    expect(data(response).count).toBe(0);
    expect(response.content[0]!.text).toContain('Known playgrounds');
  });
});

describe('get_simulation_details', () => {
  it('resolves a playground key', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runGetSimulationDetails(deps, { slug: 'attention-heatmap' }));

    expect(payload.slug).toBe('attention-heatmap');
    expect(payload.stage.number).toBe(7);
    expect(payload.parameters.length).toBeGreaterThan(2);
    expect(payload.expectedOutcomes.length).toBeGreaterThan(2);
    expect(payload.relatedLessons.length).toBeGreaterThan(0);
    expect(payload.executableByMcp).toBe(false);
  });

  it('also accepts a stage slug and a stage number', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    expect(data(await runGetSimulationDetails(deps, { slug: 'linear-regression' })).slug).toBe(
      'line-fitter',
    );
    expect(data(await runGetSimulationDetails(deps, { slug: '5' })).slug).toBe('bpe-tokenizer');
  });

  it('reports an unknown key as NOT_FOUND', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    await expect(runGetSimulationDetails(deps, { slug: 'nope' })).rejects.toSatisfy(isPublicError);
  });
});

describe('list_supported_languages', () => {
  it('reports the eight real locales with honest counts', async () => {
    const { deps } = makeHarness({ withSupabase: false });
    const payload = data(await runListLanguages(deps, {}));

    expect(payload.languageCount).toBe(8);
    expect(payload.sourceLanguage).toBe('en');
    expect(payload.articlesKnown).toBe(false);

    const english = payload.languages.find((language: Data) => language.code === 'en');
    expect(english.counts.stages).toBe(11);
    expect(english.counts.lessons).toBe(12);
    expect(english.counts.tools).toBe(6);
    expect(english.averageStageCoverage).toBe(100);

    const german = payload.languages.find((language: Data) => language.code === 'de');
    expect(german.counts.lessons).toBe(0);
    expect(german.counts.articles).toBeNull();
    expect(german.direction).toBe('ltr');

    const arabic = payload.languages.find((language: Data) => language.code === 'ar');
    expect(arabic.direction).toBe('rtl');
  });

  it('reports per-locale Guide counts from Supabase', async () => {
    const stub = stubFetch(() => ({ body: [{ locale: 'en' }, { locale: 'de' }] }));
    restores.push(stub.restore);

    const { deps } = makeHarness();
    const payload = data(await runListLanguages(deps, {}));
    expect(payload.articlesKnown).toBe(true);
    expect(payload.totalArticles).toBe(2);
    expect(payload.languages.find((language: Data) => language.code === 'en').counts.articles).toBe(1);
    expect(payload.languages.find((language: Data) => language.code === 'fr').counts.articles).toBe(0);
  });
});

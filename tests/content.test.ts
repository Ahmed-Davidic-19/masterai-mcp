import { describe, expect, it } from 'vitest';
import { contentIndex } from '../src/content/static-index';
import { localizeStage, stageCoverage } from '../src/content/localize';
import {
  blockToText,
  excerpt,
  localePath,
  postUrl,
  stageInLocale,
  stageUrl,
} from '../src/content/normalize';
import { dedupeHits, sortHits, sourcePriority } from '../src/content/deduplicate';
import { normalise, scoreDocument, toDocument } from '../src/content/search';
import type { SearchHit } from '../src/content/types';
import { SITE } from './helpers';

const stageOne = contentIndex.stages[0]!;

describe('URL helpers match the website routing', () => {
  it('keeps English unprefixed and prefixes other locales', () => {
    expect(localePath('en', '/stage/1')).toBe('/stage/1');
    expect(localePath('de', '/stage/1')).toBe('/de/stage/1');
    expect(localePath('de', '/')).toBe('/de');
  });

  it('builds absolute canonical URLs without double slashes', () => {
    expect(stageUrl('https://masterainow.com/', 'en', 3)).toBe('https://masterainow.com/stage/3');
    expect(postUrl(SITE, 'tr', 'token-nedir')).toBe(`${SITE}/tr/blog/token-nedir`);
  });
});

describe('block flattening', () => {
  it('renders every authored block type as text', () => {
    expect(blockToText({ type: 'paragraph', text: 'hi' })).toBe('hi');
    expect(blockToText({ type: 'list', items: ['a', 'b'] })).toBe('- a\n- b');
    expect(blockToText({ type: 'list', items: ['a'], ordered: true })).toBe('1. a');
    expect(blockToText({ type: 'formula', expression: 'y=wx+b', caption: 'a line' })).toContain('y=wx+b');
    expect(
      blockToText({ type: 'table', headers: ['h1', 'h2'], rows: [['a', 'b']] }),
    ).toBe('h1 | h2\na | b');
    expect(blockToText({ type: 'code', language: 'py', code: 'x=1' })).toBe('x=1');
    expect(blockToText({ type: 'callout', tone: 'info', title: 'T', text: 'body' })).toBe('T\nbody');
  });
});

describe('locale merging mirrors the website', () => {
  it('falls back to English field by field', () => {
    // A translation that only covers the stage title.
    const localised = localizeStage(stageOne, { title: 'Titel' });
    expect(localised.title).toBe('Titel');
    expect(localised.tagline).toBe(stageOne.tagline);
    expect(localised.cards[0]!.title).toBe(stageOne.cards[0]!.title);
    expect(localised.cards[0]!.blocks.length).toBe(stageOne.cards[0]!.blocks.length);

    // The shipped German file really does translate stage 1 (real data check).
    const german = contentIndex.translations.de?.[String(stageOne.id)];
    expect(german?.title).toBeTruthy();
    expect(localizeStage(stageOne, german).title).toBe(german?.title);
  });

  it('ignores a truncated quiz option list instead of desyncing the answer', () => {
    const card = stageOne.cards.find((candidate) => candidate.quiz)!;
    const localised = localizeStage(stageOne, {
      cards: { [card.id]: { quiz: { options: ['only one'] } } },
    });
    const mergedCard = localised.cards.find((candidate) => candidate.id === card.id)!;
    expect(mergedCard.quiz!.options).toEqual(card.quiz!.options);
    expect(mergedCard.quiz!.correctOptionId).toBe(card.quiz!.correctOptionId);
  });

  it('reports 100% coverage for English and a real percentage elsewhere', () => {
    const view = stageInLocale(contentIndex, stageOne, 'en');
    expect(view.coverage).toBe(100);
    expect(view.fullyTranslated).toBe(true);

    const germanView = stageInLocale(contentIndex, stageOne, 'de');
    expect(germanView.coverage).toBeGreaterThan(0);
    expect(germanView.coverage).toBeLessThanOrEqual(100);
    expect(stageCoverage(stageOne, undefined)).toBe(0);
  });
});

describe('excerpt', () => {
  it('centres the window on the first query term', () => {
    const text = `${'padding '.repeat(60)}tokenization happens here ${'tail '.repeat(60)}`;
    const result = excerpt(text, 'tokenization', 80);
    expect(result).toContain('tokenization');
    expect(result.length).toBeLessThan(120);
  });

  it('returns short text untouched', () => {
    expect(excerpt('short text', 'x')).toBe('short text');
  });
});

describe('search scoring and de-duplication', () => {
  const document = toDocument({
    id: 'stage:5',
    type: 'stage',
    language: 'en',
    title: 'BPE Tokenization',
    description: 'How a sub-word tokenizer works',
    tags: ['tokenizer', 'bpe'],
    url: `${SITE}/stage/5`,
    source: 'static',
    body: 'Byte-pair encoding merges frequent pairs.',
  });

  it('normalises accents and punctuation', () => {
    expect(normalise('  Türkçe, RÉSUMÉ!  ')).toBe('turkce resume');
  });

  it('scores title matches above body matches', () => {
    const titleScore = scoreDocument(document, 'bpe tokenization');
    const bodyScore = scoreDocument(document, 'merges');
    expect(titleScore).toBeGreaterThan(bodyScore);
    expect(scoreDocument(document, 'quantum')).toBe(0);
  });

  it('prefers static content when two sources tie', () => {
    const base: Omit<SearchHit, 'source' | 'id'> = {
      title: 'Same',
      description: 'x',
      excerpt: 'x',
      type: 'stage',
      language: 'en',
      url: `${SITE}/stage/5`,
      score: 10,
    };
    const merged = dedupeHits([
      { ...base, id: 'post:1', source: 'supabase' },
      { ...base, id: 'stage:5', source: 'static' },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.source).toBe('static');
    expect(sourcePriority('static')).toBeLessThan(sourcePriority('supabase'));
  });

  it('sorts by score then source', () => {
    const sorted = sortHits([
      { id: 'a', title: 'A', description: '', excerpt: '', type: 'stage', language: 'en', url: '/a', source: 'supabase', score: 2 },
      { id: 'b', title: 'B', description: '', excerpt: '', type: 'stage', language: 'en', url: '/b', source: 'static', score: 5 },
    ]);
    expect(sorted.map((hit) => hit.id)).toEqual(['b', 'a']);
  });
});

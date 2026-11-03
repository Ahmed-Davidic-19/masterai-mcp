import { describe, expect, it } from 'vitest';
import { contentIndex, staticContentFor } from '../src/content/static-index';
import { SUPPORTED_LOCALES } from '../src/content/types';
import { SITE } from './helpers';

/**
 * The generated index is the contract between the website and this server, so its
 * integrity is asserted here rather than trusted. A wrong stage count, a dangling
 * quiz answer or a missing translation file fails the suite.
 */

describe('generated content index', () => {
  it('contains the eleven published stages, ordered 1..11', () => {
    expect(contentIndex.stages).toHaveLength(11);
    expect(contentIndex.stages.map((stage) => stage.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('keeps every quiz answer key valid', () => {
    for (const stage of contentIndex.stages) {
      for (const card of stage.cards) {
        if (!card.quiz) continue;
        const ids = card.quiz.options.map((option) => option.id);
        expect(ids).toContain(card.quiz.correctOptionId);
        expect(card.quiz.explanation.length).toBeGreaterThan(10);
      }
    }
  });

  it('has one unique playground key per stage', () => {
    const keys = contentIndex.stages.map((stage) => stage.playground.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('attention-heatmap');
    expect(keys).toContain('line-fitter');
  });

  it('references only known modules', () => {
    const moduleIds = new Set(contentIndex.modules.map((module) => module.id));
    for (const stage of contentIndex.stages) expect(moduleIds.has(stage.moduleId)).toBe(true);
  });

  it('ships translation overlays only for real locales and stage ids', () => {
    for (const locale of Object.keys(contentIndex.translations)) {
      expect(SUPPORTED_LOCALES).toContain(locale);
      for (const key of Object.keys(contentIndex.translations[locale as 'de'] ?? {})) {
        expect(Number(key)).toBeGreaterThanOrEqual(1);
        expect(Number(key)).toBeLessThanOrEqual(11);
      }
    }
  });

  it('indexes the answer hub and the free tools', () => {
    expect(contentIndex.questions).toHaveLength(12);
    expect(contentIndex.tools).toHaveLength(6);
    expect(contentIndex.questions.every((question) => question.content.sources.length >= 2)).toBe(true);
    expect(contentIndex.tools.every((tool) => tool.content.faqs.length >= 4)).toBe(true);
  });

  it('produces canonical URLs on the real site origin', () => {
    const items = staticContentFor('en', SITE);
    expect(items.length).toBeGreaterThan(30);
    for (const item of items) {
      expect(item.url.startsWith(`${SITE}/`)).toBe(true);
      expect(item.url).not.toContain('//stage');
    }
    expect(items.find((item) => item.id === 'stage:7')?.url).toBe(`${SITE}/stage/7`);
    expect(items.find((item) => item.id === 'question:what-is-a-loss-function')?.url).toBe(
      `${SITE}/questions/what-is-a-loss-function`,
    );
  });
});

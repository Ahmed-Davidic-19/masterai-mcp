/**
 * Shared plumbing for the eight MCP tools.
 *
 * Design: every tool is a plain function `run(deps, input)` that returns a
 * serialisable object, plus a `render()` that turns it into readable Markdown for
 * the `content` array. Business logic therefore has no dependency on the MCP
 * transport and is unit-testable without a server.
 */

import type { AppConfig } from '../config/environment';
import type { UnifiedContentRepository } from '../repositories/unified.repository';
import type { StaticContentRepository } from '../repositories/static.repository';
import type { RateLimiter } from '../security/rate-limit';
import type { ContentType, Locale } from '../content/types';

export interface ToolDeps {
  config: AppConfig;
  staticRepo: StaticContentRepository;
  unified: UnifiedContentRepository;
  limiter: RateLimiter;
  /** Injected for tests so output is deterministic. */
  now?: () => Date;
}

export interface ToolResponse {
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
}

/** A single MCP tool result: structured data plus a human/LLM readable rendition. */
export function toolResponse(data: Record<string, unknown>, markdown: string): ToolResponse {
  return {
    content: [{ type: 'text', text: markdown.trim() }],
    structuredContent: data,
  };
}

const MAX_TEXT = 40_000;

/** Caps a payload and says so, instead of silently returning half a lesson. */
export function capText(value: string, limit = MAX_TEXT): { text: string; truncated: boolean } {
  if (value.length <= limit) return { text: value, truncated: false };
  return {
    text: `${value.slice(0, limit)}\n\n[…truncated: ${value.length - limit} more characters. Fetch the canonical URL for the full page.]`,
    truncated: true,
  };
}

export const typeLabel: Record<ContentType, string> = {
  stage: 'Stage',
  lesson: 'Answer',
  article: 'Guide',
  tool: 'Tool',
  simulation: 'Simulation',
  quiz: 'Quiz',
};

export const languageName = (locale: Locale): string =>
  ({ en: 'English', zh: '中文', hi: 'हिन्दी', es: 'Español', fr: 'Français', ar: 'العربية', tr: 'Türkçe', de: 'Deutsch' })[locale];

/** ISO date trimmed to the day: stable, readable and identical across locales. */
export function shortDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed).toISOString().slice(0, 10);
}

export function degradedNote(degraded: boolean, sources: readonly string[]): string | undefined {
  if (!degraded) return undefined;
  const staticOnly = sources.every((source) => source === 'static');
  return staticOnly
    ? 'Guides (Supabase) are temporarily unavailable, so this answer covers curriculum and answer-hub content only.'
    : 'One content source was unavailable; results may be incomplete.';
}

export function bullet(lines: readonly string[]): string {
  return lines.filter(Boolean).join('\n');
}

/** `- [Title](url) — type · tagline` */
export function linkLine(title: string, url: string, detail: string): string {
  return `- [${title}](${url}) — ${detail}`;
}

export const emptyHint = (what: string): string =>
  `No ${what} matched. Try a broader query (e.g. "tokenization", "attention", "fine-tuning"), drop the language filter, or call \`search_content\` first.`;

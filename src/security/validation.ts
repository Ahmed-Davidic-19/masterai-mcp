import { SUPPORTED_LOCALES, type ContentType, type Locale } from '../content/types';

/**
 * Input validation and pagination primitives shared by every tool.
 *
 * The Zod schemas a tool exposes are the first line of defence; this module is
 * the second — it enforces hard ceilings that must hold even if a schema is
 * changed carelessly, and it owns the cursor format so pagination cannot be used
 * to walk an unbounded result set.
 */

export const LIMITS = {
  /** Longest accepted search query, in characters. */
  query: 200,
  /** Default page size for list/search tools. */
  defaultPage: 8,
  /** Hard ceiling for any page, regardless of what the caller asks for. */
  maxPage: 25,
  /** Longest accepted slug/id. */
  identifier: 120,
  /** Longest accepted cursor. A base64 JSON blob of ~40 bytes fits easily. */
  cursor: 256,
} as const;

/**
 * Every content type the model knows about. `quiz` is included for internal
 * completeness, but it is not a stored document: quiz questions are produced by
 * `generate_quiz` from stage cards, so it must never appear in a search filter.
 */
export const CONTENT_TYPES: readonly ContentType[] = [
  'article',
  'lesson',
  'stage',
  'quiz',
  'simulation',
  'tool',
];

/** Content types a caller can actually filter on. */
export const TOOL_CONTENT_TYPES: readonly ContentType[] = [
  'article',
  'lesson',
  'stage',
  'simulation',
  'tool',
];

export const CONTENT_TYPE_DESCRIPTION =
  'article (published Guides post), lesson (answer-hub explainer), stage (curriculum stage), simulation (browser playground) or tool (AI tool page)';

/** Longest accepted language tag; unknown tags fall back to English. */
export const LANGUAGE_TAG_MAX = 16;

export const LANGUAGE_DESCRIPTION =
  'Locale code. Supported: en, zh, hi, es, fr, ar, tr, de. Defaults to en; any other value falls back to English and is reported as a fallback.';

export function isLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Resolves a requested locale, falling back to English.
 *
 * Never throws: an unknown language tag is a harmless client mistake, and the
 * website itself falls back to English field by field. `fallback` tells the
 * caller whether it happened, so a tool can say so instead of pretending.
 */
export function resolveLocale(value: string | undefined): { locale: Locale; fallback: boolean } {
  if (!value) return { locale: 'en', fallback: false };
  const normalised = value.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  if (isLocale(normalised)) return { locale: normalised, fallback: false };
  return { locale: 'en', fallback: true };
}

export function isContentType(value: string): value is ContentType {
  return (CONTENT_TYPES as readonly string[]).includes(value);
}

/** Trimmed query with a hard length cap. Empty after trim means "list everything". */
export function normaliseQuery(value: string | undefined): string {
  const trimmed = (value ?? '').replace(/\s+/g, ' ').trim();
  return trimmed.slice(0, LIMITS.query);
}

/** Page size: default when absent, clamped to the ceiling when too large. */
export function clampLimit(value: number | undefined, fallback = LIMITS.defaultPage): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  const integer = Math.floor(value);
  if (integer <= 0) return 1;
  return Math.min(integer, LIMITS.maxPage);
}

/** Identifiers come from an LLM, so they get a shape check before any lookup. */
export function isValidIdentifier(value: string): boolean {
  if (!value) return false;
  if (value.length > LIMITS.identifier) return false;
  // Ids are `type:key`; slugs are lowercase kebab-case. Together:
  return /^[A-Za-z0-9][A-Za-z0-9:_-]*$/.test(value);
}

/* ------------------------------------------------------------------ */
/* Cursors                                                             */
/* ------------------------------------------------------------------ */

export interface Cursor {
  /** Zero-based offset into the merged, sorted result set. */
  o: number;
  /** Fingerprint of the query the cursor was issued for. */
  h: string;
}

/** FNV-1a, 32-bit. Stable across isolates and runtimes (no crypto needed). */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeCursor(offset: number, queryFingerprint: string): string {
  return toBase64Url(JSON.stringify({ o: Math.max(0, Math.floor(offset)), h: queryFingerprint }));
}

/**
 * Decodes a cursor. Returns `null` for anything malformed — a bad cursor is a
 * client error, never a 500, and it can never be used to request a huge offset
 * because the caller also enforces `LIMITS.maxPage`.
 */
export function decodeCursor(value: string | undefined, queryFingerprint: string): Cursor | null {
  if (!value) return null;
  if (value.length > LIMITS.cursor) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(value)) as Partial<Cursor>;
    if (typeof parsed.o !== 'number' || !Number.isFinite(parsed.o) || parsed.o < 0) return null;
    if (typeof parsed.h !== 'string' || parsed.h !== queryFingerprint) return null;
    return { o: Math.floor(parsed.o), h: parsed.h };
  } catch {
    return null;
  }
}

/** Clamps an offset so a cursor cannot request an unbounded slice. */
export function clampOffset(offset: number, ceiling = 500): number {
  if (!Number.isFinite(offset) || offset < 0) return 0;
  return Math.min(Math.floor(offset), ceiling);
}

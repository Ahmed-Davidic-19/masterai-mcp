/**
 * Content model for the MasterAI Now MCP server.
 *
 * IMPORTANT — provenance. Every type below mirrors a type that already exists in
 * the masterainow.com repository (`src/lib/types.ts`, `src/content/tools/types.ts`,
 * `src/content/questions/types.ts`). They are duplicated here on purpose:
 *
 *  - the MCP Worker must not import Next.js runtime modules or path aliases
 *    (`@/lib/...`) — that would drag React/Next into the Worker bundle;
 *  - the generated index is a frozen, reviewable artefact, so its shape is
 *    declared locally rather than inherited from a moving source tree.
 *
 * `scripts/build-content-index.ts` validates the generated JSON against these
 * types, so a change in the website's content shape fails the build instead of
 * silently producing wrong answers.
 */

/** Locales genuinely shipped by masterainow.com (`src/i18n/registry.ts`). */
export const SUPPORTED_LOCALES = ['en', 'zh', 'hi', 'es', 'fr', 'ar', 'tr', 'de'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export type ModuleId = 'foundations' | 'data-representation' | 'llm-lifecycle';

/* ------------------------------------------------------------------ */
/* Curriculum blocks (identical union to the website)                  */
/* ------------------------------------------------------------------ */

export type ContentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'analogy'; title: string; text: string }
  | { type: 'list'; items: string[]; ordered?: boolean }
  | { type: 'code'; language: string; code: string }
  | { type: 'formula'; expression: string; caption?: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'callout'; tone: 'info' | 'warn' | 'success'; title: string; text: string };

export interface QuizOption {
  id: string;
  label: string;
}

/**
 * A one-click knowledge check. `correctOptionId` is genuinely public: the
 * website server-renders the correct option and the explanation into the
 * crawlable stage transcript (`src/components/StageTranscript.tsx`).
 */
export interface MicroQuiz {
  id: string;
  question: string;
  options: QuizOption[];
  correctOptionId: string;
  explanation: string;
}

export interface ReaderCard {
  id: string;
  eyebrow: string;
  title: string;
  hook: string;
  blocks: ContentBlock[];
  quiz?: MicroQuiz;
}

export type PlaygroundKey =
  | 'line-fitter'
  | 'perceptron-gate'
  | 'gradient-flow'
  | 'lsh-dedup'
  | 'bpe-tokenizer'
  | 'vector-space-3d'
  | 'attention-heatmap'
  | 'pretrain-sandbox'
  | 'lora-lab'
  | 'preference-tuner'
  | 'inference-vram';

export interface PlaygroundSpec {
  key: PlaygroundKey;
  name: string;
  description: string;
  controls: string[];
}

export interface Stage {
  id: number;
  slug: string;
  moduleId: ModuleId;
  title: string;
  tagline: string;
  summary: string;
  durationMinutes: number;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  keywords: string[];
  cards: ReaderCard[];
  playground: PlaygroundSpec;
}

export interface CurriculumModule {
  id: ModuleId;
  index: number;
  title: string;
  description: string;
  accent: string;
}

/* ------------------------------------------------------------------ */
/* Translation overlay (mirrors src/lib/types.ts StageTranslation)     */
/* ------------------------------------------------------------------ */

export interface BlockTranslation {
  text?: string;
  title?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  caption?: string;
}

export interface CardTranslation {
  eyebrow?: string;
  title?: string;
  hook?: string;
  blocks?: Record<string, BlockTranslation>;
  quiz?: { question?: string; options?: string[]; explanation?: string };
}

export interface StageTranslation {
  title?: string;
  tagline?: string;
  summary?: string;
  level?: Stage['level'];
  cards?: Record<string, CardTranslation>;
  playground?: { name?: string; description?: string; controls?: string[] };
}

/** `{ "1": StageTranslation, "2": ... }` — shape of `src/content/locales/<l>/index.json`. */
export type LocaleContentMap = Record<string, StageTranslation>;

/* ------------------------------------------------------------------ */
/* Questions hub (src/content/questions)                               */
/* ------------------------------------------------------------------ */

export type QuestionCategoryId =
  | 'ai-fundamentals'
  | 'machine-learning'
  | 'neural-networks'
  | 'deep-learning'
  | 'llms'
  | 'ai-engineering';

export type QuestionDemoKey =
  | 'neural-network'
  | 'backprop'
  | 'embedding'
  | 'self-attention'
  | 'temperature'
  | 'top-p'
  | 'sampling'
  | 'loss'
  | 'parameters';

export interface QuestionSubsection {
  heading: string;
  blocks: ContentBlock[];
}

export interface QuestionSection {
  id: string;
  heading: string;
  blocks: ContentBlock[];
  subsections?: QuestionSubsection[];
}

export interface QuestionSource {
  label: string;
  url: string;
}

export interface QuestionContent {
  title: string;
  metaTitle: string;
  description: string;
  directAnswer: string;
  summary: string;
  keywords: string[];
  sections: QuestionSection[];
  demo?: { title: string; description: string };
  sources: QuestionSource[];
}

export interface QuestionRecord {
  slug: string;
  category: QuestionCategoryId;
  order: number;
  stageIds: number[];
  tools: string[];
  related: string[];
  demo?: QuestionDemoKey;
  updatedAt: string;
  /** English canonical answer. Only English Q&A files exist today. */
  content: QuestionContent;
}

/* ------------------------------------------------------------------ */
/* Free tools hub (src/content/tools)                                  */
/* ------------------------------------------------------------------ */

export interface ToolSection {
  id: string;
  heading: string;
  blocks: ContentBlock[];
}

export interface ToolContent {
  title: string;
  metaTitle: string;
  description: string;
  lead: string;
  sections: ToolSection[];
  faqs: { question: string; answer: string }[];
  keywords: string[];
}

export interface ToolRecord {
  slug: string;
  stageIds: number[];
  related: string[];
  order: number;
  glyph: string;
  /** English canonical explanation. Only `en.ts` exists today. */
  content: ToolContent;
}

/* ------------------------------------------------------------------ */
/* Generated index                                                     */
/* ------------------------------------------------------------------ */

export interface IndexedLocale {
  code: Locale;
  label: string;
  bcp47: string;
  dir: 'ltr' | 'rtl';
}

export interface ContentIndex {
  generatedAt: string;
  /** Provenance so a reviewer can tell exactly which source produced this file. */
  source: {
    repo: string;
    stageFiles: number;
    questionFiles: number;
    toolFiles: number;
    localeFiles: number;
  };
  locales: IndexedLocale[];
  modules: CurriculumModule[];
  stages: Stage[];
  questions: QuestionRecord[];
  tools: ToolRecord[];
  /** Raw translation overlays keyed by locale, then stage id. */
  translations: Partial<Record<Locale, LocaleContentMap>>;
}

/* ------------------------------------------------------------------ */
/* Unified MCP content model                                           */
/* ------------------------------------------------------------------ */

export type ContentType = 'article' | 'lesson' | 'stage' | 'quiz' | 'simulation' | 'tool';

export type ContentSource = 'static' | 'supabase';

/** What every tool result is built from. */
export interface MasterAIContent {
  /** Stable id: `stage:7`, `question:what-is-a-neural-network`, `post:<uuid>`. */
  id: string;
  slug: string;
  title: string;
  description: string;
  /** Plain-text body (markdown for Supabase posts). */
  content: string;
  type: ContentType;
  language: Locale;
  category?: string;
  tags?: string[];
  /** Absolute canonical URL on masterainow.com. */
  url: string;
  source: ContentSource;
  updatedAt?: string;
  /** Stage numbers this item belongs to, when the source declares them. */
  stageIds?: number[];
  /** Free-form extra fields for type-specific tool output. */
  extra?: Record<string, unknown>;
}

export interface SearchHit {
  id: string;
  title: string;
  description: string;
  excerpt: string;
  type: ContentType;
  language: Locale;
  category?: string;
  tags?: string[];
  url: string;
  source: ContentSource;
  updatedAt?: string;
  score: number;
}

export interface SearchPage {
  results: SearchHit[];
  total: number;
  nextCursor?: string;
  /** True when one backend was unavailable; results are then partial. */
  degraded: boolean;
}

export interface ContentPage {
  items: MasterAIContent[];
  total: number;
  nextCursor?: string;
  degraded: boolean;
}

/**
 * Build-time content indexer.
 *
 *   npm run index:content          # regenerate src/index/generated/content-index.json
 *   npm run index:content -- --check   # fail if the committed index is stale (CI)
 *
 * WHY A BUILD STEP
 * ----------------
 * The MCP Worker must not import Next.js modules, React components or the
 * website's `@/` path aliases. So the *content* (which is plain typed data in the
 * website repo) is read once, validated, normalised and frozen into a JSON index
 * the Worker imports statically. Nothing else from the website is copied.
 *
 * The script imports the authored TypeScript directly through `tsx`, which means
 * the index is generated from the same single source of truth the website
 * renders — not from a hand-maintained duplicate.
 *
 * SOURCE DISCOVERY
 * ----------------
 * `MASTERAI_CONTENT_SOURCE` wins; otherwise the script walks up from this file
 * looking for a directory that contains `src/content/stages/stage-01.ts`
 * (checked against the usual sibling layouts).
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type {
  ContentIndex,
  CurriculumModule,
  IndexedLocale,
  Locale,
  LocaleContentMap,
  QuestionContent,
  QuestionRecord,
  Stage,
  ToolContent,
  ToolRecord,
  QuestionCategoryId,
  QuestionDemoKey,
} from '../src/content/types';
import { SUPPORTED_LOCALES } from '../src/content/types';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');
const OUTPUT = resolve(PROJECT_ROOT, 'src/index/generated/content-index.json');

const STAGE_FILES = [
  'stage-01',
  'stage-02',
  'stage-03',
  'stage-04',
  'stage-05',
  'stage-06',
  'stage-07',
  'stage-08',
  'stage-09',
  'stage-10',
  'stage-11',
] as const;

/**
 * Locale registry — copied verbatim from the website's `src/i18n/registry.ts`
 * (labels, BCP-47 tags and direction). Identifiers only, no prose, so it cannot
 * drift the way translated content can.
 */
const LOCALE_REGISTRY: IndexedLocale[] = [
  { code: 'en', label: 'English', bcp47: 'en', dir: 'ltr' },
  { code: 'zh', label: '中文', bcp47: 'zh-Hans', dir: 'ltr' },
  { code: 'hi', label: 'हिन्दी', bcp47: 'hi', dir: 'ltr' },
  { code: 'es', label: 'Español', bcp47: 'es', dir: 'ltr' },
  { code: 'fr', label: 'Français', bcp47: 'fr', dir: 'ltr' },
  { code: 'ar', label: 'العربية', bcp47: 'ar', dir: 'rtl' },
  { code: 'tr', label: 'Türkçe', bcp47: 'tr', dir: 'ltr' },
  { code: 'de', label: 'Deutsch', bcp47: 'de', dir: 'ltr' },
];

/**
 * Curriculum modules — copied verbatim from the website's
 * `src/lib/curriculum.ts` (that file imports stages through `@/` aliases, which a
 * plain `tsx` run cannot resolve, so the three module records live here).
 * `assertIndex()` below fails the build if a stage references an unknown module,
 * which is the only way this list can go stale.
 */
const MODULES: CurriculumModule[] = [
  {
    id: 'foundations',
    index: 1,
    title: 'Module 1 — Foundations',
    description:
      'Build intuition for learning itself: fitting a line, bending it into a decision, and assigning blame across layers.',
    accent: 'brand',
  },
  {
    id: 'data-representation',
    index: 2,
    title: 'Module 2 — Data & Representation',
    description:
      'Everything a model knows comes from its data. Deduplicate the corpus, tokenize it, and place meaning in vector space.',
    accent: 'accent',
  },
  {
    id: 'llm-lifecycle',
    index: 3,
    title: 'Module 3 — Transformer & LLM Lifecycle',
    description:
      'From attention to alignment to inference: the five steps that turn raw text into a served assistant.',
    accent: 'signal',
  },
];

function fail(message: string): never {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function locateSource(): string {
  const explicit = process.env.MASTERAI_CONTENT_SOURCE?.trim();
  if (explicit) {
    const resolved = resolve(explicit);
    if (!existsSync(join(resolved, 'src/content/stages/stage-01.ts'))) {
      fail(`MASTERAI_CONTENT_SOURCE=${explicit} does not look like the MasterAI Now repo.`);
    }
    return resolved;
  }

  const candidates = [
    resolve(PROJECT_ROOT, '../masterainowgame'),
    resolve(PROJECT_ROOT, '../../masterainowgame'),
    resolve(PROJECT_ROOT, '../masterainow'),
    resolve(PROJECT_ROOT, '../../masterainow'),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'src/content/stages/stage-01.ts'))) return candidate;
  }

  fail(
    [
      'Could not find the MasterAI Now website checkout.',
      'Set MASTERAI_CONTENT_SOURCE=/absolute/path/to/masterainowgame and re-run.',
      `Looked in: ${candidates.join(', ')}`,
    ].join('\n'),
  );
}

async function importTs(path: string): Promise<Record<string, unknown>> {
  return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Finds the single exported stage object in a `stage-NN.ts` module. */
function pickStage(module_: Record<string, unknown>, file: string): Stage {
  const candidate = Object.values(module_).find(
    (value) => isRecord(value) && typeof value.id === 'number' && Array.isArray(value.cards),
  );
  if (!candidate) fail(`${file} does not export a Stage object (expected an object with id + cards).`);
  return candidate as unknown as Stage;
}

async function loadStages(source: string): Promise<Stage[]> {
  const stages: Stage[] = [];
  for (const name of STAGE_FILES) {
    const path = join(source, 'src/content/stages', `${name}.ts`);
    if (!existsSync(path)) fail(`Missing stage file: ${path}`);
    stages.push(pickStage(await importTs(path), name));
  }
  return stages.sort((a, b) => a.id - b.id);
}

async function loadQuestions(source: string): Promise<QuestionRecord[]> {
  const registryPath = join(source, 'src/data/questions.ts');
  const contentPath = join(source, 'src/content/questions/en/index.ts');
  if (!existsSync(registryPath) || !existsSync(contentPath)) {
    fail(`Missing question registry or English content: ${registryPath}, ${contentPath}`);
  }

  const registry = await importTs(registryPath);
  const defs = registry.questionDefs;
  if (!Array.isArray(defs)) fail('src/data/questions.ts did not export `questionDefs`.');

  const contentModule = await importTs(contentPath);
  const contentMap = contentModule.en;
  if (!isRecord(contentMap)) fail('src/content/questions/en/index.ts did not export `en`.');

  const records: QuestionRecord[] = [];
  for (const raw of defs) {
    if (!isRecord(raw)) continue;
    const slug = String(raw.slug ?? '');
    const content = contentMap[slug];
    if (!slug) fail('A question definition is missing its slug.');
    if (!isRecord(content)) fail(`Question "${slug}" has no English content object.`);

    const typed = content as unknown as QuestionContent;
    // Same publication gate as the website (`isCompleteQuestionContent`).
    if (typed.sections.length < 4) fail(`Question "${slug}" has fewer than 4 sections.`);
    if (typed.sources.length < 2) fail(`Question "${slug}" has fewer than 2 sources.`);

    records.push({
      slug,
      category: raw.category as QuestionCategoryId,
      order: Number(raw.order ?? 0),
      stageIds: Array.isArray(raw.stageIds) ? raw.stageIds.map(Number) : [],
      tools: Array.isArray(raw.tools) ? raw.tools.map(String) : [],
      related: Array.isArray(raw.related) ? raw.related.map(String) : [],
      ...(typeof raw.demo === 'string' ? { demo: raw.demo as QuestionDemoKey } : {}),
      updatedAt: String(raw.updatedAt ?? ''),
      content: typed,
    });
  }

  return records.sort((a, b) => a.order - b.order);
}

async function loadTools(source: string): Promise<ToolRecord[]> {
  const registryPath = join(source, 'src/data/tools.ts');
  const contentPath = join(source, 'src/content/tools/en.ts');
  if (!existsSync(registryPath) || !existsSync(contentPath)) {
    fail(`Missing tool registry or English content: ${registryPath}, ${contentPath}`);
  }

  const registry = await importTs(registryPath);
  const defs = registry.toolDefs;
  if (!Array.isArray(defs)) fail('src/data/tools.ts did not export `toolDefs`.');

  const contentMap = (await importTs(contentPath)).en;
  if (!isRecord(contentMap)) fail('src/content/tools/en.ts did not export `en`.');

  const records: ToolRecord[] = [];
  for (const raw of defs) {
    if (!isRecord(raw)) continue;
    const slug = String(raw.slug ?? '');
    const content = contentMap[slug];
    if (!slug) fail('A tool definition is missing its slug.');
    if (!isRecord(content)) fail(`Tool "${slug}" has no English content object.`);

    const typed = content as unknown as ToolContent;
    if (typed.sections.length < 3) fail(`Tool "${slug}" has fewer than 3 sections.`);
    if (typed.faqs.length < 4) fail(`Tool "${slug}" has fewer than 4 FAQs.`);

    records.push({
      slug,
      stageIds: Array.isArray(raw.stageIds) ? raw.stageIds.map(Number) : [],
      related: Array.isArray(raw.related) ? raw.related.map(String) : [],
      order: Number(raw.order ?? 0),
      glyph: String(raw.glyph ?? ''),
      content: typed,
    });
  }

  return records.sort((a, b) => a.order - b.order);
}

async function loadTranslations(source: string): Promise<Partial<Record<Locale, LocaleContentMap>>> {
  const translations: Partial<Record<Locale, LocaleContentMap>> = {};
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    const path = join(source, 'src/content/locales', locale, 'index.json');
    if (!existsSync(path)) {
      console.warn(`  ! no translation file for "${locale}" (stage content stays English)`);
      continue;
    }
    const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    if (!isRecord(raw)) fail(`${path} is not a JSON object keyed by stage id.`);
    translations[locale] = raw as LocaleContentMap;
  }
  return translations;
}

/** Structural integrity — a broken index must fail the build, not the tool call. */
function assertIndex(
  stages: Stage[],
  questions: QuestionRecord[],
  tools: ToolRecord[],
  translations: Partial<Record<Locale, LocaleContentMap>>,
): void {
  const moduleIds = new Set(MODULES.map((module) => module.id));
  const stageIds = new Set<number>();
  const stageSlugs = new Set<string>();
  const playgroundKeys = new Set<string>();

  stages.forEach((stage, position) => {
    if (stage.id !== position + 1) fail(`Stage ids must be contiguous from 1; found ${stage.id}.`);
    if (stageIds.has(stage.id)) fail(`Duplicate stage id ${stage.id}.`);
    if (stageSlugs.has(stage.slug)) fail(`Duplicate stage slug "${stage.slug}".`);
    if (!moduleIds.has(stage.moduleId)) fail(`Stage ${stage.id} references unknown module "${stage.moduleId}".`);
    if (playgroundKeys.has(stage.playground.key)) {
      fail(`Duplicate playground key "${stage.playground.key}" (simulations must be unique).`);
    }
    stageIds.add(stage.id);
    stageSlugs.add(stage.slug);
    playgroundKeys.add(stage.playground.key);

    for (const card of stage.cards) {
      const quiz = card.quiz;
      if (!quiz) continue;
      // The website's transcript publishes the answer, so a dangling id would be
      // a real content bug — refuse to ship it.
      if (!quiz.options.some((option) => option.id === quiz.correctOptionId)) {
        fail(`Quiz ${quiz.id} in stage ${stage.id} has correctOptionId not present in options.`);
      }
    }
  });

  const questionSlugs = new Set(questions.map((question) => question.slug));
  for (const question of questions) {
    for (const related of question.related) {
      if (!questionSlugs.has(related)) {
        warn(`question "${question.slug}" links to unknown related slug "${related}"`);
      }
    }
    for (const stageId of question.stageIds) {
      if (!stageIds.has(stageId)) fail(`question "${question.slug}" references stage ${stageId}.`);
    }
  }

  const toolSlugs = new Set(tools.map((tool) => tool.slug));
  for (const tool of tools) {
    for (const stageId of tool.stageIds) {
      if (!stageIds.has(stageId)) fail(`tool "${tool.slug}" references stage ${stageId}.`);
    }
    for (const related of tool.related) {
      if (!toolSlugs.has(related)) fail(`tool "${tool.slug}" links to unknown tool "${related}".`);
    }
  }

  for (const [locale, map] of Object.entries(translations)) {
    for (const key of Object.keys(map ?? {})) {
      if (!stageIds.has(Number(key))) fail(`translations[${locale}] has unknown stage key "${key}".`);
    }
  }
}

function warn(message: string): void {
  console.warn(`  ! ${message}`);
}

async function build(): Promise<{ index: ContentIndex; bytes: number }> {
  const source = locateSource();
  console.log(`› reading MasterAI Now content from ${source}`);

  const stages = await loadStages(source);
  const questions = await loadQuestions(source);
  const tools = await loadTools(source);
  const translations = await loadTranslations(source);
  assertIndex(stages, questions, tools, translations);

  const index: ContentIndex = {
    generatedAt: new Date().toISOString(),
    source: {
      repo: basename(source),
      stageFiles: stages.length,
      questionFiles: questions.length,
      toolFiles: tools.length,
      localeFiles: Object.keys(translations).length,
    },
    locales: LOCALE_REGISTRY,
    modules: MODULES,
    stages,
    questions,
    tools,
    translations,
  };

  const json = `${JSON.stringify(index)}\n`;
  return { index, bytes: Buffer.byteLength(json, 'utf8') };
}

function summarise(index: ContentIndex, bytes: number): void {
  const cards = index.stages.reduce((sum, stage) => sum + stage.cards.length, 0);
  const quizzes = index.stages.reduce(
    (sum, stage) => sum + stage.cards.filter((card) => Boolean(card.quiz)).length,
    0,
  );
  console.log(`› ${index.stages.length} stages · ${cards} cards · ${quizzes} quizzes`);
  console.log(`› ${index.questions.length} Q&A articles · ${index.tools.length} free tools`);
  console.log(`› ${index.stages.length} simulations · ${Object.keys(index.translations).length} translated locales`);
  console.log(`› payload ${(bytes / 1024).toFixed(1)} KiB of JSON`);
  if (bytes > 2_000_000) {
    warn('index is larger than 2 MB — check the Cloudflare Worker bundle size limits');
  }
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const pretty = process.argv.includes('--pretty');
  const { index, bytes } = await build();
  const json = `${JSON.stringify(index, null, pretty ? 2 : 0)}\n`;
  summarise(index, bytes);

  if (check) {
    if (!existsSync(OUTPUT)) fail('src/index/generated/content-index.json is missing. Run `npm run index:content`.');
    const current = await readFile(OUTPUT, 'utf8');
    // `generatedAt` is the only field expected to move on every run, so it is
    // normalised away before comparing; everything else must match byte for byte.
    let normalised = json;
    try {
      const parsed = JSON.parse(current) as ContentIndex;
      normalised = `${JSON.stringify({ ...index, generatedAt: parsed.generatedAt })}\n`;
    } catch {
      fail('src/index/generated/content-index.json is not valid JSON.');
    }
    if (current !== normalised) {
      fail(
        [
          'The committed content index is out of date with the website content.',
          'Run `npm run index:content`, review the diff and commit the result.',
        ].join('\n'),
      );
    }
    console.log('✓ content index is up to date');
    return;
  }

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, json, 'utf8');
  console.log(`✓ wrote ${OUTPUT}`);
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
});

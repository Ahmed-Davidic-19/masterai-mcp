# Content integration

This document answers one question: **what content does the MCP server serve, where does it come
from, and how do you change it safely?**

## 1. What is indexed (the allow-list)

Only these files are read, and only at build time:

| Source file(s) | Becomes | Notes |
| --- | --- | --- |
| `src/content/stages/stage-01.ts` … `stage-11.ts` | 11 `stage` items + 11 `simulation` items + 55 `quiz` records | full English text, quizzes, playground metadata |
| `src/data/questions.ts` + `src/content/questions/en/*.ts` | 12 `lesson` items | English canonical answers with sources |
| `src/data/tools.ts` + `src/content/tools/en.ts` | 6 `tool` items | English explanation + FAQ |
| `src/content/locales/<locale>/index.json` (7 files) | translation overlays | merged at request time, field by field |

Explicitly **not** read: `src/app/**` (React), `src/components/**`, `src/lib/**` (runtime code),
`src/messages/**` (UI chrome), `.env*`, `supabase/**`, `tests/**`, `public/**`.

Nothing is copied into this repository except the generated JSON. There is no scraping, no HTML
parsing, and no Next.js runtime in the Worker.

## 2. How the index is produced

```bash
npm run index:content               # writes src/index/generated/content-index.json
npm run index:content -- --check    # verify the committed file is current (CI)
npm run index:content -- --pretty   # same output, indented (for review diffs)
```

`scripts/build-content-index.ts`:

1. **Locates the website checkout.** `MASTERAI_CONTENT_SOURCE` wins, otherwise it tries
   `../masterainowgame`, `../../masterainowgame`, `../masterainow`, `../../masterainow`, and fails
   with an explicit message listing the paths it tried.
2. **Imports the authored TypeScript** through `tsx` (dynamic `import()` of each file), so the index
   is generated from the single source of truth — not a hand-maintained duplicate. The stage files
   only use `import type`, which is erased, so no `@/` alias resolution is needed.
3. **Validates before writing.** Any of these aborts the build:
   * stage ids not contiguous from 1, duplicate ids or slugs, duplicate playground keys;
   * a stage referencing an unknown module id;
   * a quiz whose `correctOptionId` is not among its options (the site publishes the answer, so a
     dangling id is a real content bug);
   * a question with fewer than 4 sections or fewer than 2 sources (the website publication gate);
   * a tool with fewer than 3 sections or fewer than 4 FAQs;
   * a question/tool referencing a non-existent stage id;
   * a translation file with a key that is not a stage id.
   Non-fatal issues (a `related` slug that does not exist, a missing locale file, an index larger than
   2 MB) print a warning.
4. **Writes deterministic output.** Same source in, same bytes out, except `generatedAt`. That is what
   makes `--check` meaningful.

## 3. Index shape

```ts
{
  generatedAt: string,
  source: { repo, stageFiles, questionFiles, toolFiles, localeFiles },
  locales: [{ code, label, bcp47, dir }],        // the 8 from src/i18n/registry.ts
  modules: [{ id, index, title, description, accent }],
  stages: Stage[],                               // exactly the website's Stage type
  questions: QuestionRecord[],                   // registry fields + English content
  tools: ToolRecord[],
  translations: { [locale]: { [stageId]: StageTranslation } }
}
```

Two pieces of registry data live in the script rather than being imported: the three module records
(`src/lib/curriculum.ts` imports stages through `@/` aliases) and the locale labels/BCP-47 tags. Both
are identifier-level data, and `assertIndex()` fails if a stage references an unknown module, so they
cannot silently drift.

## 4. Publication rules (mirrored, not reinvented)

| Content | Rule enforced by this server |
| --- | --- |
| Guides (`posts`) | Always `is_published=eq.true` **and** `published_at=lte.<now>` — on top of the RLS policy that already enforces it. `select` lists public columns only. |
| Stages | Public in every locale; missing translations fall back to English field by field. |
| Answer hub / tools | English only (that is what exists); reported as `language: "en"` with the English canonical URL even when the caller asks for `de`. |
| Drafts / scheduled posts | Never returned. A direct lookup by id/slug returns `NOT_FOUND`, not a partial row. |

## 5. Duplicate handling

Two sources could theoretically describe the same page. The rule (`src/content/deduplicate.ts`):

1. Items are the same content when they share **canonical URL + content type**, or the same **id**.
   Type is part of the key because a stage and its playground share the stage URL but are different
   resources.
2. The winner is the highest search score; ties go to **static before supabase**, then to the
   alphabetically smaller id.

Why static wins a tie: the bundle is what the website rendered at build time, so it is the canonical
copy of a lesson. In practice Supabase currently only holds Guides, which have no static counterpart,
so no real article is ever discarded.

## 6. Locales

* Translation overlays are merged with the website's own algorithm (`src/content/localize.ts`, a port
  of `src/lib/localize.ts`): field-level fallback, arrays only replaced when the length matches, and
  `code` / `formula.expression` / ids never translated.
* `translationCoverage` per stage is computed with the same accounting as the site, so the number in
  `list_learning_stages` matches the percentage a visitor sees.
* Reality today: stage 1 is fully translated in all seven non-English locales; stages 2–11 have only
  title, tagline and summary (~2–3% each). Average ≈ 12%. That is reported, not hidden.
* Search in a non-English locale ranks translated titles but matches English bodies, because that is
  the content that exists.

## 7. Adding or changing content

| Change in the website repo | What to do here |
| --- | --- |
| Edit a stage card / quiz / playground | `npm run index:content`, run `npm test`, review the JSON diff, deploy |
| Add a stage | Add `stage-12.ts` **and** register it in the website curriculum; here, add `'stage-12'` to `STAGE_FILES` in the script. Tools pick up the new stage with no code change. |
| Add an answer or a tool | Nothing here (the indexer reads the registry arrays). Re-index. |
| Publish a Guide | Nothing at all — it is read from Supabase at request time (≤60 s cache) |
| Change the languages | Update `LOCALE_REGISTRY` in the script **and** `SUPPORTED_LOCALES` in `src/content/types.ts`, then re-index and run the tests |
| Rename a slug | Old links break. The website owns slug stability; this server never rewrites URLs |

`npm run build` runs `index:content:check` first, so a stale index cannot be deployed by accident
(provided CI uses `npm run build`).

## 8. What breaks if the website changes shape

`src/content/types.ts` is a local mirror of the website content types. If a field is renamed there,
the JSON will not match and the TypeScript build (`npm run typecheck`) or a test fails — which is the
intended behaviour: a loud failure instead of a tool returning wrong answers.

The response to such a change is: update `src/content/types.ts`, update `normalize.ts` (or the tool
that consumes the field), re-index, and re-run `npm test`.

## 9. Size and limits

* Current payload: ~352 KiB of JSON, ~1.74 MiB Worker bundle, ~359 KiB gzipped.
* The script warns above 2 MB; the Workers free plan allows 3 MiB **compressed**.
* `get_content` caps a single document at 40 000 characters and appends a truncation notice with the
  canonical URL. The largest stage renders at roughly 7 000 characters.

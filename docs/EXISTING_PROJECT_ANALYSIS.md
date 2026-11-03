# Existing project analysis — masterainow.com

Date of inspection: 2026-11-03. Everything below was read from the actual website checkout at
`/Users/serif/Desktop/Vibe_Coding_Projects/masterainowgame` (git working tree, not a clone of a
template). Where a fact could not be established, it is listed under
[§13 Unresolved items](#13-unresolved-items) instead of being guessed.

Nothing in this repository modifies that checkout. It is read once, at build time, by
`scripts/build-content-index.ts`.

---

## 1. Technology stack

| Item | Value | Source |
| --- | --- | --- |
| Framework | Next.js **14.2.35** (App Router, RSC, route handlers) | `package.json` |
| React | **18.3.1** | `package.json` |
| TypeScript | **5.6.3** (`strict` off in tsconfig, see note) | `package.json`, `tsconfig.json` |
| Node requirement | `>=20.0.0` | `package.json` `engines` |
| Package manager | **npm** (`package-lock.json`, 587 KB) | repo root |
| i18n | `next-intl` 3.26.3, `localePrefix: 'as-needed'` | `src/i18n/*`, `README.md` |
| Styling | Tailwind 3.4.14 + PostCSS 8.4.47 | `tailwind.config.ts` |
| Data | `@supabase/supabase-js` 2.45.4, `@supabase/ssr` 0.5.2 | `package.json` |
| Payments | `@polar-sh/sdk` ^0.49.0, `standardwebhooks` | `package.json` |
| Visuals | `three` 0.169.0, `@react-three/fiber` 8.17.10, `@react-three/drei` 9.114.3, `framer-motion` 11.11.9 | `package.json` |
| State | `zustand` 4.5.5 (UI only; progress lives in Supabase) | `src/lib/store.ts` |
| Markdown | `react-markdown` 9, `remark-gfm`, `rehype-slug`, `github-slugger` | `package.json` |
| Hosting | **Cloudflare Workers** via `@opennextjs/cloudflare` **1.15.1**, `wrangler` ^4.132.0 | `wrangler.jsonc`, `open-next.config.ts` |
| Tests | `tsx --test tests/*.test.ts` (node:test) | `package.json` |

**Build scripts** (`package.json`): `dev`, `build` (next), `lint`, `typecheck`, `test`, `cf:build`
(opennextjs-cloudflare build), `preview`, `deploy`, `upload`, `cf-typegen`, `db:sql`, `db:check`,
`env:check`, `content:check`, `messages:check`, `translate:content`, `seed:blog`, `snapshot:prices`,
`webhook:paid`, `webhook:refund`.

## 2. Project architecture

```
src/app/[locale]/…        marketing, /stage/[id], /questions/[slug], /tools/[slug],
                          /blog/[slug], /certificate, legal pages (SSG × 8 locales)
src/app/api/…             og, og/certificate, certificates, checkout, webhooks/polar,
                          me/premium, revalidate, indexnow/[key]
src/components/           reader, StagePlayground gate, 11 playgrounds, tools, blog, consent, ads
src/content/stages/       stage-01.ts … stage-11.ts  (typed data, the curriculum)
src/content/locales/      <locale>/index.json  (translation overlays)
src/content/questions/    en/*.ts  (answer hub, English only today)
src/content/tools/        en.ts    (free-tool prose, English only today)
src/data/                 questions.ts, tools.ts, models.ts, gpus.ts, ai-snapshot.ts
src/lib/                  curriculum, localize, blog(+core), seo, progress, polar, premium, supabase/*
src/messages/<locale>.json  UI strings (279 keys, parity-checked)
supabase/migrations/      profiles/progress/purchases/certificates + functions, then posts
supabase/tests/           rls_premium.sql, rls_posts.sql
scripts/                  content tooling, message parity, signed webhook sender, seeders
```

Key architectural facts that the MCP server had to respect:

* **Curriculum as data.** Every stage is a typed object (`src/lib/types.ts` → `Stage`). Routing,
  sitemap, JSON-LD, progress totals and the certificate gate all read `src/lib/curriculum.ts`, so
  the stage list is authoritative and ordered.
* **Dual-stage lesson UI.** `StageReader` gates each card behind a micro-quiz; `StagePlayground` is
  lazy-loaded after the reader is finished. The playground is the “simulation”.
* **Server-rendered transcript.** `StageTranscript` renders every card, the quiz question, the
  **correct option** and the explanation into crawlable HTML. This is why quiz answer keys are
  public data, not protected assessment material.
* **No ISR for the blog.** Cloudflare Workers Static Assets keeps a read-only incremental cache, so
  blog pages are `force-dynamic` and read Postgres per request.

### Cloudflare configuration (`wrangler.jsonc`)

```jsonc
name: "masterainow"
main: ".open-next/worker.js"
compatibility_date: "2025-12-01"
compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"]
assets: { directory: ".open-next/assets", binding: "ASSETS" }
observability: { enabled: true }
routes: [{ pattern: "masterainow.com", custom_domain: true }]
```

### Environment variable structure

* `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_POLAR_CHECKOUT_URL` — inlined at `next build`, so
  they must exist as Cloudflare **build variables**.
* `SUPABASE_SERVICE_ROLE_KEY`, `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`,
  `CERTIFICATE_SIGNING_SECRET`, `REVALIDATE_SECRET`, `INDEXNOW_KEY`, `POLAR_SERVER` — runtime Worker
  **secrets** (`wrangler secret put`).
* Local: `.env.local` for `next dev`; `.dev.vars` for `opennextjs-cloudflare preview`.
* Validation lives in `src/lib/env.ts`; a missing Supabase pair shows a visible configuration error
  rather than silently degrading.

## 3. Supabase configuration and actual schema

Project in `.env.local`: `https://hucwfqdvajcpkbjmmwjp.supabase.co` (see §13 about prod vs dev).
Clients: `src/lib/supabase/{browser,server,admin,middleware}.ts`. Browser/SSR use the anon key +
cookies; only server-side writes (premium, purchases, certificates) use the service role.

Migrations (applied in order):

| File | Objects |
| --- | --- |
| `20260920120000_auth_premium_progress.sql` | `profiles`, `progress`, `purchases`, `certificates` + RLS |
| `20260920120001_premium_functions.sql` | `complete_item()`, `reset_items()`, `recompute_premium()`, `claim_purchases()` |
| `20261021130000_blog_posts.sql` | `posts` + RLS + indexes + `touch_posts_updated_at()` |

`posts` — the only table this MCP server reads:

```sql
id uuid pk, locale text (check in 8 codes), slug text, translation_key text,
title text, excerpt text, content_md text, category text default 'guides',
tags text[] default '{}', related_stage int null (1..11), related_tool text null,
faq jsonb default '[]', author_name text, is_published boolean default false,
published_at timestamptz null, updated_at timestamptz default now(),
unique(locale, slug)
```

RLS on `posts`: exactly one policy, `for select to anon, authenticated using (is_published = true and
published_at is not null and published_at <= now())`; `insert/update/delete/truncate` are revoked
from `anon`/`authenticated`. There is **no** write policy at all — content is written by the service
role only (blog generator / `npm run seed:blog`).

Other tables (not exposed by this server): `profiles` (own-row SELECT only), `progress`
(own-row select/insert/update via `complete_item`), `purchases` (own-row SELECT only),
`certificates` (no client policies; public verification goes through `/api/certificates/[id]`).

## 4. Content source inventory (database)

Live rows visible through the anon key at inspection time: **90 published posts**
— `en 74`, `fr 5`, `de 4`, `tr 2`, `es 2`, `zh 1`, `hi 1`, `ar 1`. Columns used by the MCP server:
`id, locale, slug, title, excerpt, category, tags, related_stage, related_tool, author_name,
published_at, updated_at, content_md, faq`.

URL shape: `/<locale>/blog/<slug>`, English unprefixed → `https://masterainow.com/blog/<slug>`.

## 5. Static content inventory (repository)

| Content | Location | Count | Locales |
| --- | --- | --- | --- |
| Curriculum stages | `src/content/stages/stage-01..11.ts` | **11**, 55 cards, 55 micro-quizzes | English source + overlays |
| Simulations | `playground` field of each stage | **11** unique keys | names/descriptions translatable |
| Answer hub | `src/content/questions/en/*.ts` + `src/data/questions.ts` | **12** | English only (`CONTENT_LOADERS` has every other locale commented out) |
| Free tools | `src/content/tools/en.ts` + `src/data/tools.ts` | **6** | English only |
| UI strings | `src/messages/<locale>.json` | 279 keys | 8 |
| Stage translations | `src/content/locales/<locale>/index.json` | 7 files | de, es, fr, tr, zh, hi, ar |
| Blog authors | `src/content/blog/authors.ts` | few records | — |
| Model pricing | `src/data/models.ts`, `ai-snapshot.ts` | many rows | language-neutral |

All of the above are plain typed data or JSON — no MDX, no headless CMS. That is why a build-time
TypeScript import (not a scraper) is the correct indexing strategy.

## 6. Learning-stage structure (the real 11)

| # | Title | Module | Level | Minutes | Playground key |
| --- | --- | --- | --- | --- | --- |
| 1 | Linear Regression | foundations | Beginner | 11 | `line-fitter` |
| 2 | The Artificial Neuron | foundations | Beginner | 13 | `perceptron-gate` |
| 3 | Backpropagation | foundations | Intermediate | 15 | `gradient-flow` |
| 4 | Data Deduplication with LSH | data-representation | Intermediate | 14 | `lsh-dedup` |
| 5 | BPE Tokenization | data-representation | Beginner | 14 | `bpe-tokenizer` |
| 6 | 3D Vector Space | data-representation | Intermediate | 15 | `vector-space-3d` |
| 7 | Self-Attention | llm-lifecycle | Intermediate | 16 | `attention-heatmap` |
| 8 | Pre-training & Loss | llm-lifecycle | Intermediate | 15 | `pretrain-sandbox` |
| 9 | Instruction Tuning (LoRA) | llm-lifecycle | Advanced | 16 | `lora-lab` |
| 10 | Alignment (RLHF / DPO) | llm-lifecycle | Advanced | 16 | `preference-tuner` |
| 11 | Inference & KV-Cache | llm-lifecycle | Advanced | 17 | `inference-vram` |

(The table above is generated from the index by the same data the tools return; note that stage 5 is
labelled **Beginner** by the authors, which is why `get_learning_path` reports the level verbatim
instead of “fixing” it.)

There is **no separate “learning objectives” field**. Objectives surfaced by the MCP server are the
authored card titles, labelled as such. Prerequisites are not modelled either: the site enforces a
sequential reader → playground → next-stage flow, so the server reports the previous stage in the
published order as the prerequisite and says so.

URLs: `/stage/<id>` (id, not slug), e.g. `https://masterainow.com/stage/7` and
`https://masterainow.com/de/stage/7`.

## 7. Simulation inventory

Eleven React playgrounds, lazily loaded and registered in `src/components/playgrounds/registry.tsx`:
`LineFitter`, `PerceptronGate`, `GradientFlow`, `LshDedup`, `BpeTokenizer`, `VectorSpace3D`,
`AttentionHeatmap`, `PretrainSandbox`, `LoraLab`, `PreferenceTuner`, `InferenceVram`.

The only structured metadata is `Stage.playground = { key, name, description, controls[] }`. There
is **no** execution API, no headless mode and no parameter schema beyond `controls`. Consequently
the MCP server describes simulations and links to the stage page, and always reports
`executableByMcp: false`.

## 8. Quiz architecture

* One `MicroQuiz` per card: `{ id, question, options[{id,label}], correctOptionId, explanation }`.
* 55 cards → 55 quizzes. `id` convention `s<stage>-c<card>-q` (e.g. `s5-c1-q`).
* Gated on the client (`MicroQuiz.tsx`), but **the answer is public**: `StageTranscript.tsx` renders
  the correct option and the explanation into the server HTML for crawlers.
* Progress is tracked per quiz id in `progress.completed` (Supabase), never in the browser.
* There is no separate exam bank, no private assessment data and no anti-cheat requirement.

Therefore `generate_quiz` returns original questions **with** answers and explanations, cites the
stage card, and does not call any model.

## 9. Supported languages (real coverage)

Locale registry: `en, zh, hi, es, fr, ar, tr, de` (`src/i18n/registry.ts`). English is unprefixed;
Arabic is RTL. Message files exist for all eight.

Measured stage-translation coverage (from the shipped JSON, same maths as `stageCoverage`):

| Locale | Stage 1 | Stages 2–11 | Average | Fully translated stages |
| --- | --- | --- | --- | --- |
| en | 100% (source) | 100% | 100% | 11 |
| zh, hi, es, fr, ar, tr, de | 100% | ~2–3% (title, tagline, summary only) | **12%** | 1 |

So: every locale has the full lesson for stage 1 and only the headline fields for stages 2–11; the
site falls back to English field by field and shows the percentage. `list_supported_languages`
reports exactly these numbers rather than a marketing claim of “8 languages”.

Answer-hub lessons and free-tool pages are **English only** (`CONTENT_LOADERS` in
`src/content/questions/index.ts` and `src/content/tools/index.ts` are fully commented out, with a
quality gate requiring ≥4 sections/≥2 sources and ≥3 sections/≥4 FAQs before a locale may publish).

## 10. Existing public/private content rules

| Content | Rule | Enforced in |
| --- | --- | --- |
| Guides (`posts`) | `is_published = true AND published_at IS NOT NULL AND published_at <= now()` | RLS policy + `isPostVisible()` + repeated predicates in every query |
| Stages | Public for every locale; translation fallback, never 404 | `getLocalizedStage()` |
| Answer hub / tools | Public in English; a locale below the quality gate is `noindex` | `isQuestionPublished()`, `isToolPublished()` |
| Blog locale indexability | ≥5 published posts (English always indexable) | `isLocaleIndexable()` |
| Profiles/purchases/progress/certificates | Own row only, or service role | RLS + `supabase/tests/rls_*.sql` |
| Certificates (public lookup) | Public **read** endpoint with public fields only | `/api/certificates/[id]` |

The MCP server mirrors the first two rules and never touches the rest.

## 11. Integration opportunities

1. **Machine-readable curriculum.** The stage objects are already serialisable; a frozen index makes
   them available to any model without scraping HTML or executing React.
2. **Answer hub = retrieval gold.** Twelve long-form, citation-backed answers with stable slugs and
   `updatedAt` dates are exactly what assistants quote.
3. **Guides table is already public and RLS-gated.** No new API is needed for read access; the anon
   key sees only published rows.
4. **Cross-linking.** `related_stage`, `related_tool`, question `stageIds` and the tools registry give
   a graph the MCP server can traverse without inventing relationships.
5. **Simulation metadata** is enough to answer “what can I play with?” and to deep-link a learner.
6. **Keyword search plus structured filters** is sufficient for the current corpus (≈40 static docs +
   ~90 posts); semantic search can be added behind `scoreDocument()` later.

## 12. Potential security risks (and how they are handled)

| Risk | Why it matters here | Mitigation in the MCP server |
| --- | --- | --- |
| Using a service-role key | Would bypass RLS and expose drafts/every table | Only anon/read-only keys accepted; `looksLikeServiceRoleKey()` refuses a `service_role` JWT at boot |
| Draft leakage | `posts` holds unpublished rows | RLS + repeated `is_published`/`published_at` predicates + no `select *` |
| PostgREST filter injection | Search terms are interpolated into `or=(ilike.*…*)` | `sanitiseSearchTerm()` strips `, ( ) \ " % *`; only three fixed columns; tests assert one clause |
| Unbounded queries | A client could ask for everything | page ≤25, offset ≤500, SQL `limit`, 4 s timeout, 60 s cache |
| Secret leakage in logs | Workers logs are readable by account users | `logger.redact()` drops key/token/secret/authorization/cookie/password fields; no request bodies logged |
| Cost amplification | Public endpoint can be hammered | In-isolate token bucket + Cloudflare WAF rule guidance; no paid bindings |
| Stale content | Index is built at deploy time | `index:content:check` in the build; docs describe refresh procedure |
| Content licensing/brand | Redistributing site content | Only content already public on masterainow.com is served; canonical URLs always returned |

Out of scope by design: no writes, no auth, no user data, no payments, no cookies.

## 13. Recommended MCP architecture

**Separate Cloudflare Worker, separate repo, static index + read-only Supabase, no auth.**

Reasons, in order:

1. **Zero risk to production.** A new Worker cannot break the Next.js deploy; the website keeps its
   own `wrangler.jsonc`, secrets and domain.
2. **No Next.js runtime in the Worker.** Importing `src/lib/*` would drag `next-intl`, React and the
   `@/` alias graph into a second bundle. A build-time index avoids that entirely.
3. **Streamable HTTP is the transport the MCP SDK supports well on Workers**; Durable Objects are not
   needed for a stateless, read-only server (and would cost money).
4. **The content is public**, so an unauthenticated endpoint is correct; authentication is a
   distribution decision (see `docs/CHATGPT_INTEGRATION.md`), not a data-protection requirement.
5. **Degradation over failure.** Static content is always available; Supabase adds Guides and can
   fail independently.

## 14. Unresolved items

These could not be established from the repository and are deliberately **not** guessed:

1. **Is `hucwfqdvajcpkbjmmwjp` the production Supabase project?** `.env.local` is the only source of
   the URL, and `how_to_make_prod_ready.md` says a separate production project is recommended. The
   MCP server reads it from configuration, so pointing it at a different project is a config change.
2. **Does a dedicated read-only Postgres role exist?** No role/secret for one is documented. The
   anon key + RLS is used instead; `SUPABASE_READONLY_KEY` is supported if such a role is created.
3. **Cloudflare account id / zone id** for `masterainow.com` — needed only for the deploy step.
4. **Whether stages 2–11 will be machine-translated.** The pipeline
   (`npm run translate:content`) exists but has not been run for them; coverage is 12%.
5. **Whether answer-hub and tool pages will be translated.** No locale files are registered.
6. **Exact production traffic expectations** (affects whether the in-isolate rate limit is enough
   or a Cloudflare WAF rate-limiting rule is required).
7. **Whether the owner wants OAuth** for a future ChatGPT listing; not required for public content,
   but some distribution surfaces may expect it.

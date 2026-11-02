# MasterAI Now — interactive AI academy (masterainow.com)

A Brilliant.org-style academy that teaches the **machine learning and LLM lifecycle** through
step-by-step readable cards with progress gating, followed by interactive browser simulations.

Eleven stages, three modules. Reading is free and needs no account; sign in with Google to save
progress to your account, and buy the one-time $24 Verifiable Certificate Pass to unlock the
certificate. See `how_to_test_on_local.md` and `how_to_make_prod_ready.md`.

| Stage | Lesson | Interactive playground |
| --- | --- | --- |
| 1 | Linear Regression | Point-and-click line fitter (canvas + live MSE) |
| 2 | The Artificial Neuron | Perceptron & activation gate (decision boundary) |
| 3 | Backpropagation | 3-layer gradient-flow visualiser (vanishing gradients) |
| 4 | Data Deduplication | Live MinHash + LSH filter with band tuning |
| 5 | BPE Tokenization | Real sub-word tokenizer + merge-rule inspector |
| 6 | 3D Vector Space | Three.js embedding space with cosine neighbours |
| 7 | Self-Attention | QKV heatmap with causal-mask toggle |
| 8 | Pre-training & Loss | Hyperparameter sliders + train/val loss curves |
| 9 | Instruction Tuning (LoRA) | Low-rank matrix lab + VRAM maths |
| 10 | Alignment (RLHF / DPO) | Preference labelling + reward-model tuning |
| 11 | Inference & KV-Cache | Temperature / top-p sampler + VRAM budget sandbox |

## Architecture

- **Framework**: Next.js 14 App Router, React Server Components, route handlers.
- **Dual-stage lesson UI**: `StageReader` (Interface A) gates each card behind a micro-quiz;
  `StagePlayground` (Interface B) stays locked until the reader is finished and is then lazily
  code-split, so reader-only visitors never download canvas/WebGL bundles.
- **State**: course progress lives **only** in Supabase, keyed by the signed-in user
  (`progress.completed` + `progress.state`) and written through an optimistic, debounced queue
  (`src/lib/progress.ts`, `src/lib/progress-sync.ts`). Zustand keeps a derived copy for the UI and
  `persist`s nothing but the cookie-consent decision and the last certificate id.
- **Curriculum as data**: every stage is a typed object (`src/content/stages/*.ts`). Routing,
  sitemap, JSON-LD, progress totals and the certificate gate all read from `src/lib/curriculum.ts`.
- **SEO / GEO**: server-rendered metadata with canonical + hreflang alternates, JSON-LD
  (`Course`, `EducationalOccupationalProgram`, `SoftwareApplication`, `FAQPage`, `BreadcrumbList`,
  `Product`), plus a **server-rendered transcript** of every card so lesson text is crawlable even
  though the interactive reader is a client component.
- **Analytics**: GA4 via `@next/third-parties/google`, mounted **only** after cookie consent, with
  Consent Mode v2 denying analytics *and* ad storage by default. `trackEvent()` no-ops when consent
  is absent.
- **Monetization**: Polar.sh checkout + signed webhook issuing an HMAC-SHA256 certificate token with
  a public verification page and `next/og` share cards; display advertising through Google AdSense
  (`public/ads.txt`, `src/components/AdSense.tsx`) — every ad request is behind the advertising
  consent gate, see *Consent and advertising* below.

## Getting started

```bash
npm install
cp .env.example .env.local   # Supabase is required, Google sign-in is required, Polar for sales
                             # full walkthrough: how_to_test_on_local.md
npm run dev                  # http://localhost:3000
```

Useful scripts:

```bash
npm run build       # production build (175 pages prerendered: every static route x 8 locales)
npm run typecheck   # tsc --noEmit
npm run lint        # next lint
npm test            # node:test: curriculum, seo, blog-core, tool-format, …
npm run seed:blog   # insert two unpublished EN drafts into Supabase `posts`
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | recommended | Canonical URLs, sitemap, OG images |
| `NEXT_PUBLIC_GA_ID` | optional | GA4 tag; only loaded after consent |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **required** | Google sign-in + progress (`supabase/migrations/`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **required** | Server-side writes: premium, purchases, certificates |
| `POLAR_SERVER` | recommended | `sandbox` (default) or `production` |
| `POLAR_ACCESS_TOKEN` / `POLAR_CERTIFICATE_PRODUCT_ID` | **required for sales** | Polar.sh checkout sessions |
| `NEXT_PUBLIC_POLAR_CHECKOUT_URL` | optional | Static checkout link fallback |
| `POLAR_WEBHOOK_SECRET` | optional | Webhook signature verification (Standard Webhooks HMAC) |
| `CERTIFICATE_SIGNING_SECRET` | optional | Dedicated certificate signing key (falls back to the webhook secret) |
| `REVALIDATE_SECRET` | optional | Bearer secret for `POST /api/revalidate` (guides publish hook); empty disables it |
| `INDEXNOW_KEY` | optional | IndexNow key; also the name of the ownership file served at `/<key>.txt` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | optional | Stage-content translation pipeline |

The Supabase pair is genuinely required: without it the app shows a configuration error instead of
pretending to save progress. Polar may be absent (the pass simply cannot be bought), and the Gemini
key is only needed for the translation pipeline.

## Consent, cookies and advertising

Three independent categories, kept in the `masterainow-academy` persist entry
(localStorage) as `consent: { analytics, marketing, decidedAt }`:

| Category | Gate | Effect when *not* granted |
| --- | --- | --- |
| Necessary | always on | `NEXT_LOCALE` + Supabase auth cookies only; no third party, no tag. |
| Analytics | `consent.analytics` | `Analytics` returns `null` — DevTools shows **no** request to `googletagmanager.com`. |
| Advertising | `consent.marketing` | `AdUnit` returns `null`, so no `<ins>` and no ad request; the AdSense loader alone still runs (that script tag is what verifies ownership). |

Google Consent Mode v2 defaults live in `src/components/ConsentModeScript.tsx`
(inline, the first element in `<body>`): ad/analytics storage `denied`,
functionality and security `granted`, plus `ads_data_redaction` and
`url_passthrough`. The banner pushes the real decision via `updateGoogleConsent()`
in `src/lib/analytics.ts`.

* **Withdrawal**: the footer *Cookie settings* button (`CookieSettingsButton`)
  reopens the banner on every page, and the cookie-policy page embeds the same
  button inline.
* **Adding an ad**: render `<AdSenseDisplayAd />` — it pins the one approved
  responsive Display unit (slot `7496240779`, hard-coded in `src/lib/adsense.ts`),
  so a placement is a one-line change. Consent gating, double-registration
  protection (StrictMode/HMR), `data-full-width-responsive` sizing, a 250px
  min-height reservation (no layout shift when the creative arrives) and the
  *"Advertisement"* disclosure label (localized as `consent.adLabel`) are already
  handled. Never inside or adjacent to quizzes, playgrounds, forms, CTAs or
  account/checkout flows, and never above the H1. Limits: **one** manual unit on
  the marketing and stage pages, **up to three** on a long tool page (the
  `ToolShell` template places them; see the tools section below). For a *different*
  slot id, use the lower-level `<AdUnit slot="<numeric slot id>" />` directly; it
  renders nothing until a real slot is supplied.
* **AdSense ids** are hard-coded in `src/lib/adsense.ts` — deliberately, so a
  missing env var cannot break ownership verification — and `public/ads.txt`
  matches them. `/ads.txt` is served from the assets bucket at the root (skipped
  by the middleware matcher, typed in `public/_headers`).
* **Policy pages**: `/cookie-policy`, `/privacy`, `/terms`, linked from the footer
  in all 8 locales, with `/privacy-policy` 308-redirecting to `/privacy` for
  reviewers that expect that URL (`next.config.mjs`).

## Internationalization (8 locales, including stage content)

UI language: `en`, `zh` (Mandarin), `hi`, `es`, `fr`, `ar`, `tr`, `de` — the five
most-spoken languages worldwide plus Turkish and German. Arabic renders with
`dir="rtl"` (code blocks and formulas stay `ltr`).

Three independent layers:

| Layer | Where | Coverage |
| --- | --- | --- |
| Interface strings | `src/messages/<locale>.json` (279 keys, parity-checked by `npm run messages:check`) | all 8 locales, handwritten |
| Stage content | `src/content/locales/<locale>/index.json` | Stage 1 in all 7 non-English locales (handwritten); the rest via the pipeline |
| Tool content | `src/content/tools/<locale>.ts` | English complete; other locales gated by the completeness check (see the tools section) |
| Metadata | `buildMetadata()` in `src/lib/seo.ts` | per-locale title/description/canonical + `hreflang` for all 8 |

### How content translation works

`src/content/stages/*.ts` stays the single English source of truth. A `StageTranslation`
is addressed by **path** (`cards.s1-c2.blocks.1.items[3]`), and `localizeStage()`
(`src/lib/localize.ts`) merges it over the English stage **field by field**:

- a missing or empty string falls back to English instead of rendering blank;
- arrays (quiz options, list items, table rows) are only applied when their length
  matches the source, so a truncated translation can never desync quiz options from
  `correctOptionId`;
- `code`, `formula.expression`, ids and keys are never translated.

Because of that fallback, a partially translated stage is always safe to ship: the
learner sees translated cards plus an honest notice (“this stage is N% translated
into <language>”) and the percentage in the curriculum grid. `ContentLocale` JSON is
only imported by server components, so it never enters the browser bundle — only the
merged stage object is passed down as props.

### Filling the remaining stages

```bash
# 1. one locale, one stage (cheapest way to taste the quality first)
npm run translate:content -- --locale es --stage 5

# 2. everything else
npm run translate:content -- --locale all --stage all

# 3. validate coverage + structure at any time
npm run content:check
npm run content:check -- --skeleton 4   # printable English skeleton for translators
```

The pipeline builds a translation skeleton **from the English stage**, so Gemini can
only fill values — never invent card ids, block indexes or array lengths. Replies are
structurally validated before anything is written, existing translations are kept
unless `--force` is passed, and `content:check` reports coverage plus any drift.

### Adding another language

1. `src/lib/types.ts` → extend the `Locale` union.
2. `src/i18n/registry.ts` → add label, short label, direction, BCP-47 tag, GEO region.
3. `src/messages/<locale>.json` → copy `en.json` and translate (140 keys).
4. `src/content/locales/<locale>/index.json` → start with `{}` and run the pipeline.
5. `src/content/locales/index.ts` → add one loader line.

Sitemap entries, `hreflang` alternates, static params and the language switcher all
pick the new locale up automatically.

## Free AI tools (`/tools`)

Small, fully client-side utilities that also serve as organic search entry points
back into the curriculum. Each one has its own indexable URL, its own H1, 500–900
words of original explanation, an FAQ with `FAQPage` JSON-LD, breadcrumbs,
`WebApplication` JSON-LD, and links to the stage that explains it.

| URL | What it does | Practises |
| --- | --- | --- |
| `/tools` | Hub page (no ads — it is a navigation page) | — |
| `/tools/token-counter` | Real BPE tokenization (`gpt-tokenizer`, `o200k_base` / `cl100k_base`), token chips, char/word/char-per-token stats, input cost, multi-script token-cost table | Stage 5 |
| `/tools/llm-api-cost-calculator` | Per-request / day / month / year cost for every priced model, sortable table, cheapest highlighted, cached-input slider | Stages 10–11 |

### How the pieces fit

```
src/data/models.ts          # pricing + specs, dated and source-linked (language-neutral)
src/data/tools.ts           # slug ↔ message key ↔ curriculum stage cross-links
src/data/tool-samples.ts    # example sentences the token counter tokenises
src/content/tools/en.ts     # long-form explanation + FAQ (the canonical source)
src/content/tools/<loc>.ts  # one file per translated locale (see the quality gate)
src/components/tools/       # ToolShell (page template), TokenCounter, CostCalculator
src/app/[locale]/tools/     # the routes
src/lib/tool-format.ts      # locale-aware Intl formatting *and* tolerant input parsing
```

* **Adding a tool**: one entry in `src/data/tools.ts`, one content file per locale,
  one route that renders `<ToolShell>{widget}</ToolShell>`. The index page, the
  footer, the sitemap, the hreflang cluster and the stage cross-links all read the
  registry, so nothing else needs editing.
* **Adding a model**: one object in `src/data/models.ts`. `null` means "not
  published" and renders as `—` / *self-host* rather than a guessed number. Bump
  `PRICES_UPDATED` when you re-check the provider pages — every price page prints
  that date plus a "verify with the provider" note.
* **Ad placement** is structural: `ToolShell` renders unit 1 between the widget and
  the explanation, unit 2 after the second section, unit 3 (desktop only) above
  *Related tools*. Pages that fail the translation quality gate render **no ads**.

### The i18n quality gate (important for AdSense)

Translating a tool is not optional-but-nice; it is a publishing decision:

1. Drop `src/content/tools/<locale>.ts` exporting a `ToolContentMap`, and register
   it in `src/content/tools/index.ts`.
2. Until that file contains ≥3 non-empty sections and ≥4 FAQs, the locale page is
   **`noindex`**, shows a notice in the visitor's language, and carries **no ad
   unit** — English body text under a `/de/…` URL is duplicate content, which is
   exactly what gets an AdSense site flagged.
3. The moment the file becomes complete, the page flips to indexable, joins the
   hreflang cluster and enters the sitemap automatically (all three read the same
   gate).

UI strings for all 8 locales live under the `tools` namespace in
`src/messages/<locale>.json`. Verify parity before shipping with:

```bash
npm run messages:check          # missing keys, extra keys, ICU placeholder drift
npm run messages:check -- --strict   # also fail on values still identical to English
```

## Guides (`/blog`)

Long-form articles that rank for the questions the course answers, and link back
into it. Posts live in the Supabase `posts` table — publishing is a database
write, not a deploy.

```
supabase/migrations/20261021130000_blog_posts.sql   # posts table + RLS (public reads published rows)
src/lib/blog-core.ts        # pure rules: visibility, gate, hreflang, pagination, TOC ids
src/lib/blog.ts             # Supabase read layer (degrades to an empty list, never throws)
src/app/[locale]/blog/      # hub, /page/[n], /[slug], feed.xml
src/components/blog/        # MarkdownContent, PostCard, TableOfContents, RelatedGuides
src/content/blog/authors.ts # byline records, matched on posts.author_name
scripts/seed-blog.mts       # `npm run seed:blog` — two unpublished EN drafts
```

* **Visibility**: a row is public only when `is_published` is true **and**
  `published_at` is in the past. Drafts and scheduled posts are invisible to the
  hub, the article route, the feed, the sitemap and related guides — the rule is
  one function (`isPostVisible`), so it cannot drift between them.
* **One row per translation**, tied together by `translation_key`. The hreflang
  cluster is the published siblings of that key, each pointing at its own slug
  (`/blog/what-is-a-token` ↔ `/tr/blog/token-nedir`). `x-default` is emitted only
  when an English sibling exists. A locale below the quality gate is left out of
  the cluster and emits a self-reference only: the indexable locales cannot point
  back at a `noindex` URL.
* **Quality gate**: English is always indexable; every other locale needs **five**
  published guides. Below that the hub and articles render with `noindex`, are
  excluded from `sitemap.xml`, carry no ads and are not offered as related reads.
  Same idea as the tools gate, for the same AdSense reason.
* **Rendering**: Markdown is rendered on the server (`react-markdown` +
  `remark-gfm`), with raw HTML disabled. Articles are split at H2 boundaries so a
  single display ad can sit after the second section; heading ids are computed
  once for the whole document and sliced per chunk, so the table of contents
  never points at a duplicate or missing anchor.
* **No ISR**: Cloudflare Workers Static Assets keeps a read-only incremental
  cache, so the hub, article, feed and sitemap are all `force-dynamic`. They read
  Postgres per request (~1 ms) and send `Cache-Control: s-maxage=60` on the feed.
* **SEO**: `BlogPosting`/`Article` JSON-LD, `BreadcrumbList`, optional `FAQPage`
  (from `posts.faq`), OpenGraph/Twitter metadata, hreflang alternates, RSS at
  `/<locale>/blog/feed.xml`, and the guides in `sitemap.xml` with `lastmod`.
  `buildMetadata()` is the only hreflang source: next-intl's path-mapped
  `Link: rel="alternate"` headers are switched off (`alternateLinks: false`),
  because a header cannot know that `/blog/what-is-a-token` translates to
  `/de/blog/was-ist-ein-token` rather than `/de/blog/what-is-a-token`.
* **IndexNow**: the ownership file `/<INDEXNOW_KEY>.txt` is served by
  `src/app/api/indexnow/[key]/route.ts` (rewritten from the root by
  `middleware.ts`); `POST /api/revalidate` pings IndexNow for the published URL.

Publish hook (called by a Supabase webhook or a `curl` after editing a post):

```bash
curl -X POST https://<domain>/api/revalidate \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $REVALIDATE_SECRET" \
  -d '{"locale":"en","slug":"what-is-a-token"}'
```

The secret is compared in constant time; a missing or wrong value is `401`.
Revalidation purges the article, hub, feed and sitemap entries, then submits the
URL to IndexNow in the background (failures are logged, never surfaced).

## API routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/og` | GET | Generic 1200x630 OpenGraph card for lessons |
| `/api/og/certificate` | GET (Edge) | Per-certificate social card via `@vercel/og`; `?scale=2` renders 2400x1260 |
| `/api/certificates` | POST | Claim (premium only): re-checks premium + completion server-side, mints id + signed token |
| `/api/certificates/[id]` | GET | Public lookup (`?k=` signed key, else Supabase) -> `{ valid, certificate }` |
| `/api/checkout` | POST | Signed-in only: Polar checkout stamped with the Supabase user id |
| `/api/webhooks/polar` | POST | Signature-verified `order.paid` / `order.refunded` → grants/revokes premium |
| `/api/me/premium` | GET | Session-scoped premium flag, polled after checkout |
| `/api/revalidate` | POST | Bearer-secret publish hook: refresh guide/hub/feed/sitemap + IndexNow ping |
| `/api/indexnow/[key]` | GET | IndexNow ownership file (`/<key>.txt` via a middleware rewrite) |
| `/[locale]/blog/feed.xml` | GET | Per-locale RSS 2.0 feed of published guides |
| `/sitemap.xml`, `/robots.txt` | GET | Multilingual sitemap with hreflang; AI crawlers explicitly welcomed |

## Certificate flow (Google account + one-time $24 pass)

Reading needs no account. Signing in with Google (one button, Supabase Auth) is what
saves progress, and `/certificate` is locked until the one-time $24 Verifiable
Certificate Pass has been paid for through Polar.sh. The hub reads
`profiles.premium` on the server, and every API route that issues a certificate
re-checks it.

```
Finished all 11 stages  (progress.completed in Supabase)
      |
      v
/certificate ── signed out ─────────► locked: "Continue with Google"
      │        signed in, no pass ─► locked: "Get the Certificate Pass — $24"
      │        premium ────────────► certificate panel / claim form
      v
POST /api/checkout   (session required)
      │   external_customer_id = auth.users.id, customer_email = Google address
      │   success_url = /certificate?checkout=success
      v
Polar.sh hosted checkout ($24, one-time, merchant of record)
      │
      v
POST /api/webhooks/polar   (Standard Webhooks signature verified on the raw body)
      │   order.paid     -> purchases row (idempotent) -> profiles.premium = true
      │   order.refunded -> purchases row refunded   -> premium recomputed
      v
/certificate polls GET /api/me/premium every 2s (max 30s) and unlocks itself
      |
      v
POST /api/certificates  (premium + completion verified server-side)
      |   mints `certificate_id` (9 chars, e.g. 75jgh5h55) + signed claim token
      v
/certificates/<id>   public page, no auth, dynamic OG + Twitter card
/api/og/certificate  Edge image: name + certificate id, 1x and 2x
```

Design notes:

- The id is minted **server-side**; the browser never invents one.
- Premium cannot be forged: `profiles` has a SELECT policy for the owner and no
  UPDATE/INSERT policy at all, and `recompute_premium()` is executable only by the
  service role. `supabase/tests/rls_premium.sql` proves both.
- Completion is counted from `progress.completed` in the database, never from a
  number the page sends.
- A payment that cannot be matched to an account is stored with `user_id = null`
  and adopted (by e-mail) on the next sign-in.
- Two resolution paths keep `/certificates/<id>` honest: Supabase is authoritative
  once the webhook has written the row, and the signed `?k=` token covers the
  moment right after issuance.
- Social previews render on the Edge; the card is pre-rendered into a buffer so a
  font failure degrades gracefully instead of breaking the crawler's request.
- **Known limitation:** the text engine behind `@vercel/og` (satori) cannot apply
  Arabic contextual substitution, so an Arabic *name* falls back to a name-less
  credential card (the id still renders, and the name is carried in the
  OpenGraph title/description that platforms display next to the image).
- The verification endpoint stays public by design; see the comment in
  `src/app/api/certificates/[id]/route.ts`.
- The claim gate is server-side: `POST /api/certificates` re-reads `profiles.premium`
  (RLS-protected) and counts finished stages from `progress.completed`, and
  `POST /api/checkout` requires a session. Nothing about the price, the product or
  the premium flag comes from the request body.
- `profiles.premium`, `purchases` and `certificates` are written **only** by the
  service role. `supabase/tests/rls_premium.sql` is the regression test.
- `NEXT_PUBLIC_*` variables are public by definition: only the site URL, the GA4 id,
  the Supabase URL/anon key and the Polar checkout link are allowed there. The
  service-role key and every Polar/signing secret are read at runtime from
  `process.env` on the server and never reach a client bundle.

## Security notes

- Webhook signature verification uses the Standard Webhooks scheme
  (`HMAC-SHA256` over `${id}.${timestamp}.${body}`) with a 5-minute replay window,
  verified against the **raw** body before parsing; a bad signature is `403`.
- Certificate claim tokens are self-verifying: `base64url(payload).base64url(HMAC)` — validate
  one via `GET /api/certificates/<id>?k=<token>` without touching a database.
- Progress writes go through `complete_item()`, which appends an item only when it
  is missing, so two devices finishing different cards at the same time cannot
  overwrite each other.
- `/auth/callback` only redirects to a relative path (`src/lib/safe-redirect.ts`),
  so it cannot be abused as an open redirect.
- Missing configuration fails loudly (a visible error in the UI, a clear server
  error) instead of silently degrading.

## Testing the integrations manually

```bash
npm test                        # webhook signature/idempotency/refund/claim + progress tests
npm run env:check               # .env.local vs .dev.vars, Supabase key/project match (no values printed)
npm run db:check                # tables, functions, trigger and RLS, tested with a real session
npm run db:sql                  # regenerate supabase/apply_all.sql (one-paste schema + verification)

# Send a correctly signed fake order.paid to a local server (no tunnel needed)
npm run webhook:paid -- --email=ada@example.com
npm run webhook:paid -- --order=<real order id> --email=you@gmail.com   # confirm your own purchase
npm run webhook:refund -- --order=<order id> --email=you@gmail.com

# Webhook rejects unsigned payloads (expect 403)
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/api/webhooks/polar \
  -H 'content-type: application/json' -d '{"type":"order.paid","data":{"id":"x"}}'

# Issuing a certificate without premium (expect 403)
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/api/certificates \
  -H 'content-type: application/json' -d '{"firstName":"Ada","lastName":"Lovelace"}'
```

The full checklists live in `how_to_test_on_local.md` and
`how_to_make_prod_ready.md`.

## Project layout

```
src/
  app/[locale]/            # marketing, stage, tools, certificate, legal pages (SSG x 8 locales)
  app/api/                 # og, certificates, checkout, me/premium, polar webhook, revalidate, indexnow
  components/blog/         # Markdown renderer, post card, TOC rail, related guides
  components/              # reader, playground gate, chrome, auth menu, consent, certificate
  components/playgrounds/  # 11 lazily-loaded simulations + shared control kit
  components/tools/        # ToolShell page template + the token and cost widgets
  content/stages/          # the curriculum, one typed file per stage
  content/tools/           # tool explanation + FAQ, one file per locale
  data/                    # model pricing/specs, tool registry, tokenizer samples
  i18n/                    # locale registry, locale-aware navigation, next-intl config
  lib/                     # store, progress(+sync), curriculum, seo, polar, premium, supabase
  messages/                # en / tr / de / es / fr / zh / hi / ar UI strings
  types/                   # ambient declarations for untyped package sub-paths
supabase/migrations/       # profiles, purchases, progress + RLS + SQL functions
supabase/tests/            # rls_premium.sql — proves premium cannot be set from a user session
scripts/                   # content tooling, message parity check, signed webhook sender
tests/                     # node:test suites (npm test)
```


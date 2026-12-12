# MasterAI Now — remote MCP server



# MasterAI Now MCP Server

Learn how AI actually works — by touching it.

MasterAI Now is an interactive AI education platform that teaches machine learning, neural networks, deep learning, transformers, and large language models through practical lessons and simulations.

**Website:** https://masterainow.com

**MCP Endpoint:** https://masterai-mcp.eternalgamedevs.workers.dev/mcp

## Features

- Interactive AI education
- Machine learning lessons
- Neural network simulations
- Transformer architecture
- Large language model lifecycle
- Practical AI learning experiences

## Connect

Use our publicly hosted Streamable HTTP MCP server:

https://masterai-mcp.eternalgamedevs.workers.dev/mcp


A production-grade, **read-only** [Model Context Protocol](https://modelcontextprotocol.io) server
that exposes the real educational content of **[masterainow.com](https://masterainow.com)** to ChatGPT
and any other MCP-capable client.

It is a **separate Cloudflare Worker** with its own package, configuration, secrets, tests and
deployment. It does not modify, depend on, or deploy with the Next.js website.

| | |
| --- | --- |
| MCP endpoint | `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` (live) |
| Local endpoint | `http://localhost:8788/mcp` |
| Transport | Streamable HTTP (stateless). SSE transport is not used. |
| Auth | None: the endpoint serves **public** educational content only |
| Tools | 8 (`search_content`, `get_content`, `list_learning_stages`, `get_learning_path`, `generate_quiz`, `get_simulations`, `get_simulation_details`, `list_supported_languages`) |
| Runtime | Cloudflare Workers (free plan compatible), TypeScript strict mode |
| Paid services | **none** — no OpenAI/Gemini/embeddings/vector DB calls at runtime |

---

## What it actually serves

The content is not invented and not a demo. It comes from two real sources:

1. **The website repository (build time).** `scripts/build-content-index.ts` imports the authored
   TypeScript of the Next.js app — 11 curriculum stages, 12 answer-hub explainers, 6 free-tool
   pages, 7 locale translation files — validates it, and freezes it into
   `src/index/generated/content-index.json` (≈352 KiB). The Worker imports that file statically.
2. **Supabase (request time).** The `public.posts` table behind `/blog`, read with the **anon key
   and RLS** (`is_published = true AND published_at <= now()`). No service-role key is used or
   accepted.

Both are merged behind one `UnifiedContentRepository`, deduplicated by canonical URL + type, and
paginated with opaque cursors.

```
ChatGPT / MCP client
        |  Streamable HTTP (POST /mcp)
        v
Cloudflare Worker  src/index.ts
  |-- rate limit (in-isolate token bucket)          src/security/rate-limit.ts
  |-- MCP server + 8 tools                          src/server.ts, src/tools/*
  |-- UnifiedContentRepository                      src/repositories/unified.repository.ts
  |     |-- StaticContentRepository  --> bundled index (no network)
  |     `-- SupabaseContentRepository --> PostgREST + anon key + RLS (timeout, cached 60s/300s)
  `-- /health, /  (JSON diagnostics, no secrets)
  `-- /.well-known/openai-apps-challenge  (OpenAI domain verification, plain text)
```

Full detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md),
[`docs/CONTENT_INTEGRATION.md`](docs/CONTENT_INTEGRATION.md).

---

## Prerequisites

* Node.js **>= 20** (verified on Node 22.5.1)
* npm 10+
* A Cloudflare account with Workers enabled (free plan is enough)
* Access to the MasterAI Now website checkout (for content indexing) — a **sibling directory**
  (`../masterainowgame` or `../../masterainowgame`) or `MASTERAI_CONTENT_SOURCE`

## Install

```bash
cd masterai-mcp
npm install
```

## Configure

```bash
cp .dev.vars.example .dev.vars     # local secrets (git-ignored)
cp .env.example .env               # optional: only for `npm run index:content` overrides
```

Put the Supabase **anon** key in `.dev.vars`:

```dotenv
SUPABASE_ANON_KEY="…"
```

Non-secret values already live in `wrangler.jsonc` (`PUBLIC_SITE_URL`, `SUPABASE_URL`,
`SUPABASE_TABLE`, …). See [`docs/SECURITY.md`](docs/SECURITY.md) for why the anon key is the right
key and what happens if a `service_role` key is supplied (the server refuses to use it).

## Generate the content index

```bash
npm run index:content
# › reading MasterAI Now content from /…/masterainowgame
# › 11 stages · 55 cards · 55 quizzes
# › 12 Q&A articles · 6 free tools
# › 11 simulations · 7 translated locales
# › payload 351.9 KiB of JSON
```

Re-run this whenever the website content changes, then commit the regenerated JSON.
`npm run build` and CI use `npm run index:content:check`, which fails if the committed index is
stale.

## Run locally

```bash
npm run dev          # wrangler dev --port 8788
curl -s localhost:8788/health | jq
```

MCP Inspector (official):

```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL:       http://localhost:8788/mcp
```

Then click *List Tools* and run each of the eight tools. A one-line smoke test:

```bash
curl -s -X POST http://localhost:8788/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_learning_stages","arguments":{}}}'
```

More commands: [`docs/LOCAL_DEVELOPMENT.md`](docs/LOCAL_DEVELOPMENT.md).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | `wrangler dev --port 8788` (local Worker) |
| `npm run index:content` | Regenerate `src/index/generated/content-index.json` from the website repo |
| `npm run index:content:check` | Fail if the committed index is stale (CI gate) |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run lint` | `oxlint src tests scripts` |
| `npm test` | Vitest: 86 unit + protocol tests, no credentials required |
| `npm run test:coverage` | Same, with V8 coverage (≈95% statements) |
| `npm run build` | stale-index check + typecheck + `wrangler deploy --dry-run` (bundle check, no upload) |
| `npm run build:worker` | Same bundle check, skipping the index check (CI without the website checkout) |
| `npm run deploy` | **Deploys to Cloudflare** — only after you approve the configuration |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` after changing bindings |

## The eight tools

| Tool | Purpose | Notable guarantees |
| --- | --- | --- |
| `search_content` | Keyword search across stages, answers, tool pages, simulations and published Guides | both sources, type/category/language filters, cursor paging, `degraded` flag |
| `get_content` | Full text of one item by id or slug | never returns drafts/private metadata; caps payload at 40k chars and says so |
| `list_learning_stages` | The 11-stage curriculum in authored order | objectives are the **authored card titles** (the site has no separate objectives field) + real coverage % |
| `get_learning_path` | Ordered path for a level + optional topic | `officialOrder` distinguishes the official sequence from a recommendation |
| `generate_quiz` | Original MasterAI Now knowledge checks | deterministic per topic, includes the published explanation + citation, no model call |
| `get_simulations` | The 11 browser playgrounds | `executableByMcp: false` — the server never claims to run them |
| `get_simulation_details` | One playground: purpose, controls, outcomes | resolves by playground key, stage slug or stage number |
| `list_supported_languages` | 8 locales with real counts | Guide counts are `null` (not `0`) when Supabase is unreachable |

All tools are annotated `readOnlyHint: true`, `openWorldHint: false`.

## Testing

```bash
npm test                     # 86 tests, ~0.7 s, no network
npm run test:coverage
npm run typecheck && npm run lint
```

What is covered: content-index integrity, URL/locale merging, search scoring, dedupe priority,
Supabase URL construction and error paths (mocked `fetch`), unified merge + degradation + cursor
pagination + caching, every one of the eight tools (valid, invalid, empty, missing), the MCP
handshake (`initialize` → `tools/list` → `tools/call`), HTTP surface (health, 404, CORS preflight,
413), rate limiting, cursor tampering and log redaction.

Details and how to run integration tests against a dedicated Supabase project:
[`docs/TESTING.md`](docs/TESTING.md).

## Deploy (manual, approval-gated)

```bash
npx wrangler login
npx wrangler secret put SUPABASE_ANON_KEY
npm run build            # typecheck + dry-run bundle
npm run deploy           # uploads the Worker
```

The Worker is production-ready on its `workers.dev` URL (`https://masterai-mcp.eternalgamedevs.workers.dev`).
Attaching `mcp.masterainow.com` is an **optional, not-yet-executed** future change; the runbook is in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and
[`docs/CLOUDFLARE_CUSTOM_DOMAIN.md`](docs/CLOUDFLARE_CUSTOM_DOMAIN.md).

The `routes` entry for a custom domain is **commented out** in `wrangler.jsonc` on purpose:
uncommenting it makes `wrangler deploy` create a DNS record, which is a production change.

## Connect from ChatGPT

See [`docs/CHATGPT_INTEGRATION.md`](docs/CHATGPT_INTEGRATION.md). Short version: a working public
MCP server is **not** the same thing as a listed ChatGPT app. That document separates the four
stages (public server → private/test connection → submitted plugin → approved listing) and lists
the metadata, test cases and review material OpenAI currently asks for.

## Security notes

* **No secrets in the client bundle or in responses.** The Supabase key is a Worker secret; a
  `service_role` JWT is refused at boot (`looksLikeServiceRoleKey`).
* **Read-only by construction:** one allow-listed table, fixed column list, `is_published` filter
  repeated on top of RLS, no arbitrary SQL, no arbitrary URL fetching, no filesystem access.
* **Bounded work per request:** query ≤200 chars, page ≤25, Supabase timeout 4 s, body ≤256 KiB,
  cursor offsets clamped, in-isolate token bucket (60/min, burst 20).
* **Safe errors:** clients get `INVALID_INPUT` / `NOT_FOUND` / `RATE_LIMITED` / `INTERNAL` with a
  hint; stack traces, SQL and infra messages stay in redacted logs.

Full model and threat notes: [`docs/SECURITY.md`](docs/SECURITY.md).

## Documentation

| File | Contents |
| --- | --- |
| [`docs/EXISTING_PROJECT_ANALYSIS.md`](docs/EXISTING_PROJECT_ANALYSIS.md) | What the real website is: stack, schema, content inventory, locales, publication rules |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Module map, request lifecycle, caching, degradation, why these choices |
| [`docs/CONTENT_INTEGRATION.md`](docs/CONTENT_INTEGRATION.md) | The generated index, provenance rules, dedupe priority, how to regenerate |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Credentials, RLS, rate limiting, error handling, threat model, what is *not* protected |
| [`docs/LOCAL_DEVELOPMENT.md`](docs/LOCAL_DEVELOPMENT.md) | Setup, Inspector, exact curl commands, troubleshooting locally |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Cloudflare deploy runbook incl. secrets, verification, rollback |
| [`docs/CLOUDFLARE_CUSTOM_DOMAIN.md`](docs/CLOUDFLARE_CUSTOM_DOMAIN.md) | Optional (not in use): custom-domain DNS, SSL, verification |
| [`docs/CHATGPT_INTEGRATION.md`](docs/CHATGPT_INTEGRATION.md) | Connecting, testing, submitting, and what approval actually requires |
| [`docs/TESTING.md`](docs/TESTING.md) | Test matrix, mocking strategy, coverage, integration tests |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Monitoring, logs, content refresh, dependency and schema changes |
| [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) | Symptom → cause → fix |
| [`docs/PRODUCTION_READINESS.md`](docs/PRODUCTION_READINESS.md) | Evidence-based status: verified / not integration-tested / needs credentials / manual |
| [`docs/MCP_LANDING_PAGE.md`](docs/MCP_LANDING_PAGE.md) | Suggested `/mcp` page copy for masterainow.com + honest SEO guidance |

## Project layout

```
src/
  index.ts                     Worker entry: /mcp, /, /health, WKD challenge, rate limit, body cap
  well-known.ts                OpenAI domain-verification token (secret-backed, plain text)
  server.ts                    MCP server + tool registration + error guard
  config/environment.ts        Env parsing, allow-lists, service_role refusal, limits
  content/
    types.ts                   Content model mirrored from the website
    localize.ts                Field-level translation merge + coverage (port of site logic)
    normalize.ts               Canonical URLs, block→text, unified content builders
    search.ts                  Corpus, normalisation, scoring, cache
    static-index.ts            Accessors over the generated JSON
    deduplicate.ts             Cross-source dedupe (URL+type, then id)
  repositories/
    static.repository.ts       Bundled content adapter
    supabase.repository.ts     PostgREST, read-only, sanitised, timed out
    unified.repository.ts      Merge, paginate, cache, degrade
  tools/                       One module per tool + shared result helpers
  security/                    validation.ts, rate-limit.ts, safe-errors.ts
  utils/                       cache.ts (TTL + coalescing), logger.ts (redacted JSON)
  index/generated/             content-index.json (generated, committed)
scripts/build-content-index.ts Build-time indexer
supabase/…                     NOT here: the schema lives in the website repo
```

## License and ownership

Internal project of MasterAI Now. The content is © MasterAI Now; this server only redistributes what
is already public on masterainow.com.

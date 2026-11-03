# Architecture

## 1. Shape of the system

```
                         build time (your machine or CI)
  masterainowgame/src/content/**.ts  --+
  masterainowgame/src/data/*.ts        +--> scripts/build-content-index.ts
  masterainowgame/src/content/locales  +          | validates, normalises
                                                  v
                            src/index/generated/content-index.json (~352 KiB)
                                                  | committed, imported statically
                                                  v
request time                              +-------------------+
  ChatGPT / MCP client --- POST /mcp ---> | Cloudflare Worker |
                                          +-------------------+
                                            |             |
                            static lookups  |             |  PostgREST (anon + RLS)
                                            v             v
                                     bundled index   Supabase public.posts
```

Two content sources, one interface. Nothing else is shared with the website at runtime.

## 2. Modules

| Path | Responsibility | Depends on |
| --- | --- | --- |
| `src/index.ts` | HTTP surface: `/mcp`, `/`, `/health`, rate limit, body cap, safe 500s | everything below |
| `src/server.ts` | `McpServer`, tool registration, `guarded()` error boundary, instructions | tools |
| `src/config/environment.ts` | Env parsing, allow-lists, limit clamping, service-role refusal | — |
| `src/content/types.ts` | Content model (mirrors the website types) | — |
| `src/content/localize.ts` | Field-level translation merge + coverage | types |
| `src/content/normalize.ts` | Canonical URLs, block-to-text, `MasterAIContent` builders | localize |
| `src/content/search.ts` | Corpus per locale, query normalisation, scoring, excerpt | static-index |
| `src/content/static-index.ts` | Typed accessors over the generated JSON | generated JSON |
| `src/content/deduplicate.ts` | Cross-source merge rule | types |
| `src/repositories/static.repository.ts` | Async adapter over the bundle | static-index, search |
| `src/repositories/supabase.repository.ts` | PostgREST reads, sanitised, timed out | config |
| `src/repositories/unified.repository.ts` | Merge, dedupe, paginate, cache, degrade | both repos |
| `src/tools/*.ts` | One pure function per tool + Zod schema + Markdown renderer | repositories, shared |
| `src/security/*.ts` | Validation/cursors, rate limiter, public errors | — |
| `src/utils/*.ts` | TTL cache with request coalescing, redacted JSON logger | — |

**Business logic never imports the MCP SDK.** `src/tools/*` takes a plain `ToolDeps` object and
returns a plain object, which is why all 31 tool tests run without a transport.

## 3. Request lifecycle

1. `fetch` boots (or reuses) the isolate runtime: config -> repositories -> MCP handler.
2. Non-`/mcp` paths are answered directly (`/`, `/health`, 404, OPTIONS).
3. `content-length` above `MCP_MAX_BODY_BYTES` -> `413` before parsing.
4. Token bucket per `CF-Connecting-IP` -> `429` with `retry-after` when exhausted.
5. MCP handler parses JSON-RPC, validates arguments against the tool Zod schema, then calls the tool.
6. `guarded()` times the call, converts failures to structured MCP errors, logs one redacted line.
7. The tool asks `UnifiedContentRepository`, which may hit the cache, Supabase, or only the bundle.

## 4. Unified content model

```ts
interface MasterAIContent {
  id: string;   // stage:7 | question:<slug> | tool:<slug> | simulation:<key> | post:<uuid>
  slug: string;
  title: string;
  description: string;
  content: string;   // plain text (markdown for Supabase posts)
  type: 'article' | 'lesson' | 'stage' | 'quiz' | 'simulation' | 'tool';
  language: Locale;
  category?: string;
  tags?: string[];
  url: string;       // absolute canonical masterainow.com URL
  source: 'static' | 'supabase';
  updatedAt?: string;
  stageIds?: number[];
  extra?: Record<string, unknown>;  // type-specific fields (faq, controls, coverage, ...)
}
```

Ids are the stable key; URLs are the human key. Both are always present so a client can cite either.

## 5. Search design

* **Corpus**: built once per isolate per locale from the bundle (~40 documents). Supabase rows are
  scored on the fly with the same function, so ranking is consistent across sources.
* **Normalisation**: lower-case, NFKD, strip diacritics and punctuation (same rules as the site
  `normalizeQuery`). Arabic and Hindi therefore behave like any other script.
* **Scoring**: per-term field weights (title 8, tags 5, description 3, body 1), scaled by the fraction
  of query terms matched, plus an exact-title bonus. Deterministic; no embeddings, no model call.
* **Seam**: `scoreDocument(document, query)` is the only ranking function. Swapping in a semantic
  scorer later does not touch a single tool.
* **Empty query** = browse mode: filtered catalogue ordered stage -> lesson -> article -> tool ->
  simulation.

## 6. Pagination

* A cursor is `base64url({ o: offset, h: fingerprint })`, where `h` is an FNV-1a hash of
  `query|language|type|category`.
* A cursor from a different query is rejected with `INVALID_INPUT` and a hint to start over.
* Offsets are clamped to 500, page size to 25, so a cursor can never walk an unbounded set.
* `nextCursor` is omitted on the last page.

## 7. Caching and performance

| Data | TTL | Why |
| --- | --- | --- |
| Static corpus | until deploy (module scope) | content only changes when you rebuild |
| Supabase search results | 60 s (`MCP_SEARCH_CACHE_TTL_SECONDS`) | Guides change rarely; a burst of identical MCP calls costs one query |
| Supabase item by id/slug | 300 s (`MCP_CONTENT_CACHE_TTL_SECONDS`) | same |
| Supabase locale counts | 300 s | same |

`TtlCache` also coalesces concurrent identical requests into one upstream call. Entries are bounded
(128 keys) and evicted oldest-first. **Invalidation is TTL-only** — there is no push invalidation, so
a freshly published guide may take up to 60 s to appear in search and up to 300 s when fetched by
slug. Deploying a new version creates fresh isolates, so the static index is never stale.

Bundle budget: **1741 KiB uncompressed / 359 KiB gzipped** (`npm run build`), comfortably inside the
Workers free-plan limit (3 MiB compressed). Cold start only parses JSON and builds ~40 documents.

## 8. Failure behaviour

| Failure | Behaviour |
| --- | --- |
| Supabase missing | Boot succeeds; static tools fully work; `degraded: true`, `note` explains |
| Supabase 5xx/timeout | Per-call degradation, one `supabase_degraded` log line, static results returned |
| Supabase returns garbage | `SupabaseError('parse')` -> same degradation |
| Invalid tool input | Zod rejects before any I/O; `INVALID_INPUT` with a hint |
| Unknown id/slug | `NOT_FOUND` with a hint pointing at `search_content` |
| Rate limit | HTTP `429` + `retry-after` (MCP clients treat it as a transport error) |
| Unexpected crash | `request_failed` log + `500 {error:'internal_error'}`; no stack trace, no SQL |

## 9. Why these choices

* **Stateless Streamable HTTP, no Durable Objects.** The content is read-only and publicly cacheable;
  sessions would add cost and a failure mode for zero benefit. `createMcpHandler` from the Cloudflare
  agents SDK gives a stateless handler that also serves legacy MCP clients.
* **Build-time index rather than a second Postgres.** The authored content is TypeScript in the
  website repo; copying it into a database would create a second source of truth.
* **Raw `fetch` to PostgREST instead of the Supabase SDK.** ~40 KB less bundle, identical auth
  semantics (apikey + Bearer + RLS), and the query becomes explicit and testable.
* **Tool modules return plain objects.** Makes 100% of the business logic testable without MCP, and
  keeps the transport replaceable (stdio would be a 20-line file).

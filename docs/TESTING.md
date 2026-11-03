# Testing

## 1. Run the suite

```bash
npm test               # 85 tests, ~0.6 s, no credentials, no network
npm run test:coverage  # same + V8 coverage
npm run typecheck      # tsc --noEmit (strict, noUncheckedIndexedAccess)
npm run lint           # oxlint
npm run build          # stale-index check + typecheck + wrangler dry-run bundle
```

Last verified run (2026-11-03, Node 22.5.1):

```
Test Files  6 passed | 1 skipped (7)
     Tests  85 passed | 5 skipped (90)
All files  |  94.83 % statements | 81.77 % branches | 88.05 % functions
```

The 5 skipped tests are the opt-in Supabase integration suite (§6).

## 2. Test files

| File | Tests | What it proves |
| --- | --- | --- |
| `tests/content-index.test.ts` | 7 | The generated index really contains 11 stages, 55 cards, 55 quizzes with valid answer keys, 11 unique playground keys, 12 answers, 6 tools, and canonical URLs on the real origin |
| `tests/content.test.ts` | 12 | URL building, block→text for every block type, field-level translation fallback, truncated-array safety, coverage maths, excerpt windowing, search scoring, dedupe priority, result ordering |
| `tests/security.test.ts` | 13 | service_role JWT refusal, static-only degradation, table allow-list, limit clamping, read-only key preference, locale fallback, query/page caps, identifier shape (rejects `../../etc/passwd`), cursor round-trip + tamper rejection, rate limiter burst/refill/key isolation, log redaction |
| `tests/repositories.test.ts` | 14 | Supabase URL construction (`is_published`, `published_at`, `locale`, `limit`, no `select *`), search-term sanitisation, row→content mapping, translated URL, hidden row → `undefined`, HTTP error → typed error, per-locale counts; unified merge, degradation on 5xx, no-Supabase mode, cursor pagination + foreign-cursor rejection, id/slug lookup, post-by-prefixed-id, cache hit (1 upstream call for 2 searches) |
| `tests/tools.test.ts` | 31 | All eight tools: valid inputs, type/language filters, unsupported-language fallback, empty results, browse mode, degraded results, missing arguments, traversal identifier, `NOT_FOUND`, stage ordering + prerequisites, translation coverage, `includeCards: false`, topic filtering, deterministic quiz selection, difficulty filter, quiz fallback, playground key/stage-slug/stage-number resolution, null-not-zero article counts |
| `tests/protocol.test.ts` | 8 | Real Worker: `initialize` → `tools/list` (exactly the 8 names, all read-only annotated) → `tools/call`; safe error text (no `.ts:NN`, no `stack`); unknown tool; `/` descriptor; `/health` without secrets; 404; CORS preflight; 413 on oversized body |
| `tests/integration.test.ts` | 5 (skipped) | Opt-in real-Supabase reads (§6) |
| `tests/helpers.ts` | — | Harness: real repositories, stubbed `fetch`, a `postRow()` fixture shaped exactly like `public.posts` |

## 3. Strategy: stub the network, not the code under test

The repositories, tools and Worker are the **real** implementations. Only `globalThis.fetch` is
replaced (`stubFetch`), and it records every URL:

```ts
const stub = stubFetch(() => ({ body: [postRow()] }));
const { unified } = makeHarness();
await unified.search({ query: 'bpe', language: 'en', limit: 5 });
expect(stub.urls[0]!.searchParams.get('is_published')).toBe('eq.true');
```

That is how a missing publication filter, a `select *`, or an unescaped search term becomes a failing
test instead of a production incident. Nothing is mocked with hand-written fake repositories — a mock
that agrees with the bug would pass.

`makeHarness({ withSupabase: false })` exercises the degraded path with no network at all.

## 4. Determinism

* `ToolDeps.now` exists for time-dependent logic, but no tool currently depends on wall-clock time, so
  no test needs to freeze it.
* Quiz selection is seeded by a hash of the topic, so "same topic → same questions" is testable.
* Search ordering is `score → source priority → id`, never insertion order.
* `index:content --check` normalises `generatedAt`, so the only variable field is ignored.

## 5. Coverage by area (current)

| Area | Statements | Notes |
| --- | --- | --- |
| `src/content` | 94.9% | types are declarations only |
| `src/repositories` | 95.5% | uncovered lines are defensive throws |
| `src/security` | 87.0% | `safe-errors` factory helpers for unused codes |
| `src/tools` | 98.2% | — |
| `src/utils` | 72.1% | cache eviction/coalescing edges, redaction depth limit |
| `src/config` | 92.2% | malformed-URL branches |

No numeric threshold is enforced in `vitest.config.ts` on purpose — a coverage gate encourages testing
getters instead of behaviour. Review the table instead.

## 6. Integration tests (real Supabase, opt-in)

```bash
MCP_TEST_SUPABASE_URL=https://<test-ref>.supabase.co \
MCP_TEST_SUPABASE_ANON_KEY=<test anon key> \
  npx vitest run tests/integration.test.ts
```

They read only, and they are written for a **test** project (they tolerate an empty table but expect
published rows on a seeded one). Never point destructive work at production — there is none here, but
the habit matters.

To run the full MCP surface against a live project, use the scripted end-to-end check in
`docs/LOCAL_DEVELOPMENT.md` §5 with `SUPABASE_ANON_KEY` set in `.dev.vars`.

## 7. Manual checks that are not automated

| Check | Why it is manual | How |
| --- | --- | --- |
| A canonical URL resolves | requires the public internet | open two or three returned URLs |
| ChatGPT/Inspector handshake | third-party client | `npx @modelcontextprotocol/inspector` |
| Custom domain + TLS | Cloudflare DNS | `docs/CLOUDFLARE_CUSTOM_DOMAIN.md` §3 |
| Rate limiting on the edge | Cloudflare WAF rule | `docs/DEPLOYMENT.md` §6 step 7 |
| Draft invisibility on production | needs a real draft row | try a known draft slug, expect `NOT_FOUND` |

## 8. Adding a test for a new tool

1. Add the tool module and register it in `src/server.ts`.
2. Export the input schema so tests can validate against it.
3. In `tests/tools.test.ts`, cover: happy path, each filter, empty result, missing/invalid input, and
   the degraded path (`makeHarness({ withSupabase: false })` or a 5xx stub).
4. In `tests/protocol.test.ts`, add the tool name to the expected `tools/list` array — the assertion is
   an exact `toEqual`, so a forgotten registration fails loudly.

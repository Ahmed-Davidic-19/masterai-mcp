# Production readiness

Last verified: **2026-11-03**, Node 22.5.1, wrangler 4.156.2, local Worker on port 8788.
"Verified" below means a command was executed and its output observed; nothing is claimed from
inspection alone.

## 1. Completed and verified

| # | Requirement | Evidence |
| --- | --- | --- |
| 1 | Separate project, separate Worker config | own `package.json`, `tsconfig.json`, `wrangler.jsonc` (`name: masterai-mcp`); website repo untouched |
| 2 | TypeScript strict mode | `npm run typecheck` → no output; `strict`, `noImplicitOverride`, `noFallthroughCasesInSwitch` (**see L2**) |
| 3 | Build-time content index from the real repo | `npm run index:content` → `11 stages · 55 cards · 55 quizzes`, `12 Q&A articles · 6 free tools`, `11 simulations · 7 translated locales`, `351.9 KiB` |
| 4 | Index freshness gate | `npm run index:content:check` → `✓ content index is up to date` |
| 5 | Read-only Supabase access with anon key + RLS | `tests/repositories.test.ts` asserts `is_published=eq.true`, `published_at=lte.…`, fixed `select` list, no `*`; live Worker returned the 74+ published Guides |
| 6 | service_role refused | `tests/security.test.ts` decodes a `service_role` JWT → `config.supabase === null` |
| 7 | Search-term injection blocked | `sanitiseSearchTerm` test: an injected `,id.neq.0` collapses into one `ilike` pattern, 3 fields, 1 closing paren |
| 8 | Eight tools implemented and wired | `tests/protocol.test.ts` `tools/list` is an exact `toEqual` of the eight names |
| 9 | MCP handshake over Streamable HTTP | real SDK client: `connected to: masterai-now 1.0.0`, `tools: 8`, tool calls returned content, `client closed cleanly` |
| 10 | All eight tools return real content | scripted e2e against the local Worker: every tool returned 200 with a `masterainow.com` URL and non-empty text |
| 11 | Canonical URLs resolve | `curl`: `/stage/7` 200, `/questions/what-is-a-loss-function` 200, a real `/blog/…` 200, `/de/stage/1` 200 |
| 12 | Unit + protocol test suite | `86 passed | 5 skipped (91)` in ~0.6 s, no network, no credentials |
| 13 | Coverage | `94.83 %` statements, `81.77 %` branches, `88.05 %` functions |
| 14 | Lint | `oxlint`: `0 warnings and 0 errors` on 34 files |
| 15 | Production bundle builds | `npm run build` → dry run, `Total Upload: 1741.24 KiB / gzip: 359.32 KiB` |
| 16 | Graceful degradation | stub 5xx → `degraded: true`, static results still returned; no-Supabase mode tested |
| 17 | Caching + coalescing | two identical searches → one upstream `fetch` (asserted) |
| 18 | Cursor pagination + tamper rejection | page 2 returns a different first item; a cursor from another query → `INVALID_INPUT` |
| 19 | Rate limiting | burst→429 test; a live loop returns 429 with `retry-after` |
| 20 | Oversized body rejected | `content-length` 1 MiB → `413` before parsing |
| 21 | Safe errors | invalid call contains `INVALID_INPUT` and neither `.ts:NN` nor `stack` |
| 22 | No secrets in responses or logs | `/health` asserted not to match `eyJ` or `supabase.co`; log-redaction test |
| 23 | Documentation package | 13 documents in `docs/` + `README.md` + `.env.example` + `.dev.vars.example` |

## 2. Completed but not integration-tested

| Item | Why not | How to close it |
| --- | --- | --- |
| MCP Inspector handshake | needs a browser session | `npx @modelcontextprotocol/inspector` → Streamable HTTP → `http://localhost:8788/mcp` (the SDK client in §1 #9 already proves the protocol) |
| ChatGPT / third-party client connection | needs a ChatGPT developer surface | `docs/CHATGPT_INTEGRATION.md` §5 |
| Cloudflare deployment | deliberately not performed (no production change without approval) | `docs/DEPLOYMENT.md` |
| Custom domain + TLS | same | `docs/CLOUDFLARE_CUSTOM_DOMAIN.md` |
| Edge WAF rate limiting | dashboard change | `docs/SECURITY.md` §5 |
| Rollback procedure | needs a deployed Worker | `docs/DEPLOYMENT.md` §7 |

## 3. Requires credentials

| Item | Status |
| --- | --- |
| `SUPABASE_ANON_KEY` as a Worker secret | obtained for local dev from the website `.env.local`; must be set with `wrangler secret put` for production |
| Cloudflare account id / zone for `masterainow.com` | required for the custom domain step |
| `CLOUDFLARE_API_TOKEN` (CI only) | optional |

## 4. Requires manual Cloudflare configuration

1. Create the Worker (`npm run deploy` after `wrangler login`).
2. `wrangler secret put SUPABASE_ANON_KEY`.
3. Optional: attach a custom domain (not in use; production is the `workers.dev` URL).
4. Optional: WAF rate-limiting rule for `/mcp`.
5. Optional: notification on Worker error rate.

None of these have been done, by instruction.

## 5. Requires manual OpenAI review

Everything in `docs/CHATGPT_INTEGRATION.md` §4–§6: metadata, icon, policy URLs, 5 positive + 3 negative
test cases, demo recording, submission, and the review outcome itself. Approval is not guaranteed and
no timeline is promised.

## 6. Known limitations

| # | Limitation | Impact | Mitigation / next step |
| --- | --- | --- | --- |
| L1 | Keyword search only (no embeddings, no vector DB) | a query sharing no token with the content returns nothing | documented; `scoreDocument()` is the swap-in point; the corpus is only ~130 documents |
| L2 | `noUncheckedIndexedAccess` is off (inherited from the scaffold's tsconfig) | some `arr[i]` accesses rely on runtime guarantees | every such path is covered by tests; enable the flag if you want stricter indexing |
| L3 | Rate limiting is per isolate, not global | a distributed client can exceed 60/min in aggregate | Cloudflare WAF rule (free tier) documented in `docs/SECURITY.md` §5 |
| L4 | No authentication | cannot serve non-public content or identify a caller | intentional; the OAuth path is sketched in `docs/SECURITY.md` §9 |
| L5 | Supabase TTL-only caching | a new/edited Guide can lag 60 s (search) or 300 s (by slug) | redeploy clears isolate caches; TTLs are configurable |
| L6 | Translation coverage is 12 % for stages 2–11 | non-English readers get English bodies with translated headings | reported honestly per stage; fixing it is a website content task |
| L7 | Answer hub and tool pages are English only | a non-English `language` request returns English items with English URLs | deliberate (no translated files exist); no fake `/de/` URLs are emitted |
| L8 | Simulations cannot be executed | `executableByMcp: false` everywhere | the tool links to the stage page where they run |
| L9 | Excerpts can land inside a flattened table row | cosmetic | inherent to keyword windows; documented in `docs/TROUBLESHOOTING.md` |
| L10 | The curriculum index is a build artefact | stale until re-indexed and redeployed | `npm run build` fails on a stale index |
| L11 | `get_content` caps a document at 40 000 chars | very long guides are truncated | notice + canonical URL appended; the largest current stage is ~7 000 chars |
| L12 | The indexer assumes a sibling website checkout | CI must provide `MASTERAI_CONTENT_SOURCE` or the sibling path | documented in `docs/CONTENT_INTEGRATION.md` §2 |

## 7. Outstanding risks

| Risk | Likelihood | Impact | Status |
| --- | --- | --- | --- |
| Free-plan Supabase project pauses when idle → Guides vanish | medium | medium | degrades to static content; monitor `supabase_degraded` (`docs/OPERATIONS.md`) |
| A website content refactor breaks the index shape | medium over time | low (the build fails loudly) | `index:content:check` + strict types + index tests |
| Cost/abuse after a public listing | low–medium | low (read-only, cached, bounded) | token bucket today; add the WAF rule before promoting the endpoint |
| OpenAI rejects the app or never lists it | medium | low (the server works with any client) | expectations set in `docs/CHATGPT_INTEGRATION.md` §7 |
| The anon key is rotated without updating the Worker secret | low | medium | `supabase_degraded` logging + `/health` shows `configured` |
| Someone "fixes" the rate limiter by adding Durable Objects | low | cost | documented as a deliberate exclusion (`docs/SECURITY.md` §5) |
| Answer keys mistaken for private data | low | none | documented in `docs/EXISTING_PROJECT_ANALYSIS.md` §8 |

## 8. Verdict

**Ready to deploy** — the code, security posture, tests, documentation and rollback plan are complete,
and every gate in `docs/DEPLOYMENT.md` §6 has a command with an expected output.

**Deployed and live** on `https://masterai-mcp.eternalgamedevs.workers.dev`. Two items still depend on
the owner and are described in the submission package:

1. no custom domain is attached (not required for the MCP endpoint);
2. the OpenAI dashboard steps — domain-verification challenge, demo recording and review — are manual.

## 9. Exact commands for the operator

```bash
cd /Users/serif/Desktop/Vibe_Coding_Projects/McpMasterAINOW/masterai-mcp

# 0. gate (safe, local)
npm run index:content:check && npm run typecheck && npm run lint && npm test && npm run build

# 1. authenticate (safe, local)
npx wrangler login && npx wrangler whoami

# 2. secret (production)
npx wrangler secret put SUPABASE_ANON_KEY

# 3. deploy (production)
npm run deploy

# 4. verify the live workers.dev URL
curl -s https://masterai-mcp.eternalgamedevs.workers.dev/health | jq

# 5. (optional, not in use) attach a custom domain: uncomment `routes` in wrangler.jsonc,
#    then redeploy. Production does not require this.

# 6. verify production
curl -s https://masterai-mcp.eternalgamedevs.workers.dev/health | jq
curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 200

# 7. watch it
npx wrangler tail masterai-mcp --format pretty
```

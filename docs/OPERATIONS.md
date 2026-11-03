# Operations and maintenance

## 1. Routine tasks

| Task | When | Commands |
| --- | --- | --- |
| Publish / edit a Guide | on demand, in Supabase | nothing here; visible within 60 s (search) / 300 s (by slug) |
| Change a stage, quiz, answer or tool page | whenever the website changes | `npm run index:content && npm test && npm run deploy` |
| Dependency update | monthly | `npm outdated`, `npm update`, `npm test`, `npm run build` |
| MCP SDK update | when a new version ships | bump `@modelcontextprotocol/server` + `agents`, re-run the protocol tests, deploy |
| Secret rotation | with the website's rotation window | `wrangler secret put SUPABASE_ANON_KEY`, redeploy |
| Review logs | weekly for the first month | `npx wrangler tail masterai-mcp --format pretty` |

## 2. Monitoring

### What is logged (JSON, one line per event)

| `event` | Fields | Use |
| --- | --- | --- |
| `startup` | environment, supabase (bool), supabaseIssue, warnings[], indexGeneratedAt | cold-start sanity: is the key configured, is the index fresh |
| `tool_call` | tool, outcome `ok`, durationMs | traffic per tool, latency |
| `tool_error` | tool, outcome (error code), durationMs, detail | error rate by tool |
| `supabase_degraded` | label, kind (`timeout`/`http`/`network`/`parse`), message | upstream health |
| `rate_limited` | path, remaining | abuse detection |
| `request_failed` | path, detail | unexpected 500s |

All fields pass through `logger.redact()`, so a key/token/secret/authorization/cookie/password field
is `[redacted]` and strings are capped at 300 chars.

### Where to look

```bash
npx wrangler tail masterai-mcp --format pretty          # live
npx wrangler tail masterai-mcp --format json | jq 'select(.event=="tool_error")'
```

Cloudflare dashboard -> Workers & Pages -> `masterai-mcp` -> **Logs** (Workers Logs, enabled by
`observability.enabled` in `wrangler.jsonc`) for retained history and request graphs.

### Useful signals and thresholds

| Signal | Healthy | Investigate when |
| --- | --- | --- |
| `tool_call` outcome ok ratio | > 99% | any sustained `INTERNAL` |
| p50 `durationMs` | < 30 ms (static), < 250 ms (Supabase cold) | p95 > 1 s |
| `supabase_degraded` | rare | repeated `timeout`/`http` (paused project? rotated key?) |
| `rate_limited` | occasional | a spike means a scraper or a looping agent |
| Requests/day | well under 100 000 | approaching the free-tier daily cap |
| Worker errors (5xx) | 0 | any, because it means an unhandled path |

No paid observability product is required or configured. If an alert is wanted, a free Cloudflare
notification on Worker error rate is enough; do not add Sentry/Logpush without a cost decision.

## 3. Reading a log line

```json
{"level":"info","event":"tool_call","ts":"2026-11-03T00:31:31.901Z","tool":"search_content","outcome":"ok","durationMs":12}
```

```json
{"level":"warn","event":"supabase_degraded","ts":"...","label":"search","kind":"http","message":"Supabase responded 503: {\"message\":\"upstream\"}"}
```

The second line is the one to grep for after a Supabase incident: `kind` tells you whether to look at
the network, the key, the query or the response shape.

## 4. Content refresh runbook

1. `npm run index:content` (regenerates the JSON; fails on structural problems).
2. `git diff --stat src/index/generated/content-index.json` — a small diff is normal for a wording
   change; a huge diff means a content refactor.
3. `npm test` (the index tests re-assert 11 stages / 55 quizzes / valid answer keys).
4. `npm run build` then `npm run deploy`.

Guides need no deploy at all. Their TTL is the only delay; if a correction must be visible
immediately, redeploying the Worker clears the per-isolate in-memory caches.

## 5. Dependency and SDK updates

```bash
npm outdated
npm update
npm run typecheck && npm run lint && npm test && npm run build
```

Watch these three specifically:

* `@modelcontextprotocol/server` — the MCP implementation. After bumping, re-read the release notes
  for handler/transport options and re-run `tests/protocol.test.ts`. If an option is renamed,
  TypeScript fails the build rather than silently changing behaviour.
* `agents` — provides `createMcpHandler`. Same procedure.
* `wrangler` — after bumping, re-run `npm run build` and check the bundle size in the dry run; a new
  `compatibility_date` is a separate, deliberate change.

`npm audit --omit=dev` should stay clean. Do not add a dependency that performs network calls at
runtime without updating `docs/SECURITY.md`.

## 6. Supabase schema changes

This server only reads these `public.posts` columns:
`id, locale, slug, translation_key, title, excerpt, category, tags, related_stage, related_tool,
author_name, is_published, published_at, updated_at, content_md, faq`.

* **Adding a column** — no action, unless you want to expose it: add it to `LIST_COLUMNS` /
  `FULL_COLUMNS` in `src/repositories/supabase.repository.ts`, map it in `mapRow`, and add a test.
* **Renaming/removing a column** — the mapped value falls back to `''`/`[]`, so the tool keeps working
  with less data. Treat it as a bug: update the column lists and the `PostRow` type.
* **Changing the RLS policy** — never widen it. The server repeats the published filter, so a policy
  that hides more is safe; one that hides less would still be filtered by the query.
* **Changing the locale CHECK constraint** — if the database allows a new locale, also update
  `SUPPORTED_LOCALES` (`src/content/types.ts`) and `LOCALE_REGISTRY`
  (`scripts/build-content-index.ts`), otherwise `resolveLocale` falls back to English.
* **A new table** — not reachable until it is added to `ALLOWED_TABLES` **and** a repository method
  exists. That is deliberate.

After any schema change: `npm test` (the mocked tests assert the query URL), deploy, then run the
verification checklist in `docs/DEPLOYMENT.md` section 6.

## 7. Incident playbook

| Symptom | First check | Fix |
| --- | --- | --- |
| Clients report "server has no tools" | `curl -s https://masterai-mcp.eternalgamedevs.workers.dev/` | if 404, the route/DNS is wrong; if JSON is fine, reconnect the client |
| All searches return only static content | `/health` -> `supabase.configured`, plus `supabase_degraded` lines | re-put the secret; check the Supabase project is not paused |
| `401`/`403` from Supabase in logs | was the key rotated? | `wrangler secret put SUPABASE_ANON_KEY`, redeploy |
| p95 latency > 1 s | `durationMs` per tool in `tool_call` | usually Supabase; confirm the 4 s timeout and cache TTLs |
| 429s for a legitimate client | `rate_limited` count | raise `MCP_RATE_LIMIT_PER_MINUTE`, or add a WAF rule with a per-IP budget |
| Content stale after publishing | the 60 s / 300 s TTLs | wait, or redeploy to clear isolate caches |
| Unexpected 5xx | `request_failed` log | reproduce locally; otherwise check Supabase status |

## 8. Maintenance calendar

* **Weekly (first month):** logs, error rate, `supabase_degraded` count.
* **Monthly:** `npm outdated`, `npm audit`, confirm the index still matches the website
  (`npm run index:content:check`).
* **Quarterly:** re-check OpenAI's submission requirements if you intend to publish; re-read the
  Cloudflare limits page; review the security checklist in `docs/SECURITY.md` section 12.
* **On every website content release:** the content refresh runbook (section 4).

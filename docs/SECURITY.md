# Security

This is a public, internet-facing MCP endpoint. Treat it as a production API even though it only
serves public content: an unbounded public read endpoint is still a cost and availability risk.

## 1. Assets and data classification

| Asset | Classification | Exposure |
| --- | --- | --- |
| Curriculum, answers, tool pages, simulations metadata | Public (already on masterainow.com) | returned by tools |
| Published Guides (`posts` rows) | Public | returned by tools |
| Draft / scheduled Guides | Private until published | **never** reachable (RLS + filters) |
| `profiles`, `progress`, `purchases`, `certificates` | Personal data | out of scope: this Worker has no code path to them |
| Supabase anon key | Low sensitivity (public by design), still treated as a secret | Worker secret; never in a response or a log |
| Supabase service-role key | Critical | **not used**; a `service_role` JWT is refused at boot |

## 2. Credential model

* The server reads `SUPABASE_READONLY_KEY` if present, otherwise `SUPABASE_ANON_KEY`. Both are Worker
  secrets (`wrangler secret put`), never committed. `.dev.vars` is git-ignored.
* `readConfig()` calls `looksLikeServiceRoleKey()`, which base64url-decodes the JWT payload and
  refuses to configure Supabase if `role === "service_role"`. Consequences: static tools keep working,
  Supabase-backed results are reported `degraded`, and one warning line is logged — the key itself is
  never logged.
* Every request sends `apikey` + `Authorization: Bearer <key>` + `Accept-Profile: public` and reads a
  single allow-listed table (`posts`). `SUPABASE_TABLE`/`SUPABASE_CONTENT_SCHEMA` are validated against
  `ALLOWED_TABLES` / `ALLOWED_SCHEMAS`; anything else disables Supabase instead of being used.
* Rotation: `npx wrangler secret put SUPABASE_ANON_KEY` then redeploy. Rotating the Supabase JWT secret
  also rotates the anon key — update the Worker secret in the same maintenance window.

**Recommended next step (not required today):** create a Postgres role that only has `select` on
`public.posts` (plus `usage` on the schema), issue a JWT for it, and set `SUPABASE_READONLY_KEY`. The
server already prefers that variable; no code change is needed.

## 3. Read-only by construction

1. **RLS is the primary control.** `posts` has exactly one policy
   (`is_published = true and published_at <= now()`) and no write policy at all; `insert/update/
   delete/truncate` are revoked from `anon`/`authenticated`.
2. **Defence in depth.** Every query repeats `is_published=eq.true` and `published_at=lte.<now>`, so a
   future policy mistake still would not leak drafts.
3. **No arbitrary SQL.** No RPC calls, no `select=*`, no user-supplied column names, no `order` from
   input. Search terms go into an `ilike` pattern after `sanitiseSearchTerm()` removes `, ( ) " ' \ %
   *`, so a term cannot add a filter or close the `or=(...)` group (covered by a test).
4. **No writes anywhere.** The Worker has no Supabase write call and no mutation tool.
5. **No arbitrary network or filesystem access.** The only outbound request is PostgREST on the
   configured Supabase origin; MCP tools cannot fetch a URL supplied by the caller.

## 4. Request hardening

| Control | Value | Where |
| --- | --- | --- |
| Max query length | 200 chars | `security/validation.ts` |
| Max page size | 25 (default 8) | `clampLimit` |
| Max cursor offset | 500 | `clampOffset` |
| Cursor binding | FNV-1a of query+language+type+category | `encode/decodeCursor` |
| Identifier shape | `^[A-Za-z0-9][A-Za-z0-9:_-]*$`, ≤120 chars | `isValidIdentifier` |
| Max request body | 256 KiB (`MCP_MAX_BODY_BYTES`) | `src/index.ts` (413) |
| Max MCP argument elements | 200 | `McpServer({ maxToolInputElements })` |
| Supabase timeout | 4 s (`MCP_SUPABASE_TIMEOUT_MS`) | `AbortController` |
| Max returned document | 40 000 chars with explicit truncation notice | `tools/shared.ts` |
| OpenAI challenge token | Worker secret `OPENAI_APPS_CHALLENGE_TOKEN`, served verbatim as `text/plain`, `no-store`, never logged (only the binding name) | `src/well-known.ts` |
| All other paths | 404 JSON | `src/index.ts` |

### 4.1 OpenAI domain-verification route

`GET /.well-known/openai-apps-challenge` returns the value of the Worker secret
`OPENAI_APPS_CHALLENGE_TOKEN` as `text/plain; charset=utf-8` with `cache-control: no-store` and the
token as the entire body (no JSON, quotes, newline or redirect). Decisions and why:

* **Public, no auth.** OpenAI must fetch it anonymously; there is nothing else on that path.
* **Not part of the MCP surface.** It is not a tool, not advertised in `tools/list`, and it cannot
  reach the MCP handler.
* **Answered before the runtime boots.** A Supabase/content misconfiguration cannot take
  verification down.
* **Exempt from the rate limiter.** Reviewers probe the URL repeatedly; throttling it would look
  like a failed challenge. The body is a public string of 43 bytes, so there is nothing to abuse.
* **Secret, never committed.** The token lives only in the Worker secret store — not in
  `wrangler.jsonc`, not in `.dev.vars.example`, not in the repository, not in the submission ZIP.
* **Never logged.** Only the binding *name* appears in logs (`challenge_token_missing` /
  `challenge_token_invalid`); the value is never interpolated into a log line or an error body.
* **Fail closed.** Missing secret → `404`; a value that is not a plausible token (URL-safe base64,
  16–256 chars) → `500` with a generic message. Neither path echoes the value.

## 5. Rate limiting

Two layers, only one of which is enabled here:

* **Enabled — in-isolate token bucket.** `RateLimiter(perMinute=60, burst=20)` keyed by
  `CF-Connecting-IP` (falls back to `unknown`). Free, no bindings, stops a hot client or an agent loop
  from hammering Supabase. **Limitation:** Cloudflare runs many isolates, so a client distributed
  across colos effectively gets `isolates × burst`. It is a safety valve, not a global quota.
* **Not enabled — Cloudflare WAF rate-limiting rule** (dashboard, needs a zone): only applicable if a
  custom domain is attached. The current production host is `*.workers.dev`, which is not a zone and
  cannot have zone WAF rules; tune `MCP_RATE_LIMIT_PER_MINUTE` / `MCP_RATE_LIMIT_BURST` instead.
* **Deliberately not used — Durable Objects.** A globally exact limiter would require a paid binding;
  introducing one without the owner approval contradicts the brief. Documented here instead.

## 6. CORS, Host and DNS rebinding

* `corsOptions.origin = '*'` and `allowedOriginHostnames = '*'`: browser-based MCP clients (MCP
  Inspector, web chat UIs, the Cloudflare AI Playground) send an `Origin` from their own hostname.
  Because the endpoint exposes only public, credential-free content, an open origin grants nothing
  that a plain `curl` would not.
* `allowedHostnames` is left at the SDK default (localhost/127.0.0.1, the workers.dev host, and no
  check for custom domains). Pinning a literal list would break either local development or preview.
  A spoofed `Host` header gains nothing here: there are no cookies, no sessions and no per-host
  secrets (this is the standard DNS-rebinding concern, which applies to localhost MCP servers holding
  credentials — not to a stateless public API).
* `OPTIONS` on non-MCP paths answers `204` with a minimal `Allow` header; the MCP handler answers its
  own preflight with the CORS headers above.

## 7. Error handling

| Layer | What the client sees | What is logged |
| --- | --- | --- |
| Zod validation | MCP protocol error / `INVALID_INPUT` with a hint | `tool_error` with `outcome: INVALID_INPUT` |
| `PublicError` | `Error (CODE): message` + `Hint: …`, `isError: true` | code + authored message |
| Unexpected exception | `Error (INTERNAL): The request could not be completed.` | `detail: 'unexpected error'` (no message, no stack) |
| Supabase failure | normal result with `degraded: true` + explanation | `supabase_degraded` with kind + upstream status |
| Worker crash | `500 {"error":"internal_error"}` | `request_failed` with the path and the message only |

Never returned: stack traces, SQL text, the Supabase URL with a key, environment values, upstream
response bodies, internal file paths. A protocol test asserts that an invalid call contains neither a
`.ts:NN` frame nor the string `stack`.

## 8. Logging

* One JSON object per line via `console.log/warn/error` — Workers Logs indexes the fields.
* `logger.redact()` replaces any field whose key matches `key|token|secret|authorization|cookie|
  password|apikey` with `[redacted]`, caps strings at 300 chars, arrays at 20 items, depth at 4.
* Logged: `startup`, `tool_call` (tool, outcome, durationMs), `tool_error`, `supabase_degraded`,
  `rate_limited`, `request_failed`.
* Never logged: request/response bodies, headers, prompt text, full env objects, the Supabase key, IP
  addresses (the rate limiter keeps them in memory only; `rate_limited` logs no IP).

## 9. Authentication: why none, and how to add it later

Public educational content should not require a login — an auth wall would block the exact use case
(an assistant citing a public lesson). No cookies, sessions, tokens or user identifiers are processed.

If authentication is later required (e.g. a distribution surface that mandates OAuth), the design
leaves room:

1. Add an OAuth 2.1 resource-server check in `src/index.ts` before delegating to the handler, plus
   `WWW-Authenticate` with the resource metadata URL on 401.
2. Publish the authorization-server metadata (`/.well-known/oauth-protected-resource`,
   `/.well-known/oauth-authorization-server`) as static JSON routes.
3. Map the token to a plan/entitlement if premium content is ever exposed (`profiles.premium` already
   exists on the website, and the service role would be required — server-side only).
4. Keep the public tools public; gate only what is genuinely non-public.

Nothing in the tool layer assumes an anonymous caller, so this is additive.

## 10. Threat model

| Threat | Impact | Control | Residual risk |
| --- | --- | --- | --- |
| Draft/private Guide exposed | Confidentiality breach | RLS + repeated predicates + `NOT_FOUND` on direct lookup | Low |
| Service-role key misconfiguration | Full database read | Boot-time refusal, allow-lists, no write calls | Low |
| Secret in a log or response | Credential leak | Redaction + no body/header logging + tests | Low |
| PostgREST filter injection | Data exfiltration | `sanitiseSearchTerm`, fixed columns, `select` allow-list | Low |
| Query amplification (big offsets, long queries) | Cost/latency | caps + timeout + 60 s cache + coalescing | Medium (in-isolate limiter is approximate) |
| Traffic flood / scraping | Cost, availability | token bucket; WAF rule recommended for production | Medium until the WAF rule is added |
| Malicious `Host`/`Origin` | Theoretic DNS rebinding | no cookies/credentials to steal | Low |
| Oversized body | Memory/CPU | 413 before parse + `maxToolInputElements` | Low |
| Stale content served | Correctness, not security | documented TTLs (60 s / 300 s) | Accepted |
| Supply chain (SDK, wrangler) | RCE in build, data exposure | pinned versions, `npm audit`, no postinstall scripts added | Low |
| Content accuracy | Reputational | server never generates text; everything is copied verbatim | Low |

## 11. What this server does *not* protect against

Be explicit about the boundaries:

* **Not a paywall.** Anyone can read the same content directly on masterainow.com. The MCP server adds
  no new exposure.
* **Not a global rate limiter.** See §5.
* **Not an availability guarantee.** Supabase free-tier projects pause after inactivity; a paused
  project makes Guides unavailable (static content still works).
* **Not a content moderation layer.** It returns whatever the authors published.
* **Not audit-logged per user.** There are no users.

## 12. Security checklist before each deploy

```bash
npm run typecheck && npm run lint && npm test
npm run build                                  # includes stale-index check + dry-run bundle
grep -r 'service_role' src/ | grep -v 'refuses\|looksLike\|service-role JWT' || echo 'no service_role usage'
npx wrangler secret list                       # names only, never values
```

* [ ] No secret in `wrangler.jsonc`, `src/**` or a test fixture
* [ ] `.dev.vars` still git-ignored (`git status --short` shows nothing)
* [ ] Supabase key is anon or a dedicated read-only role
* [ ] If the WAF rule is part of the plan: it is enabled for `/mcp`
* [ ] Logs reviewed after deploy (`npx wrangler tail`) for `[redacted]` behaving as expected

# Troubleshooting

Symptom → cause → fix. Everything here is reproducible locally unless stated.

## Connecting

### `403 {"jsonrpc":"2.0","error":{"code":-32000,"message":"Invalid Host: …"}}`

The MCP handler validates the `Host` header against a hostname allow-list. The SDK's default covers
`localhost`, `127.0.0.1`, `[::1]` and the Worker's own `*.workers.dev` host.

* Local: connect to `http://localhost:8788/mcp`.
* Production: the live host is the Worker's own `*.workers.dev` hostname, which the SDK allow-list
  covers. If an `Invalid Host` appears there, someone pinned `allowedHostnames` in `src/index.ts` —
  remove it.

### `404` on `/mcp`

* The path must be exactly `/mcp` (trailing slashes are normalised, so `/mcp/` is fine).
* A 404 with `{"error":"not_found"}` is this Worker saying the path is not `/mcp`, `/` or `/health`.
  Anything else returning 404 means a Cloudflare rule or another Worker owns the hostname.

### `Missing Host header`

Some HTTP clients omit `Host` for hand-built requests. Use a real URL (`curl https://…`).

### Client connects but shows zero tools

1. `curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`
2. If that returns eight tools, the client cached a failed handshake — remove and re-add the connector.
3. If it returns an auth challenge, something in front of the Worker (Cloudflare Access) is
   intercepting. Remove it; this endpoint must stay public.

### The response is `text/event-stream` and my script cannot parse it

That is correct Streamable HTTP behaviour. Read the `data: ` line:

```bash
… | sed -n 's/^data: //p' | jq '.result.content[0].text'
```

## Content

### `Error (NOT_FOUND): No public content matches that slug.`

* The slug is wrong: call `search_content` first and use the returned `id`.
* The item is a Supabase Guide that is unpublished or future-dated — by design it does not exist.
* Supabase was unreachable while looking it up: the hint says so and `degraded` is `true`. Retry.

### Every result says `source: "static"` (no Guides)

1. `curl -s https://masterai-mcp.eternalgamedevs.workers.dev/health | jq .supabase`
   * `configured: false` → the secret is missing or was refused (service_role). Fix the secret.
   * `configured: true` → check the log for `supabase_degraded` `kind`:
     * `timeout` — the project is paused or slow (free projects pause after ~1 week idle).
     * `http` — 401/403 (rotated key) or 404 (wrong project / missing `posts` table).
     * `network` — DNS/egress problem at the edge; usually transient.
     * `parse` — the response shape changed; check the Supabase status page.
2. Confirm rows exist: `select count(*) from posts where is_published and published_at <= now();`

### Search results feel irrelevant

Keyword scoring is deliberate and simple: title (8) > tags (5) > description (3) > body (1), scaled by
how many query terms matched. A one-word query ranks by field weight only; a phrase ranks higher when
all terms match. To improve relevance, either extend the query with more terms (the client usually
will) or replace `scoreDocument()` in `src/content/search.ts` — it is the only seam.

### The German/Spanish stage text is mostly English

That is real coverage, not a bug: only stage 1 is fully translated; stages 2–11 have title, tagline and
summary (~12% average). `list_learning_stages` reports `translationCoverage` per stage so a client can
say so. Filling the translations is a website task (`npm run translate:content`).

### A lesson URL 404s on masterainow.com

This server builds URLs with the website's own rules (`/stage/<id>`, `/<locale>/stage/<id>`,
`/blog/<slug>`, `/questions/<slug>`, `/tools/<slug>`). If one 404s, the **website** changed a route.
Fix the path in `src/content/normalize.ts` and update the URL test in `tests/content-index.test.ts`.

### Quiz "answers" are visible — is that a leak?

No. The website server-renders the correct option and the explanation into the crawlable stage
transcript (`src/components/StageTranscript.tsx`). There is no private assessment data in the project.

## Build and index

### `Could not find the MasterAI Now website checkout.`

The indexer tried `../masterainowgame`, `../../masterainowgame`, `../masterainow`,
`../../masterainow`. Use an explicit path:

```bash
MASTERAI_CONTENT_SOURCE=/absolute/path/to/masterainowgame npm run index:content
```

### `The committed content index is out of date with the website content.`

`npm run build` runs `index:content:check`. Regenerate, review the diff, commit:

```bash
npm run index:content && git diff --stat src/index/generated/content-index.json
```

If CI has no access to the website checkout, use `npm run build:worker` there (skips the check) and run
`npm run index:content:check` in the job that does have both repositories.

### `Missing stage file`, `Duplicate playground key`, `correctOptionId not present in options`

The indexer refuses to write a broken index. The message names the offending stage or quiz; fix the
website content (or, if the structure legitimately changed, update the script validation).

### `tsc` fails after a website content change

`src/content/types.ts` is a mirror of the website types. Update it to match, then update whichever
tool reads the changed field.

## Local development

### `Error: Cannot find module '@oxlint/binding-darwin-arm64'`

The platform binding for oxlint is missing from `node_modules` (common after a partial install):

```bash
npm install -D @oxlint/binding-darwin-arm64    # or the binding for your platform
```

### `wrangler dev` starts but the port is busy

```bash
npx wrangler dev --port 8789
```

### Types look stale after changing bindings

```bash
npm run cf-typegen
```

### `Your types might be out of date. Re-run wrangler types`

Harmless during `dev`. Run `npm run cf-typegen` when you add or rename a binding.

## Rate limiting and abuse

### Legitimate client gets `429`

The in-isolate bucket is 60 requests/minute with a burst of 20 per IP. Options:

* raise `MCP_RATE_LIMIT_PER_MINUTE` / `MCP_RATE_LIMIT_BURST` (Worker vars), or
* add a Cloudflare WAF rate-limiting rule for `/mcp` with a higher per-IP budget and treat the Worker
  limiter as the fallback.

Remember the limiter is per isolate: a distributed client can exceed 60/min in aggregate without any
single isolate noticing.

### Traffic spike or scraping

1. `npx wrangler tail masterai-mcp --format json | jq 'select(.event=="rate_limited")'`
2. Add a WAF rate-limiting rule (Security -> WAF -> Rate limiting rules) only if a custom domain is
   attached later; a `workers.dev` hostname is not a Cloudflare zone and cannot have zone WAF rules.
   For the current endpoint, tune `MCP_RATE_LIMIT_PER_MINUTE` / `MCP_RATE_LIMIT_BURST` instead.
3. Do not enable Bot Fight Mode for an API; it breaks legitimate server-to-server clients.

## Deployment

### `npm run deploy` fails with an authentication error

```bash
npx wrangler login
npx wrangler whoami
```

### Deploy succeeds but the custom domain 522s

DNS points at the Worker but the route is not attached. Re-check `docs/CLOUDFLARE_CUSTOM_DOMAIN.md`
(sections 1 and 1b) and confirm the Worker shows the domain under Settings -> Domains & Routes.

### A secret is missing in production but present locally

`.dev.vars` is local only. Production needs `npx wrangler secret put SUPABASE_ANON_KEY`. Verify with
`npx wrangler secret list` (names only).

### `Refusing a service_role Supabase key.`

Exactly what it says: replace the secret with the anon key (or a dedicated read-only role key). The
startup log shows `supabase: false` and the static tools keep working until you fix it.

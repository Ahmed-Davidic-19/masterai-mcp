# Deployment (Cloudflare Workers)

**No deployment was performed by this audit.** The Worker is already deployed on its `workers.dev`
URL; this document is the runbook for a future deploy. The current source is verified locally
(typecheck, lint, 86 tests, dry-run bundle). Uploading and any DNS change remain owner actions.

## 0. What gets created

| Resource | Name | Notes |
| --- | --- | --- |
| Worker | `masterai-mcp` | separate from the website Worker `masterainow` |
| Route | `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` | Production `workers.dev` endpoint |
| Secret | `SUPABASE_ANON_KEY` | Worker secret |
| Secret | `OPENAI_APPS_CHALLENGE_TOKEN` | Worker secret; served at `/.well-known/openai-apps-challenge` |
| Vars | `PUBLIC_SITE_URL`, `SUPABASE_URL`, `SUPABASE_CONTENT_SCHEMA`, `SUPABASE_TABLE`, `MCP_ENVIRONMENT` | non-secret, in `wrangler.jsonc` |

Untouched: the `masterainow` Worker, its build variables, its secrets, its DNS records, the pages,
the Supabase project.

## 1. Which commands are safe?

| Command | Effect |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:coverage` | local only |
| `npm run index:content` | writes one JSON file in this repo |
| `npm run build` | local; typechecks and builds a bundle, **uploads nothing** |
| `npx wrangler login`, `npx wrangler whoami` | local auth state |
| `npx wrangler secret put …` | **production**: writes a secret to the deployed Worker |
| `npm run deploy` | **production**: uploads/replaces the Worker |
| Custom Domain step (§5) | **production**: creates a DNS record and certificate |

## 2. Build the index and verify locally first

```bash
npm run index:content
npm test
npm run typecheck && npm run lint
npm run build            # stale-index check + tsc + wrangler deploy --dry-run --outdir dist
```

Expected in the dry run:

```
Total Upload: ~1741 KiB / gzip: ~359 KiB
env.PUBLIC_SITE_URL ("https://masterainow.com")   Environment Variable
env.SUPABASE_URL ("https://<project>.supabase.co") Environment Variable
--dry-run: exiting now.
```

If `Total Upload` ever approaches 3 MiB gzipped, stop: the free plan limit is 3 MiB compressed.

## 3. Authenticate and select the account

```bash
npx wrangler login          # opens the browser
npx wrangler whoami         # prints the account(s) and the current selection
```

If more than one account is listed:

```bash
export CLOUDFLARE_ACCOUNT_ID=<the account that owns masterainow.com>
```

Confirm the zone is visible (`masterainow.com` must be on this account for the custom domain step):

```bash
npx wrangler whoami
```

## 4. Configure secrets, then deploy

```bash
# 1) secret (paste the anon key when prompted; it is never echoed back)
npx wrangler secret put SUPABASE_ANON_KEY

# 2) optional non-secret overrides (defaults are already in wrangler.jsonc)
#    edit wrangler.jsonc -> vars, or add them here:
# npx wrangler secret put MCP_ENVIRONMENT      # value: production

# 3) deploy
npm run deploy
```

Expected:

```
Uploaded masterai-mcp (x.xx sec)
Deployed masterai-mcp triggers
  https://masterai-mcp.<account-subdomain>.workers.dev
```

Verify the workers.dev URL **before** touching DNS:

```bash
curl -s https://masterai-mcp.<account-subdomain>.workers.dev/health | jq
# → "status": "ok", "supabase": { "configured": true, "keyKind": "anon" }

curl -s -X POST https://masterai-mcp.<account-subdomain>.workers.dev/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 200
```

Note: the MCP handler allows its own `workers.dev` host automatically. The custom domain is unchecked
by the SDK and relies on Cloudflare routing.

`npx wrangler secret list` must print **names only** (`SUPABASE_ANON_KEY`), never values.

## 5. Optional: attach a custom domain (not in use)

Production stays on `https://masterai-mcp.eternalgamedevs.workers.dev`. A custom domain is **not**
attached and no `routes` entry is active. If the owner later decides to add one, the two equivalent
approaches below apply.

**A. Wrangler route (recommended, reviewable in git).**

Uncomment the block at the bottom of `wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "mcp.masterainow.com", "custom_domain": true }]
```

then:

```bash
npm run deploy
```

Wrangler creates the Custom Domain and its DNS record + certificate.

**B. Dashboard.** Workers & Pages → `masterai-mcp` → Settings → Domains & Routes → Add → Custom
domain → `mcp.masterainow.com`.

Details, SSL and verification: [`CLOUDFLARE_CUSTOM_DOMAIN.md`](CLOUDFLARE_CUSTOM_DOMAIN.md).

## 6. Production verification checklist

```bash
# 1. health
curl -s https://masterai-mcp.eternalgamedevs.workers.dev/health | jq
#    status ok, supabase.configured true, index.stages 11

# 2. descriptor
curl -s https://masterai-mcp.eternalgamedevs.workers.dev/ | jq '.endpoint, .transport, (.tools|length)'

# 3. TLS + headers
curl -sI https://masterai-mcp.eternalgamedevs.workers.dev/mcp | egrep -i 'HTTP/|strict-transport|content-type'

# 4. MCP handshake
curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

# 5. a real tool result
curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_content","arguments":{"query":"tokenization","limit":3}}}'

# 6. drafts are invisible
curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_content","arguments":{"slug":"<a-known-draft-slug>"}}}'
#    → Error (NOT_FOUND)

# 7. rate limiting responds
for i in $(seq 1 40); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
  -H 'content-type: application/json' -d '{}'; done; echo
#    → a run of 429s after the burst

# 8. OpenAI domain verification (must print the token, nothing else)
curl -sS -i https://masterai-mcp.eternalgamedevs.workers.dev/.well-known/openai-apps-challenge
#    → HTTP/2 200, content-type: text/plain; charset=utf-8, body = the portal token, 43 bytes
#    → 404 means the OPENAI_APPS_CHALLENGE_TOKEN secret is not set

# 9. logs
npx wrangler tail masterai-mcp --format pretty
```

Also confirm in MCP Inspector against the production URL, and check that `/health` does **not** echo
the Supabase URL or key.

## 7. Rollback

| Situation | Action | Time |
| --- | --- | --- |
| Bad Worker version | Cloudflare dashboard → Workers → `masterai-mcp` → Deployments → **Rollback** to the previous version; or `npx wrangler rollback` | < 1 min |
| Bad index content | Revert the JSON commit, `npm run deploy` | ~2 min |
| Supabase key wrong | `npx wrangler secret put SUPABASE_ANON_KEY` again, then `npm run deploy` | ~2 min |
| Supabase outage | Nothing to do: Guides degrade, static tools keep working | — |
| Endpoint must be taken down | Dashboard → `masterai-mcp` → Settings → Domains & Routes → remove the custom domain (the Worker stays reachable on workers.dev), or delete the Worker | < 1 min |
| Everything must go | `npx wrangler delete masterai-mcp` (Worker + routes) | < 1 min |

The website is never part of a rollback: this Worker is independent.

## 8. Deploying from CI (optional, not configured here)

A GitHub Actions job needs:

* `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit) and `CLOUDFLARE_ACCOUNT_ID` as repository secrets;
* the website repository checked out next to this one (or `MASTERAI_CONTENT_SOURCE` pointing at it);
* steps: `npm ci`, `npm run index:content:check`, `npm test`, `npm run build`, `npm run deploy`.

Do not add the Supabase key to the repository: set it once with `wrangler secret put`; CI only deploys
code.

## 9. Cost and limits (Workers free plan)

> Verify against the current limits page before relying on these numbers:
> https://developers.cloudflare.com/workers/platform/limits/

| Limit | Free plan | This Worker |
| --- | --- | --- |
| Requests/day | 100 000 | read-only, cached, rate-limited |
| CPU per request | 10 ms | JSON parse + string search + one HTTP fetch |
| Worker size | 3 MiB compressed | ~359 KiB gzipped |
| Durable Objects | paid | **not used** |
| Paid services | — | **none** |

If traffic grows past the free tier, the cheapest next step is a Cloudflare WAF rate-limiting rule
(no code change) before considering any paid binding.

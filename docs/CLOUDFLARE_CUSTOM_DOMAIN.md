# Optional custom domain: mcp.masterainow.com (NOT IN USE)

> **Status: not used.** Production runs at
> `https://masterai-mcp.eternalgamedevs.workers.dev/mcp`. No `routes` entry is active and no DNS
> record for `mcp.masterainow.com` exists. This document is an optional future runbook only; every
> `mcp.masterainow.com` reference below describes that hypothetical setup.

Goal (not executed): serve the Worker at `https://mcp.masterainow.com/mcp` without touching anything the website uses.

## 0. Preconditions

* `masterainow.com` is an **active zone on the same Cloudflare account** as the Worker.
* The Worker `masterai-mcp` is deployed and verified on its `workers.dev` URL first
  (`docs/DEPLOYMENT.md` §4). Attaching a domain to a broken Worker only makes the failure public.
* You have approval to create a DNS record. **This is a production change.**

## 1. Add the Custom Domain (recommended: via wrangler)

`wrangler.jsonc` ships the route **commented out**:

```jsonc
// "routes": [{ "pattern": "mcp.masterainow.com", "custom_domain": true }]
```

Uncomment, then deploy:

```bash
npm run deploy
```

Expected output includes the custom domain; Cloudflare creates the DNS record and the certificate.

## 1b. Alternative: dashboard

Workers & Pages -> `masterai-mcp` -> **Settings** -> **Domains & Routes** -> **Add** -> **Custom domain**
-> enter `mcp.masterainow.com` -> **Add domain**.

The subdomain must not already exist as a record of another type. If it does, delete that record first
(only if it is unused — check with `dig`).

## 2. What Cloudflare creates

* a proxied `AAAA` (or `CNAME`) record for `mcp` pointing at the Worker, orange cloud on;
* an edge certificate for the hostname (Universal SSL covers first-level subdomains);
* the Worker route binding.

No change is made to the apex `masterainow.com` record, to `www`, or to the website Worker.

## 3. Verify DNS and TLS

```bash
dig +short mcp.masterainow.com            # an IP (proxied) — not a CNAME to the website
dig +short CNAME mcp.masterainow.com      # may be empty because of proxying
curl -sI https://mcp.masterainow.com/health | head -20
```

Expect `HTTP/2 200`, `content-type: application/json`, and Cloudflare headers (`cf-ray`, `server: cloudflare`).
If you see a 522/523, the origin mapping is wrong; if you see a certificate warning, wait for Universal
SSL to finish issuance (usually a minute) and check **SSL/TLS -> Edge Certificates**.

Recommended zone settings (already the Cloudflare defaults): SSL mode **Full (strict)**, Always Use
HTTPS **on**, TLS 1.2 minimum.

## 4. Verify the MCP endpoint on the custom host

```bash
curl -s -X POST https://mcp.masterainow.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 200
```

Then in MCP Inspector: Streamable HTTP, `https://mcp.masterainow.com/mcp`.

## 5. Caching and header notes

* The Worker answers `/mcp` itself; Cloudflare does not cache POST requests.
* `/` and `/health` send `cache-control: no-store`, so a stale health check is impossible.
* Do **not** add a Cache Rule or Transform Rule for `/mcp`: JSON-RPC bodies and `text/event-stream`
  responses must pass through untouched.
* Do not put `/mcp` behind Cloudflare Access: that would break every MCP client. If you ever need to
  restrict access, use a WAF rule and document it, or add OAuth in the Worker (`docs/SECURITY.md` §9).

## 6. Undo

Dashboard -> `masterai-mcp` -> Settings -> Domains & Routes -> remove `mcp.masterainow.com`.
That deletes the route and the created DNS record; the Worker keeps running on its workers.dev URL.
Do not delete the zone's apex records while doing this.

## 7. Optional hardening (not enabled)

* **WAF rate limiting** for `http.host eq "mcp.masterainow.com" and starts_with(http.request.uri.path, "/mcp")`
  — 120 requests/minute per IP is a sensible starting point.
* **Bot Fight Mode** is unnecessary for a public read-only API and can interfere with legitimate
  server-to-server clients; leave it off unless abuse is observed.
* **Logpush / Workers Logs** retention if you need longer history than the dashboard provides.

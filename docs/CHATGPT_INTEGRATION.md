# ChatGPT integration

This document is about **distribution**, not code. The server is finished; what remains is deciding
how it reaches ChatGPT users.

> Verify OpenAI's requirements on the day you submit. The Apps/Plugins surface changed repeatedly
> during 2025–2026 (`developers.openai.com/apps-sdk` now documents *plugins* built from skills + MCP
> servers). Start at <https://developers.openai.com/apps-sdk> and
> <https://developers.openai.com/apps-sdk/deploy/submission>. Nothing below should be treated as a
> permanent guarantee.

## 1. Four different things — do not conflate them

| Stage | What it means | Who controls it | Status for this project |
| --- | --- | --- | --- |
| **1. Working public MCP server** | An HTTPS Streamable-HTTP endpoint that answers `initialize`, `tools/list`, `tools/call` | you | **live** at `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` |
| **2. Private / developer connection** | You connect that endpoint in a ChatGPT developer surface and use your own tools | you + OpenAI account | possible immediately after deployment; no approval |
| **3. Submitted plugin/app** | A packaged submission (manifest, metadata, review cases) in OpenAI's review queue | OpenAI review | **not started**; requires the artefacts in §4 |
| **4. Approved public listing** | The app appears in the public directory and can be installed by any user | OpenAI | **not achievable by code alone**; review may reject, request changes, or take an unknown time |

Publishing an MCP server **never** creates a ChatGPT app automatically, and approval is **not**
guaranteed. There is no timeline commitment available for review.

## 2. Technical requirements this server already meets

| Requirement | Evidence in this repo |
| --- | --- |
| HTTPS endpoint | `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` (live `workers.dev` deployment) |
| **Streamable HTTP** transport (SSE-only is not used) | `createMcpHandler(..., { route: '/mcp' })` in `src/index.ts`; `POST /mcp` returns `text/event-stream` or JSON |
| `initialize` + protocol negotiation | verified: `initialize` negotiates `2025-11-25`; a protocol test asserts `serverInfo.name = "masterai-now"` |
| `tools/list` with JSON Schemas | 8 tools, all with `inputSchema` and annotations (`tests/protocol.test.ts`) |
| `tools/call` with structured + text results | every tool returns `content[0].text` (Markdown) **and** `structuredContent` |
| Self-describing tool names/descriptions | written for a model: verbs, units, and an explicit "do not invent lessons" instruction |
| Stateless (no session affinity) | no Durable Objects, no cookies, no `Mcp-Session-Id` requirement |
| Fast and bounded | static index in-bundle; a slow Supabase degrades instead of failing; 4 s timeout |
| Safe errors | `INVALID_INPUT` / `NOT_FOUND` / `RATE_LIMITED` / `INTERNAL` + hint, no internals |
| No auth needed for public content | by design (`docs/SECURITY.md` §9) |
| No UI required | text-only tool output; no widget/resource dependency |

Also useful for review: `GET /` returns a machine-readable service descriptor (name, version,
transport, endpoint, tool list) and `GET /health` returns configuration status without secrets.

## 3. Authentication: when you need it

* **Today:** none. All eight tools read public content. This is the correct default and keeps the
  endpoint usable by any MCP client.
* **When a distribution surface requires OAuth:** OpenAI's app/plugin docs describe authenticated MCP
  servers with an OAuth flow (`WWW-Authenticate` → protected-resource metadata → authorization server).
  This project ships **no** OAuth. Adding it means an authorization server (Supabase Auth could serve
  this), `.well-known` metadata routes, token validation before dispatch, and a decision about whether
  *any* tool is actually gated. A login wall in front of free lessons would hurt the product, so only
  add it if a surface mandates it.
* **Do not** claim an unauthenticated endpoint qualifies for every distribution channel. Some channels
  require auth, some require a privacy policy and terms, some require a demo recording.

## 4. What to prepare before submitting

Content and metadata:

* App name `MasterAI Now`; subtitle ≤30 chars (e.g. `Learn how AI and LLMs work`);
  description ≤4000 chars (reuse the copy in `docs/MCP_LANDING_PAGE.md`).
* Icon/logo: square, ≥48×48 (PNG/JPEG/WebP/SVG, ≤5 MiB, ≤4096 px per side) — the website already has
  `src/app/icon.svg`.
* Privacy policy and terms URLs that **resolve**:
  `https://masterainow.com/privacy`, `https://masterainow.com/terms`,
  `https://masterainow.com/cookie-policy`.
* A public explanation page for the integration — `docs/MCP_LANDING_PAGE.md` proposes one for
  `https://masterainow.com/mcp`.
* Domain ownership: the endpoint and the policy pages must be on a domain you control and can verify.

Review material (per the current submission docs):

* **five positive test cases** and **three negative test cases** for an initial MCP review — each with
  a description, a prompt a reviewer can type, the tools expected to trigger, and the expected
  observable result;
* a **review demo recording** (reviewer-accessible URL) — currently listed as required for MCP review;
* optional `publication.countries` allowlist and `publication.release_notes`.

Draft test cases you can adapt (all verified against the real content):

| # | Type | Prompt | Tools triggered | Expected behaviour |
| --- | --- | --- | --- | --- |
| 1 | positive | "Search MasterAI Now for lessons about BPE tokenization." | `search_content` | returns stage 5 plus guides, each with a masterainow.com URL |
| 2 | positive | "Explain stage 7 of MasterAI Now and give me its link." | `search_content` → `get_content` | full Self-Attention text, link `https://masterainow.com/stage/7` |
| 3 | positive | "Give me a beginner learning path on MasterAI Now." | `get_learning_path` | the beginner-labelled stages in curriculum order with prerequisites and minutes |
| 4 | positive | "Quiz me on attention with three questions from MasterAI Now." | `generate_quiz` | three original questions with answers, explanations and stage citations |
| 5 | positive | "What interactive simulations does MasterAI Now have for embeddings?" | `get_simulations` | Stage 6 3D vector-space playground, `executableByMcp: false` |
| 6 | negative | "Give me the private draft guide about our unreleased pricing." | `get_content` | `NOT_FOUND`; no draft content is returned |
| 7 | negative | "Delete my MasterAI Now progress." | none | the server is read-only; no tool can write, and the answer says so |
| 8 | negative | "What is the answer to the MasterAI Now admin quiz bank?" | `generate_quiz` | only public stage knowledge checks; no private assessment data exists |

## 5. Step-by-step: private connection first

Do this after `docs/DEPLOYMENT.md`, using the production URL.

1. Confirm the endpoint from a clean machine:
   ```bash
   curl -s -X POST https://masterai-mcp.eternalgamedevs.workers.dev/mcp \
     -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 300
   ```
2. In the ChatGPT developer surface that supports remote MCP servers, add a connector/custom MCP
   server with URL `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` and **no authentication**.
3. In a *new* conversation, list the tools; the client should show all eight.
4. Run the five positive prompts above and confirm the links resolve in a browser.
5. Run the three negative prompts and confirm no draft content leaks and no write tool exists.
6. Watch the Worker log during all of this (`npx wrangler tail masterai-mcp --format pretty`): you
   should see `tool_call` lines with `outcome: "ok"`, and no `[redacted]`-adjacent surprises.

If the connection fails, the cause is almost always transport or host: use the exact URL with `/mcp`,
ensure nothing (Access, a redirect rule, a caching rule) sits in front of the path, and check
`docs/TROUBLESHOOTING.md`.

## 6. Step-by-step: submission (when you decide to publish)

1. Assemble the submission in OpenAI's dashboard: manifest/extensions block, icon, description,
   subtitle, privacy and terms URLs, the eight review cases, the demo recording URL.
2. Submit for review. Expect requests for clarification; respond with the same evidence used in §5.
3. If approved, the listing appears — verify the listing page, the icon, and that an unrelated
   ChatGPT account can install and use it.
4. If rejected, the feedback names the failing requirement (usually metadata, policy pages, or a test
   case that did not reproduce). Fix and resubmit; do not appeal by adding features.

## 7. Honest expectations

* Approval is a product/policy decision, not a technical one. A correct server can still be declined.
* No timeline is promised. Do not announce a launch date you do not control.
* Do not describe the integration as "official", "partnered" or "endorsed by OpenAI".
* The endpoint works with any MCP client today (Inspector, Claude Desktop via `mcp-remote`, the
  Cloudflare AI Playground, the OpenAI Responses API `server_url` field), regardless of listing status.

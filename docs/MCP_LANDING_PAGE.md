# Suggested landing page: `https://masterainow.com/mcp`

This is **copy and structure to hand to whoever edits the website**, not a change made by this project.
Nothing in the website repository has been modified.

Why a page: ChatGPT and other assistants need somewhere to point a curious learner, and reviewers
check that a product with an MCP endpoint actually explains it. A single honest page also gives the
integration a canonical URL.

## 1. Route and metadata

| Item | Value |
| --- | --- |
| Route | `/[locale]/mcp/page.tsx` (English at `/mcp`) |
| Title | `MasterAI Now MCP server — use the AI & LLM curriculum inside ChatGPT` |
| Description | `Connect the MasterAI Now curriculum, answer hub, free tools and guides to ChatGPT or any MCP client. Free, read-only, no account required.` |
| Canonical | `buildMetadata({ path: '/mcp', locale })` so hreflang and canonical follow the site rules |
| Indexing | indexable in English; other locales only once translated (same quality gate as `/tools` and `/blog`) |
| Ads | none — it is a documentation/integration page, not content |

## 2. Page copy

### H1 — MasterAI Now in your AI assistant

MasterAI Now publishes its AI and LLM curriculum through an open **Model Context Protocol (MCP)**
server. Any MCP-capable assistant can search the lessons, pull a full stage, build a learning path,
quiz you on a topic, or point you at the interactive simulations — always linking back to the page on
masterainow.com.

The server is **read-only**, **free**, and needs **no account**.

### What you can ask

* "Search MasterAI Now for lessons about BPE tokenization."
* "Explain stage 7 (self-attention) and give me the link."
* "Build me a beginner path through the AI lifecycle."
* "Quiz me on KV-cache and inference with three questions."
* "Which interactive simulations cover embeddings?"
* "Which languages is the curriculum available in, and how complete are the translations?"

### Tools

| Tool | What it does |
| --- | --- |
| `search_content` | Search stages, answers, free tools, simulations and published guides |
| `get_content` | Full text of one item by id or slug |
| `list_learning_stages` | The eleven-stage AI lifecycle, in order, with objectives and simulations |
| `get_learning_path` | An ordered study path for a level and optional topic |
| `generate_quiz` | Original MasterAI Now knowledge checks with explanations |
| `get_simulations` | The eleven browser playgrounds and the concepts each demonstrates |
| `get_simulation_details` | Purpose, controls and outcomes for one playground |
| `list_supported_languages` | The eight locales with real per-locale content counts |

### Connect it

**Endpoint:** `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` (Streamable HTTP, no authentication)

* **ChatGPT** — add a connector/custom MCP server with that URL where your plan exposes MCP
  connections. Availability of that surface depends on your OpenAI plan; nothing on this page
  guarantees a listing in any directory.
* **MCP Inspector** — `npx @modelcontextprotocol/inspector`, transport *Streamable HTTP*, URL as above.
* **Claude Desktop** — via the `mcp-remote` proxy:
  `npx mcp-remote https://masterai-mcp.eternalgamedevs.workers.dev/mcp`.
* **OpenAI Responses API** — pass the endpoint as the MCP `server_url` in a `type: "mcp"` tool.

### What it will not do

* It cannot change your progress, buy anything, or access your account: there are no write tools and no
  login.
* It cannot run the simulations — those are browser experiences; the server describes and links to
  them.
* It does not generate new lessons or quiz questions with a model. Everything it returns is written by
  the MasterAI Now team.

### Privacy

The MCP server stores nothing about you: no cookies, no accounts, no analytics, no per-user logs. It
reads public pages and public guide rows, and logs only operational counters (tool name, outcome,
duration) with credentials redacted. See the [privacy policy](/privacy).

### Learn more

* Start the course: [Stage 1 — Linear Regression](/stage/1)
* Answers to common questions: [/questions](/questions)
* Free AI tools: [/tools](/tools)
* Guides: [/blog](/blog)

## 3. Implementation notes for the website developer

* Reuse `ToolShell`-style layout or a plain prose page; no client JS is required.
* Add `WebApplication` JSON-LD (`name`, `url`, `applicationCategory: "EducationalApplication"`,
  `offers: { price: 0 }`) plus a `FAQPage` for the three questions below.
* Add the page to `src/app/sitemap.ts` with `priority: 0.6`, `changeFrequency: 'monthly'`.
* Link it from the footer next to *Tools* and from `/tools` (one contextual link, not a banner).
* Do **not** add it to `robots.ts` disallow lists, and do not `noindex` it.

FAQ block (use verbatim if you like):

1. **Is the MasterAI Now MCP server free?** Yes. It serves the same free content as the website and
   requires no account.
2. **Does it need my MasterAI Now login?** No. It never reads account data.
3. **Can it run the interactive simulations?** No. It describes them and links to the stage page where
   they run.

## 4. Brand discovery: what is honest and what is not

The legitimate outcome of shipping this server is that assistants cite masterainow.com lesson URLs when
users ask about AI lifecycle topics. That is earned by the content being good and correctly attributed,
not by link building.

### Do

* Keep every tool response carrying the canonical `masterainow.com` URL (already enforced by
  `src/content/normalize.ts`).
* Make the landing page indexable with a correct canonical and hreflang cluster.
* Keep `robots.ts` welcoming AI crawlers (the website already does).
* Ask for inclusion only in directories that genuinely list MCP servers, and read their rules first.

### Do not

* No fake backlinks, PBNs, comment spam, or paid link networks.
* No keyword stuffing in tool descriptions or page copy.
* No automated mass submissions or comment/forum drops.
* No promise of `dofollow` links: most directories and profiles are `nofollow` by policy.
* No claim of OpenAI endorsement, partnership, or "official ChatGPT integration".
* No invented statistics, user counts, or review quotes.

### How to evaluate a directory or listing offer

For each one, record:

| Field | Why it matters |
| --- | --- |
| Exact URL where the listing appears | so you can verify it later and remove it if needed |
| `rel` attributes on the outbound link (`nofollow`, `ugc`, `sponsored`) | determines whether it carries any link equity at all |
| Whether the page is indexable (`<meta name="robots">`, `X-Robots-Tag`, `robots.txt`) | a `noindex` listing is a bookmark, not a discovery channel |
| Canonical of the listing page | points at itself, or at the directory home (low value) |
| Whether the listing is behind a login | invisible to crawlers and to most users |
| Traffic plausibility and audience fit | a real MCP/dev audience is worth more than a big generic directory |
| Cost | most legitimate MCP registries are free; a paid "guaranteed listing" deserves scepticism |
| Removal policy | you must be able to leave |

Decision rule: if the listing is indexable, describes the server accurately, and costs nothing, submit
it. If any of those fails, skip it — a wrong or paid listing does more harm to trust than no listing.

### Measuring whether it worked

Use existing, consent-gated analytics:

* referral traffic to `/mcp`, `/stage/*`, `/questions/*`, `/tools/*` from assistant domains and MCP
  directories;
* Search Console impressions/clicks for the lesson URLs that tools return;
* server-side: which tools are called most (`tool_call` logs), which lessons are fetched
  (`get_content` ids).

Do not attribute a ranking change to a listing without a before/after window and a control (a page you
changed nothing on).

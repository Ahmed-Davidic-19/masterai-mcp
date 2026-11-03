# Validation report

Research date: **2026-11-03**. Package version: **1.0.0**.
Source of truth (markdown twins of the HTML pages, fetched the same day):

- <https://developers.openai.com/plugins/build/plugins> (packaging, manifest, `mcp.json`)
- <https://developers.openai.com/plugins/deploy/submission> (ZIP upload, review, publish)
- <https://developers.openai.com/plugins/deploy/submission-errors> (exact error codes and limits)
- <https://developers.openai.com/plugins/deploy/app-review> (remote MCP review requirements)
- <https://developers.openai.com/plugins/plugin-guidelines> (tool, privacy, verification rules)

The retired 2023 ChatGPT plugin specification (`ai-plugin.json` + OpenAPI) is **not** used.
Nothing in this package is copied from it.

## 1. Requirements verified as met

| # | Requirement | Exact rule (source) | Evidence in this package |
| --- | --- | --- | --- |
| 1 | Remote MCP servers are supported | "Submit remote MCP servers through **With MCP** using a stable, public HTTPS endpoint" (submission) | `mcp.json` declares one live HTTPS endpoint |
| 2 | Remote server declaration | `mcpServers.<name>` with `"type": "streamable-http"` and `"url"` (build/plugins) | `plugin/mcp.json` |
| 3 | Exactly one connectable server | "only one MCP server can be connected per plugin" (submission) | one entry, validator enforces it |
| 4 | No auth headers in public submission | "public submission rejects nonempty server headers" (submission) | no `headers`, no `clientSecret` |
| 5 | ZIP has one plugin root at archive root | `plugin_root_ambiguous`, `plugin_root_has_siblings`, `archive_plugin_files_missing` (submission-errors) | `plugin.json`, `mcp.json`, `skills/`, `assets/` at root; no wrapper dir |
| 6 | Supported manifest | `plugin_manifest_missing` accepts root `plugin.json` with a supported Agent Plugins schema | `$schema`: `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` |
| 7 | Semver version | `plugin_version_not_semver` | `1.0.0` |
| 8 | Package name format | `plugin_name_format`: starts alphanumeric, `[A-Za-z0-9_-]`, <= 64 | `masterai-now` |
| 9 | `displayName` <= 30 chars | `plugin_display_name_too_long` (30 for final submission) | `MasterAI Now` (12) |
| 10 | `shortDescription` <= 30 chars, one line | `plugin_short_description_too_long` (30) | `Learn AI interactively` (22) |
| 11 | `longDescription` <= 4000 chars | `plugin_long_description_*` | 1519 chars, states audience and limitations |
| 12 | `developerName` <= 80 chars | listing metadata table | `Independent Developer - MasterAI Now` (36) |
| 13 | `category` from the fixed enum | `plugin_category_unknown` lists 13 allowed titles | `Education & Research` |
| 14 | Listing URLs must be HTTPS | `plugin_*_url_format` | website, privacy, terms and support are HTTPS and return 200 |
| 15 | Square logo + composer icon | "Icons and logos must be square and at least 48 by 48 pixels", `plugin_logo_path_missing` | both point at `./assets/icon.png` (1024x1024) |
| 16 | Image formats and size caps | PNG/JPEG/WebP/SVG, <= 5 MiB, <= 4096px | PNG, largest 158 KiB |
| 17 | Brand colour contrast | `plugin_brand_color_contrast` >= 2:1 vs white; dark variant >= 2:1 vs `#212121` | `#6366F1` = 4.47:1; `#22D3EE` = 8.91:1 |
| 18 | <= 3 default prompts, <= 128 chars each | `plugin_default_prompt_*` | 3 prompts, 51-58 chars |
| 19 | At least one valid skill in the ZIP | `archive_plugin_files_missing` | `skills/ai-lesson-guide/SKILL.md`, valid front matter |
| 20 | Skill identity limits | `skill_identity_too_long` (`plugin:skill` <= 64), description <= 1024 | `masterai-now:ai-lesson-guide` (29) |
| 21 | No `.app.json` / `apps` | `app_configuration_excluded` | absent |
| 22 | No lifecycle hooks | hooks make a plugin ineligible for the public directory | absent |
| 23 | No secrets in the ZIP | "Keep private credentials and secrets out of the ZIP" | validator scans for keys, JWTs, bearer tokens, secret names |
| 24 | Review material present | five positive + three negative cases, demo recording required for MCP review | 5 + 3 cases included (recording missing, see §3) |
| 25 | Credentials never in the package | ZIP metadata rejects `test_credentials` and `reviewer_instructions` | absent |
| 26 | Tool annotations | `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` set explicitly on every tool | live `tools/list` returns all four as booleans on all 8 tools |
| 27 | Approved production endpoint | exact URL match enforced by the validator | `mcp.json` uses `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` |
| 28 | No stale endpoint in the ZIP | validator scans every text file for `mcp.masterainow.com` | none present |

## 2. MCP endpoint verification (live, 2026-11-03)

The endpoint was read out of the existing project, not assumed:

- `src/index.ts` mounts the handler with `createMcpHandler(..., { route: '/mcp' })` and forwards
  every other path to 404, so `/mcp` is the only MCP path.
- `GET /` on the deployment returns `"transport": "streamable-http"`, `"endpoint": "/mcp"`,
  `"authentication": "none (public read-only content)"`.

Live probes against `https://masterai-mcp.eternalgamedevs.workers.dev`:

| Probe | Result |
| --- | --- |
| `POST /mcp` `initialize` (2025-11-25) | `protocolVersion: 2025-11-25`, `capabilities.tools.listChanged: true`, `serverInfo.name: masterai-now` |
| `POST /mcp` `tools/list` | 8 tools: `search_content`, `get_content`, `list_learning_stages`, `get_learning_path`, `generate_quiz`, `get_simulations`, `get_simulation_details`, `list_supported_languages` |
| `tools/call search_content` `"bpe tokenization"` | 8 results; stage 5 = BPE Tokenization, plus a Guides article and a simulation |
| `tools/call get_content` `stage:7` | returns Self-Attention with `https://masterainow.com/stage/7` |
| `tools/call get_simulations` | 11 simulations; stage 6 = 3D Vector Space (embeddings) |
| `tools/call generate_quiz` `attention` | questions with answer key, explanation and stage citation |
| `GET /health` | `status: ok`, 11 stages / 12 explainers / 6 tools / 8 locales |
| `GET /.well-known/openai-apps-challenge` | **404** - see §3.3 |

Every review test case in `plugin.json` was written against these real responses.

## 3. Requirement status

§3.1 is resolved. §3.2 and §3.3 are real gaps: neither is worked around with invented data, and
neither is a package bug - each needs an action from the owner outside this package.

### 3.1 `interface.supportURL` - RESOLVED (2026-11-03)

- Rule: "For an attached MCP app that needs public review, all four listing URLs are required:
  `websiteURL`, `supportURL`, `privacyPolicyURL`, and `termsOfServiceURL`" (submission).
- Earlier state: `/privacy` -> 200, `/terms` -> 200, `/cookie-policy` -> 200, `/support` -> 404,
  `/contact` -> 404. The only support channel was the `admin@masterainow.com` mail address, which
  is not an HTTPS URL and therefore could not be used in this field.
- Current state: the support page now exists at `https://masterainow.com/contact`
  (HTTP 200, `text/html`, no redirect; page title "Contact MasterAI Now | Help & Support").
- Applied to the manifest: `"supportURL": "https://masterainow.com/contact"` inside
  `extensions.com.openai.interface`, between `websiteURL` and `privacyPolicyURL` as in the
  documentation examples. This satisfies `plugin_support_url_format` (HTTPS) and
  `plugin_support_url_too_long` (34 characters, limit 1024). No other manifest field was changed.

### 3.2 `review.demo_recording_url` is missing

- Rule: "Optional in ZIP; required for MCP review" - a reviewer-accessible video walkthrough
  demonstrating the test cases (submission).
- Fix: record the five positive and three negative cases against a test account, upload the video
  somewhere reviewers can open without an account (for example an unlisted YouTube link), then add
  `"demo_recording_url": "<https url>"` inside `extensions.com.openai.review`.
- Audit note: no existing walkthrough URL was found anywhere in the repository or its git history,
  so none was invented or copied. This remains the only validator error.

### 3.3 Domain verification - RESOLVED (2026-11-03)

- Rule: "For domain verification, host the exact challenge token as plain text at ...
  `https://<challenge-base-host>/.well-known/openai-apps-challenge`" (submission).
- Current state: the existing `masterai-mcp` Worker now serves that route.
  `GET https://masterai-mcp.eternalgamedevs.workers.dev/.well-known/openai-apps-challenge`
  returns `200`, `content-type: text/plain; charset=utf-8`, `cache-control: no-store`, and a
  43-byte body that matches the portal token exactly (verified by SHA-256 comparison).
- Implementation: `src/well-known.ts` + a route branch in `src/index.ts`, ahead of the MCP runtime.
  The token is the Worker secret `OPENAI_APPS_CHALLENGE_TOKEN`
  (`npx wrangler secret put OPENAI_APPS_CHALLENGE_TOKEN`), so it is not in this repository or in
  the ZIP. It is never logged; only the binding name is.
- Deployed version: `d17139cf-5a7a-4e1e-b435-5ba471e29b63`.
- Remaining owner action: press **Verify** in the OpenAI dashboard; the endpoint is already live.

## 4. Deliberate decisions and deviations

### 4.1 The supplied short description is used as `description`, not `shortDescription`

The supplied description is 259 characters. Final directory submission rejects
`shortDescription` above **30 characters** (`plugin_short_description_too_long`). Rewriting it into
30 characters would have meant discarding the request, so the full sentence is kept verbatim as the
package `description` (limit 4000) and the listing subtitle uses a neutral educational line,
`Learn AI interactively` (22 chars). Change only `interface.shortDescription` if a different
30-character subtitle is preferred.

### 4.2 `developerName` uses a hyphen, not an en dash

`Independent Developer - MasterAI Now`. Text is rendered by the directory in its own font; the ASCII
hyphen avoids `plugin_display_name_character_unsupported`-style rejections in a filesystem-first
validation pipeline. The value is otherwise exactly the requested identity.

### 4.3 A skill ships with the package

The ZIP validator requires `archive_plugin_files_missing` to be satisfied by *"a supported plugin
manifest and at least one valid skill"*. The package therefore includes one real skill,
`ai-lesson-guide`, which encodes the tool order, citation rules and read-only boundaries. It is not
filler: it is what makes the 8 tools usable in the right sequence.

### 4.4 Assets are wider than the manifest references

`logo.png`, `logo-dark.png` and `logo-light.png` are 1200x400 wordmarks for marketing use. They are
shipped in `assets/` but are **not** referenced by `interface.logo`, because that field must point at
a square image. `icon.png` / `icon-dark.png` (1024x1024) satisfy the listing and composer slots.

### 4.5 No repository, license or screenshots

- `repository` is omitted because no public source URL exists for this integration.
- `license` is omitted rather than guessed.
- `screenshots` is omitted: "Skills-only ZIP uploads must not include `interface.screenshots`;
  screenshots require **With MCP** and custom UI", and this plugin returns text only.

## 5. What this validation does not prove

- The OpenAI portal re-validates the ZIP with its own rules. `scripts/validate_package.mjs` mirrors
  the documented error codes, but it is not the portal.
- The `category` value `Education & Research` comes from the documented enum in
  `plugin_category_unknown`. If the dashboard shows a different list on the day of upload, pick the
  closest entry from the dropdown and re-upload.
- Automated MCP tool scans can still raise findings about tool descriptions or annotations.
- The MCP server and the verification route are **live** on version
  `d17139cf-5a7a-4e1e-b435-5ba471e29b63`, which includes the audited tool schemas, tool
  descriptions and server instructions. `tools/list` on the production endpoint returns the 8 tools
  with the audited descriptions.
- Approval is a product and policy decision. A package that passes every check can still be
  declined, and no review timeline is promised.

## 6. Reproduce this report

```bash
# from the repository root: build + validate the exact upload payload
npm run package:submission

# validation only, against the extracted archive
unzip -q dist/masterai-now-chatgpt-submission.zip -d /tmp/pkgcheck
node submission-package/scripts/validate_package.mjs /tmp/pkgcheck
```

Current result: **25 checks pass, 1 blocking error** - the remaining error is the owner action in
§3.2 (`review.demo_recording_url`). §3.3 (the `/.well-known/openai-apps-challenge` route) is reported
by the portal, not by this validator, so fix or confirm it before pressing *Submit for review*.

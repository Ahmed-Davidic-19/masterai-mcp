# MasterAI Now - OpenAI plugin submission package

This folder is the **distribution package** for the MasterAI Now plugin. It does not
contain, duplicate or replace the MCP server. The server already deployed at
`https://masterai-mcp.eternalgamedevs.workers.dev` is used as-is.

| Item | Value |
| --- | --- |
| Product | MasterAI Now |
| Website | https://masterainow.com |
| MCP endpoint | `https://masterai-mcp.eternalgamedevs.workers.dev/mcp` |
| Transport | Streamable HTTP (JSON-RPC over HTTPS) |
| Tools | 8, all read-only |
| Authentication | None required (public content) |
| Package format | Agent Plugins 1.0.0 (`plugin.json` + `mcp.json`) |
| Package version | 1.0.0 |
| ZIP | `masterai-now-chatgpt-plugin.zip` |

## Does the official format support a remote MCP server?

**Yes.** The current OpenAI plugin packaging documentation explicitly supports
remote MCP servers. From
<https://developers.openai.com/plugins/build/plugins>:

> Configure portable MCP servers in root `mcp.json`. Include the Agent Plugins MCP
> schema and a named entry under `mcpServers`.
>
> ```json
> {
>   "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
>   "mcpServers": {
>     "docs": { "type": "streamable-http", "url": "https://example.com/mcp" }
>   }
> }
> ```
>
> For public submission, submit the remote HTTPS endpoint through **With MCP**.

And from <https://developers.openai.com/plugins/deploy/submission>:

> Submit remote MCP servers through **With MCP** using a stable, public HTTPS endpoint.

So this package is **not** based on the retired 2023 ChatGPT plugin spec
(`ai-plugin.json`, `/openapi.yaml`). There is no OpenAPI manifest here, because the
current format has none: the tool surface is served by the MCP endpoint itself.

## Folder layout

```text
submission-package/
├── masterai-now-chatgpt-plugin.zip     the file you upload (plugin at archive root)
├── plugin/                             the exact contents of that ZIP
│   ├── plugin.json                     portable manifest + extensions.com.openai
│   ├── mcp.json                        the remote MCP server declaration
│   ├── skills/
│   │   └── ai-lesson-guide/SKILL.md    how to sequence the 8 tools for a learner
│   └── assets/
│       ├── icon.png                    1024x1024  listing icon + composer icon
│       ├── icon-dark.png               1024x1024  dark-surface variant
│       ├── logo.png                    1200x400   horizontal lockup (navy)
│       ├── logo-dark.png               1200x400   transparent, for dark surfaces
│       └── logo-light.png              1200x400   transparent, for light surfaces
├── scripts/
│   ├── generate_assets.py              regenerates every PNG (Pillow)
│   └── validate_package.mjs            dependency-free package validator
├── README.md                           this file
└── VALIDATION.md                       verified vs. unresolved requirements
```

The ZIP has **no wrapper directory**: `plugin.json`, `mcp.json`, `skills/` and
`assets/` sit at the archive root, which is what `plugin_root_ambiguous` and
`plugin_root_has_siblings` require.

## Why `logo` points at `icon.png`

The submission rules state: *"Icons and logos must be square and at least 48 by 48
pixels"* and `plugin_logo_path_missing` requires `interface.logo` to *"reference a
square image"*. A 1200x400 wordmark cannot be used there, so `interface.logo` and
`interface.composerIcon` reference `./assets/icon.png` (1024x1024), and the wide
lockups are shipped for marketing and site use. Do not repoint `logo` at
`logo.png`; the upload will fail with `raster_image_not_square`.

## Build and validate

```bash
# 1. regenerate the PNG assets (needs Python 3 + Pillow)
python3 scripts/generate_assets.py

# 2. rebuild the ZIP from plugin/ (no hidden files, contents at archive root)
rm -f masterai-now-chatgpt-plugin.zip
(cd plugin && zip -r -X ../masterai-now-chatgpt-plugin.zip . -x '.*' -x '*/.*')

# 3. validate the real upload payload, not just the source folder
rm -rf /tmp/pkgcheck && unzip -q masterai-now-chatgpt-plugin.zip -d /tmp/pkgcheck
node scripts/validate_package.mjs /tmp/pkgcheck
```

The validator exits non-zero while any blocking requirement is unmet. See
[VALIDATION.md](VALIDATION.md) for the current status.

## Submission steps (OpenAI Platform)

1. **Verify the publishing identity.** <https://platform.openai.com/settings/organization/general>
   -> complete individual or business verification. The directory name is taken from this
   verified identity, not from `developerName` in the manifest. Every submission must come from
   a verified individual or organisation.
2. **Create the draft.** Open <https://platform.openai.com/plugins> -> *Upload new or existing
   plugin* -> choose the verified developer identity -> upload `masterai-now-chatgpt-plugin.zip`.
3. **Fix metadata findings.** *Metadata & Skills* shows the package version and any issues.
   Use *Copy issues*, correct `plugin.json`, rebuild the ZIP, and re-upload.
4. **Connect the MCP server.** *MCPs* -> select `masterai-now` -> *Connect*. Confirm the URL
   `https://masterai-mcp.eternalgamedevs.workers.dev/mcp`, authentication **None**, complete the
   domain-verification challenge, then wait for the tool scan to list all 8 tools.
5. **Complete review information.** *Review information -> Review details*. Five positive and
   three negative test cases are already imported from `plugin.json`; add the demo recording URL
   and confirm the fields the ZIP manages.
6. **Submit for review**, then publish the approved version manually when you choose to.

Only one MCP server can be connected per plugin, and an MCP server cannot be added to a
skills-only plugin later, which is why `mcp.json` is part of this first upload.

## Brand assets

Palette: deep navy `#101828`, electric blue `#6366F1`, cyan `#22D3EE`, white `#FFFFFF`.

| File | Size | Background | Use |
| --- | --- | --- | --- |
| `icon.png` | 1024x1024 | navy rounded tile | `interface.logo`, `interface.composerIcon` |
| `icon-dark.png` | 1024x1024 | transparent | `interface.logoDark`, `interface.composerIconDark` |
| `logo.png` | 1200x400 | navy gradient | website, decks, press |
| `logo-dark.png` | 1200x400 | transparent, white type | dark sections of a site or deck |
| `logo-light.png` | 1200x400 | transparent, navy type | light sections of a site or deck |

The symbol is original: a six-node hexagonal "architecture ring" around an open book with a
central spine and page rules. It is not derived from OpenAI or ChatGPT marks.

## What must not change

- Do not edit, redeploy or rename the `masterai-mcp` Worker for this submission. The endpoint is
  live and already verified.
- Do not add `.app.json`, `apps`, lifecycle hooks or `screenshots` to the package: uploads reject
  or exclude them, and hooks make a plugin ineligible for the public directory.
- Do not put credentials, bearer tokens or reviewer instructions in the ZIP.

## Known blockers before submitting

Three items need the owner, not the package (details and fixes in
[VALIDATION.md](VALIDATION.md#3-unresolved-requirements)):

1. `interface.supportURL` - masterainow.com has `/privacy` and `/terms` but no support page.
2. `review.demo_recording_url` - a reviewer-accessible walkthrough video does not exist yet.
3. Domain verification - the Worker does not yet serve
   `/.well-known/openai-apps-challenge` (it currently returns 404).

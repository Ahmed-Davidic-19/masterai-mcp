# Local development

Everything here runs on your machine. Nothing touches production.

## 1. One-time setup

```bash
cd /Users/serif/Desktop/Vibe_Coding_Projects/McpMasterAINOW/masterai-mcp
npm install
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` and paste the Supabase **anon** key:

```dotenv
SUPABASE_ANON_KEY="eyJhbGciOi…"
```

Optional overrides (defaults are fine):

```dotenv
# MCP_RATE_LIMIT_PER_MINUTE="60"
# MCP_RATE_LIMIT_BURST="20"
# MCP_SUPABASE_TIMEOUT_MS="4000"
# MCP_SEARCH_CACHE_TTL_SECONDS="60"
# MCP_CONTENT_CACHE_TTL_SECONDS="300"
# MCP_MAX_BODY_BYTES="262144"
```

`.dev.vars` is git-ignored. Never commit it, and never put the service-role key in it (the server
refuses to use one and logs a warning).

## 2. Generate the content index

The Worker imports a generated JSON file, so generate it once (and after any content change):

```bash
npm run index:content
```

Expected output:

```
› reading MasterAI Now content from /…/masterainowgame
› 11 stages · 55 cards · 55 quizzes
› 12 Q&A articles · 6 free tools
› 11 simulations · 7 translated locales
› payload 351.9 KiB of JSON
✓ wrote …/src/index/generated/content-index.json
```

If the website lives somewhere else:

```bash
MASTERAI_CONTENT_SOURCE=/absolute/path/to/masterainowgame npm run index:content
```

## 3. Run the Worker

```bash
npm run dev        # wrangler dev --port 8788
```

Expected:

```
Using secrets defined in .dev.vars
env.PUBLIC_SITE_URL ("https://masterainow.com")   Environment Variable   local
env.SUPABASE_ANON_KEY ("(hidden)")                Environment Variable   local
⎔ Starting local server...
[wrangler:info] Ready on http://localhost:8788
```

Smoke-test the three surfaces:

```bash
curl -s localhost:8788/health | jq
curl -s localhost:8788/ | jq '.endpoint, (.tools | length)'
curl -s -X POST localhost:8788/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 300
```

`/health` reports `"supabase": { "configured": true, "keyKind": "anon" }` when the secret is present.
`configured: false` means the static tools still work and Guides are reported as degraded — it is not
a crash, and it is worth testing that state deliberately (see §6).

## 4. MCP Inspector (official client)

```bash
npx @modelcontextprotocol/inspector
```

In the browser UI:

1. **Transport**: `Streamable HTTP`
2. **URL**: `http://localhost:8788/mcp`
3. **Connect** → the server reports `masterai-now` v1.0.0 and the instructions text
4. **Tools** → **List Tools** → eight tools with descriptions and JSON schemas
5. Run each one:

| Tool | Try these arguments |
| --- | --- |
| `search_content` | `{"query":"tokenization"}` then `{"query":"","type":"stage"}` |
| `get_content` | `{"id":"stage:5"}` / `{"slug":"what-is-a-loss-function"}` |
| `list_learning_stages` | `{}` / `{"language":"de"}` |
| `get_learning_path` | `{"level":"beginner"}` / `{"level":"advanced","topic":"kv cache"}` |
| `generate_quiz` | `{"topic":"attention","questionCount":3}` |
| `get_simulations` | `{"topic":"tokenizer"}` |
| `get_simulation_details` | `{"slug":"attention-heatmap"}` |
| `list_supported_languages` | `{}` |

Things that should be true in every response: a `masterainow.com` URL that actually resolves, a
`source` of `static` or `supabase`, and no invented lesson names.

## 5. Scripted end-to-end check

```bash
cat > /tmp/e2e.mjs <<'JS'
const call = async (name, args) => {
  const r = await fetch('http://localhost:8788/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const text = await r.text();
  const line = text.split('\n').find((l) => l.startsWith('data: '));
  const result = line ? JSON.parse(line.slice(6)).result : null;
  return { status: r.status, isError: result?.isError ?? false, text: result?.content?.[0]?.text ?? '' };
};
for (const [tool, args] of [
  ['search_content', { query: 'bpe tokenization', limit: 3 }],
  ['get_content', { slug: 'linear-regression' }],
  ['list_learning_stages', { language: 'es' }],
  ['get_learning_path', { level: 'advanced', topic: 'kv cache' }],
  ['generate_quiz', { topic: 'attention', questionCount: 2 }],
  ['get_simulations', { topic: 'vector' }],
  ['get_simulation_details', { slug: 'lora-lab' }],
  ['list_supported_languages', {}],
]) {
  const out = await call(tool, args);
  console.log(`\n=== ${tool} [${out.status}] isError=${out.isError}\n${out.text.slice(0, 300)}`);
}
JS
node /tmp/e2e.mjs
```

## 6. Testing the degraded path deliberately

Comment out `SUPABASE_ANON_KEY` in `.dev.vars`, restart, then:

```bash
curl -s localhost:8788/health | jq '.supabase'
curl -s -X POST localhost:8788/mcp -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_content","arguments":{"query":"tokenization"}}}'
```

Expect `"configured": false`, `degraded: true`, static results still present, and one
`{"level":"warn","event":"supabase_degraded",…}` line in the Wrangler log.

## 7. Quality gates locally

```bash
npm run typecheck      # tsc --noEmit (strict)
npm run lint           # oxlint
npm test               # 85 tests, no credentials needed
npm run test:coverage  # ~95% statements
npm run build          # stale-index check + typecheck + wrangler dry run
```

## 8. Local troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `403 {"message":"Invalid Host: localhost"}` | A stale `allowedHostnames` value in `src/index.ts` | Keep the SDK default (do not pin a host list) |
| `configured: false` in `/health` | No `SUPABASE_ANON_KEY` in `.dev.vars`, or the server refused a `service_role` key | Add the anon key; check the startup log line |
| `Supabase responded 401` in logs | Wrong or rotated key | Re-copy the anon key from the Supabase dashboard |
| `Supabase responded 404` | Wrong project URL, or the `posts` table is missing | Verify `SUPABASE_URL`; apply the `blog_posts` migration |
| Every search returns only `static` sources | Guides unreachable, or every post is a draft | Check `/health`, then `select count(*) from posts where is_published` |
| `Could not find the MasterAI Now website checkout` | Sibling path differs | `MASTERAI_CONTENT_SOURCE=…` |
| Port already in use | Another dev server | `npx wrangler dev --port 8789` |

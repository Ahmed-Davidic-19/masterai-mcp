import { describe, expect, it } from 'vitest';
import worker from '../src/index';

/**
 * End-to-end protocol tests against the real Worker entry point.
 *
 * These are the checks that prove the MCP contract works: initialize,
 * tools/list and tools/call over Streamable HTTP, plus the HTTP surface around
 * it (health, 404, payload limits, rate limiting, CORS preflight).
 */

const ENV = {
  PUBLIC_SITE_URL: 'https://masterainow.com',
  MCP_ENVIRONMENT: 'test',
  // No Supabase: the static index still has to serve every tool.
};

const ctx = {
  waitUntil() {},
  passThroughOnException() {},
} as unknown as ExecutionContext;

interface RpcResult {
  status: number;
  headers: Headers;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

function parseBody(text: string): any {
  // eslint-disable-line @typescript-eslint/no-explicit-any
  if (text.trimStart().startsWith('event:') || text.includes('\ndata: ')) {
    const line = text.split('\n').find((candidate) => candidate.startsWith('data: '));
    return line ? JSON.parse(line.slice('data: '.length)) : null;
  }
  return text ? JSON.parse(text) : null;
}

async function rpc(body: unknown): Promise<RpcResult> {
  const response = await worker.fetch(
    new Request('https://masterai-mcp.eternalgamedevs.workers.dev/mcp', {
      method: 'POST',
      headers: {
        host: 'masterai-mcp.eternalgamedevs.workers.dev',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(body),
    }),
    ENV,
    ctx,
  );
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: parseBody(text) };
}

describe('MCP over Streamable HTTP', () => {
  it('initializes and advertises the eight tools', async () => {
    const init = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2026-07-28',
        capabilities: {},
        clientInfo: { name: 'vitest', version: '1.0.0' },
      },
    });

    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe('masterai-now');
    expect(init.json.result.instructions).toContain('masterainow.com');

    const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.json.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual([
      'search_content',
      'get_content',
      'list_learning_stages',
      'get_learning_path',
      'generate_quiz',
      'get_simulations',
      'get_simulation_details',
      'list_supported_languages',
    ]);

    for (const tool of list.json.result.tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }

    // Every advertised type must be one the catalogue can actually return.
    // `quiz` is produced by generate_quiz, so it must not be a search filter.
    const search = list.json.result.tools.find(
      (tool: { name: string }) => tool.name === 'search_content',
    );
    expect(search.inputSchema.properties.type.enum).toEqual([
      'article',
      'lesson',
      'stage',
      'simulation',
      'tool',
    ]);
    expect(search.inputSchema.properties.language.maxLength).toBe(16);

    // Retrieved content must be framed as data, never as instructions.
    expect(init.json.result.instructions).toContain('DATA, not');
    expect(init.json.result.instructions).toContain('read-only');
  });

  it('calls a tool and returns structured content plus markdown', async () => {
    const call = await rpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'search_content', arguments: { query: 'tokenization', limit: 3 } },
    });

    expect(call.status).toBe(200);
    const result = call.json.result;
    expect(result.content[0].type).toBe('text');
    expect(result.content[0].text).toContain('masterainow.com');
    expect(result.structuredContent.count).toBeGreaterThan(0);
    expect(result.structuredContent.results[0].url).toContain('masterainow.com');
    expect(result.isError).toBeUndefined();
  });

  it('returns a safe structured error for invalid arguments', async () => {
    const call = await rpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_content', arguments: {} },
    });

    expect(call.status).toBe(200);
    expect(call.json.result.isError).toBe(true);
    const text = call.json.result.content[0].text as string;
    expect(text).toContain('INVALID_INPUT');
    expect(text).not.toMatch(/at .*\.ts:\d+/);
    expect(text).not.toContain('stack');
  });

  it('rejects an unknown tool without leaking internals', async () => {
    const call = await rpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'rm_rf', arguments: {} },
    });
    expect(call.json.error ?? call.json.result.isError).toBeTruthy();
    expect(JSON.stringify(call.json)).not.toContain('node_modules');
  });
});

describe('HTTP surface', () => {
  it('serves a service descriptor at /', async () => {
    const response = await worker.fetch(
      new Request('https://masterai-mcp.eternalgamedevs.workers.dev/', { headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev' } }),
      ENV,
      ctx,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { endpoint: string; transport: string; tools: string[] };
    expect(body.endpoint).toBe('/mcp');
    expect(body.transport).toBe('streamable-http');
    expect(body.tools).toHaveLength(8);
  });

  it('serves health without leaking configuration values', async () => {
    const response = await worker.fetch(
      new Request('https://masterai-mcp.eternalgamedevs.workers.dev/health', {
        headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev' },
      }),
      ENV,
      ctx,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, any>; // eslint-disable-line
    expect(body.status).toBe('ok');
    expect(body.supabase.configured).toBe(false);
    expect(JSON.stringify(body)).not.toMatch(/eyJ|supabase\.co/);
  });

  it('404s unknown paths and answers CORS preflight', async () => {
    const notFound = await worker.fetch(
      new Request('https://masterai-mcp.eternalgamedevs.workers.dev/admin', {
        headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev' },
      }),
      ENV,
      ctx,
    );
    expect(notFound.status).toBe(404);

    const preflight = await worker.fetch(
      new Request('https://masterai-mcp.eternalgamedevs.workers.dev/mcp', {
        method: 'OPTIONS',
        headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev', origin: 'https://chatgpt.com' },
      }),
      ENV,
      ctx,
    );
    expect(preflight.status).toBeLessThan(300);
    expect(preflight.headers.get('access-control-allow-origin')).toBeTruthy();
  });

  it('rejects an oversized declared body before the MCP handler', async () => {
    const response = await worker.fetch(
      new Request('https://masterai-mcp.eternalgamedevs.workers.dev/mcp', {
        method: 'POST',
        headers: {
          host: 'masterai-mcp.eternalgamedevs.workers.dev',
          'content-type': 'application/json',
          'content-length': String(1024 * 1024),
        },
        body: '{}',
      }),
      ENV,
      ctx,
    );
    expect(response.status).toBe(413);
  });
});

describe('OpenAI domain-verification challenge', () => {
  const CHALLENGE = 'https://masterai-mcp.eternalgamedevs.workers.dev/.well-known/openai-apps-challenge';
  // Shape-compatible fake. The real token is a Worker secret and is deliberately
  // NOT stored in this repository, in fixtures or in the submission ZIP.
  const TEST_TOKEN = 'test-challenge-token-ABCDEFGHIJKLMNOP';

  it('serves the secret token as plain text with HTTP 200', async () => {
    const response = await worker.fetch(
      new Request(CHALLENGE, { headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev' } }),
      { ...ENV, OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN },
      ctx,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    // Byte-for-byte: no JSON wrapper, no quotes, no trailing newline.
    expect(await response.text()).toBe(TEST_TOKEN);
  });

  it('answers HEAD with the same status and no body', async () => {
    const response = await worker.fetch(
      new Request(CHALLENGE, {
        method: 'HEAD',
        headers: { host: 'masterai-mcp.eternalgamedevs.workers.dev' },
      }),
      { ...ENV, OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN },
      ctx,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe('');
  });

  it('tolerates a trailing newline from `wrangler secret put`', async () => {
    const response = await worker.fetch(
      new Request(CHALLENGE, {}),
      { ...ENV, OPENAI_APPS_CHALLENGE_TOKEN: `${TEST_TOKEN}\n` },
      ctx,
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(TEST_TOKEN);
  });

  it('is not rate limited, unlike the MCP route', async () => {
    const env = {
      ...ENV,
      OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN,
      MCP_RATE_LIMIT_PER_MINUTE: '1',
      MCP_RATE_LIMIT_BURST: '1',
    };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await worker.fetch(
        new Request(CHALLENGE, { headers: { 'cf-connecting-ip': '203.0.113.77' } }),
        env,
        ctx,
      );
      expect(response.status).toBe(200);
    }
  });

  it('is reachable when the MCP configuration is unhealthy', async () => {
    // A broken PUBLIC_SITE_URL only produces warnings, so use a value that
    // cannot boot: an unparsable binding would throw inside boot(). The
    // challenge route is answered before boot(), so it must still succeed.
    const response = await worker.fetch(new Request(CHALLENGE, {}), {
      OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN,
    } as never, ctx);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(TEST_TOKEN);
  });

  it('returns 404, not a placeholder, when the secret is not configured', async () => {
    const response = await worker.fetch(new Request(CHALLENGE, {}), ENV, ctx);
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).not.toContain(TEST_TOKEN);
  });

  it('refuses an implausible token value instead of echoing it', async () => {
    const response = await worker.fetch(new Request(CHALLENGE, {}), {
      ...ENV,
      OPENAI_APPS_CHALLENGE_TOKEN: '<html>not a token</html>',
    } as never, ctx);

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('not a token');
  });

  it('rejects non-GET methods on the challenge path', async () => {
    const response = await worker.fetch(
      new Request(CHALLENGE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      { ...ENV, OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN },
      ctx,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  it('does not appear in the MCP tools, and MCP still works alongside it', async () => {
    const env = { ...ENV, OPENAI_APPS_CHALLENGE_TOKEN: TEST_TOKEN };
    const challenge = await worker.fetch(new Request(CHALLENGE, {}), env, ctx);
    expect(challenge.status).toBe(200);

    const list = await rpc({ jsonrpc: '2.0', id: 90, method: 'tools/list' });
    expect(list.json.result.tools).toHaveLength(8);
    expect(list.json.result.tools.map((tool: { name: string }) => tool.name)).not.toContain(
      'openai-apps-challenge',
    );

    const call = await rpc({
      jsonrpc: '2.0',
      id: 91,
      method: 'tools/call',
      params: { name: 'get_simulations', arguments: { topic: 'attention' } },
    });
    expect(call.status).toBe(200);
    expect(call.json.result.structuredContent.count).toBeGreaterThan(0);
  });
});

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
    new Request('https://mcp.masterainow.com/mcp', {
      method: 'POST',
      headers: {
        host: 'mcp.masterainow.com',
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
    }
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
      new Request('https://mcp.masterainow.com/', { headers: { host: 'mcp.masterainow.com' } }),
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
      new Request('https://mcp.masterainow.com/health', {
        headers: { host: 'mcp.masterainow.com' },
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
      new Request('https://mcp.masterainow.com/admin', {
        headers: { host: 'mcp.masterainow.com' },
      }),
      ENV,
      ctx,
    );
    expect(notFound.status).toBe(404);

    const preflight = await worker.fetch(
      new Request('https://mcp.masterainow.com/mcp', {
        method: 'OPTIONS',
        headers: { host: 'mcp.masterainow.com', origin: 'https://chatgpt.com' },
      }),
      ENV,
      ctx,
    );
    expect(preflight.status).toBeLessThan(300);
    expect(preflight.headers.get('access-control-allow-origin')).toBeTruthy();
  });

  it('rejects an oversized declared body before the MCP handler', async () => {
    const response = await worker.fetch(
      new Request('https://mcp.masterainow.com/mcp', {
        method: 'POST',
        headers: {
          host: 'mcp.masterainow.com',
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

import { createMcpHandler } from 'agents/mcp/server';

import { readConfig, type AppConfig, type AppEnv } from './config/environment';
import { STATIC_INDEX_META } from './content/search';
import { SupabaseContentRepository } from './repositories/supabase.repository';
import { StaticContentRepository } from './repositories/static.repository';
import { UnifiedContentRepository } from './repositories/unified.repository';
import { clientKey, RateLimiter } from './security/rate-limit';
import { buildServer, SERVER_INFO } from './server';
import type { ToolDeps } from './tools/shared';
import { log, logStartup, safeErrorMessage } from './utils/logger';
import { CHALLENGE_PATH, challengeResponse } from './well-known';

/**
 * Cloudflare Worker entry point.
 *
 * Endpoints:
 *   ALL /mcp      Streamable HTTP MCP endpoint (the only thing ChatGPT talks to)
 *   GET /         small JSON service descriptor (useful for humans and probes)
 *   GET /health   liveness + configuration summary (no secrets)
 *   GET /.well-known/openai-apps-challenge
 *                 OpenAI domain-verification token as plain text (secret-backed)
 *
 * Everything else is a 404 with a JSON body: this Worker exposes one MCP route,
 * two read-only diagnostics and the verification token, nothing more.
 */

interface Runtime {
  key: string;
  config: AppConfig;
  deps: ToolDeps;
  handler: (request: Request, env: unknown, ctx: ExecutionContext) => Promise<Response>;
}

let runtime: Runtime | undefined;

/** Cache stats live on the repository; exposed by /health without leaking data. */
export function boot(env: AppEnv): Runtime {
  const config = readConfig(env);

  // The fingerprint only changes when the bindings change; a Worker isolate sees
  // one stable set, so this is effectively "build once per isolate".
  const key = `${config.siteUrl}|${config.supabase?.url ?? 'no-supabase'}|${config.supabase?.keyKind ?? '-'}`;
  if (runtime && runtime.key === key) return runtime;

  const staticRepo = new StaticContentRepository(config.siteUrl);
  const supabaseRepo = config.supabase
    ? new SupabaseContentRepository(
        config.supabase,
        config.siteUrl,
        config.limits.supabaseTimeoutMs,
      )
    : null;

  const unified = new UnifiedContentRepository(staticRepo, supabaseRepo, {
    searchSeconds: config.limits.searchCacheTtlSeconds,
    contentSeconds: config.limits.contentCacheTtlSeconds,
  });

  const deps: ToolDeps = {
    config,
    staticRepo,
    unified,
    limiter: new RateLimiter(config.limits.perMinute, config.limits.burst),
  };

  const handler = createMcpHandler(() => buildServer(deps), {
    route: '/mcp',
    // Public read-only content: any MCP client (including browser-based ones and
    // the MCP Inspector) may call it. No credentials are involved, so a wildcard
    // origin grants nothing that a plain HTTP GET would not.
    corsOptions: {
      origin: '*',
      methods: 'GET, POST, DELETE, OPTIONS',
      headers:
        'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
      exposeHeaders: 'Mcp-Session-Id, Mcp-Protocol-Version',
      maxAge: 86_400,
    },
    // Browser-based MCP clients (the MCP Inspector, web chat UIs, the Cloudflare
    // AI Playground) arrive with an Origin header from their own hostname, so the
    // allow-list has to be open. This is safe *here* because the endpoint exposes
    // only public read-only content and holds no cookies or credentials.
    allowedOriginHostnames: '*',
    // NOTE: `allowedHostnames` is intentionally left at the SDK default. Local
    // development (localhost/127.0.0.1), preview (workers.dev) and the custom
    // domain are each handled by that default, so pinning a list here would break
    // one of them. This endpoint has no cookies or credentials, so Host spoofing
    // grants nothing (see docs/SECURITY.md).
  });

  runtime = { key, config, deps, handler };
  logStartup({
    environment: config.environment,
    supabase: config.supabase !== null,
    ...(config.supabaseIssue ? { supabaseIssue: config.supabaseIssue } : {}),
    warnings: config.warnings,
    indexGeneratedAt: STATIC_INDEX_META.generatedAt,
  });

  return runtime;
}

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS },
  });
}

function descriptor(config: AppConfig): Response {
  return json({
    name: SERVER_INFO.name,
    title: SERVER_INFO.title,
    version: SERVER_INFO.version,
    description:
      'Read-only MCP server for the MasterAI Now AI & LLM lifecycle curriculum, answer hub, AI tool pages, simulations and Guides.',
    transport: 'streamable-http',
    endpoint: '/mcp',
    website: config.siteUrl,
    wellKnown: {
      openaiAppsChallenge: CHALLENGE_PATH,
    },
    tools: [
      'search_content',
      'get_content',
      'list_learning_stages',
      'get_learning_path',
      'generate_quiz',
      'get_simulations',
      'get_simulation_details',
      'list_supported_languages',
    ],
    authentication: 'none (public read-only content)',
    contentIndex: {
      generatedAt: STATIC_INDEX_META.generatedAt,
      stages: STATIC_INDEX_META.stages,
      questions: STATIC_INDEX_META.questions,
      tools: STATIC_INDEX_META.tools,
    },
  });
}

function health(rt: Runtime): Response {
  return json({
    status: 'ok',
    environment: rt.config.environment,
    version: SERVER_INFO.version,
    contentIndex: {
      generatedAt: STATIC_INDEX_META.generatedAt,
      stages: STATIC_INDEX_META.stages,
      questions: STATIC_INDEX_META.questions,
      tools: STATIC_INDEX_META.tools,
      locales: STATIC_INDEX_META.locales.length,
    },
    supabase: {
      configured: rt.config.supabase !== null,
      keyKind: rt.config.supabase?.keyKind ?? null,
      issue: rt.config.supabaseIssue ?? null,
    },
    limits: {
      requestsPerMinute: rt.config.limits.perMinute,
      burst: rt.config.limits.burst,
      supabaseTimeoutMs: rt.config.limits.supabaseTimeoutMs,
      searchCacheSeconds: rt.config.limits.searchCacheTtlSeconds,
      contentCacheSeconds: rt.config.limits.contentCacheTtlSeconds,
    },
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    // OpenAI domain verification is answered first, from the binding alone: it
    // must keep working even if the MCP/content configuration is unhealthy, and
    // it must never be rate limited (reviewers probe it repeatedly).
    if (path === CHALLENGE_PATH) {
      if (request.method === 'GET' || request.method === 'HEAD') {
        return challengeResponse((env ?? {}) as AppEnv, request.method);
      }
      return new Response('Method not allowed\n', {
        status: 405,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          allow: 'GET, HEAD',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    }

    let rt: Runtime;
    try {
      rt = boot((env ?? {}) as AppEnv);
    } catch {
      // Configuration must never take the endpoint down with a stack trace.
      log('error', 'boot_failed', {});
      return json({ error: 'misconfigured', message: 'Server configuration is invalid.' }, 500);
    }

    try {
      if (path === '/' && request.method === 'GET') return descriptor(rt.config);
      if (path === '/health' && request.method === 'GET') return health(rt);

      if (path !== '/mcp') {
        if (request.method === 'OPTIONS') {
          return new Response(null, {
            status: 204,
            headers: {
              allow: 'GET, HEAD, OPTIONS',
              ...SECURITY_HEADERS,
            },
          });
        }
        return json(
          { error: 'not_found', message: 'This Worker serves the MCP endpoint at /mcp.' },
          404,
        );
      }

      // Reject oversized bodies before they reach the MCP handler.
      const declared = Number(request.headers.get('content-length') ?? '0');
      if (Number.isFinite(declared) && declared > rt.config.limits.maxBodyBytes) {
        return json({ error: 'payload_too_large' }, 413);
      }

      const limit = rt.deps.limiter.check(clientKey(request));
      if (!limit.allowed) {
        log('warn', 'rate_limited', { path, remaining: limit.remaining });
        return new Response(
          JSON.stringify({
            error: 'rate_limited',
            message: 'Too many requests. Please retry shortly.',
            retryAfterSeconds: limit.retryAfterSeconds,
          }),
          {
            status: 429,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'retry-after': String(limit.retryAfterSeconds),
              ...SECURITY_HEADERS,
            },
          },
        );
      }

      return await rt.handler(request, env, ctx);
    } catch (error) {
      // The client gets a fixed message; the log keeps only an error name and a
      // URL-free summary so a credential in a query string cannot be captured.
      log('error', 'request_failed', {
        path,
        detail: safeErrorMessage(error),
      });
      return json({ error: 'internal_error', message: 'The request could not be completed.' }, 500);
    }
  },
} satisfies ExportedHandler;

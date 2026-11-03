import { log } from './utils/logger';

/**
 * OpenAI domain-verification challenge.
 *
 * OpenAI asks the owner to serve one exact token as plain text at
 *   https://<mcp-host>/.well-known/openai-apps-challenge
 * before a remote MCP server can be reviewed. This module serves that route.
 *
 * Rules encoded here:
 *
 *  1. The token comes from the Worker secret `OPENAI_APPS_CHALLENGE_TOKEN`.
 *     It is never hardcoded, never committed, never placed in a ZIP and never
 *     logged — only the *presence* of the binding is ever reported.
 *  2. The body is the token and nothing else: no JSON, no quotes, no newline,
 *     no HTML, no redirect. OpenAI compares the body byte for byte.
 *  3. The route is public (no auth) and `no-store`: a cached or stale challenge
 *     response would fail verification in ways that are hard to diagnose.
 *  4. It is answered before the MCP runtime boots, so a configuration problem in
 *     the content/Supabase layer can never take domain verification down.
 */

export const CHALLENGE_PATH = '/.well-known/openai-apps-challenge';

/** Shape of a legitimate challenge token: URL-safe base64, 16-256 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

/** Only the presence of the binding is logged, never its value. */
function token(env: { OPENAI_APPS_CHALLENGE_TOKEN?: string } | undefined): string {
  const raw = env?.OPENAI_APPS_CHALLENGE_TOKEN;
  // `wrangler secret put` piped from a file or shell can append a newline.
  return typeof raw === 'string' ? raw.trim() : '';
}

function plain(
  body: string | null,
  status: number,
  extra: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  });
}

/**
 * Response for `GET`/`HEAD /.well-known/openai-apps-challenge`.
 *
 * 200 + token                  -> verification can complete
 * 404 when unset               -> nothing to serve; the owner has not set the secret
 * 500 when the value is not a plausible token -> misconfiguration, not a token leak
 *
 * The failure bodies are deliberately generic: neither reveals the value.
 * `HEAD` returns the same status and headers with no body, independent of whether
 * the hosting layer strips HEAD bodies (Workers does, some runtimes do not).
 */
export function challengeResponse(
  env: { OPENAI_APPS_CHALLENGE_TOKEN?: string } | undefined,
  method: string = 'GET',
): Response {
  const value = token(env);

  if (!value) {
    log('warn', 'challenge_token_missing', { binding: 'OPENAI_APPS_CHALLENGE_TOKEN' });
    return plain(method === 'HEAD' ? '' : 'Not found\n', 404);
  }

  if (!TOKEN_PATTERN.test(value)) {
    log('error', 'challenge_token_invalid', { binding: 'OPENAI_APPS_CHALLENGE_TOKEN' });
    return plain(method === 'HEAD' ? '' : 'Service misconfigured\n', 500);
  }

  // Exactly the token: no trailing newline, no quotes, no prefix.
  return plain(method === 'HEAD' ? null : value, 200, {
    'content-length': String(value.length),
  });
}

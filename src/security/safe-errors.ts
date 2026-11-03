/**
 * Safe, structured errors for MCP clients.
 *
 * Three guarantees:
 *
 *  1. A client never sees a stack trace, a SQL fragment, a URL with a key in it,
 *     or an infrastructure error string.
 *  2. The *diagnostic* detail is logged instead, through `logger` (which redacts
 *     anything that looks like a credential).
 *  3. Upstream failures degrade rather than break: a Supabase outage still
 *     answers with the bundled static content and `degraded: true`.
 */

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'TIMEOUT'
  | 'INTERNAL';

export class PublicError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'PublicError';
  }
}

export const invalid = (message: string, hint?: string): PublicError =>
  new PublicError('INVALID_INPUT', message, hint);

export const notFound = (message: string, hint?: string): PublicError =>
  new PublicError('NOT_FOUND', message, hint);

export const rateLimited = (retryAfterSeconds: number): PublicError =>
  new PublicError(
    'RATE_LIMITED',
    `Rate limit reached. Try again in ${retryAfterSeconds}s.`,
    'This server is free and shared; caching and paging reduce repeat work.',
  );

export const upstreamUnavailable = (what: string): PublicError =>
  new PublicError(
    'UPSTREAM_UNAVAILABLE',
    `${what} is temporarily unavailable.`,
    'Static curriculum content is still available; retry this call shortly.',
  );

export function isPublicError(error: unknown): error is PublicError {
  return error instanceof PublicError;
}

/** A client-safe message for any thrown value. */
export function toPublicError(error: unknown, fallback = 'The request could not be completed.'): PublicError {
  if (isPublicError(error)) return error;
  return new PublicError('INTERNAL', fallback);
}

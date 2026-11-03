/**
 * In-isolate rate limiting, compatible with the Workers Free plan.
 *
 * WHAT THIS IS: a token bucket held in the isolate's memory. It stops a single
 * hot client (or a runaway agent loop) from hammering Supabase, at zero cost and
 * zero bindings.
 *
 * WHAT THIS IS NOT: globally consistent. Cloudflare runs many isolates, so a
 * client spread across PoPs gets roughly `isolates x burst` before being slowed.
 * A globally exact limiter needs Durable Objects (paid) or the Cloudflare WAF
 * rate-limiting rules (dashboard, free tier includes a small number of rules).
 * Both options are documented in docs/SECURITY.md — neither is enabled here,
 * because introducing a paid dependency without approval is not acceptable.
 */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  limit: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly perMinute: number,
    private readonly burst: number,
    private readonly maxKeys = 2_000,
  ) {}

  /** Milliseconds until one token is available. */
  private get refillPerMs(): number {
    return this.perMinute / 60_000;
  }

  check(key: string, now = Date.now()): RateLimitResult {
    const capacity = Math.max(1, this.burst);
    const existing = this.buckets.get(key);

    if (!existing) {
      if (this.buckets.size >= this.maxKeys) this.evictOldest(now);
      this.buckets.set(key, { tokens: capacity - 1, updatedAt: now });
      return { allowed: true, retryAfterSeconds: 0, remaining: capacity - 1, limit: this.perMinute };
    }

    const elapsed = Math.max(0, now - existing.updatedAt);
    const tokens = Math.min(capacity, existing.tokens + elapsed * this.refillPerMs);

    if (tokens < 1) {
      const needed = (1 - tokens) / this.refillPerMs;
      existing.tokens = tokens;
      existing.updatedAt = now;
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(needed / 1000)),
        remaining: 0,
        limit: this.perMinute,
      };
    }

    existing.tokens = tokens - 1;
    existing.updatedAt = now;
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.floor(existing.tokens),
      limit: this.perMinute,
    };
  }

  private evictOldest(now: number): void {
    // Drop every bucket that has fully refilled: it carries no information.
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.updatedAt > 60_000) this.buckets.delete(key);
    }
    if (this.buckets.size < this.maxKeys) return;
    const oldest = this.buckets.keys().next();
    if (!oldest.done) this.buckets.delete(oldest.value);
  }

  size(): number {
    return this.buckets.size;
  }
}

/** Cloudflare sets `CF-Connecting-IP` on every request; fall back to a stable bucket. */
export function clientKey(request: Request): string {
  const header =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-real-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0];
  return (header ?? 'unknown').trim() || 'unknown';
}

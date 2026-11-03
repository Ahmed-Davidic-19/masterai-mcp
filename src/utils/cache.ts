/**
 * A tiny TTL cache for public content.
 *
 * Why not the Cloudflare Cache API: `caches.default` is per-colo and keyed by a
 * synthetic Request, which makes cache inspection and unit testing awkward, and
 * this data is small, public and cheap to refetch. A per-isolate map gives the
 * same practical effect (a burst of identical MCP calls costs one Postgres read)
 * with zero bindings and zero cost.
 *
 * Invalidation: entries expire on their TTL only. Deploying a new Worker version
 * creates fresh isolates, so the static index is never stale. Supabase-backed
 * results can be up to `ttl` seconds old — documented in README and docs/ARCHITECTURE.md.
 */

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
  entries: number;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export class TtlCache<V> {
  private readonly store = new Map<string, Entry<V>>();
  private readonly inFlight = new Map<string, Promise<V>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 256,
  ) {}

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.store.size >= this.maxEntries) {
      // Insertion-ordered map: the first key is the oldest, which is close
      // enough to LRU for a cache whose entries all share one TTL.
      const oldest = this.store.keys().next();
      if (!oldest.done) this.store.delete(oldest.value);
      this.evictions += 1;
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  /**
   * Cache-aside with request coalescing: two concurrent identical MCP calls
   * share one upstream request instead of both hitting Supabase.
   */
  async wrap(key: string, producer: () => Promise<V>): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const promise = producer()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }

  stats(): CacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      entries: this.store.size,
    };
  }
}

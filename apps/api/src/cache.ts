/** Cache-aside with TTL + request coalescing (stampede protection).
 *  Swap MemoryCache for a Redis implementation of `Cache` at Stage 2. */
export interface Cache {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(key: string): Promise<void>;
}

export class MemoryCache implements Cache {
  private m = new Map<string, { v: string; exp: number }>();
  async get(k: string) {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) { this.m.delete(k); return undefined; }
    return e.v;
  }
  async set(k: string, v: string, ttlMs: number) { this.m.set(k, { v, exp: Date.now() + ttlMs }); }
  async del(k: string) { this.m.delete(k); }
}

const inflight = new Map<string, Promise<unknown>>();

export async function cached<T>(
  cache: Cache, key: string, ttlMs: number, load: () => Promise<T>,
): Promise<T> {
  const hit = await cache.get(key);
  if (hit !== undefined) return JSON.parse(hit) as T;
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending; // coalesce concurrent misses
  const p = (async () => {
    const v = await load();
    // jittered TTL avoids synchronized expiry
    await cache.set(key, JSON.stringify(v), ttlMs * (0.9 + Math.random() * 0.2));
    return v;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

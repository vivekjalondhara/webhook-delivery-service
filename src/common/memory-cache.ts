// In-process cache (L1) for data a worker reads on every try: bounded by entry count, each entry with
// its own expiry, least recently used evicted first. Per process, so nothing shared or sent anywhere.
// Only for data that is immutable or whose staleness is bounded and invalidated on change (see callers).
// A Map keeps insertion order: re-inserting on read moves an entry to the end, so the first key is the
// least recently used.
export interface MemoryCache<V> {
  get: (key: string) => V | undefined;
  set: (key: string, value: V, ttlMs: number) => void;
  delete: (key: string) => void;
  clear: () => void;
  size: () => number;
}

export const createMemoryCache = <V>(maxEntries: number): MemoryCache<V> => {
  const entries = new Map<string, { value: V; expiresAt: number }>();
  return {
    get: (key) => {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      if (entry.expiresAt <= Date.now()) return undefined;
      entries.set(key, entry);
      return entry.value;
    },
    set: (key, value, ttlMs) => {
      if (ttlMs <= 0) return;
      entries.delete(key);
      entries.set(key, { value, expiresAt: Date.now() + ttlMs });
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
    },
    delete: (key) => {
      entries.delete(key);
    },
    clear: () => entries.clear(),
    size: () => entries.size,
  };
};

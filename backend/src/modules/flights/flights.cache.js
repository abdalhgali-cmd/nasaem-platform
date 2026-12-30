// Platform 3.0 Phase 12 — the "Cache" step in the plan's own preferred
// architecture (Provider → Adapter → Normalization → Cache → API →
// Website). Deliberately NOT inside trip.provider.js: that file is the
// Trip.com integration itself and the plan's non-negotiable rules say
// never modify it. This is a thin wrapper around the call site instead —
// it changes nothing about what Trip.com is asked or what comes back,
// it only avoids repeating an identical outbound request within a short
// window (e.g. a user re-submitting the same search, or two tabs).
//
// Short TTL on purpose: flight prices/availability are time-sensitive,
// so this smooths out duplicate identical requests without risking a
// meaningfully stale quote.
const CACHE_TTL_MS = 3 * 60 * 1000;

// Enough for the routes customers ask for; the oldest leaves first.
const MAX_ENTRIES = 500;

const cache = new Map();

// Customers who search the same thing at the same moment share one request:
// the promise itself is kept, so the second does not wait for the first to
// finish before finding it. A failure is never kept.
export function withTripSearchCache(cacheKey, fetcher, now = Date.now()) {
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.value;
  const value = Promise.resolve().then(fetcher);
  const entry = { value, expiresAt: now + CACHE_TTL_MS };
  cache.delete(cacheKey);
  cache.set(cacheKey, entry);
  value.catch(() => { if (cache.get(cacheKey) === entry) cache.delete(cacheKey); });
  if (cache.size > MAX_ENTRIES) {
    for (const [key, { expiresAt }] of cache) if (expiresAt <= now) cache.delete(key);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  }
  return value;
}

export function clearTripSearchCache() {
  cache.clear();
}
export const tripSearchCacheSize = () => cache.size;

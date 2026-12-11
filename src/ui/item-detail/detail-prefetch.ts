'use client';

import type { ItemDetailPayload } from '@/actions/project';
import type { ErrorCode, Id } from '@/shared/contracts';

type FetchResult = { ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode };
type Loader = (itemId: Id) => Promise<FetchResult>;

const CACHE_TTL_MS = 10_000;
const MAX_ENTRIES = 16;

type CacheEntry = {
  data?: ItemDetailPayload;
  expiresAt: number;
  inflight?: Promise<FetchResult>;
};

const cache = new Map<string, CacheEntry>();
const loaders = new Map<Id, Loader>();
const hoverTimers = new Map<string, number>();

function cacheKey(projectId: Id, itemId: Id): string {
  return `${projectId}:${itemId}`;
}

export function registerDetailPrefetchLoader(projectId: Id, loader: Loader): () => void {
  loaders.set(projectId, loader);
  return () => {
    if (loaders.get(projectId) === loader) {
      loaders.delete(projectId);
    }
  };
}

export function invalidateItemDetailCache(projectId?: Id, itemId?: Id): void {
  if (!projectId) {
    cache.clear();
    return;
  }
  if (itemId) {
    cache.delete(cacheKey(projectId, itemId));
    return;
  }
  const prefix = `${projectId}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

export function getCachedItemDetail(projectId: Id, itemId: Id): ItemDetailPayload | null {
  const key = cacheKey(projectId, itemId);
  const entry = cache.get(key);
  if (!entry || !entry.data) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

export function fetchOrReuseItemDetail(projectId: Id, itemId: Id, fallbackLoader: Loader): Promise<FetchResult> {
  const key = cacheKey(projectId, itemId);
  const existing = cache.get(key);
  if (existing?.data && Date.now() <= existing.expiresAt) {
    return Promise.resolve({ ok: true, data: existing.data });
  }
  if (existing?.inflight) {
    return existing.inflight;
  }
  const loader = loaders.get(projectId) ?? fallbackLoader;
  const inflight = loader(itemId)
    .then((res) => {
      if (res.ok) {
        if (cache.size >= MAX_ENTRIES) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(key, { data: res.data, expiresAt: Date.now() + CACHE_TTL_MS });
      } else {
        cache.delete(key);
      }
      return res;
    })
    .catch((err) => {
      cache.delete(key);
      throw err;
    });
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, inflight });
  return inflight;
}

export function prefetchItemDetailNow(projectId: Id, itemId: Id): void {
  const loader = loaders.get(projectId);
  if (!loader) return;
  const key = cacheKey(projectId, itemId);
  const existing = cache.get(key);
  if (existing && (existing.inflight || (existing.data && Date.now() <= existing.expiresAt))) {
    return;
  }
  void fetchOrReuseItemDetail(projectId, itemId, loader).catch(() => {});
}

export function scheduleItemDetailPrefetch(projectId: Id, itemId: Id, delayMs = 90): void {
  if (typeof window === 'undefined' || !loaders.has(projectId)) return;
  const key = cacheKey(projectId, itemId);
  if (hoverTimers.has(key)) return;
  const timer = window.setTimeout(() => {
    hoverTimers.delete(key);
    prefetchItemDetailNow(projectId, itemId);
  }, delayMs);
  hoverTimers.set(key, timer);
}

export function cancelItemDetailPrefetch(projectId: Id, itemId: Id): void {
  if (typeof window === 'undefined') return;
  const key = cacheKey(projectId, itemId);
  const timer = hoverTimers.get(key);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    hoverTimers.delete(key);
  }
}

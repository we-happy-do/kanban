'use client';

import type { ItemDetailPayload } from '@/actions/project';
import type { ErrorCode, Id } from '@/shared/contracts';

type FetchResult = { ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode };
type Loader = (itemId: Id) => Promise<FetchResult>;
type MultiProjectLoader = (projectId: Id, itemId: Id) => Promise<FetchResult>;

const CACHE_TTL_MS = 30_000;
const MAX_ENTRIES = 48;

type CacheEntry = {
  data?: ItemDetailPayload;
  expiresAt: number;
  inflight?: Promise<FetchResult>;
};

const cache = new Map<string, CacheEntry>();
const loaders = new Map<Id, Loader>();
let multiProjectLoader: MultiProjectLoader | null = null;
const hoverTimers = new Map<string, number>();

function cacheKey(projectId: Id, itemId: Id): string {
  return `${projectId}:${itemId}`;
}

function evictOldestIfNeeded(key: string): void {
  if (!cache.has(key) && cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export type SsrSnapshotState = {
  lastActiveKey: string | null;
  lastDetail: ItemDetailPayload | null;
  lastNullKey: string | null;
  dismissedDetails: ReadonlySet<ItemDetailPayload>;
  dismissedNullKeys: ReadonlySet<string>;
};

export function createSsrSnapshotState(
  activeDrawerKey: string | null,
  initialTargetKey: string | null,
  initialDetail: ItemDetailPayload | null,
): SsrSnapshotState {
  const matchesActive = activeDrawerKey !== null && initialTargetKey !== null && activeDrawerKey === initialTargetKey;
  const dismissedDetails = new Set<ItemDetailPayload>();
  const dismissedNullKeys = new Set<string>();
  if (initialDetail && !matchesActive) {
    dismissedDetails.add(initialDetail);
  }
  if (initialDetail === null && initialTargetKey !== null && !matchesActive) {
    dismissedNullKeys.add(initialTargetKey);
  }
  return {
    lastActiveKey: activeDrawerKey,
    lastDetail: matchesActive ? initialDetail : null,
    lastNullKey: matchesActive && initialDetail === null ? initialTargetKey : null,
    dismissedDetails,
    dismissedNullKeys,
  };
}

export function advanceSsrSnapshotState(
  state: SsrSnapshotState,
  activeDrawerKey: string | null,
  initialTargetKey: string | null,
  initialDetail: ItemDetailPayload | null,
): SsrSnapshotState {
  const switchedAway = state.lastActiveKey !== activeDrawerKey;
  let dismissedDetails = state.dismissedDetails;
  let dismissedNullKeys = state.dismissedNullKeys;

  const ensureMutableDetails = () => {
    if (dismissedDetails === state.dismissedDetails) {
      dismissedDetails = new Set(state.dismissedDetails);
    }
    return dismissedDetails as Set<ItemDetailPayload>;
  };
  const ensureMutableNullKeys = () => {
    if (dismissedNullKeys === state.dismissedNullKeys) {
      dismissedNullKeys = new Set(state.dismissedNullKeys);
    }
    return dismissedNullKeys as Set<string>;
  };

  if (switchedAway) {
    if (state.lastDetail && !dismissedDetails.has(state.lastDetail)) {
      ensureMutableDetails().add(state.lastDetail);
    }
    if (state.lastNullKey && !dismissedNullKeys.has(state.lastNullKey)) {
      ensureMutableNullKeys().add(state.lastNullKey);
    }
  }

  const matchesActive = activeDrawerKey !== null && initialTargetKey !== null && activeDrawerKey === initialTargetKey;

  if (initialDetail && !matchesActive && !dismissedDetails.has(initialDetail)) {
    ensureMutableDetails().add(initialDetail);
  }
  if (
    initialDetail === null &&
    initialTargetKey !== null &&
    !matchesActive &&
    !dismissedNullKeys.has(initialTargetKey)
  ) {
    ensureMutableNullKeys().add(initialTargetKey);
  }

  const nextDetail = matchesActive && initialDetail && !dismissedDetails.has(initialDetail) ? initialDetail : null;
  const nextNullKey =
    matchesActive && initialDetail === null && initialTargetKey !== null && !dismissedNullKeys.has(initialTargetKey)
      ? initialTargetKey
      : null;

  if (
    !switchedAway &&
    state.lastDetail === nextDetail &&
    state.lastNullKey === nextNullKey &&
    dismissedDetails === state.dismissedDetails &&
    dismissedNullKeys === state.dismissedNullKeys
  ) {
    return state;
  }

  return {
    lastActiveKey: activeDrawerKey,
    lastDetail: nextDetail,
    lastNullKey: nextNullKey,
    dismissedDetails,
    dismissedNullKeys,
  };
}

export function dismissSsrSnapshot(state: SsrSnapshotState): SsrSnapshotState {
  if (!state.lastDetail && !state.lastNullKey) return state;
  const dismissedDetails = new Set(state.dismissedDetails);
  if (state.lastDetail) dismissedDetails.add(state.lastDetail);
  const dismissedNullKeys = new Set(state.dismissedNullKeys);
  if (state.lastNullKey) dismissedNullKeys.add(state.lastNullKey);
  return {
    lastActiveKey: state.lastActiveKey,
    lastDetail: null,
    lastNullKey: null,
    dismissedDetails,
    dismissedNullKeys,
  };
}

export function registerDetailPrefetchLoader(projectId: Id, loader: Loader): () => void {
  loaders.set(projectId, loader);
  return () => {
    if (loaders.get(projectId) === loader) {
      loaders.delete(projectId);
    }
  };
}

export function registerMultiProjectDetailPrefetchLoader(loader: MultiProjectLoader): () => void {
  multiProjectLoader = loader;
  return () => {
    if (multiProjectLoader === loader) {
      multiProjectLoader = null;
    }
  };
}

function resolveLoader(projectId: Id): Loader | null {
  const exact = loaders.get(projectId);
  if (exact) return exact;
  if (multiProjectLoader) {
    const fallback = multiProjectLoader;
    return (itemId: Id) => fallback(projectId, itemId);
  }
  return null;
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

export function setCachedItemDetail(projectId: Id, itemId: Id, data: ItemDetailPayload): void {
  const key = cacheKey(projectId, itemId);
  evictOldestIfNeeded(key);
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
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

function startInflightFetch(
  key: string,
  itemId: Id,
  loader: Loader,
): { inflight: Promise<FetchResult>; wasInvalidated: () => boolean } {
  let stale = false;
  const inflight = loader(itemId)
    .then((res) => {
      if (cache.get(key)?.inflight !== inflight) {
        stale = true;
        return res;
      }
      if (res.ok) {
        cache.set(key, { data: res.data, expiresAt: Date.now() + CACHE_TTL_MS });
      } else {
        cache.delete(key);
      }
      return res;
    })
    .catch((err) => {
      if (cache.get(key)?.inflight === inflight) {
        cache.delete(key);
      }
      throw err;
    });
  evictOldestIfNeeded(key);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, inflight });
  return { inflight, wasInvalidated: () => stale };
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
  return startInflightFetch(key, itemId, loader).inflight;
}

export function refreshItemDetail(
  projectId: Id,
  itemId: Id,
  fallbackLoader: Loader,
  options?: { invalidateProject?: boolean },
): Promise<{ res: FetchResult; stale: boolean }> {
  invalidateItemDetailCache(projectId, options?.invalidateProject ? undefined : itemId);
  const key = cacheKey(projectId, itemId);
  const loader = loaders.get(projectId) ?? fallbackLoader;
  const { inflight, wasInvalidated } = startInflightFetch(key, itemId, loader);
  return inflight.then((res) => ({ res, stale: wasInvalidated() }));
}

export function prefetchItemDetailNow(projectId: Id, itemId: Id): void {
  const loader = resolveLoader(projectId);
  if (!loader) return;
  const key = cacheKey(projectId, itemId);
  const existing = cache.get(key);
  if (existing && (existing.inflight || (existing.data && Date.now() <= existing.expiresAt))) {
    return;
  }
  void fetchOrReuseItemDetail(projectId, itemId, loader).catch(() => {});
}

export function scheduleItemDetailPrefetch(projectId: Id, itemId: Id, delayMs = 90): void {
  if (typeof window === 'undefined' || !resolveLoader(projectId)) return;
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

import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ItemDetailPayload } from '@/actions/project';
import {
  advanceSsrSnapshotState,
  createSsrSnapshotState,
  dismissSsrSnapshot,
  fetchOrReuseItemDetail,
  getCachedItemDetail,
  invalidateItemDetailCache,
  refreshItemDetail,
  setCachedItemDetail,
} from '@/ui/item-detail/detail-prefetch';

function makeDetail(projectId: string, itemId: string, version = 1): ItemDetailPayload {
  return {
    project: { id: projectId, code: 'PRJ' },
    item: { id: itemId, projectId, version, title: `${itemId}-v${version}` },
  } as unknown as ItemDetailPayload;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  invalidateItemDetailCache();
  vi.useRealTimers();
});

describe('detail-prefetch cache invalidation & refresh races', () => {
  test('refreshItemDetail writes cache on normal completion and deduplicates concurrent fetchOrReuseItemDetail', async () => {
    const req = deferred<{ ok: true; data: ItemDetailPayload }>();
    const loader = vi.fn(() => req.promise);
    const fresh = makeDetail('p1', 'a', 2);

    const refreshPromise = refreshItemDetail('p1', 'a', loader);
    const reusedPromise = fetchOrReuseItemDetail('p1', 'a', vi.fn());

    req.resolve({ ok: true, data: fresh });

    const [refreshOutcome, reusedOutcome] = await Promise.all([refreshPromise, reusedPromise]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(refreshOutcome).toEqual({ res: { ok: true, data: fresh }, stale: false });
    expect(reusedOutcome).toEqual({ ok: true, data: fresh });
    expect(getCachedItemDetail('p1', 'a')).toBe(fresh);
  });

  test('invalidation while refreshItemDetail is in-flight prevents late cache repopulation and marks stale', async () => {
    const req = deferred<{ ok: true; data: ItemDetailPayload }>();
    const staleDetail = makeDetail('p1', 'a', 2);

    const refreshPromise = refreshItemDetail('p1', 'a', () => req.promise);

    // Simulates closing the drawer or triggering another mutation before refresh finishes
    invalidateItemDetailCache('p1');

    req.resolve({ ok: true, data: staleDetail });
    const outcome = await refreshPromise;

    expect(outcome).toEqual({ res: { ok: true, data: staleDetail }, stale: true });
    expect(getCachedItemDetail('p1', 'a')).toBeNull();
  });

  test('older refreshItemDetail resolving, failing, or rejecting after a newer write does not clobber newer cache', async () => {
    const first = deferred<{ ok: true; data: ItemDetailPayload } | { ok: false; code: 'not_found' }>();
    const second = deferred<{ ok: true; data: ItemDetailPayload }>();
    const olderDetail = makeDetail('p1', 'a', 2);
    const newerDetail = makeDetail('p1', 'a', 3);

    const p1 = refreshItemDetail('p1', 'a', () => first.promise);
    const p2 = refreshItemDetail('p1', 'a', () => second.promise);

    second.resolve({ ok: true, data: newerDetail });
    expect(await p2).toEqual({ res: { ok: true, data: newerDetail }, stale: false });
    expect(getCachedItemDetail('p1', 'a')).toBe(newerDetail);

    // Older refresh resolves late -> must NOT overwrite newerDetail
    first.resolve({ ok: true, data: olderDetail });
    expect(await p1).toEqual({ res: { ok: true, data: olderDetail }, stale: true });
    expect(getCachedItemDetail('p1', 'a')).toBe(newerDetail);

    // Failure & rejection of superseded refreshes must NOT delete newer cache entry
    const failReq = deferred<{ ok: false; code: 'not_found' }>();
    const errReq = deferred<{ ok: true; data: ItemDetailPayload }>();
    const pFail = refreshItemDetail('p1', 'a', () => failReq.promise);
    setCachedItemDetail('p1', 'a', newerDetail);
    failReq.resolve({ ok: false, code: 'not_found' });
    expect(await pFail).toEqual({ res: { ok: false, code: 'not_found' }, stale: true });
    expect(getCachedItemDetail('p1', 'a')).toBe(newerDetail);

    const pErr = refreshItemDetail('p1', 'a', () => errReq.promise);
    setCachedItemDetail('p1', 'a', newerDetail);
    errReq.reject(new Error('network down'));
    await expect(pErr).rejects.toThrow('network down');
    expect(getCachedItemDetail('p1', 'a')).toBe(newerDetail);
  });

  test('refreshItemDetail with invalidateProject evicts sibling items in the same project only', async () => {
    const sibling = makeDetail('p1', 'b', 1);
    const otherProj = makeDetail('p2', 'x', 1);
    const refreshed = makeDetail('p1', 'a', 2);
    setCachedItemDetail('p1', 'b', sibling);
    setCachedItemDetail('p2', 'x', otherProj);

    const outcome = await refreshItemDetail('p1', 'a', async () => ({ ok: true, data: refreshed }), {
      invalidateProject: true,
    });

    expect(outcome.stale).toBe(false);
    expect(getCachedItemDetail('p1', 'a')).toBe(refreshed);
    expect(getCachedItemDetail('p1', 'b')).toBeNull();
    expect(getCachedItemDetail('p2', 'x')).toBe(otherProj);
  });
});

describe('SSR initialDetail snapshot lifecycle', () => {
  test('retires SSR initialDetail on direct A -> B -> A switch without closing drawer', () => {
    const detailA = makeDetail('p1', 'a', 1);

    let state = createSsrSnapshotState('p1:a', 'p1:a', detailA);
    expect(state.lastDetail).toBe(detailA);

    // Direct switch A -> B (drawer never closed; SSR prop still carries detailA)
    state = advanceSsrSnapshotState(state, 'p1:b', 'p1:a', detailA);
    expect(state.lastDetail).toBeNull();
    expect(state.dismissedDetails.has(detailA)).toBe(true);

    // Direct switch B -> A: stale SSR detailA must stay retired so cache TTL / invalidation applies
    state = advanceSsrSnapshotState(state, 'p1:a', 'p1:a', detailA);
    expect(state.lastDetail).toBeNull();
  });

  test('retires SSR initialDetail across cross-project direct switch P1:A -> P2:B -> P1:A', () => {
    const detailA = makeDetail('p1', 'a', 1);

    let state = createSsrSnapshotState('p1:a', 'p1:a', detailA);
    expect(state.lastDetail).toBe(detailA);

    // Switching to another project temporarily clears initialDetail prop to null
    state = advanceSsrSnapshotState(state, 'p2:b', null, null);
    expect(state.lastDetail).toBeNull();
    expect(state.dismissedDetails.has(detailA)).toBe(true);

    // Returning to P1:A brings back the original SSR prop reference; it must remain retired
    state = advanceSsrSnapshotState(state, 'p1:a', 'p1:a', detailA);
    expect(state.lastDetail).toBeNull();
  });

  test('accepts fresh SSR payload from router.refresh while staying on the same item, but retires delayed mismatched payloads', () => {
    const detailAv1 = makeDetail('p1', 'a', 1);
    const detailAv2 = makeDetail('p1', 'a', 2);
    const delayedAv3 = makeDetail('p1', 'a', 3);

    let state = createSsrSnapshotState('p1:a', 'p1:a', detailAv1);
    // router.refresh() on same item delivers a new object reference
    state = advanceSsrSnapshotState(state, 'p1:a', 'p1:a', detailAv2);
    expect(state.lastDetail).toBe(detailAv2);

    // Switch to B while delayedAv3 arrives for A -> must be dismissed immediately
    state = advanceSsrSnapshotState(state, 'p1:b', 'p1:a', delayedAv3);
    expect(state.lastDetail).toBeNull();
    expect(state.dismissedDetails.has(detailAv2)).toBe(true);
    expect(state.dismissedDetails.has(delayedAv3)).toBe(true);

    // Returning to A must not revive delayedAv3
    state = advanceSsrSnapshotState(state, 'p1:a', 'p1:a', delayedAv3);
    expect(state.lastDetail).toBeNull();
  });

  test('dismisses both detail payloads and null-detail SSR keys on explicit close', () => {
    const detailA = makeDetail('p1', 'a', 1);
    let state = createSsrSnapshotState('p1:a', 'p1:a', detailA);
    state = dismissSsrSnapshot(state);
    expect(state.lastDetail).toBeNull();
    expect(advanceSsrSnapshotState(state, 'p1:a', 'p1:a', detailA).lastDetail).toBeNull();

    let nullState = createSsrSnapshotState('p1:missing', 'p1:missing', null);
    expect(nullState.lastNullKey).toBe('p1:missing');
    nullState = advanceSsrSnapshotState(nullState, 'p1:b', 'p1:missing', null);
    expect(nullState.lastNullKey).toBeNull();
    nullState = advanceSsrSnapshotState(nullState, 'p1:missing', 'p1:missing', null);
    expect(nullState.lastNullKey).toBeNull();
  });
});

import { describe, expect, test, vi } from 'vitest';
import type { CustomFieldDef, CustomFieldValue, WorkItem } from '@/shared/work-item-types';
import {
  DetailNavigationStore,
  detailCommentSource,
  detailFieldsSource,
  installDetailHistoryGuard,
  isItemDetailFieldsDirty,
  resolveNavigableLinkTarget,
} from '@/ui/item-detail/detail-navigation';

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: 'item-1',
    projectId: 'proj-1',
    number: 1,
    title: '原标题',
    description: '原描述',
    type: 'task',
    priority: 'normal',
    statusId: 'status-1',
    statusCategory: 'unstarted',
    assigneeId: 'user-1',
    scope: { kind: 'backlog' },
    parentId: null,
    externalKey: null,
    externalUrl: null,
    startDate: '2026-12-01',
    dueDate: '2026-12-10',
    estimateDays: 2.5,
    version: 1,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('detail-navigation state store and field diff', () => {
  test('scopes sources by project and item, aggregates fields/comments/saving, and handles saving concurrency', () => {
    const store = new DetailNavigationStore();
    const projAFields = detailFieldsSource('proj-a', 'item-1');
    const projBFields = detailFieldsSource('proj-b', 'item-1');
    const projACommentNew = detailCommentSource('proj-a', 'item-1');
    const projACommentEdit = detailCommentSource('proj-a', 'item-1', 'comment-9');

    expect(new Set([projAFields, projBFields, projACommentNew, projACommentEdit]).size).toBe(4);
    expect(store.getState()).toBe('clean');

    // Clean state executes leave immediately
    const cleanProceed = vi.fn();
    store.requestLeave(cleanProceed);
    expect(cleanProceed).toHaveBeenCalledTimes(1);
    expect(store.isConfirmOpen()).toBe(false);

    // Dirty comment + clean fields => dirty
    store.setEditState(projACommentNew, 'dirty');
    expect(store.getState()).toBe('dirty');

    const dirtyProceed = vi.fn();
    store.requestLeave(dirtyProceed);
    expect(dirtyProceed).not.toHaveBeenCalled();
    expect(store.isConfirmOpen()).toBe(true);

    store.cancelLeave();
    expect(store.isConfirmOpen()).toBe(false);
    expect(dirtyProceed).not.toHaveBeenCalled();

    // Clearing project B's source must NOT clear project A's dirty comment
    store.setEditState(projBFields, 'clean');
    expect(store.getState()).toBe('dirty');

    // Saving state queues at most ONE pending intent and runs it once on success
    store.setEditState(projACommentNew, 'clean');
    store.setEditState(projAFields, 'saving');
    expect(store.getState()).toBe('saving');

    const firstIntent = vi.fn();
    const secondIntent = vi.fn();
    store.requestLeave(firstIntent);
    store.requestLeave(secondIntent);
    expect(store.isConfirmOpen()).toBe(false);
    expect(store.hasPendingLeave()).toBe(true);

    // Save succeeds => transitions saving -> clean => runs ONLY secondIntent once
    store.setEditState(projAFields, 'clean');
    expect(store.getState()).toBe('clean');
    expect(firstIntent).not.toHaveBeenCalled();
    expect(secondIntent).toHaveBeenCalledTimes(1);
    expect(store.hasPendingLeave()).toBe(false);

    // Save failure (with dirty edits or failed flag) clears pending intent without leaving
    store.setEditState(projAFields, 'saving');
    const conflictIntent = vi.fn();
    store.requestLeave(conflictIntent);
    store.setEditState(projAFields, 'dirty', { failed: true });
    expect(store.getState()).toBe('dirty');
    expect(store.hasPendingLeave()).toBe(false);
    expect(store.isConfirmOpen()).toBe(false);
    expect(conflictIntent).not.toHaveBeenCalled();

    // Even if edits are restored to clean afterward, cleared intent stays cleared
    store.setEditState(projAFields, 'clean');
    expect(conflictIntent).not.toHaveBeenCalled();

    // Failure with clean fields also clears pending intent
    store.setEditState(projAFields, 'saving');
    const cleanFailIntent = vi.fn();
    store.requestLeave(cleanFailIntent);
    store.setEditState(projAFields, 'clean', { failed: true });
    expect(cleanFailIntent).not.toHaveBeenCalled();
    expect(store.hasPendingLeave()).toBe(false);

    // Discard confirmation executes proceed once and disables beforeunload guard while discarding
    store.setEditState(projACommentEdit, 'dirty');
    expect(store.shouldWarnBeforeUnload()).toBe(true);
    const discardProceed = vi.fn();
    store.requestLeave(discardProceed);
    expect(store.isConfirmOpen()).toBe(true);
    store.confirmDiscard();
    expect(store.isConfirmOpen()).toBe(false);
    expect(discardProceed).toHaveBeenCalledTimes(1);
    expect(store.shouldWarnBeforeUnload()).toBe(false);
  });

  test('detects field diffs across builtin and custom fields and clears dirty when restored to original values', () => {
    const item = makeWorkItem();
    const customFields: CustomFieldDef[] = [
      {
        id: 'cf-single',
        projectId: 'proj-1',
        name: '模块',
        fieldType: 'single_select',
        required: false,
        enabled: true,
        showInTable: true,
        showInBoard: false,
        position: 0,
        options: [
          { id: 'opt-1', label: 'A', color: 'blue', enabled: true },
          { id: 'opt-2', label: 'B', color: 'slate', enabled: true },
        ],
      },
      {
        id: 'cf-multi',
        projectId: 'proj-1',
        name: '端',
        fieldType: 'multi_select',
        required: false,
        enabled: true,
        showInTable: false,
        showInBoard: false,
        position: 1,
        options: [
          { id: 'm-1', label: 'Web', color: 'blue', enabled: true },
          { id: 'm-2', label: 'iOS', color: 'emerald', enabled: true },
        ],
      },
      {
        id: 'cf-num',
        projectId: 'proj-1',
        name: '点数',
        fieldType: 'number',
        required: false,
        enabled: true,
        showInTable: false,
        showInBoard: false,
        position: 2,
        options: [],
      },
    ];
    const savedCustomValues: Record<string, CustomFieldValue> = {
      'cf-single': 'opt-1',
      'cf-multi': ['m-1', 'm-2'],
      'cf-num': 5,
    };

    const baseInput = {
      item,
      effectiveReadOnly: false,
      estimateRolledUp: false,
      title: item.title,
      description: item.description,
      type: item.type,
      statusId: item.statusId,
      assigneeId: item.assigneeId ?? null,
      priority: item.priority,
      startDate: item.startDate ?? '',
      dueDate: item.dueDate ?? '',
      estimateText: String(item.estimateDays),
      estimateBadInput: false,
      customFields,
      savedCustomValues,
      customDrafts: {},
    };

    expect(isItemDetailFieldsDirty(baseInput)).toBe(false);
    expect(isItemDetailFieldsDirty({ ...baseInput, title: '未提交标题' })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, title: item.title })).toBe(false);

    expect(isItemDetailFieldsDirty({ ...baseInput, description: '新描述' })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, priority: 'high' })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, assigneeId: null })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, startDate: '2026-12-02' })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, estimateText: '3' })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, estimateText: '2.50' })).toBe(false);
    expect(isItemDetailFieldsDirty({ ...baseInput, estimateBadInput: true })).toBe(true);

    // Custom fields: dirty when changed, clean when restored (even multi_select reordered)
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-single': 'opt-2' } })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-single': 'opt-1' } })).toBe(false);
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-multi': ['m-1'] } })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-multi': ['m-2', 'm-1'] } })).toBe(false);
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-num': 'abc' } })).toBe(true);
    expect(isItemDetailFieldsDirty({ ...baseInput, customDrafts: { 'cf-num': '5' } })).toBe(false);

    // Read-only items are never dirty
    expect(isItemDetailFieldsDirty({ ...baseInput, effectiveReadOnly: true, title: '改了' })).toBe(false);
  });

  test('tracks history position via pushState/replaceState and restores via history.go without overwriting back target when window.navigation is unavailable', () => {
    class MockPopStateEvent extends Event {
      readonly state: unknown;
      constructor(type: string, init?: { state?: unknown }) {
        super(type);
        this.state = init?.state ?? null;
      }
    }

    const origin = 'http://127.0.0.1';
    const target = new EventTarget();
    const entries: Array<{ href: string; state: unknown }> = [
      { href: `${origin}/projects/p1?scope=backlog`, state: { step: 'initial' } },
    ];
    let index = 0;
    const location = {
      get href() {
        return entries[index]!.href;
      },
      set href(next: string) {
        entries[index]!.href = next;
      },
    };
    const origPushState = vi.fn((state: unknown, _title: string, url?: string | URL | null) => {
      entries.splice(index + 1);
      entries.push({
        href: url ? new URL(String(url), origin).href : entries[index]!.href,
        state,
      });
      index = entries.length - 1;
    });
    const origReplaceState = vi.fn((state: unknown, _title: string, url?: string | URL | null) => {
      entries[index] = {
        href: url ? new URL(String(url), origin).href : entries[index]!.href,
        state,
      };
    });
    const go = vi.fn((delta: number) => {
      const next = index + delta;
      if (next < 0 || next >= entries.length) return;
      index = next;
      fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: entries[index]!.state }));
    });
    const history = {
      get state() {
        return entries[index]!.state;
      },
      pushState: origPushState,
      replaceState: origReplaceState,
      go,
    };
    const fakeWindow = Object.assign(target, { location, history });

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('PopStateEvent', MockPopStateEvent);
    try {
      const store = new DetailNavigationStore();
      const cleanup = installDetailHistoryGuard(store);
      const downstreamListener = vi.fn();
      fakeWindow.addEventListener('popstate', downstreamListener);

      // Simulate client-side pushState after guard mounted (opening inline drawer)
      fakeWindow.history.pushState({ step: 'drawer' }, '', '/projects/p1?scope=backlog&item=item-1');
      expect(location.href).toBe(`${origin}/projects/p1?scope=backlog&item=item-1`);

      // Simulate also replaceState updating query params
      fakeWindow.history.replaceState({ step: 'drawer-v2' }, '', '/projects/p1?scope=backlog&item=item-2');
      expect(location.href).toBe(`${origin}/projects/p1?scope=backlog&item=item-2`);

      store.setEditState(detailFieldsSource('p1', 'item-2'), 'dirty');

      // Browser navigates back to pre-drawer URL
      history.go(-1);

      expect(downstreamListener).not.toHaveBeenCalled();
      expect(store.isConfirmOpen()).toBe(true);
      expect(index).toBe(1);
      expect(location.href).toBe(`${origin}/projects/p1?scope=backlog&item=item-2`);
      expect(history.state).toMatchObject({ step: 'drawer-v2' });
      // Back target record must NOT be overwritten
      expect(entries[0]!.href).toBe(`${origin}/projects/p1?scope=backlog`);
      expect(entries[0]!.state).toMatchObject({ step: 'initial' });

      // Cancel keeps drawer record intact; second back still reaches entries[0] and discard proceeds
      store.cancelLeave();
      history.go(-1);
      expect(store.isConfirmOpen()).toBe(true);
      expect(entries[0]!.href).toBe(`${origin}/projects/p1?scope=backlog`);

      store.confirmDiscard();
      expect(store.isConfirmOpen()).toBe(false);
      expect(index).toBe(0);
      expect(location.href).toBe(`${origin}/projects/p1?scope=backlog`);
      expect(history.state).toMatchObject({ step: 'initial' });
      expect(downstreamListener).toHaveBeenCalledTimes(1);
      expect((downstreamListener.mock.calls[0]?.[0] as MockPopStateEvent).state).toMatchObject({ step: 'initial' });

      cleanup();
      expect(fakeWindow.history.pushState).toBe(origPushState);
      expect(fakeWindow.history.replaceState).toBe(origReplaceState);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('handles nav.traverseTo async rejections and confirmDiscard before restoration settles without stuck keys', async () => {
    class MockPopStateEvent extends Event {
      readonly state: unknown;
      constructor(type: string, init?: { state?: unknown }) {
        super(type);
        this.state = init?.state ?? null;
      }
    }

    const origin = 'http://127.0.0.1';
    const target = new EventTarget();
    const location = { href: `${origin}/projects/p1?scope=backlog&item=item-1` };
    const navTarget = new EventTarget();
    const navigation = Object.assign(navTarget, {
      currentEntry: { key: 'k-item' } as { key?: string } | null,
      traverseTo: vi.fn<(key: string) => unknown>(),
    });
    const fakeWindow = Object.assign(target, {
      location,
      history: { state: { step: 'item' }, pushState: vi.fn(), replaceState: vi.fn() },
      navigation,
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('PopStateEvent', MockPopStateEvent);

    try {
      const store = new DetailNavigationStore();
      const cleanup = installDetailHistoryGuard(store);
      const downstreamListener = vi.fn();
      fakeWindow.addEventListener('popstate', downstreamListener);

      // 1. Both committed and finished reject asynchronously on restore, then confirmDiscard runs on targetKey
      navigation.traverseTo.mockImplementationOnce(() => ({
        committed: Promise.reject(new DOMException('Aborted', 'AbortError')),
        finished: Promise.reject(new DOMException('InvalidState', 'InvalidStateError')),
      }));

      store.setEditState(detailFieldsSource('p1', 'item-1'), 'dirty');
      navigation.currentEntry = { key: 'k-list' };
      fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: { step: 'list' } }));
      expect(store.isConfirmOpen()).toBe(true);
      expect(downstreamListener).not.toHaveBeenCalled();

      // Let rejected promises flush; must NOT trigger unhandledRejection
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);

      // confirmDiscard when already at targetKey ('k-list') dispatches popstate cleanly without calling traverseTo again
      store.confirmDiscard();
      expect(downstreamListener).toHaveBeenCalledTimes(1);
      expect(navigation.traverseTo).toHaveBeenCalledTimes(1);

      // 2. confirmDiscard while restoration is STILL pending, and restoration later commits to k-item
      store.setEditState(detailFieldsSource('p1', 'item-1'), 'dirty');
      navigation.currentEntry = { key: 'k-item' };
      navTarget.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType: 'push' }));

      let resolveCommitted!: () => void;
      const pendingCommitted = new Promise<void>((resolve) => {
        resolveCommitted = resolve;
      });
      navigation.traverseTo
        .mockImplementationOnce(() => ({
          committed: pendingCommitted,
          finished: Promise.reject(new DOMException('Aborted', 'AbortError')),
        }))
        .mockImplementationOnce((key: string) => {
          navigation.currentEntry = { key };
          const committed = Promise.resolve();
          queueMicrotask(() => {
            fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: { step: 'list-2' } }));
          });
          return { committed, finished: committed };
        });

      navigation.currentEntry = { key: 'k-list' };
      fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: { step: 'list-2' } }));
      expect(store.isConfirmOpen()).toBe(true);

      // User confirms discard BEFORE k-item restore finishes
      store.confirmDiscard();
      expect(navigation.traverseTo).toHaveBeenCalledTimes(2);

      // Simulate k-item restoration committing right after confirmDiscard
      navigation.currentEntry = { key: 'k-item' };
      fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: { step: 'item' } }));
      resolveCommitted();

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
      expect(navigation.currentEntry).toEqual({ key: 'k-list' });
      expect(downstreamListener).toHaveBeenCalledTimes(2);

      // 3. Subsequent clean popstate after previous allowing/restoring cycle still propagates cleanly (not stuck)
      navigation.currentEntry = { key: 'k-root' };
      fakeWindow.dispatchEvent(new MockPopStateEvent('popstate', { state: { step: 'root' } }));
      expect(downstreamListener).toHaveBeenCalledTimes(3);

      cleanup();
    } finally {
      process.off('unhandledRejection', onUnhandled);
      vi.unstubAllGlobals();
    }
  });

  test('resolveNavigableLinkTarget respects data-detail-guarded and preserves data-detail-scroll="false"', () => {
    const origin = 'http://127.0.0.1';
    vi.stubGlobal('window', {
      location: {
        href: `${origin}/projects/p1?scope=backlog&item=item-1`,
        origin,
        pathname: '/projects/p1',
        search: '?scope=backlog&item=item-1',
        hash: '',
      },
    });

    class FakeElement {
      private attrs: Record<string, string | null>;
      constructor(attrs: Record<string, string | null>) {
        this.attrs = attrs;
      }
      closest(selector: string) {
        return selector === 'a[href]' && this.attrs.href !== undefined ? this : null;
      }
      hasAttribute(name: string) {
        return this.attrs[name] !== undefined && this.attrs[name] !== null;
      }
      getAttribute(name: string) {
        return this.attrs[name] ?? null;
      }
    }
    vi.stubGlobal('Element', FakeElement);

    try {
      const makeEvent = (attrs: Record<string, string | null>) => ({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: new FakeElement(attrs) as unknown as EventTarget,
      });

      expect(
        resolveNavigableLinkTarget(
          makeEvent({
            href: '/projects/p1?scope=backlog&item=item-2',
            'data-detail-guarded': 'true',
            'data-detail-scroll': 'false',
          }),
        ),
      ).toBeNull();
      expect(
        resolveNavigableLinkTarget(
          makeEvent({ href: '/projects/p1?scope=backlog&item=item-2', 'data-detail-scroll': 'false' }),
        ),
      ).toEqual({
        href: '/projects/p1?scope=backlog&item=item-2',
        scroll: false,
      });
      expect(resolveNavigableLinkTarget(makeEvent({ href: '/my-tasks' }))).toEqual({
        href: '/my-tasks',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('confirmSaveAndLeave saves dirty fields and proceeds on success, or stays when save fails', async () => {
    const store = new DetailNavigationStore();
    const fields = detailFieldsSource('p1', 'item-1');
    let nextResult = true;
    const saveHandler = vi.fn(async () => {
      store.setEditState(fields, 'saving');
      if (nextResult) {
        store.setEditState(fields, 'clean');
        return true;
      }
      store.setEditState(fields, 'dirty', { failed: true });
      return false;
    });
    const unregister = store.registerSaveHandler(fields, saveHandler);

    store.setEditState(fields, 'dirty');
    const proceedOk = vi.fn();
    store.requestLeave(proceedOk);
    expect(store.getSnapshot().confirmOpen).toBe(true);
    expect(store.getSnapshot().canSaveDirty).toBe(true);

    store.confirmSaveAndLeave();
    await Promise.resolve();
    expect(saveHandler).toHaveBeenCalledTimes(1);
    expect(proceedOk).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().confirmOpen).toBe(false);

    // Failed save cancels leave and keeps dirty state
    nextResult = false;
    store.setEditState(fields, 'dirty');
    const proceedFail = vi.fn();
    store.requestLeave(proceedFail);
    store.confirmSaveAndLeave();
    await Promise.resolve();
    expect(saveHandler).toHaveBeenCalledTimes(2);
    expect(proceedFail).not.toHaveBeenCalled();
    expect(store.getState()).toBe('dirty');
    expect(store.hasPendingLeave()).toBe(false);

    unregister();
  });
});

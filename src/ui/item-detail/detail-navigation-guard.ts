import type { MouseEvent } from 'react';
import type { Id, ItemType, Priority } from '@/shared/contracts';
import type { CustomFieldDef, CustomFieldValue, WorkItem } from '@/shared/work-item-types';
import { parseEstimateDaysValue } from '@/ui/workspace/required-field-helpers';
import { buildCustomFieldPatch } from './custom-field-helpers';

export type DetailEditState = 'clean' | 'dirty' | 'saving';
export type DetailEditStateOptions = { failed?: boolean };

export type DetailNavigationSnapshot = {
  state: DetailEditState;
  confirmOpen: boolean;
  warnBeforeUnload: boolean;
};

export type DetailNavigationContextValue = {
  setEditState: (source: string, state: DetailEditState, options?: DetailEditStateOptions) => void;
  requestLeave: (proceed: () => void) => void;
};

export type NavigableLinkTarget = {
  href: string;
  scroll?: false;
};

export const SERVER_DETAIL_NAVIGATION_SNAPSHOT: DetailNavigationSnapshot = {
  state: 'clean',
  confirmOpen: false,
  warnBeforeUnload: false,
};

export function detailFieldsSource(projectId: Id, itemId: Id): string {
  return `item:${projectId}:${itemId}:fields`;
}

export function detailCommentSource(projectId: Id, itemId: Id, commentId?: Id): string {
  return `item:${projectId}:${itemId}:comment:${commentId ?? 'new'}`;
}

export function computeAggregateEditState(
  states: ReadonlyMap<string, Exclude<DetailEditState, 'clean'>>,
): DetailEditState {
  let hasDirty = false;
  for (const state of states.values()) {
    if (state === 'saving') return 'saving';
    if (state === 'dirty') hasDirty = true;
  }
  return hasDirty ? 'dirty' : 'clean';
}

export type ItemFieldDirtyInput = {
  item: WorkItem;
  effectiveReadOnly: boolean;
  estimateRolledUp: boolean;
  title: string;
  description: string;
  type: ItemType;
  statusId: Id;
  assigneeId: Id | null;
  priority: Priority;
  startDate: string;
  dueDate: string;
  estimateText: string;
  estimateBadInput: boolean;
  customFields: CustomFieldDef[];
  savedCustomValues: Record<Id, CustomFieldValue>;
  customDrafts: Record<Id, string | Id[]>;
};

/** Checks whether any editable work item field differs from the saved baseline. */
export function isItemDetailFieldsDirty(input: ItemFieldDirtyInput): boolean {
  if (input.effectiveReadOnly) return false;
  const { item } = input;
  if (
    input.title !== item.title ||
    input.description !== item.description ||
    input.type !== item.type ||
    input.statusId !== item.statusId ||
    input.assigneeId !== (item.assigneeId ?? null) ||
    input.priority !== item.priority ||
    input.startDate !== (item.startDate ?? '') ||
    input.dueDate !== (item.dueDate ?? '')
  ) {
    return true;
  }
  if (!input.estimateRolledUp) {
    if (input.estimateBadInput) return true;
    const estimateResult = parseEstimateDaysValue(input.estimateText, false);
    if (!estimateResult.ok || estimateResult.value !== item.estimateDays) return true;
  }
  const normalizedDrafts: Record<Id, string | Id[]> = {};
  const normalizedSaved: Record<Id, CustomFieldValue> = {};
  for (const field of input.customFields) {
    if (!field.enabled || !Object.hasOwn(input.customDrafts, field.id)) continue;
    const draft = input.customDrafts[field.id];
    const saved = input.savedCustomValues[field.id];
    if (field.fieldType === 'multi_select') {
      normalizedDrafts[field.id] = Array.isArray(draft) ? [...new Set(draft)].sort() : [];
      if (Array.isArray(saved)) normalizedSaved[field.id] = [...new Set(saved)].sort();
    } else {
      normalizedDrafts[field.id] = draft;
      if (saved !== undefined) normalizedSaved[field.id] = saved;
    }
  }
  const customResult = buildCustomFieldPatch(input.customFields, normalizedDrafts, normalizedSaved);
  return !customResult.ok || Object.keys(customResult.patch).length > 0;
}

/** Coordinates aggregate edit/saving state, leave confirmation, and single pending saving intent. */
export class DetailNavigationStore {
  private sources = new Map<string, Exclude<DetailEditState, 'clean'>>();
  private pendingSavingLeave: (() => void) | null = null;
  private pendingConfirmLeave: (() => void) | null = null;
  private confirmOpen = false;
  private discarding = false;
  private listeners = new Set<() => void>();
  private snapshot: DetailNavigationSnapshot = SERVER_DETAIL_NAVIGATION_SNAPSHOT;

  getState(): DetailEditState {
    return computeAggregateEditState(this.sources);
  }

  isConfirmOpen(): boolean {
    return this.confirmOpen;
  }

  hasPendingLeave(): boolean {
    return this.pendingSavingLeave !== null;
  }

  shouldWarnBeforeUnload(): boolean {
    return !this.discarding && this.getState() !== 'clean';
  }

  getSnapshot = (): DetailNavigationSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private refreshSnapshot(): void {
    const state = this.getState();
    const warnBeforeUnload = !this.discarding && state !== 'clean';
    const cur = this.snapshot;
    if (cur.state === state && cur.confirmOpen === this.confirmOpen && cur.warnBeforeUnload === warnBeforeUnload) {
      return;
    }
    this.snapshot = { state, confirmOpen: this.confirmOpen, warnBeforeUnload };
    for (const listener of this.listeners) listener();
  }

  setEditState = (source: string, state: DetailEditState, options?: DetailEditStateOptions): void => {
    const prevAggregate = this.getState();
    if (state === 'clean') {
      this.sources.delete(source);
    } else {
      this.discarding = false;
      this.sources.set(source, state);
    }
    const nextAggregate = this.getState();

    if (this.pendingSavingLeave !== null) {
      if (options?.failed) {
        this.pendingSavingLeave = null;
      } else if (nextAggregate === 'clean') {
        const proceed = this.pendingSavingLeave;
        this.pendingSavingLeave = null;
        this.refreshSnapshot();
        proceed();
        return;
      } else if (prevAggregate === 'saving' && nextAggregate === 'dirty') {
        this.pendingConfirmLeave = this.pendingSavingLeave;
        this.pendingSavingLeave = null;
        this.confirmOpen = true;
      }
    }

    this.refreshSnapshot();
  };

  requestLeave = (proceed: () => void): void => {
    const state = this.getState();
    if (state === 'clean') {
      proceed();
      return;
    }
    if (state === 'saving') {
      this.pendingSavingLeave = proceed;
      this.refreshSnapshot();
      return;
    }
    this.discarding = false;
    this.pendingConfirmLeave = proceed;
    this.confirmOpen = true;
    this.refreshSnapshot();
  };

  private setClosed(): void {
    this.pendingConfirmLeave = null;
    this.confirmOpen = false;
  }

  cancelLeave = (): void => {
    this.setClosed();
    this.refreshSnapshot();
  };

  confirmDiscard = (): void => {
    const proceed = this.pendingConfirmLeave;
    this.setClosed();
    this.pendingSavingLeave = null;
    this.discarding = true;
    this.sources.clear();
    this.refreshSnapshot();
    proceed?.();
  };
}

type NavTraverseResult = { committed?: unknown; finished?: unknown };

type NavigationApi = {
  currentEntry?: { key?: string } | null;
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
  traverseTo: (key: string) => unknown;
};

function asPromise(value: unknown): Promise<unknown> | null {
  if (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    'then' in value &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  ) {
    return Promise.resolve(value);
  }
  return null;
}

export function isPlainLeftClick(
  e: Pick<MouseEvent, 'defaultPrevented' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function resolveNavigableLinkTarget(
  event: Pick<MouseEvent, 'defaultPrevented' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'> & {
    target: EventTarget | null;
  },
): NavigableLinkTarget | null {
  if (!isPlainLeftClick(event) || !(event.target instanceof Element)) return null;
  const anchor = event.target.closest('a[href]');
  if (!anchor || anchor.hasAttribute('data-detail-guarded') || anchor.hasAttribute('download')) return null;
  const targetAttr = anchor.getAttribute('target');
  if (targetAttr && targetAttr !== '_self') return null;
  const rawHref = anchor.getAttribute('href');
  if (!rawHref || rawHref.startsWith('#')) return null;
  try {
    const dest = new URL(rawHref, window.location.href);
    if (dest.origin !== window.location.origin || dest.pathname.endsWith('/export')) return null;
    const nextHref = `${dest.pathname}${dest.search}${dest.hash}`;
    const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextHref === currentHref) return null;
    return anchor.getAttribute('data-detail-scroll') === 'false'
      ? { href: nextHref, scroll: false }
      : { href: nextHref };
  } catch {
    return null;
  }
}

/** Installs popstate / Navigation API guard and history fallback synchronization for unsaved edits. */
export function installDetailHistoryGuard(store: DetailNavigationStore): () => void {
  const nav = (window as Window & { navigation?: NavigationApi }).navigation;
  let committedKey = nav?.currentEntry?.key ?? null;
  let committedUrl = window.location.href;
  let committedState: unknown = window.history.state;
  let restoringKey: string | null = null;
  let restoringPromise: Promise<unknown> | null = null;
  let allowingKey: string | null = null;
  let restoreToken = 0;
  let allowToken = 0;
  let allowingFallback = false;
  let guardActive = true;

  const traverse = (key: string, onCommittedReject?: () => void): { committed: Promise<unknown> | null } | null => {
    if (!nav) return null;
    try {
      const result = nav.traverseTo(key) as NavTraverseResult | null | undefined;
      const committed = asPromise(result?.committed);
      committed?.catch(() => {
        onCommittedReject?.();
      });
      asPromise(result?.finished)?.catch(() => {});
      return { committed };
    } catch {
      return null;
    }
  };

  const syncCommitted = (key: string | null, fallbackState?: unknown) => {
    committedKey = key;
    committedUrl = window.location.href;
    committedState = fallbackState !== undefined ? fallbackState : window.history.state;
  };
  const origPushState = window.history.pushState;
  const origReplaceState = window.history.replaceState;
  const replaceFallbackHistory = (state: unknown, url: string) => {
    try {
      origReplaceState.call(window.history, state, '', url);
    } catch {
      // Ignore history state restoration errors
    }
  };
  const wrapHistory = (orig: History['pushState']): History['pushState'] =>
    function (this: History, ...args) {
      const result = orig.apply(this, args);
      if (guardActive) syncCommitted(null);
      return result;
    };
  const wrappedPushState = !nav ? wrapHistory(origPushState) : null;
  const wrappedReplaceState = !nav ? wrapHistory(origReplaceState) : null;
  if (wrappedPushState && wrappedReplaceState) {
    window.history.pushState = wrappedPushState;
    window.history.replaceState = wrappedReplaceState;
  }

  const onCurrentEntryChange = (event: Event) => {
    const navType = (event as Event & { navigationType?: string }).navigationType;
    if (navType !== 'traverse') syncCommitted(nav?.currentEntry?.key ?? committedKey);
  };

  const onPopState = (event: PopStateEvent) => {
    const currentKey = nav?.currentEntry?.key;
    if (currentKey && nav) {
      if ((restoringKey && currentKey === restoringKey) || (allowingKey && currentKey === allowingKey)) {
        if (restoringKey === currentKey) {
          restoringKey = null;
          restoringPromise = null;
          event.stopImmediatePropagation();
        } else {
          allowingKey = null;
        }
        syncCommitted(currentKey);
        return;
      }
      if (store.getState() === 'clean') {
        syncCommitted(currentKey);
        return;
      }
      event.stopImmediatePropagation();
      const targetKey = currentKey;
      const targetState = event.state;
      if (committedKey && committedKey !== targetKey) {
        const token = ++restoreToken;
        const started = traverse(committedKey, () => {
          if (restoreToken === token) {
            restoringKey = null;
            restoringPromise = null;
          }
        });
        restoringKey = started ? committedKey : null;
        restoringPromise = started?.committed ?? null;
      }
      store.requestLeave(() => {
        const proceedToTarget = () => {
          if (!guardActive) return;
          restoringKey = null;
          restoringPromise = null;
          if (nav.currentEntry?.key === targetKey) {
            allowingKey = targetKey;
            window.dispatchEvent(new PopStateEvent('popstate', { state: targetState }));
            if (allowingKey === targetKey) allowingKey = null;
            return;
          }
          const token = ++allowToken;
          allowingKey = targetKey;
          const next = traverse(targetKey, () => {
            if (allowToken === token) allowingKey = null;
          });
          if (!next) allowingKey = null;
        };
        if (restoringPromise && nav.currentEntry?.key === targetKey) {
          void restoringPromise.then(proceedToTarget, proceedToTarget);
          return;
        }
        proceedToTarget();
      });
      return;
    }

    if (allowingFallback || store.getState() === 'clean') {
      allowingFallback = false;
      syncCommitted(null, event.state);
      return;
    }
    event.stopImmediatePropagation();
    const [savedUrl, savedState, targetUrl, targetState] = [
      committedUrl,
      committedState,
      window.location.href,
      event.state,
    ];
    replaceFallbackHistory(savedState, savedUrl);
    store.requestLeave(() => {
      allowingFallback = true;
      replaceFallbackHistory(targetState, targetUrl);
      window.dispatchEvent(new PopStateEvent('popstate', { state: targetState }));
    });
  };

  nav?.addEventListener('currententrychange', onCurrentEntryChange);
  window.addEventListener('popstate', onPopState, true);
  return () => {
    guardActive = false;
    restoringKey = null;
    restoringPromise = null;
    allowingKey = null;
    nav?.removeEventListener('currententrychange', onCurrentEntryChange);
    window.removeEventListener('popstate', onPopState, true);
    if (wrappedPushState && window.history.pushState === wrappedPushState) window.history.pushState = origPushState;
    if (wrappedReplaceState && window.history.replaceState === wrappedReplaceState) {
      window.history.replaceState = origReplaceState;
    }
  };
}

import type { MouseEvent } from 'react';
import type { Id } from '@/shared/contracts';
export { isItemDetailFieldsDirty, type ItemFieldDirtyInput } from './detail-dirty';

export type DetailEditState = 'clean' | 'dirty' | 'saving';
export type DetailEditStateOptions = { failed?: boolean };
export type DetailSaveHandler = () => Promise<boolean> | boolean;

export type DetailNavigationSnapshot = {
  state: DetailEditState;
  confirmOpen: boolean;
  warnBeforeUnload: boolean;
  canSaveDirty: boolean;
};

export type DetailNavigationContextValue = {
  setEditState: (source: string, state: DetailEditState, options?: DetailEditStateOptions) => void;
  requestLeave: (proceed: () => void) => void;
  registerSaveHandler?: (source: string, handler: DetailSaveHandler) => () => void;
};

export type NavigableLinkTarget = {
  href: string;
  scroll?: false;
};

export const SERVER_DETAIL_NAVIGATION_SNAPSHOT: DetailNavigationSnapshot = {
  state: 'clean',
  confirmOpen: false,
  warnBeforeUnload: false,
  canSaveDirty: false,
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

/** Coordinates aggregate edit/saving state, leave confirmation, and single pending saving intent. */
export class DetailNavigationStore {
  private sources = new Map<string, Exclude<DetailEditState, 'clean'>>();
  private saveHandlers = new Map<string, DetailSaveHandler>();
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
    let canSaveDirty = false;
    if (this.confirmOpen) {
      for (const [source, s] of this.sources) {
        if (s === 'dirty' && this.saveHandlers.has(source)) {
          canSaveDirty = true;
          break;
        }
      }
    }
    const cur = this.snapshot;
    if (
      cur.state === state &&
      cur.confirmOpen === this.confirmOpen &&
      cur.warnBeforeUnload === warnBeforeUnload &&
      cur.canSaveDirty === canSaveDirty
    ) {
      return;
    }
    this.snapshot = { state, confirmOpen: this.confirmOpen, warnBeforeUnload, canSaveDirty };
    for (const listener of this.listeners) listener();
  }

  registerSaveHandler = (source: string, handler: DetailSaveHandler): (() => void) => {
    this.saveHandlers.set(source, handler);
    this.refreshSnapshot();
    return () => {
      if (this.saveHandlers.get(source) === handler) {
        this.saveHandlers.delete(source);
        this.refreshSnapshot();
      }
    };
  };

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

  confirmSaveAndLeave = (): void => {
    let handler: DetailSaveHandler | undefined;
    for (const [source, state] of this.sources) {
      if (state === 'dirty' && this.saveHandlers.has(source)) {
        handler = this.saveHandlers.get(source);
        break;
      }
    }
    if (!handler) return;
    const proceed = this.pendingConfirmLeave;
    this.setClosed();
    this.pendingSavingLeave = proceed;
    this.refreshSnapshot();
    void Promise.resolve(handler())
      .then((ok) => {
        if (ok === false && this.pendingSavingLeave === proceed) {
          this.pendingSavingLeave = null;
          this.refreshSnapshot();
        }
      })
      .catch(() => {
        if (this.pendingSavingLeave === proceed) {
          this.pendingSavingLeave = null;
          this.refreshSnapshot();
        }
      });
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

const FALLBACK_HISTORY_POS_KEY = '__detailNavPos';

function readHistoryPos(state: unknown): number | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
  const pos = (state as Record<string, unknown>)[FALLBACK_HISTORY_POS_KEY];
  return typeof pos === 'number' && Number.isInteger(pos) ? pos : null;
}

function tagHistoryState(state: unknown, pos: number): unknown {
  if (state === null || state === undefined) return { [FALLBACK_HISTORY_POS_KEY]: pos };
  if (typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), [FALLBACK_HISTORY_POS_KEY]: pos };
  }
  return state;
}

/** Installs popstate / Navigation API guard and history fallback synchronization for unsaved edits. */
export function installDetailHistoryGuard(store: DetailNavigationStore): () => void {
  const nav = (window as Window & { navigation?: NavigationApi }).navigation;
  let committedKey = nav?.currentEntry?.key ?? null;
  let committedUrl = window.location.href;
  let committedState: unknown = window.history.state;
  let committedPos = !nav ? (readHistoryPos(window.history.state) ?? 0) : null;
  let restoringKey: string | null = null;
  let restoringPromise: Promise<unknown> | null = null;
  let allowingKey: string | null = null;
  let restoreToken = 0;
  let allowToken = 0;
  let restoringFallbackPos: number | null = null;
  let allowingFallbackPos: number | null = null;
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

  const syncCommitted = (key: string | null, fallbackState?: unknown, fallbackPos?: number | null) => {
    committedKey = key;
    committedUrl = window.location.href;
    committedState = fallbackState !== undefined ? fallbackState : window.history.state;
    if (!nav) {
      committedPos = fallbackPos !== undefined ? fallbackPos : (readHistoryPos(committedState) ?? committedPos);
    }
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
  if (!nav && readHistoryPos(window.history.state) === null && committedPos !== null) {
    const tagged = tagHistoryState(window.history.state, committedPos);
    replaceFallbackHistory(tagged, window.location.href);
    committedState = window.history.state;
  }
  const wrapHistory = (orig: History['pushState'], mode: 'push' | 'replace'): History['pushState'] =>
    function (this: History, state, unused, url) {
      const nextPos = mode === 'push' ? (committedPos ?? 0) + 1 : (readHistoryPos(state) ?? committedPos ?? 0);
      const tagged = tagHistoryState(state, nextPos);
      const result = orig.call(this, tagged, unused, url);
      if (guardActive) syncCommitted(null, undefined, nextPos);
      return result;
    };
  const wrappedPushState = !nav ? wrapHistory(origPushState, 'push') : null;
  const wrappedReplaceState = !nav ? wrapHistory(origReplaceState, 'replace') : null;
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

    const targetPos = readHistoryPos(event.state);
    if (restoringFallbackPos !== null && targetPos === restoringFallbackPos) {
      restoringFallbackPos = null;
      event.stopImmediatePropagation();
      syncCommitted(null, event.state, targetPos);
      return;
    }
    if (allowingFallbackPos !== null && targetPos === allowingFallbackPos) {
      allowingFallbackPos = null;
      syncCommitted(null, event.state, targetPos);
      return;
    }
    if (allowingFallback || store.getState() === 'clean') {
      allowingFallback = false;
      syncCommitted(null, event.state, targetPos);
      return;
    }
    event.stopImmediatePropagation();
    const [savedUrl, savedState, savedPos, targetUrl, targetState] = [
      committedUrl,
      committedState,
      committedPos,
      window.location.href,
      event.state,
    ];
    if (targetPos !== null && savedPos !== null && targetPos !== savedPos && typeof window.history.go === 'function') {
      restoringFallbackPos = savedPos;
      window.history.go(savedPos - targetPos);
      store.requestLeave(() => {
        if (!guardActive) return;
        restoringFallbackPos = null;
        if (readHistoryPos(window.history.state) === targetPos) {
          allowingFallbackPos = targetPos;
          window.dispatchEvent(new PopStateEvent('popstate', { state: targetState }));
          if (allowingFallbackPos === targetPos) allowingFallbackPos = null;
          return;
        }
        allowingFallbackPos = targetPos;
        window.history.go(targetPos - savedPos);
      });
      return;
    }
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
    restoringFallbackPos = null;
    allowingFallbackPos = null;
    nav?.removeEventListener('currententrychange', onCurrentEntryChange);
    window.removeEventListener('popstate', onPopState, true);
    if (wrappedPushState && window.history.pushState === wrappedPushState) window.history.pushState = origPushState;
    if (wrappedReplaceState && window.history.replaceState === wrappedReplaceState) {
      window.history.replaceState = origReplaceState;
    }
  };
}

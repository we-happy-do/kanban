'use client';

import { useRouter } from 'next/navigation';
import { useLocale } from '@/ui/i18n/locale-context';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DetailNavigationStore,
  SERVER_DETAIL_NAVIGATION_SNAPSHOT,
  installDetailHistoryGuard,
  resolveNavigableLinkTarget,
  type DetailEditState,
  type DetailNavigationContextValue,
  type DetailSaveHandler,
} from './detail-navigation-guard';

export {
  DetailNavigationStore,
  computeAggregateEditState,
  detailCommentSource,
  detailFieldsSource,
  installDetailHistoryGuard,
  isItemDetailFieldsDirty,
  isPlainLeftClick,
  resolveNavigableLinkTarget,
  type DetailEditState,
  type DetailEditStateOptions,
  type DetailNavigationContextValue,
  type DetailNavigationSnapshot,
  type ItemFieldDirtyInput,
  type NavigableLinkTarget,
} from './detail-navigation-guard';

const DEFAULT_CONTEXT: DetailNavigationContextValue = { setEditState: () => {}, requestLeave: (proceed) => proceed() };
const DetailNavigationContext = createContext<DetailNavigationContextValue>(DEFAULT_CONTEXT);

export function useDetailNavigation(): DetailNavigationContextValue {
  return useContext(DetailNavigationContext);
}

/** Registers a scoped edit/saving state source with DetailNavigationProvider and unregisters on unmount. */
export function useDetailEditState(
  source: string,
  state: DetailEditState,
  failed = false,
  onSave?: DetailSaveHandler,
): void {
  const { setEditState, registerSaveHandler } = useDetailNavigation();
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(
    () => setEditState(source, state, failed ? { failed: true } : undefined),
    [failed, setEditState, source, state],
  );
  useEffect(() => () => setEditState(source, 'clean'), [setEditState, source]);
  const hasSaveHandler = Boolean(onSave);
  useEffect(() => {
    if (!hasSaveHandler || !registerSaveHandler) return;
    return registerSaveHandler(source, () => onSaveRef.current?.() ?? false);
  }, [hasSaveHandler, registerSaveHandler, source]);
}

/** Guards in-app navigation, drawer switches, filter transitions, history traversal, and tab unload against unsaved edits. */
export function DetailNavigationProvider({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const router = useRouter();
  const [store] = useState(() => new DetailNavigationStore());
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, () => SERVER_DETAIL_NAVIGATION_SNAPSHOT);
  const keepEditingBtnRef = useRef<HTMLButtonElement>(null);
  const discardingRef = useRef(false);

  const handleKeepEditing = useCallback(() => {
    discardingRef.current = false;
    store.cancelLeave();
  }, [store]);

  const handleConfirmDiscard = useCallback(() => {
    discardingRef.current = true;
    store.confirmDiscard();
  }, [store]);

  const handleSaveAndLeave = useCallback(() => {
    discardingRef.current = true;
    store.confirmSaveAndLeave();
  }, [store]);

  useEffect(() => {
    if (!snapshot.warnBeforeUnload) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [snapshot.warnBeforeUnload]);

  useEffect(() => installDetailHistoryGuard(store), [store]);

  useEffect(() => {
    if (!snapshot.confirmOpen) return;
    discardingRef.current = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleKeepEditing();
    };
    window.addEventListener('keydown', onKeyDown, true);
    const raf = window.requestAnimationFrame(() => {
      if (keepEditingBtnRef.current && document.activeElement !== keepEditingBtnRef.current) {
        keepEditingBtnRef.current.focus();
      }
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.cancelAnimationFrame(raf);
    };
  }, [snapshot.confirmOpen, handleKeepEditing]);

  useEffect(() => {
    const onDocumentClickCapture = (event: MouseEvent) => {
      if (store.getState() === 'clean') return;
      const target = resolveNavigableLinkTarget(event);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      store.requestLeave(() => {
        router.push(target.href, target.scroll === false ? { scroll: false } : undefined);
      });
    };
    document.addEventListener('click', onDocumentClickCapture, true);
    return () => document.removeEventListener('click', onDocumentClickCapture, true);
  }, [router, store]);

  const contextValue = useState<DetailNavigationContextValue>(() => ({
    setEditState: store.setEditState,
    requestLeave: store.requestLeave,
    registerSaveHandler: store.registerSaveHandler,
  }))[0];

  return (
    <DetailNavigationContext.Provider value={contextValue}>
      {children}
      <Dialog
        open={snapshot.confirmOpen}
        disablePointerDismissal
        onOpenChange={(nextOpen) => {
          if (!nextOpen) handleKeepEditing();
        }}
      >
        <DialogContent
          role="alertdialog"
          backdropClassName="z-[70] transition-none duration-0"
          className="z-[70] w-[min(26rem,calc(100vw-2rem))] transition-none duration-0"
          initialFocus={keepEditingBtnRef}
          finalFocus={() => !discardingRef.current}
        >
          <DialogHeader>
            <DialogTitle>{t('dtl.nav.title')}</DialogTitle>
          </DialogHeader>
          <div className="px-5 py-4">
            <DialogDescription className="leading-relaxed">{t('dtl.nav.desc')}</DialogDescription>
          </div>
          <DialogFooter>
            <button type="button" className="ws-btn app-btn-danger" onClick={handleConfirmDiscard}>
              {t('dtl.nav.discard')}
            </button>
            <button ref={keepEditingBtnRef} type="button" className="ws-btn" onClick={handleKeepEditing}>
              {t('dtl.nav.keepEditing')}
            </button>
            {snapshot.canSaveDirty && (
              <button type="button" className="ws-btn ws-btn-primary" onClick={handleSaveAndLeave}>
                {t('dtl.nav.saveLeave')}
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DetailNavigationContext.Provider>
  );
}

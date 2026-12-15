'use client';

import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { startTransition, useCallback, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import type { ItemDetailDynamicPayload, ItemDetailSharedContext } from '@/actions/item-detail';
import type { ItemDetailPayload } from '@/actions/project';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { MessageKey } from '@/shared/i18n';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { WorkItem } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';
import { DRAWER_QUERY_OPTIONS, drawerQueryParsers } from '@/ui/workspace/query-parsers';
import { useDetailNavigation } from './detail-navigation';
import {
  advanceSsrSnapshotState,
  createSsrSnapshotState,
  dismissSsrSnapshot,
  fetchOrReuseItemDetail,
  getCachedItemDetail,
  invalidateItemDetailCache,
  refreshItemDetail,
  registerDetailPrefetchLoader,
  setCachedItemDetail,
} from './detail-prefetch';
import { ItemDetailEditor, type ArchiveItemAction, type SaveItemAction } from './item-detail-editor';
import {
  collectNeighborIds,
  DetailPanelErrorBody,
  DetailPanelLoadingBody,
  DetailPanelSurface,
  INLINE_PANEL_SELECTOR,
  OVERLAY_ESCAPE_SELECTOR,
  queryDetailTrigger,
  resolveDrawerErrorMessage,
  restoreInlineFocus,
  type ItemDetailPlacement,
} from './item-detail-panel-surface';

export type { ItemDetailPlacement } from './item-detail-panel-surface';

/**
 * Returns a callback that opens ItemDetailDrawer via shallow URL update,
 * avoiding a full Next.js App Router SSR round-trip.
 */
export function useOpenItemDrawer() {
  const [drawerQuery, setDrawerQuery] = useQueryStates(drawerQueryParsers, DRAWER_QUERY_OPTIONS);
  const { requestLeave } = useDetailNavigation();
  const activeItemId = drawerQuery.item?.trim() || null;
  const activeDrawerProject = drawerQuery.drawerProject?.trim() || null;
  const openItem = useCallback(
    (itemId: Id, drawerProject: Id | null = null) => {
      if (itemId === activeItemId && (drawerProject ?? null) === activeDrawerProject) return;
      requestLeave(() => {
        void setDrawerQuery({ item: itemId, drawerProject }, DRAWER_QUERY_OPTIONS);
      });
    },
    [activeDrawerProject, activeItemId, requestLeave, setDrawerQuery],
  );
  const handleLinkClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, itemId: Id, drawerProject: Id | null = null) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      openItem(itemId, drawerProject);
    },
    [openItem],
  );
  return { activeItemId, openItem, handleLinkClick };
}

type Props = {
  projectId: Id | null;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  placement?: ItemDetailPlacement;
  className?: string;
  sharedContext?: ItemDetailSharedContext;
  itemTemplates?: ProjectItemTemplatesMap;
  loadDetailAction: (itemId: Id) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
  loadDynamicDetailAction?: (
    itemId: Id,
  ) => Promise<{ ok: true; data: ItemDetailDynamicPayload } | { ok: false; code: ErrorCode }>;
  saveAction: SaveItemAction;
  archiveAction: ArchiveItemAction;
};

/**
 * Work item detail drawer synchronized with the `?item=` URL param.
 * Supports modal slide-over (`overlay`, default) and non-modal side-by-side (`inline`) placement.
 */
export function ItemDetailDrawer({
  projectId,
  initialItemId,
  initialDetail,
  placement = 'overlay',
  className,
  sharedContext,
  itemTemplates,
  loadDetailAction,
  loadDynamicDetailAction,
  saveAction,
  archiveAction,
}: Props) {
  const router = useRouter();
  const [drawerQuery, setDrawerQuery] = useQueryStates(drawerQueryParsers, DRAWER_QUERY_OPTIONS);
  const { requestLeave } = useDetailNavigation();

  const activeProjectId = projectId?.trim() || null;
  const urlItemId = activeProjectId ? drawerQuery.item?.trim() || null : null;

  const prevInlineItemIdRef = useRef<Id | null>(null);
  const inlineTriggerRef = useRef<HTMLElement | null>(null);
  const inlineNeighborsRef = useRef<Id[]>([]);

  useEffect(() => {
    if (placement !== 'inline') return;
    const prevId = prevInlineItemIdRef.current;
    if (urlItemId && urlItemId !== prevId) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && !active.closest(INLINE_PANEL_SELECTOR)) {
        inlineTriggerRef.current = active;
      } else {
        inlineTriggerRef.current = queryDetailTrigger(urlItemId);
      }
      inlineNeighborsRef.current = collectNeighborIds(urlItemId);
    } else if (!urlItemId && prevId) {
      const trigger = inlineTriggerRef.current;
      const neighbors = inlineNeighborsRef.current;
      inlineTriggerRef.current = null;
      inlineNeighborsRef.current = [];
      restoreInlineFocus(prevId, trigger, neighbors);
    }
    prevInlineItemIdRef.current = urlItemId;
  }, [placement, urlItemId]);

  const resolveDetailLoader = useCallback(
    (id: Id) =>
      sharedContext && loadDynamicDetailAction
        ? loadDynamicDetailAction(id).then((res) =>
            res.ok ? { ok: true as const, data: { ...res.data, ...sharedContext } } : res,
          )
        : loadDetailAction(id),
    [sharedContext, loadDynamicDetailAction, loadDetailAction],
  );

  useEffect(() => {
    if (!activeProjectId) return;
    return registerDetailPrefetchLoader(activeProjectId, resolveDetailLoader);
  }, [activeProjectId, resolveDetailLoader]);

  const mutatedRef = useRef(false);

  const markMutated = useCallback(() => {
    mutatedRef.current = true;
  }, []);

  const activeDrawerKey = activeProjectId && urlItemId ? `${activeProjectId}:${urlItemId}` : null;
  const initialTargetItemId = initialDetail?.item.id ?? initialItemId;
  const initialTargetKey = activeProjectId && initialTargetItemId ? `${activeProjectId}:${initialTargetItemId}` : null;

  // Retire SSR initialDetail as soon as the user closes the drawer OR switches directly to
  // another item (same-project or cross-project), so returning later always respects cache TTL & invalidation.
  const [ssrState, setSsrState] = useState(() =>
    createSsrSnapshotState(activeDrawerKey, initialTargetKey, initialDetail),
  );
  const nextSsrState = advanceSsrSnapshotState(ssrState, activeDrawerKey, initialTargetKey, initialDetail);
  if (nextSsrState !== ssrState) {
    setSsrState(nextSsrState);
  }
  const effectiveInitialDetail = nextSsrState.lastDetail;
  const effectiveInitialItemId =
    nextSsrState.lastDetail !== null || nextSsrState.lastNullKey !== null ? initialItemId : null;

  const seededInitialRef = useRef<ItemDetailPayload | null>(null);

  useEffect(() => {
    if (activeProjectId && effectiveInitialDetail && seededInitialRef.current !== effectiveInitialDetail) {
      seededInitialRef.current = effectiveInitialDetail;
      setCachedItemDetail(activeProjectId, effectiveInitialDetail.item.id, effectiveInitialDetail);
    }
  }, [activeProjectId, effectiveInitialDetail]);

  const wrappedSaveAction = useCallback<SaveItemAction>(
    async (id, version, raw) => {
      const res = await saveAction(id, version, raw);
      // Both success and failure (e.g. optimistic lock conflict) mean server state may have changed;
      // invalidate cache and mark mutated so closing the drawer syncs the underlying workspace view.
      mutatedRef.current = true;
      if (activeProjectId) invalidateItemDetailCache(activeProjectId);
      return res;
    },
    [activeProjectId, saveAction],
  );

  const wrappedArchiveAction = useCallback<ArchiveItemAction>(
    async (id, version, restore, statusId) => {
      const res = await archiveAction(id, version, restore, statusId);
      mutatedRef.current = true;
      if (activeProjectId) invalidateItemDetailCache(activeProjectId);
      return res;
    },
    [activeProjectId, archiveAction],
  );

  const performCloseDrawer = useCallback(() => {
    const didMutate = mutatedRef.current;
    mutatedRef.current = false;
    setSsrState(dismissSsrSnapshot);
    void setDrawerQuery({ item: null, drawerProject: null }, DRAWER_QUERY_OPTIONS);
    if (didMutate) {
      if (activeProjectId) invalidateItemDetailCache(activeProjectId);
      startTransition(() => {
        router.refresh();
      });
    }
  }, [activeProjectId, router, setDrawerQuery]);

  const closeDrawer = useCallback(() => {
    requestLeave(performCloseDrawer);
  }, [performCloseDrawer, requestLeave]);

  useEffect(() => {
    if (placement !== 'inline' || !urlItemId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const hasActiveOverlay = Array.from(document.querySelectorAll(OVERLAY_ESCAPE_SELECTOR)).some(
        (el) => !el.hasAttribute('data-closed'),
      );
      if (hasActiveOverlay) return;
      event.preventDefault();
      closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placement, urlItemId, closeDrawer]);

  if (!activeProjectId || !urlItemId) {
    return null;
  }

  return (
    <ItemDetailDrawerPanel
      key={activeProjectId}
      projectId={activeProjectId}
      itemId={urlItemId}
      initialItemId={effectiveInitialItemId}
      initialDetail={effectiveInitialDetail}
      placement={placement}
      className={className}
      sharedContext={sharedContext}
      itemTemplates={itemTemplates}
      loadDetailAction={loadDetailAction}
      loadDynamicDetailAction={loadDynamicDetailAction}
      resolveDetailLoader={resolveDetailLoader}
      saveAction={wrappedSaveAction}
      archiveAction={wrappedArchiveAction}
      onMutated={markMutated}
      onClose={closeDrawer}
    />
  );
}

type PanelProps = Omit<Props, 'projectId'> & {
  projectId: Id;
  placement: ItemDetailPlacement;
  itemId: Id;
  resolveDetailLoader: (id: Id) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
  onMutated: () => void;
  onClose: () => void;
};

function ItemDetailDrawerPanel({
  projectId,
  itemId,
  initialItemId,
  initialDetail,
  placement,
  className,
  itemTemplates,
  resolveDetailLoader,
  saveAction,
  archiveAction,
  onMutated,
  onClose,
}: PanelProps) {
  const { t } = useLocale();
  const typeLabels = getTypeLabelsT(t);
  const headingId = useId();
  const refreshSeqRef = useRef(0);
  const activeItemIdRef = useRef(itemId);
  const isMountedRef = useRef(true);
  const [retrySeq, setRetrySeq] = useState(0);
  const [editorSession, setEditorSession] = useState(0);
  const [prevItemId, setPrevItemId] = useState(itemId);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeItemIdRef.current = itemId;
    refreshSeqRef.current += 1;
  }, [itemId]);
  const [fetched, setFetched] = useState<{
    itemId: Id;
    detail: ItemDetailPayload | null;
    error: MessageKey | null;
  } | null>(() => {
    if (itemId === initialItemId || initialDetail?.item.id === itemId) return null;
    const cached = getCachedItemDetail(projectId, itemId);
    return cached ? { itemId, detail: cached, error: null } : null;
  });
  const [lastDetail, setLastDetail] = useState<ItemDetailPayload | null>(null);
  const [headerOverride, setHeaderOverride] = useState<WorkItem | null>(null);

  if (prevItemId !== itemId) {
    setPrevItemId(itemId);
    setEditorSession((n) => n + 1);
    setRetrySeq(0);
    setHeaderOverride(null);
    const cached =
      itemId === initialItemId || initialDetail?.item.id === itemId ? null : getCachedItemDetail(projectId, itemId);
    setFetched(cached ? { itemId, detail: cached, error: null } : null);
  }

  const ssrResolved = itemId === initialItemId && retrySeq === 0;
  const currentDetail =
    (fetched?.itemId === itemId ? fetched.detail : null) ?? (initialDetail?.item.id === itemId ? initialDetail : null);

  if (currentDetail && lastDetail !== currentDetail) {
    setLastDetail(currentDetail);
  }

  const needsClientFetch = !ssrResolved && initialDetail?.item.id !== itemId && fetched?.itemId !== itemId;
  const loadError = fetched && fetched.itemId === itemId && !fetched.detail ? fetched.error : null;
  const isSwitching = needsClientFetch && !currentDetail && lastDetail !== null;
  const detail = currentDetail ?? (needsClientFetch ? lastDetail : null);

  useEffect(() => {
    if (!needsClientFetch) return;
    let cancelled = false;
    const seq = ++refreshSeqRef.current;
    fetchOrReuseItemDetail(projectId, itemId, resolveDetailLoader)
      .then((res) => {
        if (cancelled || seq !== refreshSeqRef.current) return;
        if (res.ok) {
          setFetched({ itemId, detail: res.data, error: null });
          return;
        }
        if (res.code === 'not_found' || res.code === 'invalid') {
          setLastDetail(null);
          setFetched({ itemId, detail: null, error: null });
          onClose();
          return;
        }
        setLastDetail(null);
        setFetched({ itemId, detail: null, error: resolveDrawerErrorMessage(res.code) });
      })
      .catch(() => {
        if (cancelled || seq !== refreshSeqRef.current) return;
        setLastDetail(null);
        setFetched({ itemId, detail: null, error: 'dtl.drawer.networkFailed' });
      });
    return () => {
      cancelled = true;
    };
  }, [needsClientFetch, projectId, itemId, resolveDetailLoader, retrySeq, onClose]);

  const refreshDetail = useCallback(() => {
    onMutated();
    if (!isMountedRef.current || activeItemIdRef.current !== itemId || isSwitching) {
      invalidateItemDetailCache(projectId, detail?.item.id);
      return;
    }
    const seq = ++refreshSeqRef.current;
    void refreshItemDetail(projectId, itemId, resolveDetailLoader, { invalidateProject: true })
      .then(({ res, stale }) => {
        const outdated =
          !isMountedRef.current || stale || seq !== refreshSeqRef.current || activeItemIdRef.current !== itemId;
        if (outdated || !res.ok) return;
        setFetched({ itemId, detail: res.data, error: null });
        setHeaderOverride(res.data.item);
      })
      .catch(() => {});
  }, [projectId, itemId, resolveDetailLoader, onMutated, isSwitching, detail?.item.id]);

  const handleRetry = useCallback(() => {
    invalidateItemDetailCache(projectId);
    setFetched(null);
    setLastDetail(null);
    setRetrySeq((n) => n + 1);
  }, [projectId]);

  if (!detail && !needsClientFetch) {
    if (!loadError) return null;
    return (
      <DetailPanelSurface
        placement={placement}
        headingId={headingId}
        className={className}
        onClose={onClose}
        headerLeft={
          <span id={headingId} className="item-subbar-key">
            {t('dtl.drawer.loadFailedTitle')}
          </span>
        }
      >
        <DetailPanelErrorBody
          message={t(loadError ?? resolveDrawerErrorMessage())}
          onRetry={handleRetry}
          onClose={onClose}
        />
      </DetailPanelSurface>
    );
  }

  if (!detail) {
    return (
      <DetailPanelSurface
        placement={placement}
        headingId={headingId}
        busy
        className={className}
        onClose={onClose}
        headerLeft={
          <>
            <span id={headingId} className="sr-only">
              {t('dtl.drawer.loading')}
            </span>
            <span className="inline-block h-5 w-20 animate-pulse rounded bg-muted" aria-hidden="true" />
            <span className="inline-block h-5 w-12 animate-pulse rounded bg-muted" aria-hidden="true" />
          </>
        }
      >
        <DetailPanelLoadingBody />
      </DetailPanelSurface>
    );
  }

  const displayItem =
    headerOverride && headerOverride.id === detail.item.id && headerOverride.version >= detail.item.version
      ? headerOverride
      : detail.item;

  return (
    <DetailPanelSurface
      placement={placement}
      headingId={headingId}
      busy={isSwitching}
      className={className}
      onClose={onClose}
      headerLeft={
        <>
          <span id={headingId} className="item-subbar-key">
            {detail.project.code}-{displayItem.number}
          </span>
          <span className="item-drawer-type-chip" data-item-type={displayItem.type}>
            {typeLabels[displayItem.type]}
          </span>
        </>
      }
      headerActions={
        <Link href={`/projects/${projectId}/items/${itemId}`} className="item-drawer-open-link">
          {t('dtl.drawer.openPage')}
          <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
        </Link>
      }
    >
      <div className="item-drawer-body" inert={isSwitching || undefined}>
        <ItemDetailEditor
          key={`${projectId}:${detail.item.id}:${editorSession}`}
          mode="drawer"
          initialDetail={detail}
          itemTemplates={itemTemplates}
          saveAction={saveAction}
          archiveAction={archiveAction}
          onItemChange={setHeaderOverride}
          onDetailMutated={refreshDetail}
        />
      </div>
    </DetailPanelSurface>
  );
}

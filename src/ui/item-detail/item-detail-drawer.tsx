'use client';

import { ExternalLink, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { startTransition, useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { ItemDetailDynamicPayload, ItemDetailSharedContext } from '@/actions/item-detail';
import type { ItemDetailPayload } from '@/actions/project';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { WorkItem } from '@/shared/work-item-types';
import { typeLabels } from '@/ui/table/config';
import { DRAWER_QUERY_OPTIONS, drawerQueryParsers } from '@/ui/workspace/query-parsers';
import {
  fetchOrReuseItemDetail,
  getCachedItemDetail,
  invalidateItemDetailCache,
  registerDetailPrefetchLoader,
} from './detail-prefetch';
import { ItemDetailEditor, type ArchiveItemAction, type SaveItemAction } from './item-detail-editor';

/**
 * Returns a callback that opens the slide-over ItemDetailDrawer via shallow URL update,
 * avoiding a full Next.js App Router SSR round-trip.
 */
export function useOpenItemDrawer() {
  const [, setDrawerQuery] = useQueryStates(drawerQueryParsers, DRAWER_QUERY_OPTIONS);
  const openItem = useCallback(
    (itemId: Id, drawerProject: Id | null = null) => {
      void setDrawerQuery({ item: itemId, drawerProject }, DRAWER_QUERY_OPTIONS);
    },
    [setDrawerQuery],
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
  return { openItem, handleLinkClick };
}

type Props = {
  projectId: Id;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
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
 * Right-anchored slide-over work item detail drawer synchronized with the `?item=` URL param.
 */
export function ItemDetailDrawer({
  projectId,
  initialItemId,
  initialDetail,
  sharedContext,
  itemTemplates,
  loadDetailAction,
  loadDynamicDetailAction,
  saveAction,
  archiveAction,
}: Props) {
  const router = useRouter();
  const [drawerQuery, setDrawerQuery] = useQueryStates(drawerQueryParsers, DRAWER_QUERY_OPTIONS);

  const urlItemId = drawerQuery.item?.trim() || null;

  const resolveDetailLoader = useCallback(
    (id: Id) =>
      sharedContext && loadDynamicDetailAction
        ? loadDynamicDetailAction(id).then((res) =>
            res.ok ? { ok: true as const, data: { ...res.data, ...sharedContext } } : res,
          )
        : loadDetailAction(id),
    [sharedContext, loadDynamicDetailAction, loadDetailAction],
  );

  useEffect(() => registerDetailPrefetchLoader(projectId, resolveDetailLoader), [projectId, resolveDetailLoader]);

  const wrappedSaveAction = useCallback<SaveItemAction>(
    async (id, version, raw) => {
      const res = await saveAction(id, version, raw);
      if (res.ok) invalidateItemDetailCache(projectId);
      return res;
    },
    [projectId, saveAction],
  );

  const wrappedArchiveAction = useCallback<ArchiveItemAction>(
    async (id, version, restore, statusId) => {
      const res = await archiveAction(id, version, restore, statusId);
      if (res.ok) invalidateItemDetailCache(projectId);
      return res;
    },
    [projectId, archiveAction],
  );

  // Once the user closes an SSR-hydrated drawer, ignore that SSR initialDetail on subsequent
  // re-opens so fresh server data is always fetched.
  const [dismissedInitialDetail, setDismissedInitialDetail] = useState<ItemDetailPayload | null>(null);
  const isInitialDismissed = dismissedInitialDetail !== null && dismissedInitialDetail === initialDetail;
  const effectiveInitialItemId = isInitialDismissed ? null : initialItemId;
  const effectiveInitialDetail = isInitialDismissed ? null : initialDetail;

  const closeDrawer = useCallback(() => {
    setDismissedInitialDetail(initialDetail);
    invalidateItemDetailCache(projectId);
    void setDrawerQuery({ item: null, drawerProject: null }, DRAWER_QUERY_OPTIONS);
    startTransition(() => {
      router.refresh();
    });
  }, [initialDetail, projectId, router, setDrawerQuery]);

  if (!urlItemId) {
    return null;
  }

  return (
    <ItemDetailDrawerPanel
      key={`${projectId}:${urlItemId}`}
      projectId={projectId}
      itemId={urlItemId}
      initialItemId={effectiveInitialItemId}
      initialDetail={effectiveInitialDetail}
      sharedContext={sharedContext}
      itemTemplates={itemTemplates}
      loadDetailAction={loadDetailAction}
      loadDynamicDetailAction={loadDynamicDetailAction}
      resolveDetailLoader={resolveDetailLoader}
      saveAction={wrappedSaveAction}
      archiveAction={wrappedArchiveAction}
      onClose={closeDrawer}
    />
  );
}

type PanelProps = Props & {
  itemId: Id;
  resolveDetailLoader: (id: Id) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
  onClose: () => void;
};

const DRAWER_CONTENT_CLASS =
  'item-drawer-panel w-[min(1020px,92vw)] sm:max-w-none overflow-hidden rounded-l-xl bg-background max-[900px]:w-screen max-[900px]:overflow-y-auto max-[900px]:rounded-none max-[900px]:border-l-0';

function resolveDrawerErrorMessage(code?: ErrorCode): string {
  if (code === 'not_found') return '工作项不存在或已被删除。';
  if (code === 'forbidden') return '您没有权限查看此工作项。';
  return '加载工作项详情失败，请稍后重试。';
}

function ItemDetailDrawerPanel({
  projectId,
  itemId,
  initialItemId,
  initialDetail,
  itemTemplates,
  resolveDetailLoader,
  saveAction,
  archiveAction,
  onClose,
}: PanelProps) {
  const headingId = useId();
  const refreshSeqRef = useRef(0);
  const [retrySeq, setRetrySeq] = useState(0);
  const [fetched, setFetched] = useState<{
    itemId: Id;
    detail: ItemDetailPayload | null;
    error: string | null;
  } | null>(() => {
    if (itemId === initialItemId || initialDetail?.item.id === itemId) return null;
    const cached = getCachedItemDetail(projectId, itemId);
    return cached ? { itemId, detail: cached, error: null } : null;
  });
  const [headerOverride, setHeaderOverride] = useState<WorkItem | null>(null);

  const ssrResolved = itemId === initialItemId && retrySeq === 0;
  const detail = useMemo(() => {
    if (fetched && fetched.itemId === itemId && fetched.detail) return fetched.detail;
    if (initialDetail && initialDetail.item.id === itemId) return initialDetail;
    return null;
  }, [itemId, initialDetail, fetched]);

  const needsClientFetch = !ssrResolved && initialDetail?.item.id !== itemId && fetched?.itemId !== itemId;
  const loadError = fetched && fetched.itemId === itemId && !fetched.detail ? fetched.error : null;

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
          setFetched({ itemId, detail: null, error: null });
          onClose();
          return;
        }
        setFetched({ itemId, detail: null, error: resolveDrawerErrorMessage(res.code) });
      })
      .catch(() => {
        if (cancelled || seq !== refreshSeqRef.current) return;
        setFetched({ itemId, detail: null, error: '加载工作项详情失败，请检查网络后重试。' });
      });
    return () => {
      cancelled = true;
    };
  }, [needsClientFetch, projectId, itemId, resolveDetailLoader, retrySeq, onClose]);

  const refreshDetail = useCallback(() => {
    const seq = ++refreshSeqRef.current;
    invalidateItemDetailCache(projectId);
    void resolveDetailLoader(itemId)
      .then((res) => {
        if (seq !== refreshSeqRef.current || !res.ok) return;
        setFetched({ itemId, detail: res.data, error: null });
        setHeaderOverride(res.data.item);
      })
      .catch(() => {});
  }, [projectId, itemId, resolveDetailLoader]);

  const handleRetry = useCallback(() => {
    invalidateItemDetailCache(projectId);
    setFetched(null);
    setRetrySeq((n) => n + 1);
  }, [projectId]);

  if (!detail && !needsClientFetch) {
    if (!loadError) return null;
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <SheetContent
          render={<section />}
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          className={DRAWER_CONTENT_CLASS}
        >
          <header className="item-drawer-header">
            <div className="item-drawer-header-left">
              <span id={headingId} className="item-subbar-key">
                加载失败
              </span>
            </div>
            <div className="item-drawer-header-right">
              <button type="button" className="ws-btn item-drawer-close" aria-label="关闭" onClick={onClose}>
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="item-drawer-body items-center justify-center p-6">
            <div className="flex max-w-sm flex-col items-center gap-3 text-center">
              <p role="alert" className="ws-alert m-0 w-full">
                {loadError ?? resolveDrawerErrorMessage()}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" className="ws-btn ws-btn-primary" onClick={handleRetry}>
                  重试
                </button>
                <button type="button" className="ws-btn" onClick={onClose}>
                  关闭
                </button>
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  if (!detail) {
    return (
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <SheetContent
          render={<section />}
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          aria-busy="true"
          className={DRAWER_CONTENT_CLASS}
        >
          <header className="item-drawer-header">
            <div className="item-drawer-header-left">
              <span id={headingId} className="sr-only">
                正在加载工作项详情
              </span>
              <span className="inline-block h-5 w-20 animate-pulse rounded bg-muted" aria-hidden="true" />
              <span className="inline-block h-5 w-12 animate-pulse rounded bg-muted" aria-hidden="true" />
            </div>
            <div className="item-drawer-header-right">
              <button type="button" className="ws-btn item-drawer-close" aria-label="关闭" onClick={onClose}>
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </header>
          <div className="item-drawer-body">
            <div className="flex flex-col gap-4 p-6" aria-hidden="true">
              <div className="h-7 w-3/4 animate-pulse rounded bg-muted" />
              <div className="grid grid-cols-2 gap-3">
                <div className="h-9 animate-pulse rounded bg-muted" />
                <div className="h-9 animate-pulse rounded bg-muted" />
                <div className="h-9 animate-pulse rounded bg-muted" />
                <div className="h-9 animate-pulse rounded bg-muted" />
              </div>
              <div className="h-32 animate-pulse rounded bg-muted" />
              <div className="h-24 animate-pulse rounded bg-muted" />
            </div>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  const displayItem =
    headerOverride && headerOverride.id === detail.item.id && headerOverride.version >= detail.item.version
      ? headerOverride
      : detail.item;

  return (
    <Sheet
      open={Boolean(detail)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        render={<section />}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className={DRAWER_CONTENT_CLASS}
      >
        <header className="item-drawer-header">
          <div className="item-drawer-header-left">
            <span id={headingId} className="item-subbar-key">
              {detail.project.code}-{displayItem.number}
            </span>
            <span className="item-drawer-type-chip" data-item-type={displayItem.type}>
              {typeLabels[displayItem.type]}
            </span>
          </div>
          <div className="item-drawer-header-right">
            <Link href={`/projects/${projectId}/items/${displayItem.id}`} className="item-drawer-open-link">
              独立页打开
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" />
            </Link>
            <button type="button" className="ws-btn item-drawer-close" aria-label="关闭" onClick={onClose}>
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="item-drawer-body">
          <ItemDetailEditor
            key={detail.item.id}
            mode="drawer"
            initialDetail={detail}
            itemTemplates={itemTemplates}
            saveAction={saveAction}
            archiveAction={archiveAction}
            onItemChange={setHeaderOverride}
            onDetailMutated={refreshDetail}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

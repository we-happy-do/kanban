'use client';

import { ExternalLink, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { ItemDetailPayload } from '@/app/projects/[projectId]/actions';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import type { ErrorCode, Id } from '@/server/contracts';
import type { WorkItem } from '@/server/work-items/types';
import { typeLabels } from '@/ui/table/config';
import { ItemDetailEditor, type ArchiveItemAction, type SaveItemAction } from './item-detail-editor';

type Props = {
  projectId: Id;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  loadDetailAction: (itemId: Id) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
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
  loadDetailAction,
  saveAction,
  archiveAction,
}: Props) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const urlItemId = searchParams.get('item')?.trim() || null;

  const closeUrl = useMemo(() => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('item');
    next.delete('drawerProject');
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, searchParams]);

  const closeDrawer = useCallback(() => {
    router.push(closeUrl, { scroll: false });
  }, [closeUrl, router]);

  if (!urlItemId) {
    return null;
  }

  return (
    <ItemDetailDrawerPanel
      key={`${projectId}:${urlItemId}`}
      projectId={projectId}
      itemId={urlItemId}
      initialItemId={initialItemId}
      initialDetail={initialDetail}
      loadDetailAction={loadDetailAction}
      saveAction={saveAction}
      archiveAction={archiveAction}
      onClose={closeDrawer}
    />
  );
}

type PanelProps = Props & {
  itemId: Id;
  onClose: () => void;
};

function ItemDetailDrawerPanel({
  projectId,
  itemId,
  initialItemId,
  initialDetail,
  loadDetailAction,
  saveAction,
  archiveAction,
  onClose,
}: PanelProps) {
  const headingId = useId();
  const [fetched, setFetched] = useState<{
    itemId: Id;
    detail: ItemDetailPayload | null;
  } | null>(null);
  const [headerOverride, setHeaderOverride] = useState<WorkItem | null>(null);

  const ssrResolved = itemId === initialItemId;
  const detail = useMemo(() => {
    if (initialDetail && initialDetail.item.id === itemId) return initialDetail;
    if (ssrResolved) return null;
    if (fetched && fetched.itemId === itemId) return fetched.detail;
    return null;
  }, [itemId, initialDetail, ssrResolved, fetched]);

  const needsClientFetch = !ssrResolved && initialDetail?.item.id !== itemId && fetched?.itemId !== itemId;

  useEffect(() => {
    if (!needsClientFetch) return;
    let cancelled = false;
    loadDetailAction(itemId)
      .then((res) => {
        if (cancelled) return;
        setFetched({ itemId, detail: res.ok ? res.data : null });
      })
      .catch(() => {
        if (cancelled) return;
        setFetched({ itemId, detail: null });
      });
    return () => {
      cancelled = true;
    };
  }, [needsClientFetch, itemId, loadDetailAction]);

  if (!detail) {
    return null;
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
        className="item-drawer-panel z-[60] overflow-y-auto overflow-x-hidden bg-background max-md:w-screen max-md:border-l-0"
        backdropClassName="z-[60]"
      >
        <header className="item-drawer-header">
          <div className="item-drawer-header-left">
            <span id={headingId} className="item-subbar-key">
              {detail.project.code}-{displayItem.number}
            </span>
            <span className="item-drawer-type-chip" data-item-type={displayItem.type}>
              {typeLabels[displayItem.type]}
            </span>
            <span className="app-chip">v{displayItem.version}</span>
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
            saveAction={saveAction}
            archiveAction={archiveAction}
            onItemChange={setHeaderOverride}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

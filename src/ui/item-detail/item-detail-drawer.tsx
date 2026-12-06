'use client';

import { ExternalLink, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ItemDetailPayload } from '@/app/projects/[projectId]/actions';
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
  const panelRef = useRef<HTMLElement>(null);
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

  const openItemId = detail?.item.id ?? null;

  useEffect(() => {
    if (!openItemId) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    panelRef.current?.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openItemId, onClose]);

  if (!detail) {
    return null;
  }

  const displayItem =
    headerOverride && headerOverride.id === detail.item.id && headerOverride.version >= detail.item.version
      ? headerOverride
      : detail.item;

  return (
    <div className="item-drawer-layer">
      <div className="item-drawer-scrim" aria-hidden="true" onClick={onClose} />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="item-drawer-panel"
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
      </section>
    </div>
  );
}

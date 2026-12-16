'use client';

import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { MessageKey } from '@/shared/i18n';
import { useLocale } from '@/ui/i18n/locale-context';

export type ItemDetailPlacement = 'inline' | 'overlay';

export const INLINE_PANEL_SELECTOR = 'section.item-drawer-panel-inline';
export const OVERLAY_ESCAPE_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

export function hasActiveOverlay(): boolean {
  return Array.from(document.querySelectorAll(OVERLAY_ESCAPE_SELECTOR)).some(
    (el) => !el.closest('[data-closed], [hidden]'),
  );
}

const DRAWER_CONTENT_CLASS =
  'item-drawer-panel w-[min(1020px,92vw)] sm:max-w-none overflow-hidden rounded-l-xl bg-background max-[900px]:w-screen max-[900px]:overflow-y-auto max-[900px]:rounded-none max-[900px]:border-l-0';

export function collectNeighborIds(itemId: Id): Id[] {
  const triggers = Array.from(document.querySelectorAll<HTMLElement>('[data-detail-trigger]'));
  const ids = triggers.map((el) => el.dataset.detailTrigger).filter((id): id is Id => Boolean(id));
  const index = ids.indexOf(itemId);
  if (index === -1) return [];
  const neighbors: Id[] = [];
  if (index + 1 < ids.length) neighbors.push(ids[index + 1]);
  if (index - 1 >= 0) neighbors.push(ids[index - 1]);
  return neighbors;
}

export function queryDetailTrigger(itemId: Id): HTMLElement | null {
  const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(itemId) : itemId;
  return document.querySelector<HTMLElement>(`[data-detail-trigger="${escaped}"]`);
}

export function restoreInlineFocus(closedItemId: Id, triggerEl: HTMLElement | null, neighborIds: readonly Id[]) {
  if (triggerEl && triggerEl.isConnected && triggerEl !== document.body && !triggerEl.closest(INLINE_PANEL_SELECTOR)) {
    triggerEl.focus({ preventScroll: true });
    return;
  }
  const sameRowTrigger = queryDetailTrigger(closedItemId);
  if (sameRowTrigger) {
    sameRowTrigger.focus({ preventScroll: true });
    return;
  }
  for (const neighborId of neighborIds) {
    const neighborTrigger = queryDetailTrigger(neighborId);
    if (neighborTrigger) {
      neighborTrigger.focus({ preventScroll: true });
      return;
    }
  }
  const fallback =
    document.querySelector<HTMLElement>('[data-detail-trigger]') ??
    document.querySelector<HTMLElement>('[data-detail-fallback-focus]');
  fallback?.focus({ preventScroll: true });
}

/** Shared frame for loading, error, and editor states across overlay Sheet and inline region placements. */
export function DetailPanelSurface({
  placement,
  headingId,
  headerLeft,
  headerActions,
  busy = false,
  className,
  onClose,
  children,
}: {
  placement: ItemDetailPlacement;
  headingId: string;
  headerLeft: ReactNode;
  headerActions?: ReactNode;
  busy?: boolean;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const content = (
    <>
      <header
        className={cn(
          'item-drawer-header',
          placement === 'inline' && 'min-h-0 px-3 py-1 [&_.item-drawer-close]:size-8 [&_.item-drawer-open-link]:h-8',
        )}
      >
        <div className="item-drawer-header-left">{headerLeft}</div>
        <div className="item-drawer-header-right">
          {headerActions}
          <button type="button" className="ws-btn item-drawer-close" aria-label={t('dtl.close')} onClick={onClose}>
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </header>
      {children}
    </>
  );
  if (placement === 'inline') {
    return (
      <section
        role="region"
        aria-label={t('dtl.surface.region')}
        aria-busy={busy || undefined}
        data-detail-inline-panel="true"
        className={cn(
          'item-drawer-panel item-drawer-panel-inline h-full max-w-full rounded-none shadow-none',
          className,
        )}
      >
        {content}
      </section>
    );
  }
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        render={<section />}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-busy={busy || undefined}
        className={cn(DRAWER_CONTENT_CLASS, className)}
      >
        {content}
      </SheetContent>
    </Sheet>
  );
}

/** Loading skeleton body rendered inside DetailPanelSurface on cold panel open. */
export function DetailPanelLoadingBody() {
  return (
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
  );
}

export function resolveDrawerErrorMessage(code?: ErrorCode): MessageKey {
  if (code === 'not_found') return 'dtl.drawer.notFound';
  if (code === 'forbidden') return 'dtl.drawer.forbidden';
  return 'dtl.drawer.loadFailed';
}

/** Error state body rendered inside DetailPanelSurface when detail loading fails. */
export function DetailPanelErrorBody({
  message,
  onRetry,
  onClose,
}: {
  message: string;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="item-drawer-body items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <p role="alert" className="ws-alert m-0 w-full">
          {message}
        </p>
        <div className="flex items-center gap-2">
          <button type="button" className="ws-btn ws-btn-primary" onClick={onRetry}>
            {t('dtl.retry')}
          </button>
          <button type="button" className="ws-btn" onClick={onClose}>
            {t('dtl.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

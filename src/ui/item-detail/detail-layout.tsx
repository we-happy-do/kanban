'use client';

import type { ReactNode, FormEventHandler } from 'react';
import { cn } from '@/lib/utils';
import { useLocale } from '@/ui/i18n/locale-context';

type EditActions = {
  form: string;
  dirty: boolean;
  saving: boolean;
  pending: boolean;
  notice: string | null;
  onArchive: FormEventHandler<HTMLFormElement>;
};

export function DetailTitle({
  form,
  title,
  onChange,
  disabled,
  children,
}: {
  form: string;
  title: string;
  onChange: (title: string) => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <div className="item-title-row flex shrink-0 items-center gap-2 px-4 py-2">
      <div className="grid min-w-0 flex-1 [&>*]:col-start-1 [&>*]:row-start-1">
        <span
          aria-hidden="true"
          className="invisible -ml-1 min-h-9 border border-transparent px-1 py-1 text-[18px] leading-6 font-semibold whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {title + '\u200b'}
        </span>
        <textarea
          aria-label={t('dtl.ed.titleLabel')}
          rows={1}
          form={form}
          name="title"
          value={title}
          className="-ml-1 min-h-9 w-full min-w-0 resize-none overflow-hidden rounded-sm border border-transparent bg-transparent px-1 py-1 text-[18px] leading-6 font-semibold text-foreground [overflow-wrap:anywhere] transition-colors hover:border-border focus:border-primary focus:bg-card focus:outline-none"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
            }
          }}
          onChange={(event) => onChange(event.currentTarget.value.replace(/[\r\n]+/g, ' '))}
          required
          maxLength={240}
          disabled={disabled}
        />
      </div>
      {children}
    </div>
  );
}

export function DetailReadonlyBanner({
  projectArchived,
  stageLabel,
  assigneeLabel,
}: {
  projectArchived: boolean;
  stageLabel: string;
  assigneeLabel: string;
}) {
  const { t } = useLocale();
  return (
    <div className="app-status-banner app-status-banner-warn item-archived-banner" role="status">
      <div className="item-archived-banner-text">
        <strong>{projectArchived ? t('dtl.ed.projectArchivedBanner') : t('dtl.ed.itemArchivedBanner')}</strong>
        <span>
          · {stageLabel} · {assigneeLabel}
        </span>
      </div>
      <span className="ws-badge ws-badge-archived">{t('dtl.ed.readOnly')}</span>
    </div>
  );
}

export function DetailReadonlyTitle({
  headingText,
  archived,
  children,
}: {
  headingText: string;
  archived: boolean;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <div className="item-title-row flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-2">
      <h1 className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere] text-[16px] font-semibold text-foreground">
        {headingText}
      </h1>
      <div className="item-detail-badges">
        {children}
        {archived && <span className="ws-badge ws-badge-archived">{t('dtl.archived')}</span>}
      </div>
    </div>
  );
}

export function DetailLayout({
  inline,
  mode,
  heading,
  properties,
  children,
  edit,
  archive,
}: {
  inline: boolean;
  mode: 'page' | 'drawer';
  heading: ReactNode;
  properties: ReactNode;
  children: ReactNode;
  edit?: EditActions;
  archive: ReactNode;
}) {
  const { t } = useLocale();
  const archiveButton = edit && (
    <form onSubmit={edit.onArchive}>
      <button
        type="submit"
        className="ws-btn app-btn-danger h-7 shrink-0 px-2.5 text-[12px]"
        title={edit.dirty ? t('dtl.ed.archiveDirtyHint') : t('dtl.ed.archiveHint')}
        disabled={edit.pending || edit.dirty}
      >
        {t('dtl.ed.archive')}
      </button>
    </form>
  );
  const save = edit && <DetailSaveBar inline={inline} {...edit} archive={inline && archiveButton} />;
  if (inline)
    return (
      <>
        <div className="item-detail-scroll scrollbar-subtle flex min-h-0 flex-1 flex-col overflow-y-auto [&_.item-detail-tabbar]:px-3 [&_.item-detail-tabpanel]:flex-1 [&_.item-detail-tabpanel]:overflow-visible [&_.item-title-row]:px-3 [&_.item-title-row]:py-1 [&_.item-detail-tabpanel]:px-3 [&_.item-detail-tabpanel]:py-1.5 [&_.item-detail-tabpanel:has(>.item-desc-panel:not([hidden]))]:pb-0">
          {heading}
          <aside
            className={cn(
              'item-detail-props flex-none border-y border-border bg-[var(--ws-surface-subtle)] px-3 py-2',
              '[&_.app-field]:min-w-0 [&_.app-field]:gap-0.5 [&_.app-field]:[overflow-wrap:anywhere]',
              '[&_.app-field>[role=combobox]]:h-7 [&_.app-field>[role=combobox]]:min-w-0 [&_.app-field>[role=combobox]]:gap-1 [&_.app-field>[role=combobox]]:px-1.5',
              '[&_.app-field>:is(.item-readonly-value,.app-input,.item-cf-multi)]:min-h-7 [&_.app-field>:is(.item-readonly-value,.app-input,.item-cf-multi)]:px-1.5 [&_.app-field>:is(.item-readonly-value,.app-input,.item-cf-multi)]:py-0.5',
              '[&_.app-field>.app-input]:h-7 [&_.item-cf-section]:mt-1.5 [&_.item-cf-section]:grid [&_.item-cf-section]:grid-cols-3 [&_.item-cf-section]:gap-2 [&_.item-cf-section]:pt-1.5 [&_.item-cf-section>.app-field:has(.item-cf-check:nth-child(3))]:col-span-full [&_.item-cf-heading]:sr-only',
              '[&_.item-cf-section_.app-label]:text-[11px] [&_.item-cf-section_.app-label]:font-medium [&_.item-cf-section_.app-label]:text-muted-foreground',
            )}
          >
            {properties}
          </aside>
          {children}
        </div>
        {save ? (
          <div className="shrink-0 border-t border-border bg-card px-3 py-1.5 [&_.item-archive-warning]:mb-1 [&_.item-archive-warning]:py-1">
            {archive}
            {save}
          </div>
        ) : (
          archive
        )}
      </>
    );
  return (
    <div
      className={mode === 'drawer' ? 'item-detail-grid item-detail-grid-drawer' : 'item-detail-grid'}
      data-readonly={!save || undefined}
    >
      <div className="item-detail-main max-[900px]:-order-3">
        {heading}
        {children}
        {save}
      </div>
      <div className="item-detail-rail max-[900px]:contents">
        <aside className="item-detail-props max-[900px]:-order-2">{properties}</aside>
        {edit ? (
          <div className="item-detail-archive max-[900px]:-order-1">
            {archive}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">{t('dtl.ed.archiveHint')}</span>
              {archiveButton}
            </div>
          </div>
        ) : (
          archive
        )}
      </div>
    </div>
  );
}

function DetailSaveBar({
  inline,
  form,
  dirty,
  saving,
  pending,
  notice,
  archive,
}: EditActions & {
  inline: boolean;
  archive?: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <div
      className={
        inline
          ? 'flex items-center gap-3'
          : 'flex shrink-0 items-center gap-2 border-t border-border bg-card px-4 py-2.5'
      }
    >
      {archive}
      <span role="status" className={cn('item-detail-hint min-w-0 flex-1', inline ? 'text-center' : 'text-left')}>
        {saving ? t('dtl.ed.saving') : dirty ? t('dtl.ed.dirty') : (notice ?? t('dtl.ed.saveHint'))}
      </span>
      <button
        type="submit"
        form={form}
        className="ws-btn ws-btn-primary h-8 shrink-0 px-3.5 text-[13px]"
        disabled={pending || !dirty}
      >
        {t('dtl.ed.save')}
      </button>
    </div>
  );
}

export function DetailShell({
  canSave,
  onSave,
  children,
}: {
  canSave: boolean;
  onSave: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="item-detail-shell"
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key === 'Enter' &&
          !event.nativeEvent.isComposing &&
          event.target instanceof HTMLTextAreaElement &&
          (event.target.name === 'title' || event.target.name === 'description')
        ) {
          event.preventDefault();
          if (canSave) onSave();
        }
      }}
    >
      {children}
    </div>
  );
}

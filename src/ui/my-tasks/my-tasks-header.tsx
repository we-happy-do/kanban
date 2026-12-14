'use client';

import { Plus, X } from 'lucide-react';
import type { FormEvent } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { ProjectRef } from '@/server/projects/access';
import type { MessageKey } from '@/shared/i18n';
import type { MyTasksCategory, MyTasksSummary } from '@/server/work-items/my-tasks';
import { useLocale } from '@/ui/i18n/locale-context';
import type { MyTasksDisplayOrder } from './my-tasks-list';

export type MyTasksFilters = {
  projectId: string;
  category: MyTasksCategory;
  overdueOnly: boolean;
  dueOn: string;
  search: string;
  order: MyTasksDisplayOrder;
};

const categoryOptions: readonly { value: MyTasksCategory; labelKey: MessageKey }[] = [
  { value: 'open', labelKey: 'mt.cat.open' },
  { value: 'unstarted', labelKey: 'mt.cat.unstarted' },
  { value: 'started', labelKey: 'mt.cat.started' },
  { value: 'completed', labelKey: 'mt.cat.completed' },
];

const orderOptions: readonly { value: MyTasksDisplayOrder; labelKey: MessageKey }[] = [
  { value: 'agenda', labelKey: 'mt.order.agenda' },
  { value: 'project', labelKey: 'mt.order.project' },
  { value: 'dueDate', labelKey: 'mt.order.dueDate' },
];

/** Renders the /my-tasks hero summary banner alongside the three legacy KPI counters. */
export function MyTasksHero({
  summary,
  canCreate,
  isCreatePending = false,
  onOpenCreate,
}: {
  summary: MyTasksSummary;
  canCreate: boolean;
  isCreatePending?: boolean;
  onOpenCreate: () => void;
}) {
  const { t, locale } = useLocale();
  const openCount = summary.pendingCount + summary.inProgressCount;
  const todayDueCount = summary.dueByDay[0] ?? 0;

  return (
    <section
      aria-label={t('mt.hero.aria')}
      className="relative overflow-hidden rounded-[var(--ws-radius-lg)] border border-[var(--ws-blue-border)] bg-[var(--ws-blue-bg)] px-6 py-5"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-72 overflow-hidden">
        <div className="absolute -top-10 -right-8 h-36 w-36 rounded-full bg-[var(--ws-blue-border)]" />
        <div className="absolute top-6 right-28 h-14 w-14 rounded-full bg-[var(--ws-amber-border)]" />
        <div className="absolute -bottom-14 right-12 h-28 w-44 rounded-full bg-[var(--ws-indigo-border)]" />
      </div>
      <div className="relative z-10 flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="m-0 text-[22px] leading-tight font-semibold tracking-tight text-foreground">
              {t('mt.hero.title')}
            </h1>
            <p className="mt-1.5 mb-0 text-[13px] text-[var(--ws-text-secondary)]">
              {t('mt.hero.summaryPre')}{' '}
              <strong className="font-semibold tabular-nums text-foreground">{openCount}</strong>{' '}
              {t('mt.hero.summaryOpen')}{' '}
              <strong className="font-semibold tabular-nums text-primary">{todayDueCount}</strong>{' '}
              {t('mt.hero.summaryToday')}
              {locale === 'en' ? ' ' : ''}
              <strong
                className={`font-semibold tabular-nums ${summary.overdueCount > 0 ? 'text-destructive' : 'text-foreground'}`}
              >
                {summary.overdueCount}
              </strong>{' '}
              {t('mt.hero.summaryOverdue')}
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary shrink-0"
            disabled={!canCreate || isCreatePending}
            title={canCreate ? t('mt.hero.createTitle') : t('mt.hero.createDisabled')}
            onClick={onOpenCreate}
          >
            <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
            {t('mt.hero.create')}
          </button>
        </div>
        <div
          className="mt-kpi-grid mb-0 border-t border-[var(--ws-blue-border)] pt-3"
          aria-label={t('mt.hero.kpiAria')}
        >
          <div className="mt-kpi-card" data-tone="unstarted">
            <span className="mt-kpi-label">{t('mt.hero.pending')}</span>
            <span className="mt-kpi-value">{summary.pendingCount}</span>
          </div>
          <div className="mt-kpi-card" data-tone="started">
            <span className="mt-kpi-label">{t('mt.hero.inProgress')}</span>
            <span className="mt-kpi-value">{summary.inProgressCount}</span>
          </div>
          <div className="mt-kpi-card" data-tone={summary.dueSoonOrOverdueCount > 0 ? 'alert' : 'unstarted'}>
            <span className="mt-kpi-label">{t('mt.hero.overdueSoon')}</span>
            <span className="mt-kpi-value">{summary.dueSoonOrOverdueCount}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

type ToolbarProps = {
  projects: readonly ProjectRef[];
  filters: MyTasksFilters;
  searchDraft: string;
  isQueryPending: boolean;
  onSearchDraftChange: (value: string) => void;
  onSearchSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onNavigate: (patch: Partial<MyTasksFilters>) => void;
  onCategoryChange: (category: MyTasksCategory) => void;
  onToggleOverdue: () => void;
  onClearDay: () => void;
};

/** Renders the /my-tasks project, status, overdue, search, order, and active day filter bar. */
export function MyTasksToolbar({
  projects,
  filters,
  searchDraft,
  isQueryPending,
  onSearchDraftChange,
  onSearchSubmit,
  onNavigate,
  onCategoryChange,
  onToggleOverdue,
  onClearDay,
}: ToolbarProps) {
  const { t } = useLocale();
  const allProjectsLabel = t('mt.tb.allProjects', { count: projects.length });
  return (
    <>
      <div className="mt-toolbar border-t-0 pt-0">
        <Select
          value={filters.projectId || '__all__'}
          onValueChange={(next) => {
            if (next === null) return;
            onNavigate({ projectId: next === '__all__' ? '' : next });
          }}
        >
          <SelectTrigger
            aria-label={t('mt.tb.filterProject')}
            className="h-8 w-auto max-w-[16rem] min-w-[10.5rem] truncate"
          >
            <span className="truncate">
              {filters.projectId
                ? (() => {
                    const found = projects.find((p) => p.id === filters.projectId);
                    return found ? `${found.code} · ${found.name}` : allProjectsLabel;
                  })()
                : allProjectsLabel}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">{allProjectsLabel}</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.code} · {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="mt-segmented" role="group" aria-label={t('mt.tb.filterCategory')}>
          {categoryOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="mt-seg-btn"
              aria-pressed={filters.category === opt.value}
              onClick={() => onCategoryChange(opt.value)}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>

        <button type="button" className="mt-toggle-btn" aria-pressed={filters.overdueOnly} onClick={onToggleOverdue}>
          {t('mt.tb.overdueOnly')}
        </button>

        <form className="mt-search-form" onSubmit={onSearchSubmit}>
          <span className="relative inline-flex min-w-0 flex-1 items-center">
            <input
              type="search"
              name="q"
              className="mt-search-input pr-7"
              aria-label={t('mt.tb.searchAria')}
              placeholder={t('mt.tb.searchPlaceholder')}
              value={searchDraft}
              maxLength={240}
              disabled={isQueryPending}
              onChange={(event) => onSearchDraftChange(event.target.value)}
            />
            {searchDraft.length > 0 && (
              <button
                type="button"
                aria-label={t('mt.tb.clearSearch')}
                disabled={isQueryPending}
                onClick={() => onNavigate({ search: '' })}
                className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </span>
          <button type="submit" className="ws-btn" disabled={isQueryPending}>
            {t('mt.tb.search')}
          </button>
        </form>

        <div className="mt-segmented mt-toolbar-spacer" role="group" aria-label={t('mt.tb.orderAria')}>
          {orderOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="mt-seg-btn"
              aria-pressed={filters.order === opt.value}
              onClick={() => onNavigate({ order: opt.value })}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {filters.dueOn && (
        <div className="mb-3 flex items-center gap-2 text-xs">
          <span className="app-chip app-chip-primary tabular-nums">
            {t('mt.tb.dueOn', { date: filters.dueOn })}
            <button
              type="button"
              aria-label={t('mt.tb.clearDay')}
              onClick={onClearDay}
              className="inline-flex items-center justify-center rounded-full border-0 bg-transparent p-0.5 text-current hover:bg-card"
            >
              <X size={12} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        </div>
      )}
    </>
  );
}

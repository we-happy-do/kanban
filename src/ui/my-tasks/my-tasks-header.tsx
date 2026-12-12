'use client';

import { Plus, X } from 'lucide-react';
import type { FormEvent } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { ProjectRef } from '@/server/projects/access';
import type { MyTasksCategory, MyTasksSummary } from '@/server/work-items/my-tasks';
import type { MyTasksDisplayOrder } from './my-tasks-list';

export type MyTasksFilters = {
  projectId: string;
  category: MyTasksCategory;
  overdueOnly: boolean;
  dueOn: string;
  search: string;
  order: MyTasksDisplayOrder;
};

const categoryOptions: readonly { value: MyTasksCategory; label: string }[] = [
  { value: 'open', label: '全部未完成' },
  { value: 'unstarted', label: '未开始' },
  { value: 'started', label: '进行中' },
  { value: 'completed', label: '已完成' },
];

const orderOptions: readonly { value: MyTasksDisplayOrder; label: string }[] = [
  { value: 'agenda', label: '按日程' },
  { value: 'project', label: '按项目分组' },
  { value: 'dueDate', label: '按截止日期' },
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
  const openCount = summary.pendingCount + summary.inProgressCount;
  const todayDueCount = summary.dueByDay[0] ?? 0;

  return (
    <section
      aria-label="工作台欢迎概览"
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
            <h1 className="m-0 text-[22px] leading-tight font-semibold tracking-tight text-foreground">我的工作台</h1>
            <p className="mt-1.5 mb-0 text-[13px] text-[var(--ws-text-secondary)]">
              你有 <strong className="font-semibold tabular-nums text-foreground">{openCount}</strong> 项待办，其中{' '}
              <strong className="font-semibold tabular-nums text-primary">{todayDueCount}</strong> 项今天到期，
              <strong
                className={`font-semibold tabular-nums ${summary.overdueCount > 0 ? 'text-destructive' : 'text-foreground'}`}
              >
                {summary.overdueCount}
              </strong>{' '}
              项已逾期。
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary shrink-0"
            disabled={!canCreate || isCreatePending}
            title={canCreate ? '跨项目新建工作项' : '暂无可新建工作项的活跃项目'}
            onClick={onOpenCreate}
          >
            <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
            新建工作项
          </button>
        </div>
        <div className="mt-kpi-grid mb-0 border-t border-[var(--ws-blue-border)] pt-3" aria-label="工作项概览">
          <div className="mt-kpi-card" data-tone="unstarted">
            <span className="mt-kpi-label">待处理</span>
            <span className="mt-kpi-value">{summary.pendingCount}</span>
          </div>
          <div className="mt-kpi-card" data-tone="started">
            <span className="mt-kpi-label">进行中</span>
            <span className="mt-kpi-value">{summary.inProgressCount}</span>
          </div>
          <div className="mt-kpi-card" data-tone={summary.dueSoonOrOverdueCount > 0 ? 'alert' : 'unstarted'}>
            <span className="mt-kpi-label">已逾期 / 近 3 天到期</span>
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
          <SelectTrigger aria-label="按项目筛选" className="h-8 w-auto max-w-[16rem] min-w-[10.5rem] truncate">
            <span className="truncate">
              {filters.projectId
                ? (() => {
                    const found = projects.find((p) => p.id === filters.projectId);
                    return found ? `${found.code} · ${found.name}` : `全部项目（${projects.length}）`;
                  })()
                : `全部项目（${projects.length}）`}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">全部项目（{projects.length}）</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.code} · {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="mt-segmented" role="group" aria-label="按状态分类筛选">
          {categoryOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="mt-seg-btn"
              aria-pressed={filters.category === opt.value}
              onClick={() => onCategoryChange(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button type="button" className="mt-toggle-btn" aria-pressed={filters.overdueOnly} onClick={onToggleOverdue}>
          仅看已逾期
        </button>

        <form className="mt-search-form" onSubmit={onSearchSubmit}>
          <span className="relative inline-flex min-w-0 flex-1 items-center">
            <input
              type="search"
              name="q"
              className="mt-search-input pr-7"
              aria-label="搜索标题或编号"
              placeholder="搜索标题或编号（如 DEV-1）"
              value={searchDraft}
              maxLength={240}
              disabled={isQueryPending}
              onChange={(event) => onSearchDraftChange(event.target.value)}
            />
            {searchDraft.length > 0 && (
              <button
                type="button"
                aria-label="清空搜索"
                disabled={isQueryPending}
                onClick={() => onNavigate({ search: '' })}
                className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </span>
          <button type="submit" className="ws-btn" disabled={isQueryPending}>
            搜索
          </button>
        </form>

        <div className="mt-segmented mt-toolbar-spacer" role="group" aria-label="排序方式">
          {orderOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="mt-seg-btn"
              aria-pressed={filters.order === opt.value}
              onClick={() => onNavigate({ order: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filters.dueOn && (
        <div className="mb-3 flex items-center gap-2 text-xs">
          <span className="app-chip app-chip-primary tabular-nums">
            到期日：{filters.dueOn}
            <button
              type="button"
              aria-label="清除日期筛选"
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

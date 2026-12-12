'use client';

import { X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { useCallback, useMemo, useState, useTransition, type FormEvent } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { ItemDetailPayload } from '@/server/work-items/detail';
import type { MyTaskItem, MyTasksCategory, MyTasksOrder, MyTasksResult } from '@/server/work-items/my-tasks';
import type { Status, WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { priorityLabels, typeLabels } from '@/ui/table/config';
import { DRAWER_QUERY_OPTIONS, myTasksQueryParsers, SERVER_QUERY_OPTIONS } from '@/ui/workspace/query-parsers';
import { BlockedBadge } from '@/ui/workspace/blocked-badge';
import { StatusSelect } from '@/ui/workspace/status-select';
import { notifySuccess, notifyWarning } from '@/ui/workspace/toast';
import { allowedStatusOptions } from '@/shared/workflow-helpers';
import { isBlockedStatusTransition } from '@/shared/work-item-links';

export type MyTasksFilters = {
  projectId: string;
  category: MyTasksCategory;
  overdueOnly: boolean;
  search: string;
  order: MyTasksOrder;
};

type Props = {
  result: MyTasksResult;
  filters: MyTasksFilters;
  today: string;
  dueSoonLimit: string;
  initialDrawerProjectId: Id | null;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  updateStatusAction: (
    projectId: Id,
    itemId: Id,
    version: number,
    statusId: Id,
  ) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;
  loadDetailAction: (
    projectId: Id,
    itemId: Id,
  ) => Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }>;
  saveDetailAction: (
    projectId: Id,
    itemId: Id,
    version: number,
    raw: WorkItemEditPatch,
  ) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;
  archiveDetailAction: (
    projectId: Id,
    itemId: Id,
    version: number,
    restore: boolean,
    statusId?: Id,
  ) => Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }>;
};

const categoryOptions: readonly { value: MyTasksCategory; label: string }[] = [
  { value: 'open', label: '全部未完成' },
  { value: 'unstarted', label: '未开始' },
  { value: 'started', label: '进行中' },
  { value: 'completed', label: '已完成' },
];

export function MyTasksWorkbench({
  result,
  filters,
  today,
  dueSoonLimit,
  initialDrawerProjectId,
  initialItemId,
  initialDetail,
  updateStatusAction,
  loadDetailAction,
  saveDetailAction,
  archiveDetailAction,
}: Props) {
  const router = useRouter();
  const [isQueryPending, startQueryTransition] = useTransition();
  const [myTasksQuery, setMyTasksQuery] = useQueryStates(myTasksQueryParsers, {
    ...SERVER_QUERY_OPTIONS,
    startTransition: startQueryTransition,
  });
  const [prevSearch, setPrevSearch] = useState(filters.search);
  const [searchDraft, setSearchDraft] = useState(filters.search);
  if (prevSearch !== filters.search) {
    setPrevSearch(filters.search);
    setSearchDraft(filters.search);
  }
  const [pendingIds, setPendingIds] = useState<Record<Id, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const navigateWith = useCallback(
    (patch: Partial<MyTasksFilters>) => {
      const updates: Partial<{
        project: string | null;
        category: MyTasksCategory;
        overdue: boolean;
        q: string | null;
        order: MyTasksOrder;
        item: string | null;
        drawerProject: string | null;
      }> = {
        item: null,
        drawerProject: null,
      };
      if (patch.projectId !== undefined) updates.project = patch.projectId || null;
      if (patch.category !== undefined) updates.category = patch.category;
      if (patch.overdueOnly !== undefined) updates.overdue = patch.overdueOnly;
      if (patch.search !== undefined) updates.q = patch.search.trim() || null;
      if (patch.order !== undefined) updates.order = patch.order;
      void setMyTasksQuery(updates, SERVER_QUERY_OPTIONS);
    },
    [setMyTasksQuery],
  );

  const handleSearchSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const raw = new FormData(event.currentTarget).get('q');
      const value = typeof raw === 'string' ? raw : searchDraft;
      navigateWith({ search: value });
    },
    [navigateWith, searchDraft],
  );

  const openDrawer = useCallback(
    (row: MyTaskItem) => {
      void setMyTasksQuery({ drawerProject: row.projectId, item: row.id }, DRAWER_QUERY_OPTIONS);
    },
    [setMyTasksQuery],
  );

  const handleStatusChange = useCallback(
    async (row: MyTaskItem, nextStatusId: Id) => {
      if (nextStatusId === row.statusId) return;
      setError(null);
      setPendingIds((prev) => ({ ...prev, [row.id]: true }));
      try {
        const res = await updateStatusAction(row.projectId, row.id, row.version, nextStatusId);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        const projectStatuses = result.statusesByProject[row.projectId] ?? [];
        const targetStatus = projectStatuses.find((s) => s.id === nextStatusId);
        if (targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)) {
          notifyWarning(`状态已更新，但仍有 ${row.blockedByCount} 个前置依赖未完成`);
        } else {
          notifySuccess(
            targetStatus
              ? `${row.projectCode}-${row.number} 状态已更新为「${targetStatus.name}」`
              : `${row.projectCode}-${row.number} 状态已更新`,
          );
        }
        router.refresh();
      } catch {
        setError('更新状态失败，请刷新后重试。');
      } finally {
        setPendingIds((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
      }
    },
    [result.statusesByProject, router, updateStatusAction],
  );

  const groups = useMemo(() => {
    const map = new Map<Id, { projectId: Id; projectCode: string; projectName: string; items: MyTaskItem[] }>();
    for (const item of result.items) {
      let group = map.get(item.projectId);
      if (!group) {
        group = {
          projectId: item.projectId,
          projectCode: item.projectCode,
          projectName: item.projectName,
          items: [],
        };
        map.set(item.projectId, group);
      }
      group.items.push(item);
    }
    return [...map.values()];
  }, [result.items]);

  const activeDrawerProject = myTasksQuery.drawerProject?.trim() || null;

  const boundLoadDetail = useCallback(
    (itemId: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, code: 'not_found' as const });
      return loadDetailAction(activeDrawerProject, itemId);
    },
    [activeDrawerProject, loadDetailAction],
  );

  const boundSaveDetail = useCallback(
    (itemId: Id, version: number, raw: WorkItemEditPatch) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: '项目不可见。' });
      return saveDetailAction(activeDrawerProject, itemId, version, raw);
    },
    [activeDrawerProject, saveDetailAction],
  );

  const boundArchiveDetail = useCallback(
    (itemId: Id, version: number, restore: boolean, statusId?: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: '项目不可见。' });
      return archiveDetailAction(activeDrawerProject, itemId, version, restore, statusId);
    },
    [activeDrawerProject, archiveDetailAction],
  );

  const hasActiveFilters =
    Boolean(filters.projectId) || filters.category !== 'open' || filters.overdueOnly || Boolean(filters.search.trim());

  const renderRow = (row: MyTaskItem, showProjectBadge: boolean) => {
    const projectStatuses = result.statusesByProject[row.projectId] ?? [];
    const projectWorkflow = result.workflowsByProject[row.projectId];
    const allowed = allowedStatusOptions(projectStatuses, projectWorkflow, row.type, row.statusId);
    const hasCurrent = allowed.some((s) => s.id === row.statusId);
    const currentFromProject = projectStatuses.find((s) => s.id === row.statusId);
    const options: Status[] = hasCurrent
      ? allowed
      : [
          currentFromProject ?? {
            id: row.statusId,
            name: row.statusName,
            category: row.statusCategory,
            color: null,
            position: 0,
            isDefault: false,
            enabled: false,
            applicableTypes: [row.type],
          },
          ...allowed,
        ];

    const isOpen = row.statusCategory !== 'completed';
    const isOverdue = isOpen && Boolean(row.dueDate && row.dueDate < today);
    const isDueSoon = isOpen && !isOverdue && Boolean(row.dueDate && row.dueDate <= dueSoonLimit);
    const dueClass = isOverdue ? 'mt-due mt-due-overdue' : isDueSoon ? 'mt-due mt-due-soon' : 'mt-due';

    return (
      <li key={row.id} className="mt-row">
        <div className="mt-row-main">
          {showProjectBadge && (
            <Link href={`/projects/${row.projectId}`} className="ws-project-code" title={row.projectName}>
              {row.projectCode}
            </Link>
          )}
          <span className="mt-row-key">
            {row.projectCode}-{row.number}
          </span>
          <span className="mt-row-type" data-item-type={row.type}>
            {typeLabels[row.type]}
          </span>
          <button type="button" className="mt-row-title-btn" onClick={() => openDrawer(row)}>
            {row.title}
          </button>
          <BlockedBadge count={row.blockedByCount} compact />
        </div>
        <div className="mt-row-meta">
          <span className="mt-row-scope">
            {row.scope.kind === 'backlog' ? '待办池' : (row.iterationName ?? '迭代')}
          </span>
          <span className="mt-priority" data-priority={row.priority}>
            {priorityLabels[row.priority]}
          </span>
          {row.dueDate && <span className={dueClass}>{isOverdue ? `已逾期 ${row.dueDate}` : row.dueDate}</span>}
          <StatusSelect
            compact
            statuses={options}
            value={row.statusId}
            ariaLabel={`修改 ${row.projectCode}-${row.number} 状态`}
            disabled={Boolean(pendingIds[row.id])}
            className="ml-auto max-w-[10rem]"
            onValueChange={(nextStatusId) => handleStatusChange(row, nextStatusId)}
          />
        </div>
      </li>
    );
  };

  return (
    <>
      <div className="mt-header">
        <h1 className="mt-title">我的工作台</h1>
        <p className="mt-subtitle">待办池和活跃迭代中由我负责的未归档工作项</p>
      </div>

      <section className="mt-kpi-grid" aria-label="工作项概览">
        <div className="mt-kpi-card" data-tone="unstarted">
          <span className="mt-kpi-label">待处理</span>
          <span className="mt-kpi-value">{result.summary.pendingCount}</span>
        </div>
        <div className="mt-kpi-card" data-tone="started">
          <span className="mt-kpi-label">进行中</span>
          <span className="mt-kpi-value">{result.summary.inProgressCount}</span>
        </div>
        <div className="mt-kpi-card" data-tone={result.summary.dueSoonOrOverdueCount > 0 ? 'alert' : 'unstarted'}>
          <span className="mt-kpi-label">已逾期 / 近 3 天到期</span>
          <span className="mt-kpi-value">{result.summary.dueSoonOrOverdueCount}</span>
        </div>
      </section>

      <div className="mt-toolbar">
        <Select
          value={filters.projectId || '__all__'}
          onValueChange={(next) => {
            if (next === null) return;
            navigateWith({ projectId: next === '__all__' ? '' : next });
          }}
        >
          <SelectTrigger aria-label="按项目筛选" className="h-8 w-auto max-w-[16rem] min-w-[10.5rem] truncate">
            <span className="truncate">
              {filters.projectId
                ? (() => {
                    const found = result.projects.find((p) => p.id === filters.projectId);
                    return found ? `${found.code} · ${found.name}` : `全部项目（${result.projects.length}）`;
                  })()
                : `全部项目（${result.projects.length}）`}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">全部项目（{result.projects.length}）</SelectItem>
            {result.projects.map((p) => (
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
              onClick={() => navigateWith({ category: opt.value })}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="mt-toggle-btn"
          aria-pressed={filters.overdueOnly}
          onClick={() => navigateWith({ overdueOnly: !filters.overdueOnly })}
        >
          仅看已逾期
        </button>

        <form className="mt-search-form" onSubmit={handleSearchSubmit}>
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
              onChange={(event) => setSearchDraft(event.target.value)}
            />
            {searchDraft.length > 0 && (
              <button
                type="button"
                aria-label="清空搜索"
                disabled={isQueryPending}
                onClick={() => {
                  setSearchDraft('');
                  navigateWith({ search: '' });
                }}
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
          <button
            type="button"
            className="mt-seg-btn"
            aria-pressed={filters.order === 'project'}
            onClick={() => navigateWith({ order: 'project' })}
          >
            按项目分组
          </button>
          <button
            type="button"
            className="mt-seg-btn"
            aria-pressed={filters.order === 'dueDate'}
            onClick={() => navigateWith({ order: 'dueDate' })}
          >
            按截止日期
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-alert">
          <span>{error}</span>
          <button type="button" className="mt-alert-dismiss" aria-label="关闭提示" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      )}

      {result.items.length === 0 ? (
        <div className="app-card mt-empty">
          <p className="mt-empty-text">
            {hasActiveFilters ? '当前筛选条件下暂无归属你的工作项。' : '当前暂无归属你的未完成工作项。'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              className="ws-btn"
              onClick={() => {
                setSearchDraft('');
                void setMyTasksQuery(
                  {
                    project: null,
                    category: 'open',
                    overdue: false,
                    q: null,
                    order: 'project',
                    item: null,
                    drawerProject: null,
                  },
                  SERVER_QUERY_OPTIONS,
                );
              }}
            >
              重置筛选
            </button>
          )}
        </div>
      ) : filters.order === 'project' ? (
        <div className="mt-groups">
          {groups.map((group) => (
            <section key={group.projectId} className="app-card">
              <header className="app-card-header">
                <div className="mt-group-head-left">
                  <span className="ws-project-code">{group.projectCode}</span>
                  <Link href={`/projects/${group.projectId}`} className="mt-group-project-link">
                    {group.projectName}
                  </Link>
                </div>
                <span className="app-card-meta">共 {group.items.length} 项</span>
              </header>
              <ul className="mt-list">{group.items.map((row) => renderRow(row, false))}</ul>
            </section>
          ))}
        </div>
      ) : (
        <section className="app-card">
          <header className="app-card-header">
            <h2 className="app-card-title">按截止日期排序</h2>
            <span className="app-card-meta">共 {result.items.length} 项</span>
          </header>
          <ul className="mt-list">{result.items.map((row) => renderRow(row, true))}</ul>
        </section>
      )}

      {activeDrawerProject && (
        <ItemDetailDrawer
          projectId={activeDrawerProject}
          initialItemId={activeDrawerProject === initialDrawerProjectId ? initialItemId : null}
          initialDetail={activeDrawerProject === initialDrawerProjectId ? initialDetail : null}
          loadDetailAction={boundLoadDetail}
          saveAction={boundSaveDetail}
          archiveAction={boundArchiveDetail}
        />
      )}
    </>
  );
}

'use client';

import { statusLabel } from '@/shared/i18n/status';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { useCallback, useEffect, useMemo, useState, useTransition, type FormEvent, type MouseEvent } from 'react';
import type { ErrorCode, Id } from '@/shared/contracts';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import type { ItemDetailPayload } from '@/server/work-items/detail';
import type { MyTaskItem, MyTasksCategory, MyTasksOrder, MyTasksResult } from '@/server/work-items/my-tasks';
import type { WorkItem, WorkItemEditPatch } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { isPlainLeftClick, useDetailNavigation } from '@/ui/item-detail/detail-navigation';
import { invalidateItemDetailCache, registerMultiProjectDetailPrefetchLoader } from '@/ui/item-detail/detail-prefetch';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { DRAWER_QUERY_OPTIONS, myTasksQueryParsers, SERVER_QUERY_OPTIONS } from '@/ui/workspace/query-parsers';
import { notifySuccess, notifyWarning } from '@/ui/workspace/toast';
import { isBlockedStatusTransition } from '@/shared/work-item-links';
import { HomeCreate, type HomeCreatedItem, type HomeCreateState } from './home-create';
import { MyTasksHero, MyTasksToolbar, type MyTasksFilters } from './my-tasks-header';
import { MyTasksList, type MyTasksDisplayOrder } from './my-tasks-list';
import { MyTasksSidebar } from './my-tasks-sidebar';

export type { MyTasksDisplayOrder, MyTasksFilters };

type Props = {
  result: MyTasksResult;
  projectCards: ProjectCardSummary[];
  filters: MyTasksFilters;
  today: string;
  dueSoonLimit: string;
  initialDrawerProjectId: Id | null;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  createState: HomeCreateState;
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

export function MyTasksWorkbench({
  result,
  projectCards,
  filters,
  today,
  dueSoonLimit,
  initialDrawerProjectId,
  initialItemId,
  initialDetail,
  createState,
  updateStatusAction,
  loadDetailAction,
  saveDetailAction,
  archiveDetailAction,
}: Props) {
  const router = useRouter();
  const { t } = useLocale();
  const { requestLeave } = useDetailNavigation();
  const [isQueryPending, startQueryTransition] = useTransition();
  const [myTasksQuery, setMyTasksQuery] = useQueryStates(myTasksQueryParsers, SERVER_QUERY_OPTIONS);
  const activeDrawerProject = myTasksQuery.drawerProject?.trim() || null;
  const activeItemId = myTasksQuery.item?.trim() || null;
  const isDetailOpen = Boolean(activeDrawerProject && activeItemId);

  const [prevSearch, setPrevSearch] = useState(filters.search);
  const [searchDraft, setSearchDraft] = useState(filters.search);
  if (prevSearch !== filters.search) {
    setPrevSearch(filters.search);
    setSearchDraft(filters.search);
  }
  const [pendingIds, setPendingIds] = useState<Record<Id, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<HomeCreatedItem | null>(null);

  const writableProjects = useMemo(() => projectCards.filter((project) => !project.archivedAt), [projectCards]);

  useEffect(() => registerMultiProjectDetailPrefetchLoader(loadDetailAction), [loadDetailAction]);

  const handleOpenCreate = useCallback(() => {
    if (writableProjects.length === 0) return;
    const defaultProjectId = writableProjects.some((project) => project.id === filters.projectId)
      ? filters.projectId
      : writableProjects[0].id;
    requestLeave(() => {
      setLastCreated(null);
      void setMyTasksQuery(
        { createProject: defaultProjectId, createScope: 'backlog' },
        { ...SERVER_QUERY_OPTIONS, startTransition: startQueryTransition },
      );
    });
  }, [filters.projectId, requestLeave, setMyTasksQuery, writableProjects]);

  const handleSelectCreateTarget = useCallback(
    (projectId: Id, scopeKey: string) => {
      void setMyTasksQuery(
        { createProject: projectId, createScope: scopeKey },
        { ...SERVER_QUERY_OPTIONS, startTransition: startQueryTransition },
      );
    },
    [setMyTasksQuery],
  );

  const handleCloseCreate = useCallback(() => {
    void setMyTasksQuery(
      { createProject: null, createScope: null },
      { ...SERVER_QUERY_OPTIONS, startTransition: startQueryTransition },
    );
  }, [setMyTasksQuery]);

  const navigateWith = useCallback(
    (patch: Partial<MyTasksFilters>) => {
      requestLeave(() => {
        if (patch.search === '') setSearchDraft('');
        const updates: Partial<{
          project: string | null;
          category: MyTasksCategory;
          overdue: boolean;
          due: string | null;
          q: string | null;
          order: MyTasksOrder | null;
          item: string | null;
          drawerProject: string | null;
        }> = { item: null, drawerProject: null };
        if (patch.projectId !== undefined) updates.project = patch.projectId || null;
        if (patch.category !== undefined) updates.category = patch.category;
        if (patch.overdueOnly !== undefined) updates.overdue = patch.overdueOnly;
        if (patch.dueOn !== undefined) updates.due = patch.dueOn || null;
        if (patch.search !== undefined) updates.q = patch.search.trim() || null;
        if (patch.order !== undefined) updates.order = patch.order === 'agenda' ? null : patch.order;
        void setMyTasksQuery(updates, { ...SERVER_QUERY_OPTIONS, startTransition: startQueryTransition });
      });
    },
    [requestLeave, setMyTasksQuery],
  );

  const handleGuardedNavigate = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, href: string) => {
      if (!isPlainLeftClick(event)) return;
      event.preventDefault();
      if (`${window.location.pathname}${window.location.search}` === href) return;
      requestLeave(() => {
        router.push(href);
      });
    },
    [requestLeave, router],
  );

  const handleSelectDay = useCallback(
    (date: string) => {
      if (!date) {
        navigateWith({ dueOn: '' });
        return;
      }
      navigateWith({
        dueOn: date,
        overdueOnly: false,
        ...(filters.category === 'completed' ? { category: 'open' } : {}),
      });
    },
    [filters.category, navigateWith],
  );

  const handleCategoryChange = useCallback(
    (nextCategory: MyTasksCategory) => {
      if (nextCategory === 'completed') {
        navigateWith({ category: 'completed', dueOn: '', overdueOnly: false });
        return;
      }
      navigateWith({ category: nextCategory });
    },
    [navigateWith],
  );

  const handleToggleOverdue = useCallback(() => {
    if (!filters.overdueOnly) {
      navigateWith({
        overdueOnly: true,
        dueOn: '',
        ...(filters.category === 'completed' ? { category: 'open' } : {}),
      });
      return;
    }
    navigateWith({ overdueOnly: false });
  }, [filters.category, filters.overdueOnly, navigateWith]);

  const handleResetFilters = useCallback(() => {
    navigateWith({
      projectId: '',
      category: 'open',
      overdueOnly: false,
      dueOn: '',
      search: '',
      order: 'agenda',
    });
  }, [navigateWith]);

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
      if (row.id === activeItemId && row.projectId === activeDrawerProject) return;
      requestLeave(() => {
        void setMyTasksQuery({ drawerProject: row.projectId, item: row.id }, DRAWER_QUERY_OPTIONS);
      });
    },
    [activeDrawerProject, activeItemId, requestLeave, setMyTasksQuery],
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
        invalidateItemDetailCache(row.projectId, row.id);
        const projectStatuses = result.statusesByProject[row.projectId] ?? [];
        const targetStatus = projectStatuses.find((s) => s.id === nextStatusId);
        if (targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)) {
          notifyWarning(t('mt.act.blockedWarn', { count: row.blockedByCount }));
        } else {
          notifySuccess(
            targetStatus
              ? t('mt.act.statusUpdatedTo', {
                  ref: `${row.projectCode}-${row.number}`,
                  name: statusLabel(targetStatus.name, t),
                })
              : t('mt.act.statusUpdated', { ref: `${row.projectCode}-${row.number}` }),
          );
        }
        router.refresh();
      } catch {
        setError(t('mt.act.updateFailed'));
      } finally {
        setPendingIds((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
      }
    },
    [result.statusesByProject, router, t, updateStatusAction],
  );

  const boundLoadDetail = useCallback(
    (itemId: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, code: 'not_found' as const });
      return loadDetailAction(activeDrawerProject, itemId);
    },
    [activeDrawerProject, loadDetailAction],
  );

  const boundSaveDetail = useCallback(
    (itemId: Id, version: number, raw: WorkItemEditPatch) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: t('mt.act.projectInvisible') });
      return saveDetailAction(activeDrawerProject, itemId, version, raw);
    },
    [activeDrawerProject, saveDetailAction, t],
  );

  const boundArchiveDetail = useCallback(
    (itemId: Id, version: number, restore: boolean, statusId?: Id) => {
      if (!activeDrawerProject) return Promise.resolve({ ok: false as const, error: t('mt.act.projectInvisible') });
      return archiveDetailAction(activeDrawerProject, itemId, version, restore, statusId);
    },
    [activeDrawerProject, archiveDetailAction, t],
  );

  const hasActiveFilters =
    Boolean(filters.projectId) ||
    filters.category !== 'open' ||
    filters.overdueOnly ||
    Boolean(filters.dueOn) ||
    Boolean(filters.search.trim());

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MyTasksHero
        summary={result.summary}
        canCreate={writableProjects.length > 0}
        isCreatePending={isQueryPending}
        onOpenCreate={handleOpenCreate}
      />

      <HomeCreate
        writableProjects={writableProjects}
        createState={createState}
        lastCreated={lastCreated}
        isSwitching={isQueryPending}
        onSelectTarget={handleSelectCreateTarget}
        onClose={handleCloseCreate}
        onCreatedItem={setLastCreated}
        onDismissCreated={() => setLastCreated(null)}
        onGuardedNavigate={handleGuardedNavigate}
      />

      <div className="flex min-w-0 flex-col items-start gap-4 min-[960px]:flex-row">
        <div
          className="mt-list-panel w-full min-w-0 flex-1 rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-card px-5 py-4"
          tabIndex={-1}
          data-detail-fallback-focus=""
        >
          <MyTasksToolbar
            projects={result.projects}
            filters={filters}
            searchDraft={searchDraft}
            isQueryPending={isQueryPending}
            onSearchDraftChange={setSearchDraft}
            onSearchSubmit={handleSearchSubmit}
            onNavigate={navigateWith}
            onCategoryChange={handleCategoryChange}
            onToggleOverdue={handleToggleOverdue}
            onClearDay={() => handleSelectDay('')}
          />

          {error && (
            <div role="alert" className="mt-alert">
              <span>{error}</span>
              <button
                type="button"
                className="mt-alert-dismiss"
                aria-label={t('mt.act.dismiss')}
                onClick={() => setError(null)}
              >
                ×
              </button>
            </div>
          )}

          <MyTasksList
            result={result}
            order={filters.order}
            category={filters.category}
            today={today}
            dueSoonLimit={dueSoonLimit}
            activeItemId={activeItemId}
            pendingIds={pendingIds}
            hasActiveFilters={hasActiveFilters}
            onOpenDrawer={openDrawer}
            onStatusChange={handleStatusChange}
            onResetFilters={handleResetFilters}
            onGuardedNavigate={handleGuardedNavigate}
          />
        </div>

        {!isDetailOpen && (
          <MyTasksSidebar
            today={today}
            selectedDueOn={filters.dueOn}
            summary={result.summary}
            projectCards={projectCards}
            onSelectDay={handleSelectDay}
            onGuardedNavigate={handleGuardedNavigate}
          />
        )}

        <ItemDetailDrawer
          placement="inline"
          className="sticky top-[52px] h-[calc(100dvh-52px)] self-start"
          projectId={activeDrawerProject}
          initialItemId={activeDrawerProject && activeDrawerProject === initialDrawerProjectId ? initialItemId : null}
          initialDetail={activeDrawerProject && activeDrawerProject === initialDrawerProjectId ? initialDetail : null}
          loadDetailAction={boundLoadDetail}
          saveAction={boundSaveDetail}
          archiveAction={boundArchiveDetail}
        />
      </div>
    </div>
  );
}

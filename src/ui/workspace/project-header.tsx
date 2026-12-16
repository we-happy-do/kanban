'use client';

import { BarChart3, GanttChart, History, Kanban, Settings, Table2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition, type MouseEvent } from 'react';
import type { Scope } from '@/shared/contracts';
import type { ProjectRef } from '@/server/projects/access';
import type { Iteration } from '@/shared/work-item-types';
import { formatIterationRange, type WorkspaceTab } from '@/shared/workspace-model';
import { useLocale } from '@/ui/i18n/locale-context';
import { isPlainLeftClick, useDetailNavigation } from '@/ui/item-detail/detail-navigation';
import { resolveProjectColorBgClass } from '@/ui/projects/project-color-picker';
import { IterationRolloverTrigger } from './iteration-rollover-trigger';
import { WorkspacePopover } from './popover';

export type ProjectHeaderProps = {
  project: ProjectRef;
  scope: Scope;
  iterations: Iteration[];
  activeTab: WorkspaceTab;
  admin: boolean;
  tabHrefs: { table: string; board: string; timeline: string; stats?: string; changes: string };
  switchScope: (form: FormData) => Promise<void>;
};

export function ProjectHeader({
  project,
  scope,
  iterations,
  activeTab,
  admin,
  tabHrefs,
  switchScope,
}: ProjectHeaderProps) {
  const { t } = useLocale();
  const router = useRouter();
  const { requestLeave } = useDetailNavigation();
  const [isPending, startTransition] = useTransition();
  const [pendingTab, setPendingTab] = useState<WorkspaceTab | null>(null);
  const active = iterations.filter((item) => !item.archivedAt);
  const historic = iterations.filter((item) => item.archivedAt);
  const selected = scope.kind === 'iteration' ? iterations.find((item) => item.id === scope.iterationId) : undefined;
  const currentScopeName = selected?.name ?? t('workspace.backlog');
  const currentScopeValue = scope.kind === 'iteration' ? scope.iterationId : 'backlog';

  const handleTabPrefetch = useCallback(
    (href: string) => {
      router.prefetch(href);
    },
    [router],
  );

  useEffect(() => {
    const siblings = [tabHrefs.table, tabHrefs.board, tabHrefs.timeline, tabHrefs.stats, tabHrefs.changes].filter(
      (href): href is string => Boolean(href),
    );
    const timer = window.setTimeout(() => {
      for (const href of siblings) {
        router.prefetch(href);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [router, tabHrefs.board, tabHrefs.changes, tabHrefs.stats, tabHrefs.table, tabHrefs.timeline]);

  const handleGuardedLinkClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, href: string) => {
      if (!isPlainLeftClick(event)) return;
      event.preventDefault();
      if (`${window.location.pathname}${window.location.search}` === href) return;
      requestLeave(() => {
        startTransition(() => {
          router.push(href);
        });
      });
    },
    [requestLeave, router],
  );

  const handleTabClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, tab: WorkspaceTab, href: string) => {
      if (!isPlainLeftClick(event)) return;
      event.preventDefault();
      if (`${window.location.pathname}${window.location.search}` === href) return;
      requestLeave(() => {
        if (tab !== activeTab) setPendingTab(tab);
        startTransition(() => {
          router.push(href);
        });
      });
    },
    [activeTab, requestLeave, router],
  );

  const visualTab = isPending && pendingTab ? pendingTab : activeTab;

  return (
    <header className="ws-header sticky top-0 z-40">
      {isPending && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 animate-pulse bg-[var(--ws-primary)]"
        />
      )}
      <div className="ws-header-inner">
        <div className="ws-header-top">
          <div className="ws-header-left">
            <nav aria-label={t('workspace.breadcrumbAria')} className="ws-breadcrumb">
              <Link
                href="/my-tasks"
                data-detail-guarded="true"
                className="ws-back-link"
                onClick={(event) => handleGuardedLinkClick(event, '/my-tasks')}
              >
                {t('workspace.backMyTasks')}
              </Link>
              <span className="ws-header-sep" aria-hidden="true">
                /
              </span>
              <Link
                href="/projects"
                data-detail-guarded="true"
                className="ws-back-link"
                onClick={(event) => handleGuardedLinkClick(event, '/projects')}
              >
                {t('workspace.backProjects')}
              </Link>
              <span className="ws-header-sep" aria-hidden="true">
                /
              </span>
            </nav>
            <h1 className="ws-project-title">
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${resolveProjectColorBgClass(project.color)}`}
                aria-hidden="true"
              />
              <span className="ws-project-name" title={project.name}>
                {project.name}
              </span>
              <span className="ws-project-code">{project.code}</span>
              {project.archivedAt && <span className="ws-badge ws-badge-archived">{t('workspace.archivedBadge')}</span>}
            </h1>
            <WorkspacePopover
              key={currentScopeValue}
              label={<span title={currentScopeName}>{currentScopeName}</span>}
              ariaLabel={t('workspace.switchScopeAria')}
              panelClassName="ws-scope-popover"
            >
              {(close) => {
                const closeIfCurrent = (value: string) =>
                  currentScopeValue === value
                    ? (event: MouseEvent<HTMLButtonElement>) => {
                        event.preventDefault();
                        close();
                      }
                    : undefined;
                return (
                  <form
                    action={switchScope}
                    className="ws-scope-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const submitter = (event.nativeEvent as SubmitEvent).submitter;
                      const nextScope = submitter instanceof HTMLButtonElement ? submitter.value : '';
                      if (nextScope === currentScopeValue) {
                        close();
                        return;
                      }
                      const formData = new FormData(event.currentTarget);
                      if (nextScope) formData.set('scope', nextScope);
                      close();
                      requestLeave(() => {
                        startTransition(() => {
                          void switchScope(formData);
                        });
                      });
                    }}
                  >
                    <button
                      type="submit"
                      name="scope"
                      value="backlog"
                      className="ws-scope-option"
                      aria-current={currentScopeValue === 'backlog' ? 'true' : undefined}
                      onClick={closeIfCurrent('backlog')}
                    >
                      <span>{t('workspace.backlog')}</span>
                    </button>
                    {active.length > 0 && (
                      <div className="ws-scope-group">
                        {active.map((iter) => (
                          <button
                            key={iter.id}
                            type="submit"
                            name="scope"
                            value={iter.id}
                            className="ws-scope-option"
                            aria-current={currentScopeValue === iter.id ? 'true' : undefined}
                            onClick={closeIfCurrent(iter.id)}
                          >
                            <span className="ws-scope-option-name">{iter.name}</span>
                            <span className="ws-scope-option-meta">{formatIterationRange(iter)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {historic.length > 0 && (
                      <details className="ws-scope-historic">
                        <summary className="ws-scope-historic-summary">
                          {t('workspace.historicIterations', { count: historic.length })}
                        </summary>
                        <div className="ws-scope-historic-list">
                          {historic.map((iter) => (
                            <button
                              key={iter.id}
                              type="submit"
                              name="scope"
                              value={iter.id}
                              className="ws-scope-option"
                              aria-current={currentScopeValue === iter.id ? 'true' : undefined}
                              onClick={closeIfCurrent(iter.id)}
                            >
                              <span className="ws-scope-option-name">{iter.name}</span>
                              <span className="ws-badge ws-badge-archived">{t('workspace.archivedBadge')}</span>
                            </button>
                          ))}
                        </div>
                      </details>
                    )}
                  </form>
                );
              }}
            </WorkspacePopover>
            {selected && <span className="ws-header-dates">{formatIterationRange(selected)}</span>}
            {selected?.archivedAt && <span className="ws-badge ws-badge-archived">{t('workspace.archivedBadge')}</span>}
          </div>
          <div className="flex grow shrink-0 items-center gap-3 max-[1080px]:min-w-0 max-[1080px]:shrink">
            <nav aria-label={t('workspace.projectViewsAria')} className="ws-tabs">
              <Link
                href={tabHrefs.table}
                data-detail-guarded="true"
                className="ws-tab"
                aria-current={activeTab === 'table' ? 'page' : undefined}
                data-pending={isPending && visualTab === 'table' && activeTab !== 'table' ? 'true' : undefined}
                onMouseEnter={() => handleTabPrefetch(tabHrefs.table)}
                onFocus={() => handleTabPrefetch(tabHrefs.table)}
                onClick={(e) => handleTabClick(e, 'table', tabHrefs.table)}
              >
                <Table2 size={15} strokeWidth={1.75} aria-hidden="true" />
                {t('workspace.tabTable')}
              </Link>
              <Link
                href={tabHrefs.board}
                data-detail-guarded="true"
                className="ws-tab"
                aria-current={activeTab === 'board' ? 'page' : undefined}
                data-pending={isPending && visualTab === 'board' && activeTab !== 'board' ? 'true' : undefined}
                onMouseEnter={() => handleTabPrefetch(tabHrefs.board)}
                onFocus={() => handleTabPrefetch(tabHrefs.board)}
                onClick={(e) => handleTabClick(e, 'board', tabHrefs.board)}
              >
                <Kanban size={15} strokeWidth={1.75} aria-hidden="true" />
                {t('workspace.tabBoard')}
              </Link>
              <Link
                href={tabHrefs.timeline}
                data-detail-guarded="true"
                className="ws-tab"
                aria-current={activeTab === 'timeline' ? 'page' : undefined}
                data-pending={isPending && visualTab === 'timeline' && activeTab !== 'timeline' ? 'true' : undefined}
                onMouseEnter={() => handleTabPrefetch(tabHrefs.timeline)}
                onFocus={() => handleTabPrefetch(tabHrefs.timeline)}
                onClick={(e) => handleTabClick(e, 'timeline', tabHrefs.timeline)}
              >
                <GanttChart size={15} strokeWidth={1.75} aria-hidden="true" />
                {t('workspace.tabTimeline')}
              </Link>
              {tabHrefs.stats && (
                <Link
                  href={tabHrefs.stats}
                  data-detail-guarded="true"
                  className="ws-tab"
                  aria-current={activeTab === 'stats' ? 'page' : undefined}
                  data-pending={isPending && visualTab === 'stats' && activeTab !== 'stats' ? 'true' : undefined}
                  onMouseEnter={() => handleTabPrefetch(tabHrefs.stats!)}
                  onFocus={() => handleTabPrefetch(tabHrefs.stats!)}
                  onClick={(e) => handleTabClick(e, 'stats', tabHrefs.stats!)}
                >
                  <BarChart3 size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t('workspace.tabStats')}
                </Link>
              )}
              <Link
                href={tabHrefs.changes}
                data-detail-guarded="true"
                className="ws-tab"
                aria-current={activeTab === 'changes' ? 'page' : undefined}
                data-pending={isPending && visualTab === 'changes' && activeTab !== 'changes' ? 'true' : undefined}
                onMouseEnter={() => handleTabPrefetch(tabHrefs.changes)}
                onFocus={() => handleTabPrefetch(tabHrefs.changes)}
                onClick={(e) => handleTabClick(e, 'changes', tabHrefs.changes)}
              >
                <History size={15} strokeWidth={1.75} aria-hidden="true" />
                {t('workspace.tabChanges')}
              </Link>
            </nav>
            <div className="ws-header-right">
              {admin && !project.archivedAt && selected && !selected.archivedAt && (
                <IterationRolloverTrigger
                  projectId={project.id}
                  projectCode={project.code}
                  iterationId={selected.id}
                  iterationName={selected.name}
                  navigateOnSuccess
                  className="ws-btn ws-btn-sm"
                />
              )}
              {admin && (
                <Link
                  href={`/projects/${project.id}/settings`}
                  data-detail-guarded="true"
                  className="ws-settings-link"
                  onClick={(event) => handleGuardedLinkClick(event, `/projects/${project.id}/settings`)}
                >
                  <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t('workspace.tabSettings')}
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

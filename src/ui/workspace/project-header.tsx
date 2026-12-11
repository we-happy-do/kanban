'use client';

import { BarChart3, GanttChart, History, Kanban, Settings, Table2 } from 'lucide-react';
import Link from 'next/link';
import type { Scope } from '@/shared/contracts';
import type { ProjectRef } from '@/server/projects/access';
import type { Iteration } from '@/shared/work-item-types';
import { formatIterationRange, type WorkspaceTab } from '@/shared/workspace-model';
import { resolveProjectColorBgClass } from '@/ui/projects/project-color-picker';
import { IterationRolloverButton } from './iteration-rollover-dialog';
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
  const active = iterations.filter((item) => !item.archivedAt);
  const historic = iterations.filter((item) => item.archivedAt);
  const selected = scope.kind === 'iteration' ? iterations.find((item) => item.id === scope.iterationId) : undefined;
  const currentScopeName = selected?.name ?? '待办池';
  const currentScopeValue = scope.kind === 'iteration' ? scope.iterationId : 'backlog';

  return (
    <header className="ws-header">
      <div className="ws-header-inner">
        <div className="ws-header-top">
          <div className="ws-header-left">
            <nav aria-label="面包屑导航" className="ws-breadcrumb">
              <Link href="/my-tasks" className="ws-back-link">
                我的工作台
              </Link>
              <span className="ws-header-sep" aria-hidden="true">
                /
              </span>
              <Link href="/projects" className="ws-back-link">
                我的项目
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
              <span className="ws-project-name">{project.name}</span>
              <span className="ws-project-code">{project.code}</span>
              {project.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
            </h1>
            <WorkspacePopover
              key={currentScopeValue}
              label={currentScopeName}
              ariaLabel="切换范围"
              panelClassName="ws-scope-popover"
            >
              {() => (
                <form action={switchScope} className="ws-scope-form">
                  <button
                    type="submit"
                    name="scope"
                    value="backlog"
                    className="ws-scope-option"
                    aria-current={currentScopeValue === 'backlog' ? 'true' : undefined}
                  >
                    <span>待办池</span>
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
                        >
                          <span className="ws-scope-option-name">{iter.name}</span>
                          <span className="ws-scope-option-meta">{formatIterationRange(iter)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {historic.length > 0 && (
                    <details className="ws-scope-historic">
                      <summary className="ws-scope-historic-summary">历史迭代（{historic.length}）</summary>
                      <div className="ws-scope-historic-list">
                        {historic.map((iter) => (
                          <button
                            key={iter.id}
                            type="submit"
                            name="scope"
                            value={iter.id}
                            className="ws-scope-option"
                            aria-current={currentScopeValue === iter.id ? 'true' : undefined}
                          >
                            <span className="ws-scope-option-name">{iter.name}</span>
                            <span className="ws-badge ws-badge-archived">已归档</span>
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </form>
              )}
            </WorkspacePopover>
            {selected && <span className="ws-header-dates">{formatIterationRange(selected)}</span>}
            {selected?.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
          </div>
          <span className="hidden h-4 w-px shrink-0 bg-[var(--ws-border)] md:block" aria-hidden="true" />
          <nav aria-label="项目视图" className="ws-tabs">
            <Link href={tabHrefs.table} className="ws-tab" aria-current={activeTab === 'table' ? 'page' : undefined}>
              <Table2 size={15} strokeWidth={1.75} aria-hidden="true" />
              表格
            </Link>
            <Link href={tabHrefs.board} className="ws-tab" aria-current={activeTab === 'board' ? 'page' : undefined}>
              <Kanban size={15} strokeWidth={1.75} aria-hidden="true" />
              看板
            </Link>
            <Link
              href={tabHrefs.timeline}
              className="ws-tab"
              aria-current={activeTab === 'timeline' ? 'page' : undefined}
            >
              <GanttChart size={15} strokeWidth={1.75} aria-hidden="true" />
              时间线
            </Link>
            {tabHrefs.stats && (
              <Link href={tabHrefs.stats} className="ws-tab" aria-current={activeTab === 'stats' ? 'page' : undefined}>
                <BarChart3 size={15} strokeWidth={1.75} aria-hidden="true" />
                成员统计
              </Link>
            )}
            <Link
              href={tabHrefs.changes}
              className="ws-tab"
              aria-current={activeTab === 'changes' ? 'page' : undefined}
            >
              <History size={15} strokeWidth={1.75} aria-hidden="true" />
              变更记录
            </Link>
          </nav>
          <div className="ws-header-right">
            {admin && !project.archivedAt && selected && !selected.archivedAt && (
              <IterationRolloverButton
                projectId={project.id}
                projectCode={project.code}
                iterationId={selected.id}
                iterationName={selected.name}
                navigateOnSuccess
                className="ws-btn ws-btn-sm"
              />
            )}
            {admin && (
              <Link href={`/projects/${project.id}/settings`} className="ws-settings-link">
                <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
                项目设置
              </Link>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

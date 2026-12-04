import { notFound } from 'next/navigation';
import { DomainError } from '@/server/contracts';
import { getProject, listProjectMembers, requireProject } from '@/server/projects/access';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { queryTable } from '@/server/views/queries';
import { queryBoard } from '@/server/views/board';
import { Board } from '@/ui/board/board';
import { listViews, resolveScope, urlScope, viewSelection } from '@/server/views/preferences';
import { TableToolbar } from '@/ui/table/toolbar';
import { WorkTable } from '@/ui/table/work-table';
import { tableMutation } from '@/ui/table/actions';
import { CreateItemDialog } from '@/ui/workspace/create-item-dialog';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '../../login/session';
import { addItem, updateBoardStatus } from './actions';
import { changeSavedView, setScopeAction } from './view-actions';

type Query = {
  scope?: string;
  error?: string;
  config?: string;
  q?: string;
  archived?: string;
  cursor?: string;
  view?: string;
  tab?: string;
  lanes?: string;
};
type Props = { params: Promise<{ projectId: string }>; searchParams: Promise<Query> };
export default async function ProjectPage({ params, searchParams }: Props) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const { scope: raw, error, config: rawConfig, q, archived: archive, cursor, view, tab, lanes } = await searchParams;
  const boardTab = tab === 'board';
  const swimlanes = lanes === '1';
  const search = typeof q === 'string' ? q.slice(0, 240) : '';
  const archived = !boardTab && archive === '1';
  const notVisible = (problem: unknown): never => {
    if (problem instanceof DomainError && problem.code === 'not_found') notFound();
    throw problem;
  };
  const [scope, views] = await Promise.all([
    Promise.resolve().then(() => resolveScope(actor, projectId, urlScope(raw))),
    listViews(actor, projectId),
  ]).catch(notVisible);
  const { selected: selectedView, unavailable, custom, config } = viewSelection(views, view, rawConfig);
  const tableInput = { config, search, archived };
  const boardInput = { filters: config.filters, search, swimlanes };
  const loadView = async (anchor?: string) =>
    boardTab
      ? queryBoard(actor, projectId, scope, { ...boardInput, cursor: anchor })
      : queryTable(actor, projectId, scope, { ...tableInput, cursor: anchor });
  const [project, iterations, statuses, members, result, admin] = await Promise.all([
    getProject(actor, projectId),
    listIterations(actor, projectId),
    listStatuses(actor, projectId),
    boardTab ? [] : listProjectMembers(actor, projectId),
    loadView(cursor).catch((problem) => {
      if (cursor && problem instanceof DomainError && problem.code === 'invalid') return loadView();
      throw problem;
    }),
    requireProject(actor, projectId, 'admin').then(
      () => true,
      (problem) => {
        if (problem instanceof DomainError && problem.code === 'forbidden') return false;
        throw problem;
      },
    ),
  ]).catch(notVisible);
  const selected = scope.kind === 'iteration' ? iterations.find((i) => i.id === scope.iterationId) : undefined;
  const path = `/projects/${projectId}`;
  const scopeValue = scope.kind === 'iteration' ? scope.iterationId : 'backlog';
  const query = new URLSearchParams({ scope: scopeValue });
  if (selectedView) query.set('view', selectedView.id);
  if (custom && !unavailable) query.set('config', JSON.stringify(custom));
  if (search) query.set('q', search);
  if (archived) query.set('archived', '1');
  const exportHref = `${path}/export?${query}`;
  if (swimlanes) query.set('lanes', '1');
  const tabHref = (board: boolean, laneMode = swimlanes, anchor?: string) => {
    const next = new URLSearchParams(query);
    next.delete('cursor');
    if (board) {
      next.set('tab', 'board');
      next.delete('archived');
      if (anchor) next.set('cursor', anchor);
    }
    if (laneMode) next.set('lanes', '1');
    else next.delete('lanes');
    return `${path}?${next}`;
  };
  if (cursor) query.set('cursor', cursor);
  const href = `${path}?${query}`;
  const at = {
    scope: scopeValue,
    q: search,
    archived,
    view: selectedView?.id,
    override: unavailable ? undefined : (custom ?? undefined),
    tab: boardTab ? ('board' as const) : ('table' as const),
    swimlanes,
  };
  const change = changeSavedView.bind(null, projectId, at, config, selectedView);
  const tabHrefs = {
    table: tabHref(false),
    board: tabHref(true),
    stats: scope.kind === 'iteration' ? `${path}/stats?scope=${scopeValue}` : undefined,
    changes: `${path}/changes?scope=${scopeValue}`,
  };
  const createItemAction = addItem.bind(null, projectId, scope);
  return (
    <div className="ws-page">
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab={boardTab ? 'board' : 'table'}
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, at)}
      />
      <main className="ws-main">
        {unavailable && (
          <p role="alert" className="ws-alert">
            所选视图已删除或不可见，已恢复默认视图。
          </p>
        )}
        {(error || (rawConfig && !custom)) && (
          <p role="alert" className="ws-alert">
            无法使用所选配置或保存操作，请检查输入。
          </p>
        )}
        {'lanes' in result ? (
          <Board
            key={cursor}
            board={result}
            project={project}
            swimlanes={swimlanes}
            ignoredFilter={!!config.filters.statusIds?.length}
            firstHref={cursor ? tabHref(true) : undefined}
            nextHref={result.nextCursor ? tabHref(true, swimlanes, result.nextCursor) : undefined}
            toggleHref={tabHref(true, !swimlanes)}
            changeStatus={updateBoardStatus.bind(null, projectId)}
            createButton={
              !selected?.archivedAt ? (
                <CreateItemDialog statuses={statuses} createAction={createItemAction} />
              ) : undefined
            }
          />
        ) : (
          <>
            <TableToolbar
              path={path}
              scopeValue={scopeValue}
              config={config}
              search={search}
              href={href}
              exportHref={exportHref}
              archived={archived}
              canCreate={!selected?.archivedAt && !archived}
              views={views}
              selectedView={selectedView}
              admin={admin}
              statuses={statuses}
              members={members}
              createView={change.bind(null, 'create')}
              updateView={change.bind(null, 'update')}
              removeView={change.bind(null, 'delete')}
              createItem={createItemAction}
            />
            <WorkTable
              key={href}
              {...{ project, scope, statuses, members, iterations, config, result, archived, href }}
              mutate={tableMutation.bind(null, projectId)}
            />
          </>
        )}
      </main>
    </div>
  );
}

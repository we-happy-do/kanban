import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { DomainError } from '@/shared/contracts';
import { getProject, listProjectMembers, requireProject } from '@/server/projects/access';
import { listProjectItemTemplates } from '@/server/projects/item-templates';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { getProjectWorkflowConfig } from '@/server/work-items/workflows';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { queryTable } from '@/server/views/queries';
import { queryBoard } from '@/server/views/board';
import { queryTimeline } from '@/server/views/timeline';
import { formatQuickFilters, parseQuickFilters } from '@/server/views/quick-filters';
import { parseTimelineGroupBy, parseTimelineScale } from '@/shared/timeline-model';
import { Board } from '@/ui/board/board';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { listViews, resolveScope, urlScope, viewSelection } from '@/server/views/preferences';
import { TableToolbar } from '@/ui/table/toolbar';
import { WorkTable } from '@/ui/table/work-table';
import { TimelineView } from '@/ui/timeline/timeline-view';
import { tableMutation } from '@/actions/table';
import { resolveEffectiveViewConfig } from '@/shared/view-config';
import { ArchivedProjectBanner } from '@/ui/workspace/archived-project-banner';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '@/actions/session';
import {
  changeArchiveInlineAction,
  createItemInline,
  getItemDetailAction,
  manageProjectStatus,
  saveItemInlineAction,
  updateBoardStatus,
} from '@/actions/project';
import { changeSavedView, setScopeAction } from '@/actions/project-views';

type Query = {
  scope?: string;
  error?: string;
  config?: string;
  q?: string;
  qf?: string;
  archived?: string;
  cursor?: string;
  view?: string;
  tab?: string;
  lanes?: string;
  scale?: string;
  group?: string;
  item?: string;
};
type Props = { params: Promise<{ projectId: string }>; searchParams: Promise<Query> };
export default async function ProjectPage({ params, searchParams }: Props) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const {
    scope: raw,
    error,
    config: rawConfig,
    q,
    qf: rawQf,
    archived: archive,
    cursor,
    view,
    tab,
    lanes,
    scale: rawScale,
    group: rawGroup,
    item: rawItem,
  } = await searchParams;
  const requestedItemId = typeof rawItem === 'string' && rawItem.trim() ? rawItem.trim() : null;
  const timelineTab = tab === 'timeline';
  const boardTab = !timelineTab && tab === 'board';
  const activeTab = timelineTab ? ('timeline' as const) : boardTab ? ('board' as const) : ('table' as const);
  const swimlanes = lanes === '1';
  const scale = parseTimelineScale(rawScale);
  const group = parseTimelineGroupBy(rawGroup);
  const search = typeof q === 'string' ? q.slice(0, 240) : '';
  const quickFilters = parseQuickFilters(rawQf);
  const qf = formatQuickFilters(quickFilters) ?? undefined;
  const archived = !boardTab && !timelineTab && archive === '1';
  const notVisible = (problem: unknown): never => {
    if (problem instanceof DomainError && problem.code === 'not_found') notFound();
    throw problem;
  };
  const [scope, views] = await Promise.all([
    Promise.resolve().then(() => resolveScope(actor, projectId, urlScope(raw))),
    listViews(actor, projectId),
  ]).catch(notVisible);
  const { selected: selectedView, unavailable, custom, config } = viewSelection(views, view, rawConfig);
  const isDefaultView = !selectedView && (!custom || unavailable);
  const tableInput = { config, search, archived, quickFilters, layout: 'hierarchy' as const, isDefaultView };
  const boardInput = { filters: config.filters, search, quickFilters, swimlanes };
  const timelineInput = { filters: config.filters, search, quickFilters };
  const loadView = async (anchor?: string) =>
    timelineTab
      ? queryTimeline(actor, projectId, scope, timelineInput)
      : boardTab
        ? queryBoard(actor, projectId, scope, { ...boardInput, cursor: anchor })
        : queryTable(actor, projectId, scope, { ...tableInput, cursor: anchor });
  const [project, iterations, statuses, members, customFields, result, admin, workflow, itemTemplates] =
    await Promise.all([
      getProject(actor, projectId),
      listIterations(actor, projectId),
      listStatuses(actor, projectId),
      listProjectMembers(actor, projectId),
      listCustomFields(actor, projectId),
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
      getProjectWorkflowConfig(actor, projectId),
      listProjectItemTemplates(actor, projectId),
    ]).catch(notVisible);
  const effectiveConfig = resolveEffectiveViewConfig(config, customFields, isDefaultView);
  const selected = scope.kind === 'iteration' ? iterations.find((i) => i.id === scope.iterationId) : undefined;
  const path = `/projects/${projectId}`;
  const scopeValue = scope.kind === 'iteration' ? scope.iterationId : 'backlog';
  const query = new URLSearchParams({ scope: scopeValue });
  if (selectedView) query.set('view', selectedView.id);
  if (custom && !unavailable) query.set('config', JSON.stringify(custom));
  if (search) query.set('q', search);
  if (qf) query.set('qf', qf);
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
  const timelineHref = (() => {
    const next = new URLSearchParams(query);
    next.delete('cursor');
    next.delete('archived');
    next.delete('lanes');
    next.set('tab', 'timeline');
    if (scale !== 'week') next.set('scale', scale);
    if (group !== 'hierarchy') next.set('group', group);
    return `${path}?${next}`;
  })();
  const at = {
    scope: scopeValue,
    q: search,
    qf,
    archived,
    view: selectedView?.id,
    override: unavailable ? undefined : (custom ?? undefined),
    tab: activeTab,
    swimlanes,
    scale: timelineTab && scale !== 'week' ? scale : undefined,
    group: timelineTab && group !== 'hierarchy' ? group : undefined,
  };
  const change = changeSavedView.bind(null, projectId, at, effectiveConfig, selectedView);
  const tabHrefs = {
    table: tabHref(false),
    board: tabHref(true),
    timeline: timelineHref,
    stats: scope.kind === 'iteration' ? `${path}/stats?scope=${scopeValue}` : undefined,
    changes: `${path}/changes?scope=${scopeValue}`,
  };
  const projectArchived = Boolean(project.archivedAt);
  const canCreate = !projectArchived && !selected?.archivedAt && !archived;
  const createItemAction = createItemInline.bind(null, projectId, scope);
  const todayIso = new Date().toISOString().slice(0, 10);
  const drawerDetail = requestedItemId
    ? await loadItemDetailPayload(actor, projectId, requestedItemId).catch((problem) => {
        if (problem instanceof DomainError && problem.code === 'not_found') return null;
        throw problem;
      })
    : null;
  return (
    <div className="ws-page">
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab={activeTab}
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, at)}
      />
      <main className="ws-main">
        {projectArchived && <ArchivedProjectBanner projectId={projectId} admin={admin} />}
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
            pageKey={cursor ?? ''}
            board={result}
            project={project}
            statuses={statuses}
            workflow={workflow}
            members={members}
            customFields={customFields}
            admin={admin}
            swimlanes={swimlanes}
            ignoredFilter={!!effectiveConfig.filters.statusIds?.length}
            config={effectiveConfig}
            search={search}
            quickFilters={quickFilters}
            href={tabHref(true, swimlanes, cursor)}
            today={todayIso}
            firstHref={cursor ? tabHref(true) : undefined}
            nextHref={result.nextCursor ? tabHref(true, swimlanes, result.nextCursor) : undefined}
            toggleHref={tabHref(true, !swimlanes)}
            changeStatus={updateBoardStatus.bind(null, projectId)}
            manageStatus={admin && !projectArchived ? manageProjectStatus.bind(null, projectId) : undefined}
            readOnly={projectArchived}
            canCreate={!projectArchived && !selected?.archivedAt}
            createItem={createItemAction}
            itemTemplates={itemTemplates}
          />
        ) : 'edges' in result ? (
          <TimelineView
            project={project}
            iteration={selected}
            result={result}
            scale={scale}
            group={group}
            statuses={statuses}
            workflow={workflow}
            members={members}
            customFields={customFields}
            config={effectiveConfig}
            search={search}
            quickFilters={quickFilters}
            href={timelineHref}
            readOnly={projectArchived}
            canCreate={!projectArchived && !selected?.archivedAt}
            createItem={createItemAction}
            itemTemplates={itemTemplates}
          />
        ) : (
          <>
            <TableToolbar
              project={project}
              path={path}
              scopeValue={scopeValue}
              config={effectiveConfig}
              search={search}
              quickFilters={quickFilters}
              href={href}
              exportHref={exportHref}
              archived={archived}
              readOnly={projectArchived}
              canCreate={canCreate}
              views={views}
              selectedView={selectedView}
              admin={admin}
              statuses={statuses}
              workflow={workflow}
              members={members}
              customFields={customFields}
              itemTemplates={itemTemplates}
              createView={change.bind(null, 'create')}
              updateView={change.bind(null, 'update')}
              removeView={change.bind(null, 'delete')}
              createItem={createItemAction}
            />
            <WorkTable
              key={href}
              {...{
                project,
                scope,
                statuses,
                members,
                iterations,
                config: effectiveConfig,
                result,
                archived,
                readOnly: projectArchived,
                canCreate,
                href,
                workflow,
                customFields,
                itemTemplates,
              }}
              mutate={tableMutation.bind(null, projectId)}
              createItem={createItemAction}
            />
          </>
        )}
      </main>
      <Suspense fallback={null}>
        <ItemDetailDrawer
          projectId={project.id}
          initialItemId={requestedItemId}
          initialDetail={drawerDetail}
          loadDetailAction={getItemDetailAction.bind(null, project.id)}
          saveAction={saveItemInlineAction.bind(null, project.id)}
          archiveAction={changeArchiveInlineAction.bind(null, project.id)}
        />
      </Suspense>
    </div>
  );
}

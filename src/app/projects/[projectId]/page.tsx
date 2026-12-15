import { WorkspaceFrame } from '@/app/workspace-frame';
import { getRequestLocale } from '@/app/locale';
import { translate } from '@/shared/i18n';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { DomainError } from '@/shared/contracts';
import { withProjectAccessScope } from '@/server/projects/access';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import { loadItemDetailDynamic } from '@/server/work-items/detail';
import { queryTable } from '@/server/views/queries';
import { queryBoard } from '@/server/views/board';
import { queryTimeline } from '@/server/views/timeline';
import { formatQuickFilters, parseQuickFilters } from '@/server/views/quick-filters';
import { parseTimelineGroupBy, parseTimelineScale } from '@/shared/timeline-model';
import { Board } from '@/ui/board/board';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { resolveScope, urlScope, viewSelection } from '@/server/views/preferences';
import { TableWorkspaceShell } from '@/ui/table/table-workspace-shell';
import { TimelineView } from '@/ui/timeline/timeline-view';
import { tableMutation } from '@/actions/table';
import { resolveEffectiveViewConfig, defaultView } from '@/shared/view-config';
import { ArchivedProjectBanner } from '@/ui/workspace/archived-project-banner';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '@/actions/session';
import { getItemDetailFastAction } from '@/actions/item-detail';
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
  const [
    actor,
    locale,
    { projectId },
    {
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
    },
  ] = await Promise.all([requirePageActor(), getRequestLocale(), params, searchParams]);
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
  const {
    scope,
    views,
    selectedView,
    unavailable,
    custom,
    config,
    isDefaultView,
    project,
    iterations,
    statuses,
    members,
    customFields,
    result,
    admin,
    workspaceAdmin,
    workflow,
    itemTemplates,
    drawerDynamic,
  } = await withProjectAccessScope(async () => {
    const explicitScope = urlScope(raw);
    const metaPromise = loadProjectWorkspaceMeta(actor, projectId, {
      includeViews: activeTab === 'table' || Boolean(view),
      includeItemTemplates: true,
    });
    const drawerPromise = requestedItemId
      ? loadItemDetailDynamic(actor, projectId, requestedItemId).catch((problem) => {
          if (problem instanceof DomainError && problem.code === 'not_found') return null;
          throw problem;
        })
      : Promise.resolve(null);
    drawerPromise.catch(() => {});

    const canParallelizeView = Boolean(explicitScope && !view && !rawConfig);
    const buildViewLoader = (
      targetScope: Awaited<ReturnType<typeof resolveScope>>,
      targetConfig: typeof defaultView,
      isDefault: boolean,
    ) => {
      const tableInput = {
        config: targetConfig,
        search,
        archived,
        quickFilters,
        layout: 'hierarchy' as const,
        isDefaultView: isDefault,
      };
      const boardInput = { filters: targetConfig.filters, search, quickFilters, swimlanes };
      const timelineInput = { filters: targetConfig.filters, search, quickFilters };
      const run = async (anchor?: string) =>
        timelineTab
          ? queryTimeline(actor, projectId, targetScope, timelineInput)
          : boardTab
            ? queryBoard(actor, projectId, targetScope, { ...boardInput, cursor: anchor })
            : queryTable(actor, projectId, targetScope, { ...tableInput, cursor: anchor });
      return run(cursor).catch((problem) => {
        if (cursor && problem instanceof DomainError && problem.code === 'invalid') return run();
        throw problem;
      });
    };

    const speculativeViewPromise =
      canParallelizeView && explicitScope ? buildViewLoader(explicitScope, defaultView, true) : null;
    speculativeViewPromise?.catch(() => {});

    const [meta, resolvedScope] = await Promise.all([
      metaPromise,
      explicitScope
        ? metaPromise.then((m) => {
            if (explicitScope.kind === 'iteration' && !m.iterations.some((i) => i.id === explicitScope.iterationId)) {
              throw new DomainError('not_found');
            }
            return explicitScope;
          })
        : resolveScope(actor, projectId),
    ]);

    const sel = viewSelection(meta.views, view, rawConfig);
    const defaultViewFlag = !sel.selected && (!sel.custom || sel.unavailable);

    const [resolvedDrawerDynamic, resolvedResult] = await Promise.all([
      drawerPromise,
      speculativeViewPromise ?? buildViewLoader(resolvedScope, sel.config, defaultViewFlag),
    ]);

    return {
      scope: resolvedScope,
      views: meta.views,
      selectedView: sel.selected,
      unavailable: sel.unavailable,
      custom: sel.custom,
      config: sel.config,
      isDefaultView: defaultViewFlag,
      project: meta.project,
      iterations: meta.iterations,
      statuses: meta.statuses,
      members: meta.members,
      customFields: meta.customFields,
      result: resolvedResult,
      admin: meta.isProjectAdmin,
      workspaceAdmin: meta.isWorkspaceAdmin,
      workflow: meta.workflow,
      itemTemplates: meta.itemTemplates,
      drawerDynamic: resolvedDrawerDynamic,
    };
  }).catch(notVisible);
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
  const drawerSharedContext = {
    project,
    statuses,
    members,
    iterations,
    workflow,
    customFields,
    currentUserId: actor.userId,
    isProjectAdmin: members.some((member) => member.id === actor.userId && member.active && member.role === 'admin'),
  };
  const drawerDetail = drawerDynamic ? { ...drawerDynamic, ...drawerSharedContext } : null;
  return (
    <WorkspaceFrame
      actor={actor}
      projectId={projectId}
      canAdmin={workspaceAdmin}
      className={activeTab === 'table' ? 'ws-page-fit md:flex md:h-dvh md:flex-col' : ''}
    >
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab={activeTab}
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, at)}
      />
      <div className={activeTab === 'table' ? 'md:flex md:min-h-0 md:flex-1' : undefined}>
        <main
          className={activeTab === 'table' ? 'ws-main md:flex md:min-h-0 md:min-w-0 md:flex-1 md:flex-col' : 'ws-main'}
        >
          {projectArchived && <ArchivedProjectBanner projectId={projectId} admin={admin} />}
          {unavailable && (
            <p role="alert" className="ws-alert">
              {translate(locale, 'shl.pj.viewUnavailable')}
            </p>
          )}
          {(error || (rawConfig && !custom)) && (
            <p role="alert" className="ws-alert">
              {translate(locale, 'shl.pj.configInvalid')}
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
            <TableWorkspaceShell
              toolbarProps={{
                project,
                path,
                scopeValue,
                config: effectiveConfig,
                search,
                quickFilters,
                href,
                exportHref,
                archived,
                readOnly: projectArchived,
                canCreate,
                views,
                selectedView,
                admin,
                statuses,
                workflow,
                members,
                customFields,
                itemTemplates,
                createView: change.bind(null, 'create'),
                updateView: change.bind(null, 'update'),
                removeView: change.bind(null, 'delete'),
                createItem: createItemAction,
              }}
              tableProps={{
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
                mutate: tableMutation.bind(null, projectId),
                createItem: createItemAction,
              }}
            />
          )}
        </main>
        <Suspense fallback={null}>
          <ItemDetailDrawer
            placement={activeTab === 'table' ? 'inline' : 'overlay'}
            projectId={project.id}
            initialItemId={requestedItemId}
            initialDetail={drawerDetail}
            sharedContext={drawerSharedContext}
            loadDetailAction={getItemDetailAction.bind(null, project.id)}
            loadDynamicDetailAction={getItemDetailFastAction.bind(null, project.id)}
            saveAction={saveItemInlineAction.bind(null, project.id)}
            archiveAction={changeArchiveInlineAction.bind(null, project.id)}
          />
        </Suspense>
      </div>
    </WorkspaceFrame>
  );
}

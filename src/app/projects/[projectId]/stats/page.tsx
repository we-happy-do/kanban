import { WorkspaceFrame } from '@/app/workspace-frame';
import { getRequestLocale } from '@/app/locale';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { DomainError, idSchema, typeFilterSchema } from '@/shared/contracts';
import { translate } from '@/shared/i18n';
import { withProjectAccessScope } from '@/server/projects/access';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import {
  getIterationAnalytics,
  listAnalyticsDrilldownItems,
  type AnalyticsPeriod,
  type AnalyticsUnit,
  type DrilldownFilter,
} from '@/server/reporting/analytics';
import { loadItemDetailDynamic } from '@/server/work-items/detail';
import { resolveScope, urlScope } from '@/server/views/preferences';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { ProjectStatsDashboard } from '@/ui/reporting/project-stats-dashboard';
import { ArchivedProjectBanner } from '@/ui/workspace/archived-project-banner';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '@/actions/session';
import { getItemDetailFastAction } from '@/actions/item-detail';
import { changeArchiveInlineAction, getItemDetailAction, saveItemInlineAction } from '@/actions/project';
import { setScopeAction } from '@/actions/project-views';

type Search = {
  scope?: string;
  type?: string;
  period?: string;
  month?: string;
  week?: string;
  unit?: string;
  a?: string;
  filter?: string;
  completed?: string;
  cursor?: string;
  item?: string;
};

const VALID_PERIODS = new Set<AnalyticsPeriod>(['iteration', 'month', 'week']);
const VALID_FILTERS = new Set<DrilldownFilter>(['all', 'completed', 'open', 'overdue', 'unscheduled', 'unestimated']);
const ISO_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parsePeriod(raw?: string): AnalyticsPeriod {
  return raw && VALID_PERIODS.has(raw as AnalyticsPeriod) ? (raw as AnalyticsPeriod) : 'iteration';
}

function parseUnit(raw?: string): AnalyticsUnit | undefined {
  if (raw === 'days' || raw === 'count') return raw;
  return undefined;
}

function parseMonth(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return ISO_MONTH_RE.test(trimmed) ? trimmed : undefined;
}

function parseIsoDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return undefined;
  }
  return trimmed;
}

function parseDrilldownFilter(rawFilter?: string, rawCompleted?: string): DrilldownFilter | undefined {
  if (rawFilter && VALID_FILTERS.has(rawFilter as DrilldownFilter)) {
    return rawFilter as DrilldownFilter;
  }
  if (rawCompleted === '1') {
    return 'completed';
  }
  return undefined;
}

export default async function StatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Search>;
}) {
  const [actor, { projectId }, query, locale] = await Promise.all([
    requirePageActor(),
    params,
    searchParams,
    getRequestLocale(),
  ]);
  const missing = (error: unknown): never => {
    if (error instanceof DomainError) notFound();
    throw error;
  };
  const type = typeFilterSchema.safeParse(query.type).data ?? 'task';
  const period = parsePeriod(query.period);
  const validMonth = period === 'month' ? parseMonth(query.month) : undefined;
  const validWeek = period === 'week' ? parseIsoDate(query.week) : undefined;
  const explicitUnit = parseUnit(query.unit);
  const parsedFilter = parseDrilldownFilter(query.filter, query.completed);
  const requestedItemId = idSchema.safeParse(query.item).data ?? null;
  const path = `/projects/${projectId}`;

  const { scope, meta, analytics, drawerDynamic } = await withProjectAccessScope(async () => {
    const explicitScope = urlScope(query.scope);
    const metaPromise = loadProjectWorkspaceMeta(actor, projectId);
    metaPromise.catch(() => {});
    const drawerPromise = requestedItemId
      ? loadItemDetailDynamic(actor, projectId, requestedItemId).catch((problem) => {
          if (problem instanceof DomainError && problem.code === 'not_found') return null;
          throw problem;
        })
      : Promise.resolve(null);
    drawerPromise.catch(() => {});

    if (explicitScope?.kind === 'iteration') {
      const [m, loadedAnalytics, loadedDrawer] = await Promise.all([
        metaPromise,
        getIterationAnalytics(actor, projectId, explicitScope.iterationId, {
          period,
          month: validMonth,
          week: validWeek,
          type,
          unit: explicitUnit,
        }),
        drawerPromise,
      ]);
      return { scope: explicitScope, meta: m, analytics: loadedAnalytics, drawerDynamic: loadedDrawer };
    }

    const resolvedScope = explicitScope ? explicitScope : await resolveScope(actor, projectId);
    if (resolvedScope.kind === 'backlog') {
      const m = await metaPromise;
      return { scope: resolvedScope, meta: m, analytics: null, drawerDynamic: null };
    }

    const [m, loadedAnalytics, loadedDrawer] = await Promise.all([
      metaPromise,
      getIterationAnalytics(actor, projectId, resolvedScope.iterationId, {
        period,
        month: validMonth,
        week: validWeek,
        type,
        unit: explicitUnit,
      }),
      drawerPromise,
    ]);
    return { scope: resolvedScope, meta: m, analytics: loadedAnalytics, drawerDynamic: loadedDrawer };
  }).catch(missing);

  if (scope.kind === 'backlog' || !analytics) {
    return (
      <WorkspaceFrame actor={actor} projectId={projectId} canAdmin={meta.isWorkspaceAdmin} className="app-auth-shell">
        <main className="app-card report-notice-card">
          <div className="app-card-body report-notice-body">
            <h1 className="report-notice-title">{translate(locale, 'reporting.backlogNotice')}</h1>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <Link href={`${path}?scope=backlog`} className="ws-btn ws-btn-primary">
                {translate(locale, 'reporting.backToBacklog')}
              </Link>
              <Link href={`/workload?projects=${projectId}`} className="ws-btn">
                {translate(locale, 'reporting.viewTeamWorkload')}
              </Link>
            </div>
          </div>
        </main>
      </WorkspaceFrame>
    );
  }

  const { iterationId } = scope;
  const {
    project,
    iterations,
    statuses,
    members,
    workflow,
    customFields,
    isProjectAdmin: admin,
    isWorkspaceAdmin: workspaceAdmin,
  } = meta;
  const drawerSharedContext = {
    project,
    statuses,
    members,
    iterations,
    workflow,
    customFields,
    currentUserId: actor.userId,
    isProjectAdmin: admin,
  };
  const drawerDetail = drawerDynamic ? { ...drawerDynamic, ...drawerSharedContext } : null;

  const selectedAssignee = query.a === 'unassigned' ? null : query.a;
  const selectedMember =
    selectedAssignee === undefined ? null : (analytics.members.find((m) => m.assigneeId === selectedAssignee) ?? null);
  const activeFilter: DrilldownFilter = parsedFilter ?? 'all';
  const drilldownActive = selectedMember !== null || (parsedFilter !== undefined && parsedFilter !== 'all');

  const details = drilldownActive
    ? await listAnalyticsDrilldownItems(actor, projectId, iterationId, {
        period,
        month: validMonth,
        week: validWeek,
        type,
        assigneeId: selectedMember ? selectedMember.assigneeId : undefined,
        filter: activeFilter,
        cursor: query.cursor,
      }).catch((error) => {
        if (error instanceof DomainError && error.code === 'invalid') {
          return listAnalyticsDrilldownItems(actor, projectId, iterationId, {
            period,
            month: validMonth,
            week: validWeek,
            type,
            assigneeId: selectedMember ? selectedMember.assigneeId : undefined,
            filter: activeFilter,
          });
        }
        return missing(error);
      })
    : null;

  const tabHrefs = {
    table: `${path}?scope=${iterationId}`,
    board: `${path}?scope=${iterationId}&tab=board`,
    timeline: `${path}?scope=${iterationId}&tab=timeline`,
    stats: `${path}/stats?scope=${iterationId}`,
    changes: `${path}/changes?scope=${iterationId}`,
  };

  return (
    <WorkspaceFrame actor={actor} projectId={projectId} canAdmin={workspaceAdmin}>
      <ProjectHeader
        project={project}
        scope={scope}
        iterations={iterations}
        activeTab="stats"
        admin={admin}
        tabHrefs={tabHrefs}
        switchScope={setScopeAction.bind(null, projectId, {
          scope: iterationId,
          tab: 'stats',
          type,
          period,
          unit: explicitUnit,
        })}
      />
      <main className="ws-main report-main">
        {project.archivedAt !== null && <ArchivedProjectBanner projectId={project.id} admin={admin} />}
        <ProjectStatsDashboard
          project={{ id: project.id, code: project.code, name: project.name, archived: project.archivedAt !== null }}
          analytics={analytics}
          statuses={statuses}
          queryState={{
            scope: iterationId,
            type,
            period,
            month: validMonth ?? analytics.range.month ?? undefined,
            week: validWeek ?? analytics.range.weekStart ?? undefined,
            explicitUnit,
            assigneeParam: selectedMember ? (selectedMember.assigneeId ?? 'unassigned') : undefined,
            filter: parsedFilter,
            cursor: query.cursor,
          }}
          selectedMember={selectedMember}
          activeFilter={activeFilter}
          drilldownActive={drilldownActive}
          details={details}
        />
      </main>
      <Suspense fallback={null}>
        <ItemDetailDrawer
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
    </WorkspaceFrame>
  );
}

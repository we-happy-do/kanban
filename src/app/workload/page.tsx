import { getRequestLocale } from '@/app/locale';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { translate } from '@/shared/i18n';
import { Suspense } from 'react';
import { DomainError, idSchema, typeFilterSchema, type Id } from '@/shared/contracts';
import { withWorkloadScopeCache } from '@/server/reporting/workload-cache';
import {
  getTeamWorkload,
  listWorkloadDrilldownItems,
  type TeamWorkloadResult,
  type WorkloadMemberRow,
  type WorkloadPeriod,
  type WorkloadStatusScope,
} from '@/server/reporting/workload';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { WorkloadDashboard, type WorkloadAlertFilter } from '@/ui/workload/workload-dashboard';
import { getPageWorkspaceAdmin, requirePageActor } from '@/actions/session';
import {
  changeWorkloadItemArchiveAction,
  getWorkloadItemDetailAction,
  saveCapacityConfigAction,
  saveWorkloadItemAction,
} from '@/actions/workload';

type Query = {
  period?: string;
  month?: string;
  week?: string;
  projects?: string;
  type?: string;
  status?: string;
  onlyOverloaded?: string;
  member?: string;
  weekIdx?: string;
  projectId?: string;
  alert?: string;
  drawerProject?: string;
  item?: string;
};

const ISO_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parsePeriod(raw?: string): WorkloadPeriod {
  return raw === 'week' ? 'week' : 'month';
}

function parseStatusScope(raw?: string): WorkloadStatusScope {
  return raw === 'open' ? 'open' : 'active';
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

function parseProjectIds(raw?: string): Id[] {
  if (!raw) return [];
  const ids: Id[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const parsed = idSchema.safeParse(trimmed);
    if (parsed.success && !ids.includes(parsed.data)) {
      ids.push(parsed.data);
    }
  }
  return ids;
}

function parseMember(raw?: string): Id | 'unassigned' | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === 'unassigned') return 'unassigned';
  const parsed = idSchema.safeParse(trimmed);
  return parsed.success ? parsed.data : null;
}

function parseWeekIdx(raw?: string): number | null {
  if (!raw) return null;
  const num = Number(raw.trim());
  if (!Number.isInteger(num) || num < 1 || num > 6) return null;
  return num;
}

function parseAlert(raw?: string): WorkloadAlertFilter | null {
  if (raw === 'unscheduled' || raw === 'unestimated') return raw;
  return null;
}

export default async function WorkloadPage({ searchParams }: { searchParams: Promise<Query> }) {
  const [actor, workspaceAdmin, locale, params] = await Promise.all([
    requirePageActor(),
    getPageWorkspaceAdmin(),
    getRequestLocale(),
    searchParams,
  ]);

  const period = parsePeriod(params.period);
  const validMonth = period === 'month' ? parseMonth(params.month) : undefined;
  const validWeek = period === 'week' ? parseIsoDate(params.week) : undefined;
  const requestedProjectIds = parseProjectIds(params.projects);
  const type = typeFilterSchema.safeParse(params.type).data ?? 'all';
  const statusScope = parseStatusScope(params.status);
  const onlyOverloaded = params.onlyOverloaded === '1';

  const requestedAlert = parseAlert(params.alert);
  const requestedMember = requestedAlert ? null : parseMember(params.member);
  const requestedWeekIdx = requestedAlert || period !== 'month' ? null : parseWeekIdx(params.weekIdx);
  const requestedProjectId = requestedAlert ? null : (idSchema.safeParse(params.projectId?.trim()).data ?? null);

  const requestedDrawerProject = idSchema.safeParse(params.drawerProject?.trim()).data ?? null;
  const requestedItemId = idSchema.safeParse(params.item?.trim()).data ?? null;

  const {
    workload,
    activeModalMembers,
    validMember,
    validWeekIdx,
    effectiveProjectId,
    effectiveMemberKey,
    drilldownItems,
    drawerDetail,
  } = await withWorkloadScopeCache(async () => {
    const [workloadRaw, loadedDrawerDetail] = await Promise.all([
      getTeamWorkload(actor, {
        period,
        month: validMonth,
        week: validWeek,
        projectIds: requestedProjectIds.length > 0 ? requestedProjectIds : undefined,
        type,
        statusScope,
        onlyOverloaded: false,
      }),
      requestedDrawerProject && requestedItemId
        ? loadItemDetailPayload(actor, requestedDrawerProject, requestedItemId).catch((error) => {
            if (
              error instanceof DomainError &&
              (error.code === 'not_found' || error.code === 'forbidden' || error.code === 'invalid')
            ) {
              return null;
            }
            throw error;
          })
        : Promise.resolve(null),
    ]);

    const modalMembers = workloadRaw.members
      .filter((m): m is WorkloadMemberRow & { assigneeId: Id } => m.active && m.assigneeId !== null)
      .map((m) => ({ userId: m.assigneeId, displayName: m.displayName }));

    const resolvedWorkload: TeamWorkloadResult = onlyOverloaded
      ? {
          ...workloadRaw,
          onlyOverloaded: true,
          members: workloadRaw.members.filter((m) => m.active && m.status === 'overloaded'),
        }
      : workloadRaw;

    const resolvedValidMember: Id | 'unassigned' | null =
      requestedMember !== null &&
      resolvedWorkload.members.some((m) => (m.assigneeId ?? 'unassigned') === requestedMember)
        ? requestedMember
        : null;

    const memberExcluded = requestedMember !== null && resolvedValidMember === null;

    const resolvedValidWeekIdx =
      !memberExcluded &&
      requestedWeekIdx !== null &&
      resolvedWorkload.weekColumns.some((w) => w.index === requestedWeekIdx)
        ? requestedWeekIdx
        : null;

    const resolvedEffectiveProjectId =
      requestedProjectId && resolvedWorkload.selectedProjectIds.includes(requestedProjectId)
        ? requestedProjectId
        : null;

    const hasExplicitDrilldown = Boolean(
      requestedAlert ||
      resolvedValidMember !== null ||
      resolvedValidWeekIdx !== null ||
      resolvedEffectiveProjectId !== null,
    );

    const defaultMemberKey: Id | 'unassigned' | null =
      !hasExplicitDrilldown && resolvedWorkload.members.length > 0
        ? (resolvedWorkload.members[0]!.assigneeId ?? 'unassigned')
        : null;

    const resolvedEffectiveMemberKey = requestedAlert ? null : (resolvedValidMember ?? defaultMemberKey);

    const loadedDrilldownItems =
      resolvedWorkload.selectedProjectIds.length > 0 &&
      (requestedAlert !== null ||
        resolvedEffectiveMemberKey !== null ||
        resolvedEffectiveProjectId !== null ||
        resolvedValidWeekIdx !== null)
        ? await listWorkloadDrilldownItems(actor, {
            period: resolvedWorkload.period,
            month: resolvedWorkload.period === 'month' ? resolvedWorkload.month : undefined,
            week: resolvedWorkload.period === 'week' ? resolvedWorkload.weekStart : undefined,
            projectIds: resolvedWorkload.selectedProjectIds,
            type: resolvedWorkload.type,
            statusScope: resolvedWorkload.statusScope,
            member: resolvedEffectiveMemberKey ?? undefined,
            weekIndex: resolvedValidWeekIdx ?? undefined,
            projectId: resolvedEffectiveProjectId ?? undefined,
            alert: requestedAlert ?? undefined,
          })
        : [];

    return {
      workload: resolvedWorkload,
      activeModalMembers: modalMembers,
      validMember: resolvedValidMember,
      validWeekIdx: resolvedValidWeekIdx,
      effectiveProjectId: resolvedEffectiveProjectId,
      effectiveMemberKey: resolvedEffectiveMemberKey,
      drilldownItems: loadedDrilldownItems,
      drawerDetail: loadedDrawerDetail,
    };
  });

  const effectiveProjectsParam =
    workload.selectedProjectIds.length > 0 && workload.selectedProjectIds.length < workload.visibleProjects.length
      ? workload.selectedProjectIds
      : [];

  return (
    <WorkspaceFrame
      actor={actor}
      canAdmin={workspaceAdmin}
      visibleIds={workload.visibleProjects.map((project) => project.id)}
    >
      <AppTopBar title={translate(locale, 'app.title')} />
      <main className="wl-container">
        <Suspense fallback={null}>
          <WorkloadDashboard
            workload={workload}
            activeModalMembers={activeModalMembers}
            queryState={{
              period: workload.period,
              month: workload.month,
              week: workload.weekStart,
              projectsParam: effectiveProjectsParam,
              type: workload.type,
              status: workload.statusScope,
              onlyOverloaded: workload.onlyOverloaded,
              member: validMember,
              weekIdx: validWeekIdx,
              projectId: effectiveProjectId,
              alert: requestedAlert,
            }}
            effectiveMemberKey={effectiveMemberKey}
            drilldownItems={drilldownItems}
            initialDrawerProjectId={requestedDrawerProject}
            initialItemId={requestedItemId}
            initialDetail={drawerDetail}
            saveCapacityAction={saveCapacityConfigAction}
            loadDetailAction={getWorkloadItemDetailAction}
            saveDetailAction={saveWorkloadItemAction}
            archiveDetailAction={changeWorkloadItemArchiveAction}
          />
        </Suspense>
      </main>
    </WorkspaceFrame>
  );
}

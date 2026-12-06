import Link from 'next/link';
import { Suspense } from 'react';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/workload/workload.css';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { DomainError, idSchema, typeFilterSchema, type Id } from '@/server/contracts';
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
import { signOut } from '../auth-actions';
import { requirePageActor } from '../login/session';
import {
  changeWorkloadItemArchiveAction,
  getWorkloadItemDetailAction,
  saveCapacityConfigAction,
  saveWorkloadItemAction,
} from './actions';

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
  const actor = await requirePageActor();
  const params = await searchParams;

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

  const [workloadRaw, admin, drawerDetail] = await Promise.all([
    getTeamWorkload(actor, {
      period,
      month: validMonth,
      week: validWeek,
      projectIds: requestedProjectIds.length > 0 ? requestedProjectIds : undefined,
      type,
      statusScope,
      onlyOverloaded: false,
    }),
    canAdministerWorkspace(actor),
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

  const activeModalMembers = workloadRaw.members
    .filter((m): m is WorkloadMemberRow & { assigneeId: Id } => m.active && m.assigneeId !== null)
    .map((m) => ({ userId: m.assigneeId, displayName: m.displayName }));

  const workload: TeamWorkloadResult = onlyOverloaded
    ? {
        ...workloadRaw,
        onlyOverloaded: true,
        members: workloadRaw.members.filter((m) => m.active && m.status === 'overloaded'),
      }
    : workloadRaw;

  const validMember: Id | 'unassigned' | null =
    requestedMember !== null && workload.members.some((m) => (m.assigneeId ?? 'unassigned') === requestedMember)
      ? requestedMember
      : null;

  const memberExcluded = requestedMember !== null && validMember === null;

  const validWeekIdx =
    !memberExcluded && requestedWeekIdx !== null && workload.weekColumns.some((w) => w.index === requestedWeekIdx)
      ? requestedWeekIdx
      : null;

  const effectiveProjectId =
    requestedProjectId && workload.selectedProjectIds.includes(requestedProjectId) ? requestedProjectId : null;

  const hasExplicitDrilldown = Boolean(
    requestedAlert || validMember !== null || validWeekIdx !== null || effectiveProjectId !== null,
  );

  const defaultMemberKey: Id | 'unassigned' | null =
    !hasExplicitDrilldown && workload.members.length > 0 ? (workload.members[0]!.assigneeId ?? 'unassigned') : null;

  const effectiveMemberKey = requestedAlert ? null : (validMember ?? defaultMemberKey);

  const drilldownItems =
    workload.selectedProjectIds.length > 0 &&
    (requestedAlert !== null || effectiveMemberKey !== null || effectiveProjectId !== null || validWeekIdx !== null)
      ? await listWorkloadDrilldownItems(actor, {
          period: workload.period,
          month: workload.period === 'month' ? workload.month : undefined,
          week: workload.period === 'week' ? workload.weekStart : undefined,
          projectIds: workload.selectedProjectIds,
          type: workload.type,
          statusScope: workload.statusScope,
          member: effectiveMemberKey ?? undefined,
          weekIndex: validWeekIdx ?? undefined,
          projectId: effectiveProjectId ?? undefined,
          alert: requestedAlert ?? undefined,
        })
      : [];

  const effectiveProjectsParam =
    workload.selectedProjectIds.length > 0 && workload.selectedProjectIds.length < workload.visibleProjects.length
      ? workload.selectedProjectIds
      : [];

  return (
    <div className="ws-page">
      <AppTopBar
        title="团队项目管理"
        actions={
          <>
            <Link href="/my-tasks" className="ws-btn">
              我的工作台
            </Link>
            <Link href="/projects" className="ws-btn">
              我的项目
            </Link>
            <Link href="/workload" className="ws-btn ws-btn-primary" aria-current="page">
              团队人力
            </Link>
            {admin && (
              <Link href="/admin" className="ws-btn">
                工作区管理
              </Link>
            )}
            <form action={signOut}>
              <button type="submit" className="ws-btn">
                退出登录
              </button>
            </form>
          </>
        }
      />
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
    </div>
  );
}

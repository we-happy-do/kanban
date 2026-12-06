'use client';

import { ArrowLeft, ArrowRight, Calendar, ChevronDown, Download, Settings, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SaveCapacityConfigInput } from '@/app/workload/actions';
import type { ErrorCode, Id, ItemType, TypeFilter } from '@/server/contracts';
import type {
  TeamWorkloadResult,
  WorkloadDrilldownItem,
  WorkloadPeriod,
  WorkloadStatusScope,
} from '@/server/reporting/workload';
import type { ItemDetailPayload } from '@/server/work-items/detail';
import type { WorkItem, WorkItemEditPatch } from '@/server/work-items/types';
import {
  BREAKDOWN_SLICE_COLORS,
  buildProjectStackedWorkloadOption,
  buildWorkloadDonutOption,
  formatDaysValue,
  PROJECT_PALETTE,
  type WorkloadChartProject,
} from '@/ui/charts/chart-options';
import { EChart, type EChartDatumClick } from '@/ui/charts/echart';
import { ItemDetailDrawer } from '@/ui/item-detail/item-detail-drawer';
import { CapacityModal, type CapacityModalMember } from './capacity-modal';
import { WeeklyHeatmap } from './weekly-heatmap';

export type WorkloadAlertFilter = 'unscheduled' | 'unestimated';

export type WorkloadQueryState = {
  period: WorkloadPeriod;
  month: string;
  week: string;
  projectsParam: Id[];
  type: TypeFilter;
  status: WorkloadStatusScope;
  onlyOverloaded: boolean;
  member: string | null;
  weekIdx: number | null;
  projectId: Id | null;
  alert: WorkloadAlertFilter | null;
};

type Props = {
  workload: TeamWorkloadResult;
  activeModalMembers: readonly CapacityModalMember[];
  queryState: WorkloadQueryState;
  effectiveMemberKey: string | null;
  drilldownItems: WorkloadDrilldownItem[];
  initialDrawerProjectId: Id | null;
  initialItemId: Id | null;
  initialDetail: ItemDetailPayload | null;
  saveCapacityAction: (input: SaveCapacityConfigInput) => Promise<{ ok: true } | { ok: false; error: string }>;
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

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: '全部（父子防重算）' },
  { value: 'requirement', label: '需求' },
  { value: 'task', label: '任务' },
  { value: 'defect', label: '缺陷' },
];

const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  requirement: '需求',
  task: '任务',
  defect: '缺陷',
};

function stepMonth(month: string, delta: -1 | 1): string {
  const parts = month.split('-');
  const year = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isInteger(year) || !Number.isInteger(m)) return month;
  const total = year * 12 + (m - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (((total % 12) + 12) % 12) + 1;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

function stepDateIso(iso: string, deltaDays: number): string {
  const parts = iso.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function formatShortWeekRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) => (iso.length >= 10 ? `${Number(iso.slice(5, 7))}/${iso.slice(8, 10)}` : iso);
  return `${fmt(startIso)}–${fmt(endIso)}`;
}

function formatItemDateRange(startDate: string | null, dueDate: string | null): string {
  const short = (d: string) => (d.length >= 10 ? d.slice(5) : d);
  if (startDate && dueDate) return `${short(startDate)} ~ ${short(dueDate)}`;
  if (dueDate) return `截止 ${short(dueDate)}`;
  if (startDate) return `开始 ${short(startDate)}`;
  return '未排日期';
}

function formatDeltaBadge(
  current: number,
  previous: number,
  period: WorkloadPeriod,
): { text: string; tone: 'positive' | 'negative' | 'neutral' } {
  const prefix = period === 'month' ? '较上月' : '较上周';
  if (previous === 0) {
    if (current === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
    return { text: `${prefix} +${formatDaysValue(current)}天`, tone: 'positive' };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (!Number.isFinite(pct) || pct === 0) return { text: `${prefix} 持平`, tone: 'neutral' };
  if (pct > 0) return { text: `${prefix} +${pct}%`, tone: 'positive' };
  return { text: `${prefix} ${pct}%`, tone: 'negative' };
}

function buildWorkloadHref(
  current: WorkloadQueryState,
  patch: Partial<{
    period: WorkloadPeriod;
    month: string;
    week: string;
    projectsParam: Id[];
    type: TypeFilter;
    status: WorkloadStatusScope;
    onlyOverloaded: boolean;
    member: string | null;
    weekIdx: number | null;
    projectId: Id | null;
    alert: WorkloadAlertFilter | null;
  }>,
): string {
  const nextPeriod = patch.period ?? current.period;
  const nextMonth = patch.month ?? current.month;
  const nextWeek = patch.week ?? current.week;
  const nextProjects = patch.projectsParam ?? current.projectsParam;
  const nextType = patch.type ?? current.type;
  const nextStatus = patch.status ?? current.status;
  const nextOnlyOverloaded = patch.onlyOverloaded ?? current.onlyOverloaded;
  const nextMember = patch.member !== undefined ? patch.member : current.member;
  const nextWeekIdx = patch.weekIdx !== undefined ? patch.weekIdx : current.weekIdx;
  const nextProjectId = patch.projectId !== undefined ? patch.projectId : current.projectId;
  const nextAlert = patch.alert !== undefined ? patch.alert : current.alert;

  const qs = new URLSearchParams();
  if (nextPeriod !== 'month') qs.set('period', nextPeriod);
  if (nextPeriod === 'month' && nextMonth) qs.set('month', nextMonth);
  if (nextPeriod === 'week' && nextWeek) qs.set('week', nextWeek);
  if (nextProjects.length > 0) qs.set('projects', nextProjects.join(','));
  if (nextType !== 'all') qs.set('type', nextType);
  if (nextStatus !== 'active') qs.set('status', nextStatus);
  if (nextOnlyOverloaded) qs.set('onlyOverloaded', '1');
  if (nextAlert) {
    qs.set('alert', nextAlert);
  } else {
    if (nextMember) qs.set('member', nextMember);
    if (nextPeriod === 'month' && nextWeekIdx !== null) qs.set('weekIdx', String(nextWeekIdx));
    if (nextProjectId) qs.set('projectId', nextProjectId);
  }

  const query = qs.toString();
  return query ? `/workload?${query}` : '/workload';
}

export function WorkloadDashboard({
  workload,
  activeModalMembers,
  queryState,
  effectiveMemberKey,
  drilldownItems,
  initialDrawerProjectId,
  initialItemId,
  initialDetail,
  saveCapacityAction,
  loadDetailAction,
  saveDetailAction,
  archiveDetailAction,
}: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const barExportRef = useRef<(() => void) | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [projectPopoverOpen, setProjectPopoverOpen] = useState(false);
  const [projectDraft, setProjectDraft] = useState<Id[]>(workload.selectedProjectIds);
  const [capacityModalOpen, setCapacityModalOpen] = useState(false);

  useEffect(() => {
    if (!projectPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setProjectPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectPopoverOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [projectPopoverOpen]);

  const navigate = useCallback(
    (patch: Parameters<typeof buildWorkloadHref>[1]) => {
      router.push(buildWorkloadHref(queryState, patch), { scroll: false });
    },
    [queryState, router],
  );

  const projectColorMap = useMemo(() => {
    const map = new Map<Id, string>();
    workload.visibleProjects.forEach((p, idx) => {
      map.set(p.id, PROJECT_PALETTE[idx % PROJECT_PALETTE.length]!);
    });
    return map;
  }, [workload.visibleProjects]);

  const chartProjects: WorkloadChartProject[] = useMemo(
    () =>
      workload.visibleProjects
        .filter((p) => workload.selectedProjectIds.includes(p.id))
        .map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          color: projectColorMap.get(p.id),
        })),
    [projectColorMap, workload.selectedProjectIds, workload.visibleProjects],
  );

  const stackedBarOption = useMemo(
    () =>
      buildProjectStackedWorkloadOption({
        members: workload.members,
        projects: chartProjects,
        companyStandardDays: workload.companyStandardDays,
      }),
    [chartProjects, workload.companyStandardDays, workload.members],
  );

  const projectDonutSlices = useMemo(
    () =>
      workload.projectBreakdown.map((p) => ({
        key: p.projectId,
        label: `${p.code} ${p.name}`,
        days: p.days,
        share: p.share,
        color: projectColorMap.get(p.projectId) ?? PROJECT_PALETTE[0],
      })),
    [projectColorMap, workload.projectBreakdown],
  );

  const projectDonutOption = useMemo(
    () => buildWorkloadDonutOption({ name: '按项目人天占比', slices: projectDonutSlices }),
    [projectDonutSlices],
  );

  const typeDonutSlices = useMemo(
    () =>
      workload.typeBreakdown.map((t) => ({
        key: t.type,
        label: ITEM_TYPE_LABELS[t.type],
        days: t.days,
        share: t.share,
        color: BREAKDOWN_SLICE_COLORS[t.type] ?? PROJECT_PALETTE[0],
      })),
    [workload.typeBreakdown],
  );

  const typeDonutOption = useMemo(
    () => buildWorkloadDonutOption({ name: '按工作项类型占比', slices: typeDonutSlices }),
    [typeDonutSlices],
  );

  const requirementDeltaLabel = useMemo(() => {
    const req = workload.typeBreakdown.find((t) => t.type === 'requirement');
    if (!req || req.previousShare === null) return null;
    const diffPts = Math.round((req.share - req.previousShare) * 100);
    const prefix = workload.period === 'month' ? '需求占比环比' : '需求占比周环比';
    if (diffPts === 0) return `${prefix} 持平`;
    return `${prefix} ${diffPts > 0 ? `+${diffPts}` : diffPts}%`;
  }, [workload.period, workload.typeBreakdown]);

  const handleBarDatumClick = useCallback(
    (params: EChartDatumClick) => {
      const datum = params.data as { memberKey?: string; projectId?: Id } | undefined;
      if (!datum?.memberKey) return;
      navigate({
        member: datum.memberKey,
        projectId: datum.projectId ?? null,
        weekIdx: null,
        alert: null,
      });
    },
    [navigate],
  );

  const handleProjectDonutClick = useCallback(
    (params: EChartDatumClick) => {
      const datum = params.data as { key?: Id } | undefined;
      if (!datum?.key) return;
      navigate({
        projectId: datum.key,
        member: null,
        weekIdx: null,
        alert: null,
      });
    },
    [navigate],
  );

  const openDrawer = useCallback(
    (item: WorkloadDrilldownItem) => {
      const next = new URLSearchParams(searchParams.toString());
      next.set('drawerProject', item.projectId);
      next.set('item', item.id);
      router.push(`/workload?${next.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const activeDrawerProject = searchParams.get('drawerProject')?.trim() || null;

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

  const canOpenCapacityModal =
    workload.capacitySnapshot.canEditWorkspace || workload.capacitySnapshot.editableMemberIds.length > 0;

  const { kpis, alerts } = workload;
  const scheduledDelta = formatDeltaBadge(kpis.totalScheduledDays, kpis.previousScheduledDays, workload.period);
  const teamLoadPercent = kpis.teamLoadRate !== null ? kpis.teamLoadRate * 100 : null;
  const teamLoadTone =
    teamLoadPercent === null
      ? 'neutral'
      : teamLoadPercent > 100
        ? 'overloaded'
        : teamLoadPercent >= 80
          ? 'healthy'
          : 'available';

  const periodLabel =
    workload.period === 'month'
      ? workload.month
      : formatShortWeekRange(workload.range.startDate, workload.range.endDate);

  const selectedMemberRow = useMemo(() => {
    if (!effectiveMemberKey) return null;
    return workload.members.find((m) => (m.assigneeId ?? 'unassigned') === effectiveMemberKey) ?? null;
  }, [effectiveMemberKey, workload.members]);

  const selectedWeekBucket = useMemo(() => {
    if (queryState.weekIdx === null || workload.period !== 'month') return null;
    return workload.weekColumns.find((w) => w.index === queryState.weekIdx) ?? null;
  }, [queryState.weekIdx, workload.period, workload.weekColumns]);

  const selectedProjectRef = useMemo(() => {
    if (!queryState.projectId) return null;
    return workload.visibleProjects.find((p) => p.id === queryState.projectId) ?? null;
  }, [queryState.projectId, workload.visibleProjects]);

  const allProjectsSelected =
    workload.visibleProjects.length > 0 && workload.selectedProjectIds.length === workload.visibleProjects.length;

  const projectButtonLabel = useMemo(() => {
    if (workload.visibleProjects.length === 0) return '项目：暂无';
    if (allProjectsSelected) return `项目：全部 (${workload.visibleProjects.length})`;
    if (workload.selectedProjectIds.length === 1) {
      const only = workload.visibleProjects.find((p) => p.id === workload.selectedProjectIds[0]);
      return `项目：${only ? only.code : '1 个'}`;
    }
    return `项目：已选 ${workload.selectedProjectIds.length}/${workload.visibleProjects.length}`;
  }, [allProjectsSelected, workload.selectedProjectIds, workload.visibleProjects]);

  const applyProjectFilter = () => {
    const nextIds =
      projectDraft.length === 0 || projectDraft.length === workload.visibleProjects.length ? [] : projectDraft;
    setProjectPopoverOpen(false);
    navigate({
      projectsParam: nextIds,
      projectId: null,
    });
  };

  const barChartHeight = Math.max(220, workload.members.length * 44 + 72);
  const showAlertBanner = alerts.unscheduledCount > 0 || alerts.unestimatedCount > 0;
  const hasExplicitDrilldown = Boolean(
    queryState.alert || queryState.member || queryState.weekIdx !== null || queryState.projectId,
  );

  // Drilldown header text
  let drilldownTitle = `${periodLabel} 人力明细`;
  let drilldownSubtitle = '点击工作项标题滑出详情抽屉，可就地调整排期或预估人天';
  if (queryState.alert === 'unscheduled') {
    drilldownTitle = `未排日期工作项（${drilldownItems.length} 项）`;
    drilldownSubtitle = '活跃迭代中尚未填写开始/截止日期的事项，点击标题补填排期';
  } else if (queryState.alert === 'unestimated') {
    drilldownTitle = `未填预估人天（${drilldownItems.length} 项）`;
    drilldownSubtitle = '排期落入当期但尚未填写预估人天的事项，点击标题补填';
  } else if (selectedMemberRow) {
    drilldownTitle = `${selectedMemberRow.displayName} · ${
      selectedWeekBucket ? `${workload.month} ${selectedWeekBucket.label}` : periodLabel
    } 人力明细`;
    const distinctProjects = new Set(drilldownItems.map((i) => i.projectId)).size;
    drilldownSubtitle = `涉及 ${distinctProjects} 个项目 · 点击标题滑出抽屉调整排期或人天`;
  } else if (selectedProjectRef) {
    drilldownTitle = `${selectedProjectRef.code} ${selectedProjectRef.name} · ${periodLabel}`;
    drilldownSubtitle = `共 ${drilldownItems.length} 项重叠任务 · 点击标题滑出抽屉编辑`;
  }

  return (
    <div className="wl-shell">
      {/* Page Title */}
      <div className="wl-page-head">
        <div>
          <h1 className="wl-page-title">团队人力总览</h1>
          <p className="wl-page-subtitle">
            {workload.visibleProjects.length > 0
              ? `汇总当前账号可访问的 ${workload.selectedProjectIds.length} 个活跃项目 · 按估分插值自动折算跨月人天`
              : '当前账号暂无已加入的项目，请联系项目管理员将您加入对应项目。'}
          </p>
        </div>
      </div>

      {/* Filter & Capacity Control Card */}
      <section className="app-card wl-filter-card" aria-label="人力筛选条件">
        <div className="wl-filter-row">
          <div className="wl-filter-left">
            {/* Period switch */}
            <div className="ws-seg" role="group" aria-label="统计周期">
              <button
                type="button"
                className={workload.period === 'month' ? 'ws-seg-btn is-active' : 'ws-seg-btn'}
                aria-pressed={workload.period === 'month'}
                onClick={() => navigate({ period: 'month', weekIdx: null })}
              >
                按月
              </button>
              <button
                type="button"
                className={workload.period === 'week' ? 'ws-seg-btn is-active' : 'ws-seg-btn'}
                aria-pressed={workload.period === 'week'}
                onClick={() => navigate({ period: 'week', weekIdx: null })}
              >
                按周
              </button>
            </div>

            {/* Period stepper */}
            <div className="wl-stepper" aria-label="周期切换">
              <button
                type="button"
                className="wl-stepper-btn"
                onClick={() =>
                  workload.period === 'month'
                    ? navigate({ month: stepMonth(workload.month, -1), weekIdx: null })
                    : navigate({ week: stepDateIso(workload.weekStart, -7), weekIdx: null })
                }
              >
                <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                {workload.period === 'month' ? '上月' : '上周'}
              </button>
              <span className="wl-stepper-label">
                <Calendar size={14} strokeWidth={1.75} aria-hidden="true" />
                {periodLabel}（标准 {formatDaysValue(workload.companyStandardDays)} 天）
              </span>
              <button
                type="button"
                className="wl-stepper-btn"
                onClick={() =>
                  workload.period === 'month'
                    ? navigate({ month: stepMonth(workload.month, 1), weekIdx: null })
                    : navigate({ week: stepDateIso(workload.weekStart, 7), weekIdx: null })
                }
              >
                {workload.period === 'month' ? '下月' : '下周'}
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {/* Project multi-select popover */}
            <div className="wl-popover-anchor" ref={popoverRef}>
              <button
                type="button"
                className="ws-btn wl-popover-trigger"
                aria-expanded={projectPopoverOpen}
                aria-haspopup="dialog"
                disabled={workload.visibleProjects.length === 0}
                onClick={() => {
                  if (!projectPopoverOpen) {
                    setProjectDraft(workload.selectedProjectIds);
                  }
                  setProjectPopoverOpen((v) => !v);
                }}
              >
                <span>{projectButtonLabel}</span>
                <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {projectPopoverOpen && (
                <div className="wl-popover" role="dialog" aria-label="选择项目范围">
                  <div className="wl-popover-head">
                    <span className="wl-popover-title">选择可见项目</span>
                    <button
                      type="button"
                      className="wl-link-btn"
                      onClick={() => setProjectDraft(workload.visibleProjects.map((p) => p.id))}
                    >
                      全选
                    </button>
                  </div>
                  <div className="wl-popover-list">
                    {workload.visibleProjects.map((proj) => {
                      const checked = projectDraft.includes(proj.id);
                      return (
                        <label key={proj.id} className="wl-popover-item">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setProjectDraft((prev) =>
                                e.target.checked ? [...prev, proj.id] : prev.filter((id) => id !== proj.id),
                              );
                            }}
                          />
                          <span className="ws-project-code">{proj.code}</span>
                          <span className="wl-popover-proj-name">{proj.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="wl-popover-foot">
                    <button type="button" className="ws-btn" onClick={() => setProjectPopoverOpen(false)}>
                      取消
                    </button>
                    <button type="button" className="ws-btn ws-btn-primary" onClick={applyProjectFilter}>
                      应用
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Type select */}
            <label className="wl-type-select-wrap">
              <span className="wl-inline-label">类型</span>
              <select
                className="app-select wl-type-select"
                aria-label="工作项类型筛选"
                value={workload.type}
                onChange={(e) => navigate({ type: e.target.value as TypeFilter })}
              >
                {TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Status scope toggle */}
            <div className="ws-seg" role="group" aria-label="状态范围">
              <button
                type="button"
                className={workload.statusScope === 'active' ? 'ws-seg-btn is-active' : 'ws-seg-btn'}
                aria-pressed={workload.statusScope === 'active'}
                onClick={() => navigate({ status: 'active' })}
              >
                含已完成
              </button>
              <button
                type="button"
                className={workload.statusScope === 'open' ? 'ws-seg-btn is-active' : 'ws-seg-btn'}
                aria-pressed={workload.statusScope === 'open'}
                onClick={() => navigate({ status: 'open' })}
              >
                仅未完成
              </button>
            </div>

            {/* Only overloaded pill */}
            <button
              type="button"
              className={`wl-overloaded-pill${workload.onlyOverloaded ? ' is-active' : ''}`}
              aria-pressed={workload.onlyOverloaded}
              onClick={() => navigate({ onlyOverloaded: !workload.onlyOverloaded, member: null, weekIdx: null })}
            >
              <span className="wl-pill-dot" aria-hidden="true" />
              <span>仅看超标 ({kpis.overloadedCount})</span>
            </button>
          </div>

          {canOpenCapacityModal && (
            <div className="wl-filter-right">
              <button type="button" className="ws-btn" onClick={() => setCapacityModalOpen(true)}>
                <Settings size={14} strokeWidth={1.75} aria-hidden="true" />
                容量设置
              </button>
            </div>
          )}
        </div>
      </section>

      {workload.visibleProjects.length === 0 ? (
        <section className="app-card wl-empty-state">
          <h2 className="wl-empty-title">暂无可见项目</h2>
          <p className="wl-empty-desc">
            团队人力总览仅汇总当前账号作为有效成员加入的项目。请前往「我的项目」或联系管理员分配项目权限。
          </p>
          <Link href="/projects" className="ws-btn ws-btn-primary">
            返回我的项目
          </Link>
        </section>
      ) : (
        <>
          {/* 4 KPI Cards */}
          <section className="wl-kpi-grid" aria-label="团队人力关键指标">
            <article className="app-card wl-kpi-card">
              <div className="wl-kpi-top">
                <span className="wl-kpi-label">团队总可用人天</span>
              </div>
              <div className="wl-kpi-value">{formatDaysValue(kpis.totalAvailableDays)} 人天</div>
              <div className="wl-kpi-sub">
                {kpis.activeMemberCount} 位有效成员
                {kpis.overriddenMemberCount > 0 ? ` · 含 ${kpis.overriddenMemberCount} 位请假微调` : ''}
              </div>
            </article>

            <article className="app-card wl-kpi-card">
              <div className="wl-kpi-top">
                <span className="wl-kpi-label">当期已排总人天</span>
              </div>
              <div className="wl-kpi-value">{formatDaysValue(kpis.totalScheduledDays)} 人天</div>
              <div className="wl-kpi-sub">
                {kpis.unassignedDays > 0 && <span>含未分配 {formatDaysValue(kpis.unassignedDays)} 天 · </span>}
                <span className={`wl-delta wl-delta-${scheduledDelta.tone}`}>{scheduledDelta.text}</span>
              </div>
            </article>

            <article className="app-card wl-kpi-card">
              <div className="wl-kpi-top">
                <span className="wl-kpi-label">团队整体负载率</span>
                <span className="wl-kpi-threshold">80%–100% 饱和 / &gt;100% 超标</span>
              </div>
              <div className={`wl-kpi-value${teamLoadTone === 'overloaded' ? ' wl-kpi-value-danger' : ''}`}>
                {teamLoadPercent !== null ? `${teamLoadPercent.toFixed(1)}%` : '—'}
              </div>
              <div className="wl-progress-track" aria-hidden="true">
                <div
                  className={`wl-progress-fill wl-progress-${teamLoadTone}`}
                  style={{ width: `${Math.min(100, Math.max(0, teamLoadPercent ?? 0))}%` }}
                />
              </div>
            </article>

            <button
              type="button"
              className={`app-card wl-kpi-card wl-kpi-card-btn${
                kpis.overloadedCount > 0 ? ' wl-kpi-card-danger' : ''
              }${workload.onlyOverloaded ? ' wl-kpi-card-active' : ''}`}
              aria-pressed={workload.onlyOverloaded}
              onClick={() => navigate({ onlyOverloaded: !workload.onlyOverloaded, member: null, weekIdx: null })}
            >
              <div className="wl-kpi-top">
                <span className="wl-kpi-label">人力超标人数</span>
              </div>
              <div className={`wl-kpi-value${kpis.overloadedCount > 0 ? ' wl-kpi-value-danger' : ''}`}>
                {kpis.overloadedCount} 人
              </div>
              <div className="wl-kpi-sub wl-kpi-cta">
                {workload.onlyOverloaded ? (
                  '已筛选超标成员 · 点击查看全部'
                ) : (
                  <>
                    点击筛选超标成员
                    <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  </>
                )}
              </div>
            </button>
          </section>

          {/* Completeness Alert Banner */}
          {showAlertBanner && (
            <div className="wl-alert-banner" role="region" aria-label="数据完整度提醒">
              <div className="wl-alert-items">
                <span className="wl-alert-prefix">数据完整度提醒：</span>
                {alerts.unscheduledCount > 0 && (
                  <button
                    type="button"
                    className={`wl-alert-link${queryState.alert === 'unscheduled' ? ' is-active' : ''}`}
                    onClick={() => navigate({ alert: 'unscheduled', member: null, weekIdx: null, projectId: null })}
                  >
                    未排日期 {alerts.unscheduledCount} 项（共 {formatDaysValue(alerts.unscheduledDays)} 人天）
                  </button>
                )}
                {alerts.unscheduledCount > 0 && alerts.unestimatedCount > 0 && (
                  <span className="wl-alert-sep" aria-hidden="true">
                    ·
                  </span>
                )}
                {alerts.unestimatedCount > 0 && (
                  <button
                    type="button"
                    className={`wl-alert-link${queryState.alert === 'unestimated' ? ' is-active' : ''}`}
                    onClick={() => navigate({ alert: 'unestimated', member: null, weekIdx: null, projectId: null })}
                  >
                    未填预估人天 {alerts.unestimatedCount} 项
                  </button>
                )}
              </div>
              <button
                type="button"
                className="wl-alert-cta"
                onClick={() =>
                  navigate({
                    alert: alerts.unscheduledCount > 0 ? 'unscheduled' : 'unestimated',
                    member: null,
                    weekIdx: null,
                    projectId: null,
                  })
                }
              >
                展开明细补填
                <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Asymmetric 65% / 35% Split */}
          <div className="wl-split">
            <div className="wl-left-col">
              {/* Chart 1: Project-stacked member workload ranking */}
              <section className="app-card wl-chart-card">
                <header className="app-card-header">
                  <div>
                    <h2 className="app-card-title">团队成员人力负载排行（按负载率降序）</h2>
                  </div>
                  <button
                    type="button"
                    className="ws-btn wl-export-btn"
                    disabled={workload.members.length === 0}
                    onClick={() => barExportRef.current?.()}
                  >
                    <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    导出图片
                  </button>
                </header>
                <div className="wl-chart-body">
                  {workload.members.length === 0 ? (
                    <div className="wl-empty-block">
                      {workload.onlyOverloaded ? '当前周期暂无超标成员。' : '当前筛选条件下暂无成员排期数据。'}
                    </div>
                  ) : (
                    <EChart
                      option={stackedBarOption}
                      height={barChartHeight}
                      ariaLabel="团队成员人力负载排行"
                      exportFilename={`team-workload-${workload.period === 'month' ? workload.month : workload.weekStart}`}
                      hideExportButton
                      exportTriggerRef={barExportRef}
                      onDatumClick={handleBarDatumClick}
                    />
                  )}
                </div>
              </section>

              {/* Chart 2: W1-W5 Weekly Spike Heatmap (month view only) */}
              {workload.period === 'month' && (
                <WeeklyHeatmap
                  month={workload.month}
                  weekColumns={workload.weekColumns}
                  members={workload.members}
                  selectedMemberKey={effectiveMemberKey}
                  selectedWeekIdx={queryState.weekIdx}
                  onSelectCell={(memberKey, weekIndex) =>
                    navigate({ member: memberKey, weekIdx: weekIndex, projectId: null, alert: null })
                  }
                  onSelectMember={(memberKey) =>
                    navigate({ member: memberKey, weekIdx: null, projectId: null, alert: null })
                  }
                />
              )}

              {/* Chart 3: 2-Column Donut Sub-Grid */}
              <div className="wl-donut-grid">
                {/* Project Breakdown Donut */}
                <section className="app-card wl-donut-card">
                  <header className="app-card-header">
                    <h2 className="app-card-title">按项目人天占比</h2>
                    <span className="app-card-meta">{workload.period === 'month' ? '月度回顾' : '周度回顾'}</span>
                  </header>
                  <div className="wl-donut-body">
                    <div className="wl-donut-chart-wrap">
                      <EChart
                        option={projectDonutOption}
                        height={168}
                        ariaLabel="按项目人天占比"
                        hideExportButton
                        onDatumClick={handleProjectDonutClick}
                      />
                      <div className="wl-donut-center" aria-hidden="true">
                        <span className="wl-donut-center-label">总计</span>
                        <span className="wl-donut-center-value">{formatDaysValue(kpis.totalScheduledDays)}天</span>
                      </div>
                    </div>
                    <ul className="wl-donut-legend">
                      {projectDonutSlices.length === 0 ? (
                        <li className="wl-donut-empty">当期暂无已排项目人天</li>
                      ) : (
                        projectDonutSlices.map((slice) => (
                          <li key={slice.key}>
                            <button
                              type="button"
                              className={`wl-donut-legend-btn${queryState.projectId === slice.key ? ' is-active' : ''}`}
                              onClick={() =>
                                navigate({ projectId: slice.key, member: null, weekIdx: null, alert: null })
                              }
                            >
                              <span className="wl-donut-dot" style={{ background: slice.color }} aria-hidden="true" />
                              <span className="wl-donut-legend-name">{slice.label}</span>
                              <span className="wl-donut-legend-pct">{Math.round(slice.share * 100)}%</span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </section>

                {/* Type Breakdown Donut */}
                <section className="app-card wl-donut-card">
                  <header className="app-card-header">
                    <h2 className="app-card-title">按工作项类型占比</h2>
                    {requirementDeltaLabel && <span className="wl-type-delta-meta">{requirementDeltaLabel}</span>}
                  </header>
                  <div className="wl-donut-body">
                    <div className="wl-donut-chart-wrap">
                      <EChart option={typeDonutOption} height={168} ariaLabel="按工作项类型占比" hideExportButton />
                      <div className="wl-donut-center" aria-hidden="true">
                        <span className="wl-donut-center-label">已排人天</span>
                        <span className="wl-donut-center-value">{formatDaysValue(kpis.totalScheduledDays)}天</span>
                      </div>
                    </div>
                    <ul className="wl-donut-legend">
                      {typeDonutSlices.map((slice) => (
                        <li key={slice.key} className="wl-donut-legend-row">
                          <span className="wl-donut-dot" style={{ background: slice.color }} aria-hidden="true" />
                          <span className="wl-donut-legend-name">{slice.label}</span>
                          <span className="wl-donut-legend-days">{formatDaysValue(slice.days)}天</span>
                          <span className="wl-donut-legend-pct">{Math.round(slice.share * 100)}%</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              </div>
            </div>

            {/* Right Sticky Drilldown Panel */}
            <aside className="app-card wl-drilldown-panel" aria-label="人力下钻明细">
              <header className="wl-drilldown-header">
                <div className="wl-drilldown-title-row">
                  <h2 className="wl-drilldown-title">{drilldownTitle}</h2>
                  {hasExplicitDrilldown && (
                    <button
                      type="button"
                      className="wl-link-btn"
                      onClick={() => navigate({ member: null, weekIdx: null, projectId: null, alert: null })}
                    >
                      重置
                    </button>
                  )}
                </div>

                {selectedMemberRow && !queryState.alert && (
                  <div className="wl-drilldown-badges">
                    {selectedMemberRow.capacityDays !== null ? (
                      <span
                        className={`wl-load-badge${
                          selectedMemberRow.status === 'overloaded'
                            ? ' wl-load-badge-overloaded'
                            : selectedMemberRow.status === 'healthy'
                              ? ' wl-load-badge-healthy'
                              : ' wl-load-badge-available'
                        }`}
                      >
                        {formatDaysValue(selectedMemberRow.assignedDays)} /{' '}
                        {formatDaysValue(selectedMemberRow.capacityDays)} 天 ·{' '}
                        {selectedMemberRow.loadRate !== null
                          ? `${Math.round(selectedMemberRow.loadRate * 100)}%`
                          : '超标'}
                        {selectedMemberRow.status === 'overloaded' && selectedMemberRow.loadRate !== null
                          ? ' 超标'
                          : ''}
                      </span>
                    ) : (
                      <span className="wl-load-badge wl-load-badge-neutral">
                        当期已排 {formatDaysValue(selectedMemberRow.assignedDays)} 天
                      </span>
                    )}
                    {selectedMemberRow.hasPersonalOverride && selectedMemberRow.capacityNote && (
                      <span className="wl-note-badge">备注：{selectedMemberRow.capacityNote}</span>
                    )}
                    {selectedProjectRef && (
                      <button type="button" className="wl-filter-chip" onClick={() => navigate({ projectId: null })}>
                        项目：{selectedProjectRef.code}
                        <X size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}

                <p className="wl-drilldown-subtitle">{drilldownSubtitle}</p>
              </header>

              <div className="wl-drilldown-list-wrap">
                {drilldownItems.length === 0 ? (
                  <div className="wl-empty-block">当前条件下暂无匹配的工作项。</div>
                ) : (
                  <ul className="wl-drilldown-list">
                    {drilldownItems.map((item) => (
                      <li key={item.id} className="wl-task-card">
                        <div className="wl-task-top">
                          <div className="wl-task-title-group">
                            <span className="ws-project-code">{item.projectCode}</span>
                            <button type="button" className="wl-task-title-btn" onClick={() => openDrawer(item)}>
                              {item.projectCode}-{item.number} · {item.title}
                            </button>
                          </div>
                          <span className="wl-status-pill" data-category={item.statusCategory}>
                            {item.statusName}
                          </span>
                        </div>

                        <div className="wl-task-meta">
                          <span className="wl-task-date">{formatItemDateRange(item.startDate, item.dueDate)}</span>
                          {(!selectedMemberRow || queryState.alert) && (
                            <span className="wl-task-assignee">{item.assigneeName ?? '未分配'}</span>
                          )}
                          {item.suppressedByChildren ? (
                            <span className="wl-suppressed-badge">
                              父项已拆解（{item.childCount} 子项）· 不重复计入
                            </span>
                          ) : item.totalEstimateDays === null ? (
                            <span className="wl-days-badge wl-days-badge-warn">未填预估人天</span>
                          ) : (
                            <span className="wl-days-badge">
                              总 {formatDaysValue(item.totalEstimateDays)} 天 · 当期 {formatDaysValue(item.periodDays)}{' '}
                              天
                            </span>
                          )}
                        </div>

                        <div className="wl-task-foot">
                          <span className="wl-task-type-tag">{ITEM_TYPE_LABELS[item.type]}</span>
                          <Link href={`/projects/${item.projectId}`} className="wl-project-link">
                            进入项目
                            <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        </>
      )}

      {/* Capacity Settings Modal */}
      {canOpenCapacityModal && (
        <CapacityModal
          key={`${workload.month}|${capacityModalOpen ? 'open' : 'closed'}`}
          open={capacityModalOpen}
          month={workload.month}
          snapshot={workload.capacitySnapshot}
          activeMembers={activeModalMembers}
          saveAction={saveCapacityAction}
          onClose={() => setCapacityModalOpen(false)}
          onSaved={() => {
            setCapacityModalOpen(false);
            router.refresh();
          }}
        />
      )}

      {/* Cross-project Item Detail Drawer */}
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
    </div>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { updateTimelineScheduleAction } from '@/actions/timeline';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { TimelineQueryResult } from '@/server/views/timeline';
import type { Id } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { QuickFilterKey } from '@/shared/quick-filters';
import {
  TIMELINE_MAX_ITEMS,
  buildTimelineRows,
  computeDependencyConnectors,
  computeQuickScheduleDates,
  resolveItemBar,
  resolveTimelineRange,
  type TimelineGroupBy,
  type TimelineItem,
  type TimelineRow,
  type TimelineRowHeights,
  type TimelineScale,
} from '@/shared/timeline-model';
import type { ViewConfig } from '@/shared/view-config';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { useLocale } from '@/ui/i18n/locale-context';
import { DRAWER_QUERY_OPTIONS, drawerQueryParsers, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import { notifySuccess } from '@/ui/workspace/toast';
import { TimelineGrid } from './timeline-grid';
import { TimelineToolbar } from './timeline-toolbar';
import { TimelineUnscheduled } from './timeline-unscheduled';

type ScheduleDates = { startDate: string | null; dueDate: string | null };
type ScheduleSnapshot = ScheduleDates & { version: number };
export type TimelineScheduleOverride = ScheduleSnapshot & {
  pending: boolean;
  seq: number;
  rollback: ScheduleSnapshot | null;
};

/** Applies optimistic or newer committed schedule overrides onto server timeline items. */
export function applyTimelineOverrides(
  items: readonly TimelineItem[],
  overrides: Readonly<Record<Id, TimelineScheduleOverride>>,
): TimelineItem[] {
  return items.map((item) => {
    const override = overrides[item.id];
    return override && (override.pending || override.version > item.version)
      ? { ...item, startDate: override.startDate, dueDate: override.dueDate, version: override.version }
      : item;
  });
}

/** Records a pending optimistic schedule override while preserving any uncommitted rollback snapshot. */
export function startScheduleOverride(
  prev: Readonly<Record<Id, TimelineScheduleOverride>>,
  serverItems: readonly TimelineItem[],
  item: Pick<TimelineItem, 'id' | 'version'>,
  nextDates: ScheduleDates,
  seq: number,
): Record<Id, TimelineScheduleOverride> {
  const serverItem = serverItems.find((entry) => entry.id === item.id);
  const existing = prev[item.id];
  const hasNewer = Boolean(existing && serverItem && (existing.pending || existing.version > serverItem.version));
  const rollback: ScheduleSnapshot | null =
    hasNewer && existing
      ? existing.pending
        ? existing.rollback
        : { startDate: existing.startDate, dueDate: existing.dueDate, version: existing.version }
      : null;
  return { ...prev, [item.id]: { ...nextDates, version: item.version, pending: true, seq, rollback } };
}

/** Reverts a failed optimistic schedule override back to the prior snapshot or server baseline. */
export function revertScheduleOverride(
  prev: Readonly<Record<Id, TimelineScheduleOverride>>,
  itemId: Id,
  seq: number,
): Record<Id, TimelineScheduleOverride> {
  const entry = prev[itemId];
  if (!entry || entry.seq !== seq) return { ...prev };
  const next = { ...prev };
  if (entry.rollback) next[itemId] = { ...entry.rollback, pending: false, seq, rollback: null };
  else delete next[itemId];
  return next;
}

type CommitScheduleParams = {
  projectId: Id;
  item: TimelineItem;
  nextDates: ScheduleDates;
  seq: number;
  highlightOnSuccess: boolean;
  serverItems: readonly TimelineItem[];
  setOverrides: (
    updater: (prev: Readonly<Record<Id, TimelineScheduleOverride>>) => Record<Id, TimelineScheduleOverride>,
  ) => void;
  isLatestSeq: () => boolean;
  onSuccessHighlight: (itemId: Id) => void;
  onRefresh: () => void;
  onDone: () => void;
  /** Translator for toasts; defaults to zh-CN. */
  t?: (key: MessageKey, params?: Record<string, string | number>) => string;
};

/** Executes optimistic schedule commit with revert and error toast on failure. */
export async function runTimelineScheduleCommit(p: CommitScheduleParams): Promise<boolean> {
  const { item, nextDates, seq } = p;
  const t = p.t ?? ((key: MessageKey, params?: Record<string, string | number>) => translate('zh-CN', key, params));
  p.setOverrides((prev) => startScheduleOverride(prev, p.serverItems, item, nextDates, seq));
  try {
    const res = await updateTimelineScheduleAction(p.projectId, item.id, item.version, nextDates);
    if (!p.isLatestSeq()) return false;
    if (!res.ok) {
      p.setOverrides((prev) => revertScheduleOverride(prev, item.id, seq));
      toast.error(res.error);
      return false;
    }
    p.setOverrides((prev) => ({
      ...prev,
      [item.id]: {
        startDate: res.item.startDate,
        dueDate: res.item.dueDate,
        version: res.item.version,
        pending: false,
        seq,
        rollback: null,
      },
    }));
    if (p.highlightOnSuccess) p.onSuccessHighlight(item.id);
    notifySuccess(t('ins.tl.scheduleUpdated'));
    p.onRefresh();
    return true;
  } catch {
    if (!p.isLatestSeq()) return false;
    p.setOverrides((prev) => revertScheduleOverride(prev, item.id, seq));
    toast.error(t('ins.tl.scheduleSaveFailed'));
    return false;
  } finally {
    if (p.isLatestSeq()) p.onDone();
  }
}

const ROW_HEIGHTS: TimelineRowHeights = { item: 40, groupHeader: 34 };
const CONNECTORS_EVENT = 'kanban-timeline-connectors';

function connectorsStorageKey(projectId: Id): string {
  return `kanban-timeline-connectors:${projectId}`;
}

function subscribeConnectorsPref(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  window.addEventListener(CONNECTORS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStoreChange);
    window.removeEventListener(CONNECTORS_EVENT, onStoreChange);
  };
}

const getServerConnectorsPref = () => '1';

type Props = {
  project: ProjectRef;
  iteration?: Iteration;
  result: TimelineQueryResult;
  scale: TimelineScale;
  group: TimelineGroupBy;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  config: ViewConfig;
  search: string;
  quickFilters: QuickFilterKey[];
  href: string;
  readOnly: boolean;
  canCreate: boolean;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  itemTemplates?: ProjectItemTemplatesMap;
};

/**
 * Top-level project Gantt timeline view coordinating optimistic schedule updates, live connectors, and shared drawer.
 */
export function TimelineView({
  project,
  iteration,
  result,
  scale,
  group,
  statuses,
  workflow,
  members,
  customFields = [],
  config,
  search,
  quickFilters,
  href,
  readOnly,
  canCreate,
  createItem,
  itemTemplates,
}: Props) {
  const router = useRouter();
  const { t } = useLocale();
  const [workspaceQuery] = useQueryStates(workspaceQueryParsers);
  const [, setDrawerQuery] = useQueryStates(drawerQueryParsers, DRAWER_QUERY_OPTIONS);
  const activeScale = workspaceQuery.scale ?? scale;
  const activeGroup = workspaceQuery.group ?? group;

  const [overrides, setOverrides] = useState<Record<Id, TimelineScheduleOverride>>({});
  const [dragPreview, setDragPreview] = useState<({ itemId: Id } & ScheduleDates) | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<Id>>(() => new Set());
  const [collapsedByMode, setCollapsedByMode] = useState<{
    hierarchy: Set<string>;
    assignee: Set<string>;
  }>(() => ({ hierarchy: new Set(), assignee: new Set() }));
  const [hoveredItemId, setHoveredItemId] = useState<Id | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<Id | null>(null);
  const [highlightedId, setHighlightedId] = useState<Id | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const leftColumnRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);
  const latestSeqByItemRef = useRef(new Map<Id, number>());
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const storageKey = connectorsStorageKey(project.id);
  const rawShowConnectors = useSyncExternalStore(
    subscribeConnectorsPref,
    () => {
      try {
        return window.localStorage.getItem(storageKey) ?? '1';
      } catch {
        return '1';
      }
    },
    getServerConnectorsPref,
  );
  const showConnectors = rawShowConnectors !== '0' && rawShowConnectors !== 'false';

  const handleToggleConnectors = useCallback(
    (next: boolean) => {
      try {
        window.localStorage.setItem(storageKey, next ? '1' : '0');
        window.dispatchEvent(new Event(CONNECTORS_EVENT));
      } catch {
        // Ignore storage quota or private-mode errors
      }
    },
    [storageKey],
  );

  const committedItems = useMemo<TimelineItem[]>(
    () => applyTimelineOverrides(result.items, overrides),
    [result.items, overrides],
  );

  const viewport = useMemo(
    () => resolveTimelineRange(committedItems, iteration, result.todayIso, activeScale),
    [committedItems, iteration, result.todayIso, activeScale],
  );

  const activeCollapsedIds = collapsedByMode[activeGroup];

  const committedBuilt = useMemo(
    () => buildTimelineRows(committedItems, activeGroup, activeCollapsedIds),
    [committedItems, activeGroup, activeCollapsedIds],
  );

  const displayRows = useMemo<TimelineRow[]>(() => {
    if (!dragPreview) return committedBuilt.rows;

    const previewedItemsById = new Map<Id, TimelineItem>();
    for (const item of committedItems) {
      previewedItemsById.set(
        item.id,
        item.id === dragPreview.itemId
          ? { ...item, startDate: dragPreview.startDate, dueDate: dragPreview.dueDate }
          : item,
      );
    }

    const draggedItem = previewedItemsById.get(dragPreview.itemId);
    const parentIdToRefresh = draggedItem?.parentId ?? null;
    const childrenByParent = new Map<Id, TimelineItem[]>();
    if (parentIdToRefresh) {
      const siblings: TimelineItem[] = [];
      for (const item of previewedItemsById.values()) {
        if (item.parentId === parentIdToRefresh) siblings.push(item);
      }
      childrenByParent.set(parentIdToRefresh, siblings);
    }

    return committedBuilt.rows.map((row) => {
      if (row.kind !== 'item') return row;
      if (row.item.id === dragPreview.itemId) {
        const previewItem = previewedItemsById.get(row.item.id) ?? row.item;
        const nextBar = resolveItemBar(previewItem, []) ?? row.bar;
        return { ...row, item: previewItem, bar: nextBar };
      }
      if (parentIdToRefresh && row.item.id === parentIdToRefresh && row.bar.kind === 'envelope') {
        const nextEnvelope = resolveItemBar(row.item, childrenByParent.get(parentIdToRefresh) ?? []);
        if (nextEnvelope) return { ...row, bar: nextEnvelope };
      }
      return row;
    });
  }, [committedBuilt.rows, committedItems, dragPreview]);

  const connectors = useMemo(
    () => (showConnectors ? computeDependencyConnectors(displayRows, result.edges, viewport, ROW_HEIGHTS) : []),
    [showConnectors, displayRows, result.edges, viewport],
  );

  const handleOpenItem = useCallback(
    (itemId: Id) => {
      void setDrawerQuery({ item: itemId, drawerProject: null }, DRAWER_QUERY_OPTIONS);
    },
    [setDrawerQuery],
  );

  const handleToggleCollapse = useCallback(
    (key: string) => {
      setCollapsedByMode((prev) => {
        const nextSet = new Set(prev[activeGroup]);
        if (nextSet.has(key)) nextSet.delete(key);
        else nextSet.add(key);
        return { ...prev, [activeGroup]: nextSet };
      });
    },
    [activeGroup],
  );

  const handleDragPreview = useCallback((itemId: Id, dates: ScheduleDates | null) => {
    setDragPreview(dates ? { itemId, ...dates } : null);
  }, []);

  const flashHighlight = useCallback((itemId: Id) => {
    setHighlightedId(itemId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId((current) => (current === itemId ? null : current));
    }, 1800);
  }, []);

  const commitSchedule = useCallback(
    async (item: TimelineItem, nextDates: ScheduleDates, highlightOnSuccess = false) => {
      setDragPreview(null);
      const seq = ++seqRef.current;
      latestSeqByItemRef.current.set(item.id, seq);

      setPendingIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });

      await runTimelineScheduleCommit({
        projectId: project.id,
        item,
        nextDates,
        seq,
        highlightOnSuccess,
        serverItems: result.items,
        setOverrides,
        isLatestSeq: () => latestSeqByItemRef.current.get(item.id) === seq,
        onSuccessHighlight: flashHighlight,
        onRefresh: () => router.refresh(),
        t,
        onDone: () => {
          setPendingIds((prev) => {
            if (!prev.has(item.id)) return prev;
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
        },
      });
    },
    [flashHighlight, project.id, result.items, router, t],
  );

  const handleQuickSchedule = useCallback(
    (item: TimelineItem) => {
      const nextDates = computeQuickScheduleDates(item.estimateDays, iteration, result.todayIso);
      void commitSchedule(item, nextDates, true);
    },
    [commitSchedule, iteration, result.todayIso],
  );

  const handleScrollToday = useCallback(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || viewport.todayX === null) return;
    const leftWidth = leftColumnRef.current?.offsetWidth ?? 260;
    const visibleRightWidth = Math.max(0, scrollEl.clientWidth - leftWidth);
    const targetLeft = Math.max(0, viewport.todayX - visibleRightWidth / 2);
    scrollEl.scrollTo({ left: targetLeft, behavior: 'smooth' });
  }, [viewport.todayX]);

  const scheduledCount = useMemo(
    () => committedBuilt.rows.filter((row) => row.kind === 'item').length,
    [committedBuilt.rows],
  );

  return (
    <section aria-label={t('ins.tl.viewAria')} className="min-w-0 max-w-full">
      <TimelineToolbar
        project={project}
        href={href}
        config={config}
        search={search}
        quickFilters={quickFilters}
        scale={scale}
        group={group}
        showConnectors={showConnectors}
        hasTodayInViewport={viewport.todayX !== null}
        members={members}
        statuses={statuses}
        customFields={customFields}
        workflow={workflow}
        canCreate={canCreate}
        createItem={createItem}
        itemTemplates={itemTemplates}
        onScrollToday={handleScrollToday}
        onToggleConnectors={handleToggleConnectors}
      />

      {result.truncated && (
        <p
          role="status"
          className="mb-3 rounded-md border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3 py-2 text-[13px] font-medium text-[var(--ws-warn-fg)]"
        >
          {t('ins.tl.truncated', { max: TIMELINE_MAX_ITEMS, total: result.totalCount })}
        </p>
      )}

      <TimelineGrid
        projectCode={project.code}
        viewport={viewport}
        rows={displayRows}
        rowHeights={ROW_HEIGHTS}
        connectors={connectors}
        showConnectors={showConnectors}
        iteration={iteration}
        readOnly={readOnly}
        unscheduledCount={committedBuilt.unscheduled.length}
        pendingItemIds={pendingIds}
        highlightedId={highlightedId}
        hoveredItemId={hoveredItemId}
        hoveredEdgeId={hoveredEdgeId}
        scrollContainerRef={scrollContainerRef}
        leftColumnRef={leftColumnRef}
        onHoverItem={setHoveredItemId}
        onHoverEdge={setHoveredEdgeId}
        onToggleCollapse={handleToggleCollapse}
        onOpenItem={handleOpenItem}
        onDragPreview={handleDragPreview}
        onCommitSchedule={(item, nextDates) => void commitSchedule(item, nextDates, false)}
      />

      <TimelineUnscheduled
        projectCode={project.code}
        items={committedBuilt.unscheduled}
        scheduledCount={scheduledCount}
        iteration={iteration}
        todayIso={result.todayIso}
        readOnly={readOnly}
        pendingItemIds={pendingIds}
        onOpenItem={handleOpenItem}
        onQuickSchedule={handleQuickSchedule}
      />
    </section>
  );
}

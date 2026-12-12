'use client';

import { ArrowLeft, ArrowRight, Ban, GripVertical, MoreHorizontal, Pencil, Plus, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  useEffect,
  useId,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  cancelItemDetailPrefetch,
  invalidateItemDetailCache,
  prefetchItemDetailNow,
  scheduleItemDetailPrefetch,
} from '@/ui/item-detail/detail-prefetch';
import { useOpenItemDrawer } from '@/ui/item-detail/item-detail-drawer';
import type { CreateItemInlineInput, CreateItemInlineResult, ManageProjectStatusInput } from '@/actions/project';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Id } from '@/shared/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ViewConfig } from '@/server/views/queries';
import type { QuickFilterKey } from '@/shared/quick-filters';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { priorityLabels, typeLabels } from '../table/config';
import { toggleCustomFieldFilterValue } from '../table/toolbar-filters';
import { allowedStatusOptions, pickQuickCreateType, type ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { isBlockedStatusTransition } from '@/shared/work-item-links';
import { BlockedBadge } from '../workspace/blocked-badge';
import { CreateItemDialog } from '../workspace/create-item-dialog';
import { CustomFieldTag } from '../workspace/custom-field-tag';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '../workspace/query-parsers';
import {
  buildQuickCreateFallbackPrefill,
  createQuickCreateDialogBinding,
  hasRequiredFields,
  type QuickCreateFallbackState,
} from '../workspace/required-field-helpers';
import { priorityDotClass, resolveStatusColor } from '../workspace/status-colors';
import { StatusSelect } from '../workspace/status-select';
import { notifySuccess, notifyWarning } from '../workspace/toast';
import { BoardCardOverlay } from './board-card-overlay';
import { BoardToolbar } from './board-toolbar';
import { CardScheduleBadges } from './card-schedule-badges';
import { ColumnQuickCreate } from './column-quick-create';
import {
  boardFieldsChangeEvent,
  detailHref,
  emptyConfig,
  getCardBadgeInfo,
  getServerBoardFields,
  hasActiveBoardFilters,
  subscribeBoardFields,
} from './board-helpers';
import {
  boardFieldsStorageKey,
  canDrop,
  formatDays,
  optimisticMove,
  parseCardFieldPrefs,
  type BoardCard,
  type BoardColumn,
  type BoardResult,
  type CardFieldPrefs,
  type Cell,
} from '@/shared/board-model';
import { StatusManagerDialog } from './status-manager-dialog';

type ChangeStatus = (itemId: Id, version: number, statusId: Id) => Promise<{ ok: true } | { ok: false; error: string }>;
type ManageStatus = (raw: ManageProjectStatusInput) => Promise<{ ok: true } | { ok: false; error: string }>;
type CreateItemAction = (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
type DragCardData = {
  item: BoardCard;
  source: Cell;
  statusCategory: Status['category'];
};

const boardCollisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

type Props = {
  pageKey?: string;
  board: BoardResult;
  project: ProjectRef;
  statuses?: Status[];
  workflow?: ProjectWorkflowConfig;
  members?: ProjectMember[];
  customFields?: CustomFieldDef[];
  admin?: boolean;
  swimlanes: boolean;
  ignoredFilter: boolean;
  config?: ViewConfig;
  search?: string;
  quickFilters?: QuickFilterKey[];
  href?: string;
  today?: string;
  toggleHref: string;
  changeStatus: ChangeStatus;
  manageStatus?: ManageStatus;
  readOnly?: boolean;
  canCreate?: boolean;
  createItem?: CreateItemAction;
  itemTemplates?: ProjectItemTemplatesMap;
  firstHref?: string;
  nextHref?: string;
};

export function Board({
  pageKey,
  board,
  project,
  statuses = [],
  workflow,
  members = [],
  customFields = [],
  admin = false,
  swimlanes,
  ignoredFilter,
  config = emptyConfig,
  search = '',
  quickFilters = [],
  href,
  today,
  toggleHref,
  changeStatus,
  manageStatus,
  readOnly = false,
  canCreate = false,
  createItem,
  itemTemplates,
  firstHref,
  nextHref,
}: Props) {
  const router = useRouter();
  const [, setWorkspaceQuery] = useQueryStates(workspaceQueryParsers, SERVER_QUERY_OPTIONS);
  const { handleLinkClick: handleDrawerLinkClick } = useOpenItemDrawer();
  const id = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const [shown, optimistic] = useOptimistic(board, (base, { item, target }: { item: BoardCard; target: Cell }) =>
    optimisticMove(base, item, target),
  );
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<{ item: BoardCard; statusCategory: Status['category'] } | null>(null);
  const boardSectionRef = useRef<HTMLElement>(null);
  const pendingFocusRef = useRef<{ itemId: Id; statusId: Id } | null>(null);
  const [statusDialog, setStatusDialog] = useState<{ open: boolean; focusAdd: boolean }>({
    open: false,
    focusAdd: false,
  });

  const storageKey = boardFieldsStorageKey(project.id);
  const rawCardFields = useSyncExternalStore(
    subscribeBoardFields,
    () => {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
    getServerBoardFields,
  );
  const cardFields = useMemo(() => parseCardFieldPrefs(rawCardFields), [rawCardFields]);

  function updateCardFields(next: CardFieldPrefs) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event(boardFieldsChangeEvent));
    } catch {
      // Ignore storage quota / private-mode write failures
    }
  }

  const todayIso = useMemo(() => today ?? new Date().toISOString().slice(0, 10), [today]);
  const allStatuses = useMemo(
    () => (statuses.length > 0 ? statuses : (shown.lanes[0]?.columns.map((c) => c.status) ?? [])),
    [statuses, shown.lanes],
  );
  const enabledStatuses = useMemo(() => allStatuses.filter((s) => s.enabled), [allStatuses]);
  const defaultStatusIds = useMemo(
    () =>
      new Set(
        workflow ? Object.values(workflow.typeDefaults) : allStatuses.filter((s) => s.isDefault).map((s) => s.id),
      ),
    [workflow, allStatuses],
  );
  const statusById = useMemo(() => new Map(allStatuses.map((s) => [s.id, s])), [allStatuses]);
  const activeMemberIds = useMemo(
    () => new Set(members.filter((m) => m.active && m.assignable).map((m) => m.id)),
    [members],
  );
  const hasAnyRequired = hasRequiredFields(project, customFields);
  const [quickCreateFallback, setQuickCreateFallback] = useState<QuickCreateFallbackState | null>(null);

  useEffect(() => {
    if (pending) return;
    const pendingFocus = pendingFocusRef.current;
    if (!pendingFocus) return;
    const selector = `[data-status-id="${pendingFocus.statusId}"] [data-testid="drag-${pendingFocus.itemId}"]`;
    const handle = boardSectionRef.current?.querySelector<HTMLButtonElement>(selector);
    if (!handle || handle.disabled) return;
    pendingFocusRef.current = null;
    handle.focus();
  }, [pending, shown]);

  const accessibility = useMemo(() => {
    const itemLabel = (active: { id: string | number; data: { current?: unknown } }) => {
      const card = active.data.current as DragCardData | undefined;
      return card ? `${project.code}-${card.item.number} ${card.item.title}` : String(active.id);
    };
    const columnLabel = (over: { id: string | number; data: { current?: unknown } } | null) => {
      const cell = over?.data.current as Cell | undefined;
      if (!cell) return null;
      return statusById.get(cell.statusId)?.name ?? null;
    };
    const announcements: Announcements = {
      onDragStart({ active }) {
        return `已拿起工作项 ${itemLabel(active)}。`;
      },
      onDragOver({ active, over }) {
        const col = columnLabel(over);
        return col
          ? `工作项 ${itemLabel(active)} 位于「${col}」列上方。`
          : `工作项 ${itemLabel(active)} 已移出目标列。`;
      },
      onDragEnd({ active, over }) {
        const col = columnLabel(over);
        return col
          ? `已将工作项 ${itemLabel(active)} 放入「${col}」列。`
          : `已放下工作项 ${itemLabel(active)}，未变更状态。`;
      },
      onDragCancel({ active }) {
        return `已取消拖动工作项 ${itemLabel(active)}。`;
      },
    };
    return {
      announcements,
      screenReaderInstructions: {
        draggable: '按空格或回车键拿起卡片，使用方向键移动到目标状态列，再次按空格或回车键放下，按 Esc 取消。',
      },
    };
  }, [project.code, statusById]);

  function openStatusManager(focusAdd = false) {
    setStatusDialog({ open: true, focusAdd });
  }

  function toggleTagFilter(fieldId: Id, optionId: Id) {
    const nextFilters = toggleCustomFieldFilterValue(config.filters, fieldId, optionId);
    void setWorkspaceQuery({ config: { ...config, filters: nextFilters }, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  function move(item: BoardCard, source: Cell, target: Cell) {
    if (pending || !canDrop(source, target)) return;
    const currentCategory = statusById.get(source.statusId)?.category;
    const targetCategory = statusById.get(target.statusId)?.category;
    const blockedWarning =
      currentCategory &&
      targetCategory &&
      isBlockedStatusTransition(currentCategory, targetCategory, item.blockedByCount)
        ? `状态已更新，但仍有 ${item.blockedByCount} 个前置依赖未完成`
        : null;
    start(async () => {
      optimistic({ item, target });
      try {
        const result = await changeStatus(item.id, item.version, target.statusId);
        if (!result.ok) {
          pendingFocusRef.current = null;
          setError(result.error);
          return;
        }
        setError(null);
        invalidateItemDetailCache(project.id, item.id);
        router.refresh();
        if (blockedWarning) notifyWarning(blockedWarning);
        else notifySuccess('状态已更新');
      } catch {
        pendingFocusRef.current = null;
        setError('状态未更新，已撤回移动。请刷新后再试。');
      }
    });
  }

  function handleDragStart({ active }: DragStartEvent) {
    const card = active.data.current as DragCardData | undefined;
    if (card) {
      setActiveDrag({ item: card.item, statusCategory: card.statusCategory });
    }
  }

  function handleDragCancel() {
    setActiveDrag(null);
  }

  function drop({ active, over, activatorEvent }: DragEndEvent) {
    setActiveDrag(null);
    const card = active.data.current as DragCardData | undefined;
    const target = over?.data.current as Cell | undefined;
    if (card && target && canDrop(card.source, target)) {
      const isKeyboardDrop =
        activatorEvent instanceof KeyboardEvent ||
        (activatorEvent != null && ('key' in activatorEvent || activatorEvent.type === 'keydown'));
      if (isKeyboardDrop) {
        pendingFocusRef.current = { itemId: card.item.id, statusId: target.statusId };
      }
      move(card.item, card.source, target);
    }
  }

  function handleQuickCreate(status: Status, laneId: string, title: string, onDone: () => void) {
    if (!createItem) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError('标题不能为空。');
      return;
    }
    const isInactiveLane = swimlanes && laneId !== 'all' && laneId !== 'unassigned' && !activeMemberIds.has(laneId);
    if (isInactiveLane) {
      setError('已退出成员泳道不支持快速新建。');
      return;
    }
    const assigneeId = swimlanes && laneId !== 'all' ? (laneId === 'unassigned' ? null : laneId) : undefined;
    const quickType = pickQuickCreateType(status, config.filters.types);
    if (hasAnyRequired) {
      setError(null);
      setQuickCreateFallback({
        prefill: buildQuickCreateFallbackPrefill({
          title: trimmed,
          status,
          filterTypes: config.filters.types,
          assigneeId,
        }),
        onDone,
      });
      return;
    }
    start(async () => {
      try {
        const res = await createItem({
          title: trimmed,
          statusId: status.id,
          type: quickType,
          ...(assigneeId !== undefined ? { assigneeId } : {}),
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        onDone();
        setError(null);
        notifySuccess(`已创建 ${project.code}-${res.item.number}：${res.item.title}`, {
          actionLabel: '查看详情',
          href: detailHref(href, project.id, res.item.id),
        });
        router.refresh();
      } catch {
        setError('创建失败，请刷新后重试。');
      }
    });
  }

  function handleColumnManage(input: ManageProjectStatusInput, successText?: string) {
    if (!manageStatus) return;
    start(async () => {
      try {
        const res = await manageStatus(input);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setError(null);
        if (successText) {
          notifySuccess(successText);
        }
        router.refresh();
      } catch {
        setError('状态操作失败，请刷新后重试。');
      }
    });
  }

  const totalVisibleItems = shown.lanes.reduce(
    (sum, lane) => sum + lane.columns.reduce((colSum, col) => colSum + col.items.length, 0),
    0,
  );
  const isFilteredEmpty = totalVisibleItems === 0 && hasActiveBoardFilters(config.filters, search, quickFilters);

  function resetBoardFilters() {
    if (quickFilters.length > 0 && href) {
      const url = new URL(href, 'http://localhost');
      for (const key of ['q', 'qf', 'cursor']) url.searchParams.delete(key);
      url.searchParams.set('config', JSON.stringify({ ...config, filters: {} }));
      router.push(`${url.pathname}${url.search}`);
      return;
    }
    void setWorkspaceQuery({ q: null, config: { ...config, filters: {} }, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  return (
    <section ref={boardSectionRef} aria-label="工作项看板">
      <BoardToolbar
        href={href ?? toggleHref}
        config={config}
        search={search}
        quickFilters={quickFilters}
        members={members}
        customFields={customFields}
        swimlanes={swimlanes}
        ignoredFilter={ignoredFilter}
        toggleHref={toggleHref}
        firstHref={firstHref}
        nextHref={nextHref}
        cardFields={cardFields}
        onChangeCardFields={updateCardFields}
        admin={admin && !!manageStatus}
        onOpenStatusManager={() => openStatusManager(false)}
        project={project}
        statuses={statuses}
        workflow={workflow}
        canCreate={canCreate}
        createItem={createItem}
        itemTemplates={itemTemplates}
      />

      {error && (
        <p role="alert" className="ws-alert">
          {error}
        </p>
      )}

      {isFilteredEmpty && (
        <div
          role="status"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-[var(--ws-surface-subtle)] px-3.5 py-2.5 text-[13px] text-[var(--ws-text-secondary)]"
        >
          <span>当前筛选或搜索条件下暂无匹配的工作项。</span>
          <button type="button" className="ws-btn board-btn-sm" onClick={resetBoardFilters}>
            重置筛选
          </button>
        </div>
      )}

      <DndContext
        key={pageKey ?? ''}
        id={id}
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        accessibility={accessibility}
        onDragStart={handleDragStart}
        onDragEnd={drop}
        onDragCancel={handleDragCancel}
      >
        {shown.lanes.map((lane, laneIndex) => {
          const options = lane.columns.map((column) => column.status);
          const isInactiveLane =
            swimlanes && lane.id !== 'all' && lane.id !== 'unassigned' && !activeMemberIds.has(lane.id);
          return (
            <section key={lane.id} aria-label={lane.label} className="board-lane">
              {swimlanes && <h3>{lane.label}</h3>}
              <div className="board-columns">
                {lane.columns.map((column) => {
                  const statusIndex = enabledStatuses.findIndex((s) => s.id === column.status.id);
                  return (
                    <Column
                      key={column.status.id}
                      laneId={lane.id}
                      column={column}
                      adminMenu={
                        admin && manageStatus ? (
                          <ColumnHeaderMenu
                            statusName={column.status.name}
                            canMoveLeft={statusIndex > 0}
                            canMoveRight={statusIndex >= 0 && statusIndex < enabledStatuses.length - 1}
                            canDisable={!defaultStatusIds.has(column.status.id)}
                            busy={pending || Boolean(activeDrag)}
                            onEdit={() => openStatusManager(false)}
                            onMoveLeft={() =>
                              handleColumnManage({ kind: 'reorder', id: column.status.id, direction: 'up' })
                            }
                            onMoveRight={() =>
                              handleColumnManage({ kind: 'reorder', id: column.status.id, direction: 'down' })
                            }
                            onDisable={() =>
                              handleColumnManage(
                                { kind: 'toggle', id: column.status.id, enabled: false },
                                `已停用状态“${column.status.name}”。`,
                              )
                            }
                          />
                        ) : null
                      }
                      footer={
                        canCreate && createItem ? (
                          <ColumnQuickCreate
                            statusName={column.status.name}
                            busy={pending || Boolean(activeDrag)}
                            disabledReason={isInactiveLane ? '已退出成员泳道不支持快速新建' : undefined}
                            onSubmit={(title, onDone) => handleQuickCreate(column.status, lane.id, title, onDone)}
                          />
                        ) : null
                      }
                    >
                      {column.items.map((item) => (
                        <Card
                          key={item.id}
                          item={item}
                          project={project}
                          itemHref={detailHref(href, project.id, item.id)}
                          onOpenDetail={handleDrawerLinkClick}
                          statusCategory={column.status.category}
                          todayIso={todayIso}
                          cardFields={cardFields}
                          customFields={customFields}
                          activeCustomFilters={config.filters.customFields}
                          onToggleTag={toggleTagFilter}
                          source={{ statusId: column.status.id, laneId: lane.id }}
                          options={allowedStatusOptions(options, workflow, item.type, item.statusId)}
                          busy={pending || readOnly}
                          readOnly={readOnly}
                          move={move}
                        />
                      ))}
                    </Column>
                  );
                })}
                {admin && manageStatus && laneIndex === 0 && (
                  <div className="board-column-ghost">
                    <button
                      type="button"
                      className="board-column-ghost-btn"
                      aria-label="+ 添加状态列"
                      onClick={() => openStatusManager(true)}
                    >
                      <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                      添加状态列
                    </button>
                  </div>
                )}
              </div>
            </section>
          );
        })}
        <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
          {activeDrag ? (
            <BoardCardOverlay
              item={activeDrag.item}
              project={project}
              statusCategory={activeDrag.statusCategory}
              todayIso={todayIso}
              cardFields={cardFields}
              customFields={customFields}
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      {admin && manageStatus && (
        <StatusManagerDialog
          open={statusDialog.open}
          focusAdd={statusDialog.focusAdd}
          projectId={project.id}
          statuses={allStatuses}
          workflow={workflow}
          manageStatus={manageStatus}
          onClose={() => setStatusDialog({ open: false, focusAdd: false })}
        />
      )}
      {canCreate && createItem && (
        <CreateItemDialog
          hideTrigger
          project={project}
          statuses={allStatuses}
          workflow={workflow}
          members={members}
          customFields={customFields}
          itemTemplates={itemTemplates}
          createAction={createItem}
          {...createQuickCreateDialogBinding(quickCreateFallback, setQuickCreateFallback)}
        />
      )}
    </section>
  );
}

function Column({
  laneId,
  column,
  adminMenu,
  children,
  footer,
}: {
  laneId: string;
  column: BoardColumn;
  adminMenu?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const headingId = useId();
  const { setNodeRef, isOver, active } = useDroppable({
    id: `${laneId}:${column.status.id}`,
    data: { laneId, statusId: column.status.id },
  });
  const dragSource = (active?.data.current as DragCardData | undefined)?.source;
  const isValidOver = isOver && (!dragSource || canDrop(dragSource, { laneId, statusId: column.status.id }));
  const statusColor = resolveStatusColor(column.status.color, column.status.category);
  return (
    <section
      aria-label={column.status.name}
      aria-labelledby={headingId}
      className="board-column"
      data-status-id={column.status.id}
      data-over={isValidOver}
      ref={setNodeRef}
    >
      <div className="board-column-header">
        <h4 className="board-column-title" data-status-color={statusColor}>
          <span className="ws-status-dot" data-status-color={statusColor} aria-hidden="true" />
          <span id={headingId} className="board-column-name">
            {column.status.name}
          </span>
          <span className="board-column-count">{column.items.length}</span>
        </h4>
        {adminMenu}
      </div>
      <div className="board-column-cards">{children}</div>
      {footer}
    </section>
  );
}

function ColumnHeaderMenu({
  statusName,
  canMoveLeft,
  canMoveRight,
  canDisable,
  busy,
  onEdit,
  onMoveLeft,
  onMoveRight,
  onDisable,
}: {
  statusName: string;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  canDisable: boolean;
  busy: boolean;
  onEdit: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onDisable: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="board-col-menu">
      <DropdownMenu
        open={open && !busy}
        onOpenChange={(nextOpen) => {
          setOpen(busy ? false : nextOpen);
        }}
      >
        <DropdownMenuTrigger
          type="button"
          className="board-col-menu-trigger"
          aria-label={`列操作 ${statusName}`}
          disabled={busy}
        >
          <MoreHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label={`${statusName} 列操作`}>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
            编辑状态
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canMoveLeft || busy} onClick={onMoveLeft}>
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            左移
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canMoveRight || busy} onClick={onMoveRight}>
            <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
            右移
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!canDisable || busy} onClick={onDisable}>
            <Ban size={14} strokeWidth={1.75} aria-hidden="true" />
            停用
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Card({
  item,
  project,
  itemHref,
  onOpenDetail,
  statusCategory,
  todayIso,
  cardFields,
  customFields,
  activeCustomFilters,
  onToggleTag,
  source,
  options,
  busy,
  readOnly = false,
  move,
}: {
  item: BoardCard;
  project: ProjectRef;
  itemHref: string;
  onOpenDetail: (event: MouseEvent<HTMLAnchorElement>, itemId: Id) => void;
  statusCategory: Status['category'];
  todayIso: string;
  cardFields: CardFieldPrefs;
  customFields: CustomFieldDef[];
  activeCustomFilters?: ViewConfig['filters']['customFields'];
  onToggleTag: (fieldId: Id, optionId: Id) => void;
  source: Cell;
  options: BoardColumn['status'][];
  busy: boolean;
  readOnly?: boolean;
  move: (item: BoardCard, source: Cell, target: Cell) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { item, source, statusCategory },
    disabled: busy,
  });
  const short = `${project.code}-${item.number}`;
  const { overdue, selectChips, numberChips } = getCardBadgeInfo(
    item,
    statusCategory,
    todayIso,
    cardFields,
    customFields,
  );
  const showMeta = cardFields.number || cardFields.priority || !readOnly;
  const showOptionalBadges =
    cardFields.type ||
    (cardFields.estimateDays && item.estimateDays !== null) ||
    (cardFields.startDate && Boolean(item.startDate)) ||
    (cardFields.dueDate && Boolean(item.dueDate)) ||
    (cardFields.childProgress && Boolean(item.childProgress)) ||
    item.blockedByCount > 0 ||
    selectChips.length > 0 ||
    numberChips.length > 0;

  return (
    <article
      className={isDragging ? 'board-card board-card-dragging' : 'board-card'}
      data-dragging={isDragging ? 'true' : undefined}
      ref={setNodeRef}
    >
      {showMeta && (
        <div className="board-card-meta">
          {cardFields.number ? <span className="board-card-number">{short}</span> : <span aria-hidden="true" />}
          <div className="board-card-meta-right">
            {cardFields.priority && (
              <span className="board-chip board-chip-priority" data-priority={item.priority}>
                <span className={`board-priority-dot ${priorityDotClass[item.priority]}`} aria-hidden="true" />
                {priorityLabels[item.priority]}
              </span>
            )}
            {!readOnly && (
              <button
                type="button"
                className="board-drag"
                data-testid={`drag-${item.id}`}
                {...attributes}
                {...listeners}
                aria-label={`拖动 ${short}`}
                disabled={busy}
              >
                <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      <Link
        href={itemHref}
        scroll={false}
        data-detail-guarded="true"
        data-detail-scroll="false"
        className="board-card-link"
        aria-label={cardFields.number ? `${short} · ${item.title}` : undefined}
        onMouseEnter={() => scheduleItemDetailPrefetch(project.id, item.id)}
        onMouseLeave={() => cancelItemDetailPrefetch(project.id, item.id)}
        onPointerDown={() => prefetchItemDetailNow(project.id, item.id)}
        onClick={(event) => onOpenDetail(event, item.id)}
      >
        {item.title}
      </Link>

      {showOptionalBadges && (
        <div className="board-card-badges">
          {cardFields.type && (
            <span className="board-chip board-chip-type" data-item-type={item.type}>
              {typeLabels[item.type]}
            </span>
          )}
          {item.blockedByCount > 0 && <BlockedBadge count={item.blockedByCount} compact />}
          {cardFields.estimateDays && item.estimateDays !== null && (
            <Tooltip>
              <TooltipTrigger render={<span className="board-chip board-chip-estimate" />}>
                {formatDays(item.estimateDays)}天
              </TooltipTrigger>
              <TooltipContent>
                {item.estimateRolledUp
                  ? `预估人天：${item.estimateDays} 天（由子任务汇总）`
                  : `预估人天：${item.estimateDays} 天`}
              </TooltipContent>
            </Tooltip>
          )}
          <CardScheduleBadges item={item} cardFields={cardFields} overdue={overdue} withTooltip />
          {cardFields.childProgress && item.childProgress && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    className="board-chip board-chip-progress"
                    aria-label={`子任务进度 ${item.childProgress.completed}/${item.childProgress.total}`}
                  />
                }
              >
                {item.childProgress.completed}/{item.childProgress.total}
              </TooltipTrigger>
              <TooltipContent>
                子工作项已完成 {item.childProgress.completed}/{item.childProgress.total}
              </TooltipContent>
            </Tooltip>
          )}
          {selectChips.map((chip) => {
            const isFiltered = Boolean(activeCustomFilters?.[chip.fieldId]?.includes(chip.optionId));
            return (
              <CustomFieldTag
                key={`${chip.fieldId}:${chip.optionId}`}
                label={chip.label}
                color={chip.color}
                active={isFiltered}
                title={`点击按「${chip.label}」筛选`}
                onClick={() => onToggleTag(chip.fieldId, chip.optionId)}
              />
            );
          })}
          {numberChips.map((chip) => (
            <Tooltip key={chip.fieldId}>
              <TooltipTrigger render={<span className="board-chip board-chip-custom" />}>
                {chip.fieldName}: {chip.display}
              </TooltipTrigger>
              <TooltipContent>
                {chip.fieldName}：{chip.display}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}

      {(cardFields.assignee || !readOnly) && (
        <div className="board-card-status">
          {cardFields.assignee ? (
            <p className="board-card-assignee">
              <UserRound size={14} className="shrink-0" aria-hidden="true" />
              <span>
                {item.assigneeName ?? '未分配'}
                {item.assigneeActive === false ? '（已退出）' : ''}
              </span>
            </p>
          ) : (
            <span>流转状态</span>
          )}
          {!readOnly && (
            <StatusSelect
              compact
              lazy
              statuses={options}
              value={source.statusId}
              ariaLabel={`流转状态 ${short}`}
              disabled={busy}
              className="max-w-[9.5rem] min-w-0 border-transparent bg-transparent px-1 shadow-none hover:border-border"
              onValueChange={(statusId) => move(item, source, { ...source, statusId })}
            />
          )}
        </div>
      )}
    </article>
  );
}

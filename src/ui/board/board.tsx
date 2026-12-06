'use client';

import { GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  type FormEvent,
  type ReactNode,
} from 'react';
import type {
  CreateItemInlineInput,
  CreateItemInlineResult,
  ManageProjectStatusInput,
} from '@/app/projects/[projectId]/actions';
import type { Id } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ViewConfig } from '@/server/views/queries';
import type { QuickFilterKey } from '@/server/views/quick-filters';
import type { CustomFieldDef, Status } from '@/server/work-items/types';
import { priorityLabels, typeLabels } from '../table/config';
import { formatCustomFieldDisplay } from '../workspace/custom-field-view';
import { allowedStatusOptions, pickQuickCreateType, type ProjectWorkflowConfig } from '../workspace/workflow-helpers';
import { resolveStatusColor } from '../workspace/status-colors';
import { notifySuccess } from '../workspace/toast';
import { BoardToolbar } from './board-toolbar';
import {
  boardFieldsStorageKey,
  canDrop,
  formatDays,
  isCardOverdue,
  optimisticMove,
  parseCardFieldPrefs,
  type BoardCard,
  type BoardColumn,
  type BoardResult,
  type CardFieldPrefs,
  type Cell,
} from './model';
import { StatusManagerDialog } from './status-manager-dialog';

type ChangeStatus = (itemId: Id, version: number, statusId: Id) => Promise<{ ok: true } | { ok: false; error: string }>;
type ManageStatus = (raw: ManageProjectStatusInput) => Promise<{ ok: true } | { ok: false; error: string }>;
type CreateItemAction = (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
type DragCardData = {
  item: BoardCard;
  source: Cell;
  statusCategory: Status['category'];
};

const emptyConfig: ViewConfig = {
  columns: [],
  filters: {},
  groupBy: [],
  sort: [],
  titlePinned: true,
};

const boardFieldsChangeEvent = 'kanban-board-fields';

const boardCollisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

function subscribeBoardFields(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  window.addEventListener(boardFieldsChangeEvent, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStoreChange);
    window.removeEventListener(boardFieldsChangeEvent, onStoreChange);
  };
}

const getServerBoardFields = () => null;

function detailHref(baseHref: string | undefined, projectId: Id, itemId: Id): string {
  if (!baseHref) return `/projects/${projectId}/items/${itemId}`;
  const [path, query] = baseHref.split('?');
  const next = new URLSearchParams(query);
  next.set('item', itemId);
  return `${path}?${next}`;
}

type Props = {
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
  canCreate?: boolean;
  createItem?: CreateItemAction;
  createButton?: ReactNode;
  firstHref?: string;
  nextHref?: string;
};

export function Board({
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
  canCreate = false,
  createItem,
  createButton,
  firstHref,
  nextHref,
}: Props) {
  const router = useRouter();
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
  const statusNameById = useMemo(() => new Map(allStatuses.map((s) => [s.id, s.name])), [allStatuses]);
  const activeMemberIds = useMemo(() => new Set(members.filter((m) => m.active).map((m) => m.id)), [members]);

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
      return statusNameById.get(cell.statusId) ?? null;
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
  }, [project.code, statusNameById]);

  function openStatusManager(focusAdd = false) {
    setStatusDialog({ open: true, focusAdd });
  }

  function move(item: BoardCard, source: Cell, target: Cell) {
    if (pending || !canDrop(source, target)) return;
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
        router.refresh();
        notifySuccess('状态已更新');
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
    const assigneeId =
      swimlanes && laneId !== 'all'
        ? laneId === 'unassigned'
          ? null
          : activeMemberIds.has(laneId)
            ? laneId
            : undefined
        : undefined;
    start(async () => {
      try {
        const res = await createItem({
          title: trimmed,
          statusId: status.id,
          type: pickQuickCreateType(status, config.filters.types),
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
        createButton={createButton}
      />

      {error && (
        <p role="alert" className="ws-alert">
          {error}
        </p>
      )}

      <DndContext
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
          return (
            <section key={lane.id} aria-label={lane.label} className="board-lane">
              {swimlanes && <h3>{lane.label}</h3>}
              <div className="board-columns">
                {lane.columns.map((column) => {
                  const statusIndex = allStatuses.findIndex((s) => s.id === column.status.id);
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
                            canMoveRight={statusIndex >= 0 && statusIndex < allStatuses.length - 1}
                            busy={pending}
                            onEdit={() => openStatusManager(false)}
                            onMoveLeft={() =>
                              handleColumnManage({
                                kind: 'reorder',
                                id: column.status.id,
                                direction: 'up',
                              })
                            }
                            onMoveRight={() =>
                              handleColumnManage({
                                kind: 'reorder',
                                id: column.status.id,
                                direction: 'down',
                              })
                            }
                            onDisable={() =>
                              handleColumnManage(
                                {
                                  kind: 'toggle',
                                  id: column.status.id,
                                  enabled: false,
                                },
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
                            busy={pending}
                            onSubmit={(title, onDone) => handleQuickCreate(column.status, lane.id, title, onDone)}
                          />
                        ) : null
                      }
                    >
                      {column.items.map((item) => (
                        <Card
                          key={`${item.id}:${item.version}`}
                          item={item}
                          project={project}
                          itemHref={detailHref(href, project.id, item.id)}
                          statusCategory={column.status.category}
                          todayIso={todayIso}
                          cardFields={cardFields}
                          customFields={customFields}
                          source={{ statusId: column.status.id, laneId: lane.id }}
                          options={allowedStatusOptions(options, workflow, item.type, item.statusId)}
                          busy={pending}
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
  const { setNodeRef, isOver } = useDroppable({
    id: `${laneId}:${column.status.id}`,
    data: { laneId, statusId: column.status.id },
  });
  const statusColor = resolveStatusColor(column.status.color, column.status.category);
  return (
    <section
      aria-label={column.status.name}
      className="board-column"
      data-status-id={column.status.id}
      data-over={isOver}
      ref={setNodeRef}
    >
      <div className="board-column-header">
        <h4 className="board-column-title">
          <span className="ws-status-dot" data-status-color={statusColor} aria-hidden="true" />
          <span className="board-column-name">{column.status.name}</span>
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
  busy,
  onEdit,
  onMoveLeft,
  onMoveRight,
  onDisable,
}: {
  statusName: string;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  busy: boolean;
  onEdit: () => void;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onDisable: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent | PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div ref={rootRef} className="board-col-menu">
      <button
        ref={triggerRef}
        type="button"
        className="board-col-menu-trigger"
        aria-label={`列操作 ${statusName}`}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        disabled={busy}
        onClick={() => setOpen((prev) => !prev)}
      >
        <MoreHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={`${statusName} 列操作`} className="board-col-menu-panel">
          <button type="button" role="menuitem" className="board-col-menu-item" onClick={() => choose(onEdit)}>
            编辑状态
          </button>
          <button
            type="button"
            role="menuitem"
            className="board-col-menu-item"
            disabled={!canMoveLeft || busy}
            onClick={() => choose(onMoveLeft)}
          >
            左移
          </button>
          <button
            type="button"
            role="menuitem"
            className="board-col-menu-item"
            disabled={!canMoveRight || busy}
            onClick={() => choose(onMoveRight)}
          >
            右移
          </button>
          <button
            type="button"
            role="menuitem"
            className="board-col-menu-item board-col-menu-danger"
            disabled={busy}
            onClick={() => choose(onDisable)}
          >
            停用
          </button>
        </div>
      )}
    </div>
  );
}

function ColumnQuickCreate({
  statusName,
  busy,
  onSubmit,
}: {
  statusName: string;
  busy: boolean;
  onSubmit: (title: string, onDone: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);

  function cancel() {
    setTitle('');
    setOpen(false);
    queueMicrotask(() => triggerRef.current?.focus());
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(title, () => {
      setTitle('');
      setOpen(false);
    });
  }

  return (
    <div className="board-quick-add">
      {open ? (
        <form className="board-quick-add-form" onSubmit={handleSubmit}>
          <input
            type="text"
            className="board-quick-add-input"
            aria-label={`在${statusName}列快速新建`}
            placeholder="输入标题，回车保存..."
            maxLength={240}
            autoFocus
            value={title}
            disabled={busy}
            onChange={(event) => setTitle(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              }
            }}
          />
          <div className="board-quick-add-actions">
            <button type="submit" className="ws-btn ws-btn-primary board-quick-add-btn-sm" disabled={busy}>
              创建
            </button>
            <button type="button" className="ws-btn board-quick-add-btn-sm" disabled={busy} onClick={cancel}>
              取消
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="board-quick-add-trigger"
          aria-label="+ 快速新建"
          disabled={busy}
          onClick={() => setOpen(true)}
        >
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
          快速新建
        </button>
      )}
    </div>
  );
}

function Card({
  item,
  project,
  itemHref,
  statusCategory,
  todayIso,
  cardFields,
  customFields,
  source,
  options,
  busy,
  move,
}: {
  item: BoardCard;
  project: ProjectRef;
  itemHref: string;
  statusCategory: Status['category'];
  todayIso: string;
  cardFields: CardFieldPrefs;
  customFields: CustomFieldDef[];
  source: Cell;
  options: BoardColumn['status'][];
  busy: boolean;
  move: (item: BoardCard, source: Cell, target: Cell) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: item.id,
    data: { item, source, statusCategory },
    disabled: busy,
  });
  const short = `${project.code}-${item.number}`;
  const overdue = isCardOverdue(item.dueDate, statusCategory, todayIso);
  const customChips = customFields
    .filter((def) => def.enabled && def.showInBoard && (cardFields.customFields[def.id] ?? true))
    .map((def) => ({
      def,
      display: formatCustomFieldDisplay(def, item.customFields?.[def.id]),
    }))
    .filter((entry) => entry.display.length > 0);
  const showBadges =
    cardFields.type ||
    cardFields.priority ||
    (cardFields.estimateDays && item.estimateDays !== null) ||
    (cardFields.startDate && Boolean(item.startDate)) ||
    (cardFields.dueDate && Boolean(item.dueDate)) ||
    (cardFields.childProgress && Boolean(item.childProgress)) ||
    customChips.length > 0;

  return (
    <article
      className={isDragging ? 'board-card board-card-dragging' : 'board-card'}
      data-dragging={isDragging ? 'true' : undefined}
      ref={setNodeRef}
    >
      <div className="board-card-top">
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
        <Link href={itemHref} scroll={false} className="board-card-link">
          {cardFields.number && <span className="board-card-number">{short} · </span>}
          {item.title}
        </Link>
      </div>

      {showBadges && (
        <div className="board-card-badges">
          {cardFields.type && (
            <span className="board-chip board-chip-type" data-item-type={item.type}>
              {typeLabels[item.type]}
            </span>
          )}
          {cardFields.priority && (
            <span className="board-chip board-chip-priority" data-priority={item.priority}>
              {priorityLabels[item.priority]}
            </span>
          )}
          {cardFields.estimateDays && item.estimateDays !== null && (
            <span className="board-chip board-chip-estimate" title={`预估人天：${item.estimateDays} 天`}>
              {formatDays(item.estimateDays)}天
            </span>
          )}
          {cardFields.startDate && item.startDate && (
            <span
              className="board-chip board-chip-schedule"
              title={`计划开始：${item.startDate}${item.dueDate ? `，截止：${item.dueDate}` : ''}`}
            >
              {item.dueDate ? `${item.startDate} ~ ${item.dueDate}` : `始 ${item.startDate}`}
            </span>
          )}
          {cardFields.dueDate && item.dueDate && (
            <span
              className={overdue ? 'board-card-due board-card-due-overdue' : 'board-card-due'}
              data-overdue={overdue ? 'true' : undefined}
            >
              {overdue ? `已逾期 · ${item.dueDate}` : item.dueDate}
            </span>
          )}
          {cardFields.childProgress && item.childProgress && (
            <span
              className="board-chip board-chip-progress"
              aria-label={`子任务进度 ${item.childProgress.completed}/${item.childProgress.total}`}
              title={`子工作项已完成 ${item.childProgress.completed}/${item.childProgress.total}`}
            >
              {item.childProgress.completed}/{item.childProgress.total}
            </span>
          )}
          {customChips.map(({ def, display }) => (
            <span key={def.id} className="board-chip board-chip-custom" title={`${def.name}：${display}`}>
              {def.name}: {display}
            </span>
          ))}
        </div>
      )}

      {cardFields.assignee && (
        <p className="board-card-assignee">
          {item.assigneeName ?? '未分配'}
          {item.assigneeActive === false ? '（已退出）' : ''}
        </p>
      )}

      <label className="board-card-status">
        流转状态{' '}
        <select
          aria-label={`流转状态 ${short}`}
          value={source.statusId}
          disabled={busy}
          onChange={(e) => move(item, source, { ...source, statusId: e.target.value })}
        >
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </article>
  );
}

function BoardCardOverlay({
  item,
  project,
  statusCategory,
  todayIso,
  cardFields,
  customFields,
}: {
  item: BoardCard;
  project: ProjectRef;
  statusCategory: Status['category'];
  todayIso: string;
  cardFields: CardFieldPrefs;
  customFields: CustomFieldDef[];
}) {
  const short = `${project.code}-${item.number}`;
  const overdue = isCardOverdue(item.dueDate, statusCategory, todayIso);
  const customChips = customFields
    .filter((def) => def.enabled && def.showInBoard && (cardFields.customFields[def.id] ?? true))
    .map((def) => ({
      def,
      display: formatCustomFieldDisplay(def, item.customFields?.[def.id]),
    }))
    .filter((entry) => entry.display.length > 0);
  const showBadges =
    cardFields.type ||
    cardFields.priority ||
    (cardFields.estimateDays && item.estimateDays !== null) ||
    (cardFields.startDate && Boolean(item.startDate)) ||
    (cardFields.dueDate && Boolean(item.dueDate)) ||
    (cardFields.childProgress && Boolean(item.childProgress)) ||
    customChips.length > 0;

  return (
    <div className="board-card board-card-overlay" data-testid="board-drag-overlay">
      <div className="board-card-top">
        <span className="board-drag board-drag-overlay-handle" aria-hidden="true">
          <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="board-card-link">
          {cardFields.number && <span className="board-card-number">{short} · </span>}
          {item.title}
        </span>
      </div>

      {showBadges && (
        <div className="board-card-badges">
          {cardFields.type && (
            <span className="board-chip board-chip-type" data-item-type={item.type}>
              {typeLabels[item.type]}
            </span>
          )}
          {cardFields.priority && (
            <span className="board-chip board-chip-priority" data-priority={item.priority}>
              {priorityLabels[item.priority]}
            </span>
          )}
          {cardFields.estimateDays && item.estimateDays !== null && (
            <span className="board-chip board-chip-estimate">{formatDays(item.estimateDays)}天</span>
          )}
          {cardFields.startDate && item.startDate && (
            <span className="board-chip board-chip-schedule">
              {item.dueDate ? `${item.startDate} ~ ${item.dueDate}` : `始 ${item.startDate}`}
            </span>
          )}
          {cardFields.dueDate && item.dueDate && (
            <span
              className={overdue ? 'board-card-due board-card-due-overdue' : 'board-card-due'}
              data-overdue={overdue ? 'true' : undefined}
            >
              {overdue ? `已逾期 · ${item.dueDate}` : item.dueDate}
            </span>
          )}
          {cardFields.childProgress && item.childProgress && (
            <span className="board-chip board-chip-progress">
              {item.childProgress.completed}/{item.childProgress.total}
            </span>
          )}
          {customChips.map(({ def, display }) => (
            <span key={def.id} className="board-chip board-chip-custom">
              {def.name}: {display}
            </span>
          ))}
        </div>
      )}

      {cardFields.assignee && (
        <p className="board-card-assignee">
          {item.assigneeName ?? '未分配'}
          {item.assigneeActive === false ? '（已退出）' : ''}
        </p>
      )}
    </div>
  );
}

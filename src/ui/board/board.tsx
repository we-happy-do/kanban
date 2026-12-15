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
import { domainLabel } from '@/shared/i18n/domain';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getPriorityLabels, getTypeLabels } from '../table/config';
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
  const { t, locale } = useLocale();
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
      const name = statusById.get(cell.statusId)?.name;
      return name ? statusLabel(name, t) : null;
    };
    const announcements: Announcements = {
      onDragStart({ active }) {
        return t('shl.bd.a11y.pickup', { item: itemLabel(active) });
      },
      onDragOver({ active, over }) {
        const col = columnLabel(over);
        return col
          ? t('shl.bd.a11y.over', { item: itemLabel(active), col })
          : t('shl.bd.a11y.outside', { item: itemLabel(active) });
      },
      onDragEnd({ active, over }) {
        const col = columnLabel(over);
        return col
          ? t('shl.bd.a11y.dropped', { item: itemLabel(active), col })
          : t('shl.bd.a11y.droppedNoChange', { item: itemLabel(active) });
      },
      onDragCancel({ active }) {
        return t('shl.bd.a11y.cancel', { item: itemLabel(active) });
      },
    };
    return {
      announcements,
      screenReaderInstructions: {
        draggable: t('shl.bd.a11y.instructions'),
      },
    };
  }, [project.code, statusById, t]);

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
        ? t('shl.bd.statusUpdatedBlocked', { count: item.blockedByCount })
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
        else notifySuccess(t('shl.bd.statusUpdated'));
      } catch {
        pendingFocusRef.current = null;
        setError(t('shl.bd.moveReverted'));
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
      setError(t('shl.bd.titleRequired'));
      return;
    }
    const isInactiveLane = swimlanes && laneId !== 'all' && laneId !== 'unassigned' && !activeMemberIds.has(laneId);
    if (isInactiveLane) {
      setError(t('shl.bd.inactiveLaneNoCreateDot'));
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
        notifySuccess(t('shl.bd.created', { key: `${project.code}-${res.item.number}`, title: res.item.title }), {
          actionLabel: t('shl.bd.viewDetail'),
          href: detailHref(href, project.id, res.item.id),
        });
        router.refresh();
      } catch {
        setError(t('shl.bd.createFailed'));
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
        setError(t('shl.bd.statusOpFailed'));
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
    <section ref={boardSectionRef} aria-label={t('shl.bd.boardAria')}>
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
          <span>{t('shl.bd.filteredEmpty')}</span>
          <button type="button" className="ws-btn board-btn-sm" onClick={resetBoardFilters}>
            {t('shl.bd.resetFilters')}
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
          const laneLabel =
            lane.id === 'all' || lane.id === 'unassigned'
              ? domainLabel(lane.label, locale)
              : lane.label.replace(/（已退出）$/, (suffix) => domainLabel(suffix, locale));
          const options = lane.columns.map((column) => column.status);
          const isInactiveLane =
            swimlanes && lane.id !== 'all' && lane.id !== 'unassigned' && !activeMemberIds.has(lane.id);
          return (
            <section key={lane.id} aria-label={laneLabel} className="board-lane">
              {swimlanes && <h3>{laneLabel}</h3>}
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
                            statusName={statusLabel(column.status.name, t)}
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
                                t('shl.bd.statusDisabledToast', { name: statusLabel(column.status.name, t) }),
                              )
                            }
                          />
                        ) : null
                      }
                      footer={
                        canCreate && createItem ? (
                          <ColumnQuickCreate
                            statusName={statusLabel(column.status.name, t)}
                            busy={pending || Boolean(activeDrag)}
                            disabledReason={isInactiveLane ? t('shl.bd.inactiveLaneNoCreate') : undefined}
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
                      aria-label={t('shl.bd.addColumnAria')}
                      onClick={() => openStatusManager(true)}
                    >
                      <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
                      {t('shl.bd.addColumn')}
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

      {admin && manageStatus && statusDialog.open && (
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
  const { t } = useLocale();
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
      aria-label={statusLabel(column.status.name, t)}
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
            {statusLabel(column.status.name, t)}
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
  const { t } = useLocale();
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
          aria-label={t('shl.bd.colMenuTrigger', { name: statusName })}
          disabled={busy}
        >
          <MoreHorizontal size={15} strokeWidth={1.75} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label={t('shl.bd.colMenuAria', { name: statusName })}>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('shl.bd.editStatus')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canMoveLeft || busy} onClick={onMoveLeft}>
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('shl.bd.moveLeft')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canMoveRight || busy} onClick={onMoveRight}>
            <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('shl.bd.moveRight')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!canDisable || busy} onClick={onDisable}>
            <Ban size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('shl.bd.disable')}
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
  const { t, locale } = useLocale();
  const localizedPriorities = getPriorityLabels(locale);
  const localizedTypes = getTypeLabels(locale);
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
                {localizedPriorities[item.priority]}
              </span>
            )}
            {!readOnly && (
              <button
                type="button"
                className="board-drag"
                data-testid={`drag-${item.id}`}
                {...attributes}
                {...listeners}
                aria-label={t('shl.bd.dragAria', { key: short })}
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
              {localizedTypes[item.type]}
            </span>
          )}
          {item.blockedByCount > 0 && <BlockedBadge count={item.blockedByCount} compact />}
          {cardFields.estimateDays && item.estimateDays !== null && (
            <Tooltip>
              <TooltipTrigger render={<span className="board-chip board-chip-estimate" />}>
                {formatDays(item.estimateDays)}
                {t('shl.bd.daysUnit')}
              </TooltipTrigger>
              <TooltipContent>
                {t(item.estimateRolledUp ? 'shl.bd.estimateRolledUp' : 'shl.bd.estimateTip', {
                  days: item.estimateDays,
                })}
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
                    aria-label={t('shl.bd.childProgressAria', {
                      progress: `${item.childProgress.completed}/${item.childProgress.total}`,
                    })}
                  />
                }
              >
                {item.childProgress.completed}/{item.childProgress.total}
              </TooltipTrigger>
              <TooltipContent>
                {t('shl.bd.childDone', { progress: `${item.childProgress.completed}/${item.childProgress.total}` })}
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
                title={t('shl.bd.filterByChip', { label: chip.label })}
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
                {chip.fieldName}: {chip.display}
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
                {item.assigneeName ?? t('shl.bd.unassigned')}
                {item.assigneeActive === false ? t('shl.bd.inactiveSuffix') : ''}
              </span>
            </p>
          ) : (
            <span>{t('shl.bd.transition')}</span>
          )}
          {!readOnly && (
            <StatusSelect
              compact
              lazy
              statuses={options}
              value={source.statusId}
              ariaLabel={t('shl.bd.transitionAria', { key: short })}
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

'use client';

import { ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type MouseEvent, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Id, ItemType, Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/commands';
import type { CustomFieldDef, Iteration, Status } from '@/shared/work-item-types';
import type { BuiltinColumnKey, ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import { DatePicker } from '@/ui/date/date-picker';
import { parseCustomFieldKey } from '@/shared/view-config';
import { isBlockedStatusTransition } from '@/shared/work-item-links';
import { BlockedBadge } from '../workspace/blocked-badge';
import { CreateItemDialog } from '../workspace/create-item-dialog';
import { ItemTypeSelect } from '../workspace/item-type-select';
import { PrioritySelect } from '../workspace/priority-select';
import {
  buildQuickCreateFallbackPrefill,
  commitInlineDateValue,
  commitInlineEstimateValue,
  createQuickCreateDialogBinding,
  hasRequiredFields,
  type QuickCreateFallbackState,
} from '../workspace/required-field-helpers';
import { StatusSelect } from '../workspace/status-select';
import {
  allowedStatusOptions,
  pickQuickCreateType,
  pickRemappedStatus,
  type ProjectWorkflowConfig,
} from '@/shared/workflow-helpers';
import { resolveStatusColor } from '../workspace/status-colors';
import { notifySuccess, notifyWarning } from '../workspace/toast';
import type { TableMutation } from '@/actions/table';
import { AssigneeCell, assigneeLabel } from './assignee-cell';
import { columnLabels, priorityLabels, typeLabels } from './config';
import { CustomFieldCell } from './custom-field-cell';
import { QuickCreateRow } from './quick-create-row';
import { TableBulkBar } from './table-bulk-bar';
import { shouldIgnoreRowClick } from './table-density';
import { FlatSummaryFooter, GroupSummaryBadge, GroupedSummaryBar } from './table-summary-row';
import { withQueryParams as link } from './toolbar-filters';

export type WorkTableProps = {
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  itemTemplates?: ProjectItemTemplatesMap;
  iterations: Iteration[];
  config: ViewConfig;
  result: TableResult;
  archived: boolean;
  readOnly?: boolean;
  canCreate?: boolean;
  href: string;
  mutate: TableMutation;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
};

export function WorkTable({
  project,
  scope,
  statuses,
  workflow,
  members,
  customFields = [],
  itemTemplates,
  iterations,
  config,
  result,
  archived,
  readOnly = false,
  canCreate = false,
  href,
  mutate,
  createItem,
}: WorkTableProps) {
  const locked = archived || readOnly;
  const router = useRouter();
  const [selected, select] = useState<Id[]>([]);
  const [collapsedParents, setCollapsedParents] = useState<Set<Id>>(() => new Set());
  const [target, setTarget] = useState('');
  const [editingId, setEditingId] = useState<Id | null>(null);

  function toggleParent(parentId: Id) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }
  const [error, setError] = useState<{ text: string; id?: Id } | null>(null);
  const [pending, start] = useTransition();
  const [remap, setRemap] = useState<{ row: TableRow; type: ItemType; statusId: Id }>();
  const [remapError, setRemapError] = useState<string | null>(null);
  function closeRemap() {
    if (pending) return;
    setRemapError(null);
    setRemap(undefined);
  }

  const detail = (id: Id) => link(href, { item: id });
  const currentScope = scope.kind === 'backlog' ? 'backlog' : scope.iterationId;
  const options = [{ id: 'backlog', name: '待办池' }, ...iterations.filter((i) => !i.archivedAt)].filter(
    (i) => i.id !== currentScope,
  );

  const run = (
    operation: Parameters<TableMutation>[0],
    row?: TableRow,
    callbacks?: { reset?: () => void; onSuccess?: () => void; onError?: (message: string) => void; warning?: string },
  ) =>
    start(async () => {
      try {
        const res = await mutate(operation);
        if (!res.ok) {
          callbacks?.reset?.();
          if (callbacks?.onError) callbacks.onError(res.error);
          else setError({ text: res.error, id: row?.id });
          return;
        }
        if (operation.kind === 'move' || (operation.kind === 'bulk-update' && operation.operation.kind === 'archive')) {
          select([]);
          setTarget('');
          if (operation.kind === 'bulk-update') {
            setEditingId((cur) => (cur && picked.includes(cur) ? null : cur));
          }
        }
        callbacks?.onSuccess?.();
        const text =
          operation.kind === 'edit'
            ? '已更新，工作项可能已移位或不再匹配。'
            : operation.kind === 'move'
              ? `已迁移 ${res.moved} 项。`
              : operation.kind === 'bulk-update'
                ? operation.operation.kind === 'archive'
                  ? `已批量归档 ${res.updated ?? 0} 项。`
                  : res.updated === 0
                    ? '所选工作项无实际变更。'
                    : `已批量更新 ${res.updated ?? 0} 项。`
                : operation.kind === 'archive'
                  ? '已归档。'
                  : '已恢复。';
        setError(null);
        if (callbacks?.warning) notifyWarning(callbacks.warning);
        else notifySuccess(text, row ? { actionLabel: '查看详情', href: detail(row.id) } : undefined);
        router.refresh();
      } catch {
        callbacks?.reset?.();
        const fallback = '保存失败，请刷新后重试。';
        if (callbacks?.onError) callbacks.onError(fallback);
        else setError({ text: fallback, id: row?.id });
      }
    });

  const columns = config.titlePinned
    ? ['title' as const, ...config.columns.filter((c) => c !== 'title')]
    : config.columns;
  const visible = useMemo(
    () => (result.kind === 'flat' ? result.items : result.kind === 'grouped' ? flatten(result.groups) : []),
    [result],
  );
  const visibleIds = useMemo(() => new Set(visible.map((row) => row.id)), [visible]);
  const selectedIds = new Set(selected);
  const picked = selected.filter((id) => visibleIds.has(id));
  const runBulkUpdate = (operation: BulkUpdateOperation) => {
    const rowById = new Map(visible.map((row) => [row.id, row]));
    const versions = Object.fromEntries(picked.map((id) => [id, rowById.get(id)!.version]));
    run({ kind: 'bulk-update', ids: picked, versions, operation });
  };
  const activeMembers = useMemo(() => members.filter((member) => member.active), [members]);
  const allowQuickCreate = !locked && canCreate && !!createItem;
  const hasAnyRequired = hasRequiredFields(project, customFields);
  const [quickCreateFallback, setQuickCreateFallback] = useState<QuickCreateFallbackState | null>(null);
  const enabledStatuses = new Map(statuses.filter((s) => s.enabled).map((s) => [s.id, s]));
  const customFieldById = new Map(customFields.map((field) => [field.id, field]));
  const getColumnLabel = (c: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(c);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? c;
    return columnLabels[c as BuiltinColumnKey];
  };

  function submitQuickCreate(title: string, status: Status | undefined, clear: () => void) {
    if (!createItem) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError({ text: '标题不能为空。' });
      return;
    }
    if (hasAnyRequired) {
      setError(null);
      setQuickCreateFallback({
        prefill: buildQuickCreateFallbackPrefill({
          title: trimmed,
          status,
          filterTypes: config.filters.types,
        }),
        onDone: clear,
      });
      return;
    }
    start(async () => {
      try {
        const res = await createItem({
          title: trimmed,
          ...(status ? { statusId: status.id, type: pickQuickCreateType(status, config.filters.types) } : {}),
        });
        if (!res.ok) {
          setError({ text: res.error });
          return;
        }
        clear();
        setError(null);
        notifySuccess(`已创建 ${project.code}-${res.item.number}：${res.item.title}`, {
          actionLabel: '查看详情',
          href: detail(res.item.id),
        });
        router.refresh();
      } catch {
        setError({ text: '创建失败，请刷新后重试。' });
      }
    });
  }
  const pinned = (name: ColumnKey) =>
    name === 'title' ? `work-title${config.titlePinned ? ' work-table-pinned' : ''}` : undefined;
  const statusLabel = (row: TableRow) =>
    row.statusName + (statuses.find((s) => s.id === row.statusId)?.enabled ? '' : '（已停用）');

  function value(row: TableRow, column: ColumnKey, hasNestedChildren = false): ReactNode {
    const short = `${project.code}-${row.number}`;
    const customFieldId = parseCustomFieldKey(column);
    if (customFieldId) {
      const def = customFieldById.get(customFieldId);
      if (!def) return null;
      return (
        <CustomFieldCell
          def={def}
          row={row}
          short={short}
          locked={locked}
          pending={pending}
          onCommitPatch={(patch, callbacks) =>
            run({ kind: 'edit', id: row.id, version: row.version, patch }, row, callbacks)
          }
          onError={(text) => setError({ text, id: row.id })}
        />
      );
    }
    switch (column) {
      case 'title':
        if (!locked && editingId === row.id) {
          return (
            <form
              className="work-title-form"
              onSubmit={(e) => {
                e.preventDefault();
                const title = String(new FormData(e.currentTarget).get('title') ?? '').trim();
                if (!title) return;
                if (title === row.title) {
                  setEditingId(null);
                  return;
                }
                run({ kind: 'edit', id: row.id, version: row.version, patch: { title } }, row, {
                  onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)),
                });
              }}
            >
              <input
                className="work-title-input"
                aria-label={`标题输入 ${short}`}
                name="title"
                defaultValue={row.title}
                maxLength={240}
                required
                autoFocus
                disabled={pending}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingId(null);
                  }
                }}
              />
              <button type="submit" className="ws-btn ws-btn-primary ws-btn-xs" disabled={pending}>
                保存
              </button>
              <button type="button" className="ws-btn ws-btn-xs" disabled={pending} onClick={() => setEditingId(null)}>
                取消
              </button>
            </form>
          );
        }
        const isCollapsed = collapsedParents.has(row.id);
        return (
          <div className={row.depth === 1 ? 'work-title-view work-title-child' : 'work-title-view'}>
            <div className="work-title-main">
              {row.depth === 1 ? (
                <span className="work-tree-branch" aria-hidden="true">
                  ↳
                </span>
              ) : hasNestedChildren ? (
                <button
                  type="button"
                  className="work-tree-toggle"
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `展开 ${short} 的子工作项` : `折叠 ${short} 的子工作项`}
                  onClick={() => toggleParent(row.id)}
                >
                  {isCollapsed ? (
                    <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              ) : null}
              {row.depth === 0 && row.parentNumber !== null && (
                <span
                  className="work-parent-chip"
                  title={`父工作项 ${project.code}-${row.parentNumber}${row.parentArchived ? '（已归档）' : ''}`}
                >
                  ↳ {project.code}-{row.parentNumber}
                </span>
              )}
              <Link href={detail(row.id)} scroll={false} className="work-title-link">
                {row.title}
              </Link>
              <BlockedBadge count={row.blockedByCount} />
              {row.childProgress && (
                <span
                  className="work-child-progress"
                  aria-label={`子工作项进度 ${row.childProgress.completed}/${row.childProgress.total}`}
                  title={`子工作项已完成 ${row.childProgress.completed}/${row.childProgress.total}`}
                >
                  {row.childProgress.completed}/{row.childProgress.total}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Link
                href={detail(row.id)}
                scroll={false}
                aria-label={`打开 ${short} 详情`}
                className="hidden h-7 items-center rounded-full border border-border bg-card px-2.5 text-xs font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100 hover:border-primary/40 hover:bg-accent focus-visible:opacity-100 md:inline-flex"
              >
                打开详情 →
              </Link>
              {!locked && (
                <button
                  type="button"
                  className="work-title-edit-btn"
                  aria-label={`编辑标题 ${short}`}
                  title={`编辑标题 ${short}`}
                  disabled={pending}
                  onClick={() => setEditingId(row.id)}
                >
                  <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        );
      case 'number':
        return <span className="work-cell-number">{short}</span>;
      case 'status': {
        if (locked) {
          return (
            <span
              className="work-status-badge"
              data-status-category={row.statusCategory}
              data-status-color={resolveStatusColor(row.statusColor, row.statusCategory)}
            >
              {statusLabel(row)}
            </span>
          );
        }
        const allowed = allowedStatusOptions(statuses, workflow, row.type, row.statusId);
        const currentStatus = statuses.find((s) => s.id === row.statusId);
        const rowStatuses =
          currentStatus && !allowed.some((s) => s.id === currentStatus.id) ? [currentStatus, ...allowed] : allowed;
        return (
          <StatusSelect
            compact
            statuses={rowStatuses}
            value={row.statusId}
            ariaLabel="状态"
            disabled={pending}
            onValueChange={(nextStatusId) => {
              if (nextStatusId === row.statusId) return;
              const targetStatus = statuses.find((s) => s.id === nextStatusId);
              const warning =
                targetStatus && isBlockedStatusTransition(row.statusCategory, targetStatus.category, row.blockedByCount)
                  ? `状态已更新，但仍有 ${row.blockedByCount} 个前置依赖未完成`
                  : undefined;
              run({ kind: 'edit', id: row.id, version: row.version, patch: { statusId: nextStatusId } }, row, {
                warning,
              });
            }}
          />
        );
      }
      case 'assignee':
        return locked ? (
          assigneeLabel(row)
        ) : (
          <AssigneeCell
            assignee={row}
            activeMembers={activeMembers}
            includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
            pending={pending}
            change={(assigneeId) => run({ kind: 'edit', id: row.id, version: row.version, patch: { assigneeId } }, row)}
          />
        );
      case 'type':
        return locked ? (
          typeLabels[row.type]
        ) : (
          <ItemTypeSelect
            compact
            value={row.type}
            ariaLabel="类型"
            disabled={pending}
            onValueChange={(nextType) => {
              if (nextType === row.type) return;
              if (!enabledStatuses.get(row.statusId)?.applicableTypes.includes(nextType)) {
                const statusId = pickRemappedStatus(
                  statuses,
                  nextType,
                  row.statusCategory,
                  workflow?.typeDefaults[nextType],
                );
                if (statusId) {
                  setRemapError(null);
                  setRemap({ row, type: nextType, statusId });
                }
                return;
              }
              run({ kind: 'edit', id: row.id, version: row.version, patch: { type: nextType } }, row);
            }}
          />
        );
      case 'priority':
        return locked ? (
          priorityLabels[row.priority]
        ) : (
          <PrioritySelect
            compact
            value={row.priority}
            ariaLabel="优先级"
            disabled={pending}
            onValueChange={(nextPriority) => {
              if (nextPriority === row.priority) return;
              run({ kind: 'edit', id: row.id, version: row.version, patch: { priority: nextPriority } }, row);
            }}
          />
        );
      case 'startDate':
      case 'dueDate': {
        const current = row[column];
        if (locked) return <span className="work-cell-date-text">{current ?? '—'}</span>;
        return (
          <DatePicker
            compact
            ariaLabel={column === 'startDate' ? `计划开始 ${short}` : '截止日期'}
            value={current ?? ''}
            required={project.requiredBuiltinFields.includes(column)}
            disabled={pending}
            onCommit={(nextValue) =>
              commitInlineDateValue({
                nextValue,
                previousValue: current,
                isRequired: project.requiredBuiltinFields.includes(column),
                fieldLabel: column === 'startDate' ? '计划开始' : '截止日期',
                onBlocked: (text) => setError({ text, id: row.id }),
                onCommit: (normalized) =>
                  run({ kind: 'edit', id: row.id, version: row.version, patch: { [column]: normalized } }, row),
              })
            }
          />
        );
      }
      case 'estimateDays': {
        if (locked) {
          return (
            <span className="work-cell-estimate-text">
              {row.estimateDays === null ? '—' : `${row.estimateDays} 天`}
            </span>
          );
        }
        const currentText = row.estimateDays === null ? '' : String(row.estimateDays);
        const commitEstimate = (element: HTMLInputElement) =>
          commitInlineEstimateValue({
            rawValue: element.value,
            badInput: element.validity.badInput,
            previousValue: row.estimateDays,
            isRequired: project.requiredBuiltinFields.includes('estimateDays'),
            resetInput: () => {
              element.value = currentText;
            },
            onError: (text) => setError({ text, id: row.id }),
            onCommit: (nextValue) =>
              run({ kind: 'edit', id: row.id, version: row.version, patch: { estimateDays: nextValue } }, row, {
                reset: () => {
                  element.value = currentText;
                },
              }),
          });
        return (
          <input
            type="number"
            min="0"
            max="999"
            step="0.5"
            className="work-cell-number-input work-cell-estimate-input"
            aria-label={`预估人天 ${short}`}
            defaultValue={currentText}
            disabled={pending}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.currentTarget.value = currentText;
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => commitEstimate(event.currentTarget)}
          />
        );
      }
      default:
        return null;
    }
  }

  function rows(items: TableRow[], footer?: ReactNode) {
    const parentsWithChildren = new Set<Id>();
    for (const item of items) {
      if (item.depth === 1 && item.parentId) parentsWithChildren.add(item.parentId);
    }
    const displayed = items.filter((w) => !(w.depth === 1 && w.parentId && collapsedParents.has(w.parentId)));
    return (
      <div className="work-table-scroll">
        <table className="work-table">
          <thead>
            <tr>
              {!locked && (
                <th scope="col" className="work-col-check">
                  选择
                </th>
              )}
              {columns.map((c) => (
                <th scope="col" key={c} className={pinned(c)}>
                  {getColumnLabel(c)}
                </th>
              ))}
              <th scope="col" className="work-col-action">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {displayed.map((w) => {
              const hasNestedChildren = parentsWithChildren.has(w.id);
              const isRowClickable = editingId !== w.id;
              const handleRowClick = (event: MouseEvent<HTMLTableRowElement>) => {
                if (!isRowClickable) return;
                const hasSelection = typeof window !== 'undefined' && Boolean(window.getSelection()?.toString());
                if (shouldIgnoreRowClick(event.target, hasSelection, event.currentTarget)) return;
                router.push(detail(w.id), { scroll: false });
              };
              return (
                <tr
                  key={`${w.id}:${w.version}`}
                  className={w.depth === 1 ? 'group work-row-child' : 'group'}
                  data-depth={w.depth}
                  data-clickable-row={isRowClickable ? 'true' : undefined}
                  onClick={handleRowClick}
                >
                  {!locked && (
                    <td className="work-col-check">
                      <input
                        type="checkbox"
                        aria-label={`选中 ${project.code}-${w.number}`}
                        checked={selectedIds.has(w.id)}
                        onChange={(e) =>
                          select((list) => (e.target.checked ? [...list, w.id] : list.filter((id) => id !== w.id)))
                        }
                      />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c} className={pinned(c)}>
                      {value(w, c, hasNestedChildren)}
                    </td>
                  ))}
                  <td className="work-col-action">
                    {readOnly ? (
                      <Link href={detail(w.id)} scroll={false} className="work-row-link">
                        查看
                      </Link>
                    ) : archived && !enabledStatuses.get(w.statusId)?.applicableTypes.includes(w.type) ? (
                      <Link href={detail(w.id)} scroll={false} className="work-row-link">
                        选择恢复状态
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="work-row-action"
                        disabled={pending}
                        onClick={() =>
                          run({ kind: archived ? 'restore' : 'archive', id: w.id, version: w.version }, w, {
                            onSuccess: () => setEditingId((cur) => (cur === w.id ? null : cur)),
                          })
                        }
                      >
                        {archived ? '恢复' : '归档'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {footer}
        </table>
      </div>
    );
  }

  function groups(all: RowGroup<TableRow>[], level: number): ReactNode {
    const isTopStatusGroup = level === 1 && config.groupBy[0] === 'status';
    return all.map((g) => (
      <details open key={g.key} className="work-group" data-group-level={level}>
        <summary>
          {g.label}（{g.count}）
          <GroupSummaryBadge summary={g.summary} />
        </summary>
        {g.children.length ? groups(g.children, level + 1) : rows(g.rows)}
        {allowQuickCreate && isTopStatusGroup && enabledStatuses.has(g.key) && (
          <QuickCreateRow
            groupLabel={g.label}
            disabled={pending}
            onSubmit={(title, clear) => submitQuickCreate(title, enabledStatuses.get(g.key), clear)}
          />
        )}
      </details>
    ));
  }

  return (
    <section aria-label="工作项表格" className="work-table-section">
      <Dialog
        open={Boolean(remap)}
        preventClose={pending}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeRemap();
        }}
      >
        <DialogContent className="work-remap-dialog w-[min(25rem,calc(100vw-2rem))]">
          {remap && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (pending) return;
                setRemapError(null);
                const { row, type, statusId } = remap;
                run({ kind: 'edit', id: row.id, version: row.version, patch: { type, statusId } }, row, {
                  onSuccess: () => {
                    setRemapError(null);
                    setRemap(undefined);
                  },
                  onError: (message) => {
                    setRemapError(message);
                  },
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>切换工作项类型</DialogTitle>
              </DialogHeader>
              <div className="ws-dialog-body">
                {remapError && (
                  <p role="alert" className="ws-alert m-0">
                    {remapError}
                  </p>
                )}
                <div className="app-field">
                  <span className="app-label">{typeLabels[remap.type]}的目标状态</span>
                  <StatusSelect
                    statuses={allowedStatusOptions(statuses, undefined, remap.type)}
                    value={remap.statusId}
                    ariaLabel={`${typeLabels[remap.type]}的目标状态`}
                    disabled={pending}
                    onValueChange={(statusId) => setRemap({ ...remap, statusId })}
                  />
                </div>
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={closeRemap}>
                  取消
                </button>
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  确认切换
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {!locked && picked.length > 0 && (
        <TableBulkBar
          pickedCount={picked.length}
          statuses={statuses}
          activeMembers={activeMembers}
          includeUnassigned={!project.requiredBuiltinFields.includes('assignee')}
          customFields={customFields}
          scopeOptions={options}
          target={target}
          pending={pending}
          onTargetChange={setTarget}
          onBulkUpdate={runBulkUpdate}
          onMove={() =>
            run({
              kind: 'move',
              ids: picked,
              source: scope,
              target: target === 'backlog' ? { kind: 'backlog' } : { kind: 'iteration', iterationId: target },
            })
          }
          onClearSelection={() => {
            select([]);
            setTarget('');
          }}
        />
      )}

      {error && (
        <p role="alert" className="ws-alert">
          {error.text}{' '}
          {error.id && (
            <Link href={detail(error.id)} scroll={false} className="work-notice-link">
              查看详情
            </Link>
          )}
        </p>
      )}

      {result.kind === 'group_limit' ? (
        <p role="alert" className="ws-alert">
          超过 1,000 项，请收窄筛选或{' '}
          <Link href={link(href, { config: JSON.stringify({ ...config, groupBy: [] }), cursor: null })}>切回平铺</Link>
          。
        </p>
      ) : visible.length === 0 ? (
        <>
          <p className="work-table-empty">没有匹配的工作项。</p>
          {allowQuickCreate && (
            <QuickCreateRow
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      ) : result.kind === 'grouped' ? (
        <>
          {groups(result.groups, 1)}
          {result.summary.totalCount > 0 && <GroupedSummaryBar summary={result.summary} />}
          {allowQuickCreate && config.groupBy[0] !== 'status' && (
            <QuickCreateRow
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      ) : (
        <>
          {rows(
            result.items,
            result.summary.totalCount > 0 ? (
              <FlatSummaryFooter
                summary={result.summary}
                columns={columns}
                titlePinned={config.titlePinned}
                locked={locked}
              />
            ) : undefined,
          )}
          {allowQuickCreate && (
            <QuickCreateRow
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      )}

      {result.kind === 'flat' && result.nextCursor && (
        <p className="work-table-pager">
          <Link href={link(href, { cursor: result.nextCursor })} className="ws-btn">
            下一页
          </Link>
        </p>
      )}
      {allowQuickCreate && createItem && (
        <CreateItemDialog
          hideTrigger
          project={project}
          statuses={statuses}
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

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}

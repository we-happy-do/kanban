'use client';

import { ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/app/projects/[projectId]/actions';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import type { Id, ItemType, Scope } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { BulkUpdateOperation } from '@/server/work-items/commands';
import type { CustomFieldDef, Iteration, Status } from '@/server/work-items/types';
import type { BuiltinColumnKey, ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import { formatCustomFieldDisplay, parseCustomFieldKey } from '../workspace/custom-field-view';
import { ItemTypeSelect } from '../workspace/item-type-select';
import { MemberCombobox } from '../workspace/member-combobox';
import { PrioritySelect } from '../workspace/priority-select';
import { StatusSelect } from '../workspace/status-select';
import {
  allowedStatusOptions,
  pickQuickCreateType,
  pickRemappedStatus,
  type ProjectWorkflowConfig,
} from '../workspace/workflow-helpers';
import { resolveStatusColor } from '../workspace/status-colors';
import { notifySuccess } from '../workspace/toast';
import type { TableMutation } from './actions';
import { AssigneeCell, assigneeLabel } from './assignee-cell';
import { columnLabels, priorityLabels, typeLabels } from './config';

type Props = {
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  iterations: Iteration[];
  config: ViewConfig;
  result: TableResult;
  archived: boolean;
  canCreate?: boolean;
  href: string;
  mutate: TableMutation;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
};

function link(href: string, changes: Record<string, string | null>) {
  const [path, query] = href.split('?');
  const next = new URLSearchParams(query);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) next.delete(name);
    else next.set(name, value);
  }
  return `${path}?${next}`;
}

export function WorkTable({
  project,
  scope,
  statuses,
  workflow,
  members,
  customFields = [],
  iterations,
  config,
  result,
  archived,
  canCreate = false,
  href,
  mutate,
  createItem,
}: Props) {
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
    callbacks?: { reset?: () => void; onSuccess?: () => void; onError?: (message: string) => void },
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
        notifySuccess(text, row ? { actionLabel: '查看详情', href: detail(row.id) } : undefined);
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
  const allowQuickCreate = !archived && canCreate && !!createItem;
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
      const rawValue = row.customFields?.[customFieldId];
      if (archived || !def.enabled) {
        const display = formatCustomFieldDisplay(def, rawValue);
        return <span className="work-cf-readonly">{display || '—'}</span>;
      }
      if (def.fieldType === 'single_select') {
        const currentValue = typeof rawValue === 'string' ? rawValue : '';
        const visibleOptions = def.options.filter((opt) => opt.enabled || opt.id === currentValue);
        const currentOption = visibleOptions.find((opt) => opt.id === currentValue);
        return (
          <Select
            value={currentValue || '__empty__'}
            disabled={pending}
            onValueChange={(next) => {
              if (next === null) return;
              const nextValue = next === '__empty__' ? null : next;
              if ((nextValue ?? '') === currentValue) return;
              run(
                {
                  kind: 'edit',
                  id: row.id,
                  version: row.version,
                  patch: { customFields: { [def.id]: nextValue } },
                },
                row,
              );
            }}
          >
            <SelectTrigger aria-label={`${def.name} ${short}`} className="h-7 min-w-[5.5rem] px-2 text-xs">
              {currentOption ? `${currentOption.label}${currentOption.enabled ? '' : '（已停用）'}` : '—'}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__empty__">—</SelectItem>
              {visibleOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id} disabled={!opt.enabled}>
                  {opt.label}
                  {!opt.enabled ? '（已停用）' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }
      if (def.fieldType === 'number') {
        const currentText = typeof rawValue === 'number' ? String(rawValue) : '';
        const commitNumber = (element: HTMLInputElement) => {
          if (element.validity.badInput) {
            element.value = currentText;
            return;
          }
          const trimmed = element.value.trim();
          if (trimmed === '') {
            if (rawValue === undefined) return;
            run(
              {
                kind: 'edit',
                id: row.id,
                version: row.version,
                patch: { customFields: { [def.id]: null } },
              },
              row,
              {
                reset: () => {
                  element.value = currentText;
                },
              },
            );
            return;
          }
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed)) {
            element.value = currentText;
            return;
          }
          if (parsed === rawValue) return;
          run(
            {
              kind: 'edit',
              id: row.id,
              version: row.version,
              patch: { customFields: { [def.id]: parsed } },
            },
            row,
            {
              reset: () => {
                element.value = currentText;
              },
            },
          );
        };
        return (
          <input
            type="number"
            step="any"
            className="work-cell-number-input"
            aria-label={`${def.name} ${short}`}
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
            onBlur={(event) => commitNumber(event.currentTarget)}
          />
        );
      }
      const selectedIds = Array.isArray(rawValue) ? rawValue : [];
      const chips = selectedIds
        .map((id) => def.options.find((opt) => opt.id === id))
        .filter((opt): opt is NonNullable<typeof opt> => Boolean(opt));
      if (chips.length === 0) return <span className="work-cf-readonly">—</span>;
      return (
        <div className="work-cf-chips">
          {chips.map((opt) => (
            <span key={opt.id} className="work-cf-chip">
              {opt.label}
            </span>
          ))}
        </div>
      );
    }
    switch (column) {
      case 'title':
        if (!archived && editingId === row.id) {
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
            {!archived && (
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
        );
      case 'number':
        return <span className="work-cell-number">{short}</span>;
      case 'status': {
        if (archived) {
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
              run({ kind: 'edit', id: row.id, version: row.version, patch: { statusId: nextStatusId } }, row);
            }}
          />
        );
      }
      case 'assignee':
        return archived ? (
          assigneeLabel(row)
        ) : (
          <AssigneeCell
            assignee={row}
            activeMembers={activeMembers}
            pending={pending}
            change={(assigneeId) => run({ kind: 'edit', id: row.id, version: row.version, patch: { assigneeId } }, row)}
          />
        );
      case 'type':
        return archived ? (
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
        return archived ? (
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
        return archived ? (
          <span className="work-cell-date-text">{row.startDate ?? '—'}</span>
        ) : (
          <input
            className="work-cell-date"
            aria-label={`计划开始 ${short}`}
            type="date"
            defaultValue={row.startDate ?? ''}
            disabled={pending}
            onBlur={(event) => {
              const element = event.currentTarget;
              if ((element.value || null) !== row.startDate) {
                run(
                  { kind: 'edit', id: row.id, version: row.version, patch: { startDate: element.value || null } },
                  row,
                  {
                    reset: () => {
                      element.value = row.startDate ?? '';
                    },
                  },
                );
              }
            }}
          />
        );
      case 'dueDate':
        return archived ? (
          <span className="work-cell-date-text">{row.dueDate ?? '—'}</span>
        ) : (
          <input
            className="work-cell-date"
            aria-label="截止日期"
            type="date"
            defaultValue={row.dueDate ?? ''}
            disabled={pending}
            onBlur={(event) => {
              const element = event.currentTarget;
              if ((element.value || null) !== row.dueDate) {
                run(
                  { kind: 'edit', id: row.id, version: row.version, patch: { dueDate: element.value || null } },
                  row,
                  {
                    reset: () => {
                      element.value = row.dueDate ?? '';
                    },
                  },
                );
              }
            }}
          />
        );
      case 'estimateDays': {
        if (archived) {
          return (
            <span className="work-cell-estimate-text">
              {row.estimateDays === null ? '—' : `${row.estimateDays} 天`}
            </span>
          );
        }
        const currentText = row.estimateDays === null ? '' : String(row.estimateDays);
        const commitEstimate = (element: HTMLInputElement) => {
          if (element.validity.badInput) {
            element.value = currentText;
            setError({ text: '预估人天格式无效，请输入 0–999 的数字（最多两位小数）。', id: row.id });
            return;
          }
          const trimmed = element.value.trim();
          if (trimmed === '') {
            if (row.estimateDays === null) return;
            run({ kind: 'edit', id: row.id, version: row.version, patch: { estimateDays: null } }, row, {
              reset: () => {
                element.value = currentText;
              },
            });
            return;
          }
          const parsed = Number(trimmed);
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 999 || Math.round(parsed * 100) / 100 !== parsed) {
            element.value = currentText;
            setError({ text: '预估人天须在 0–999 之间且最多两位小数。', id: row.id });
            return;
          }
          if (parsed === row.estimateDays) return;
          run({ kind: 'edit', id: row.id, version: row.version, patch: { estimateDays: parsed } }, row, {
            reset: () => {
              element.value = currentText;
            },
          });
        };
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
    }
  }

  function rows(items: TableRow[]) {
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
              {!archived && (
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
              return (
                <tr
                  key={`${w.id}:${w.version}`}
                  className={w.depth === 1 ? 'work-row-child' : undefined}
                  data-depth={w.depth}
                >
                  {!archived && (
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
                    {archived && !enabledStatuses.get(w.statusId)?.applicableTypes.includes(w.type) ? (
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
      {!archived && picked.length > 0 && (
        <div role="region" aria-label="批量操作" className="ws-bulk-bar">
          <span className="ws-bulk-count">已选 {picked.length} 项</span>
          <StatusSelect
            compact
            statuses={statuses.filter((s) => s.enabled)}
            value=""
            ariaLabel="批量改状态"
            placeholder="批量改状态"
            disabled={pending}
            className="w-auto min-w-[7.5rem]"
            onValueChange={(statusId) => {
              if (!statusId) return;
              runBulkUpdate({ kind: 'status', statusId });
            }}
          />
          <MemberCombobox
            compact
            members={activeMembers}
            value={null}
            ariaLabel="批量改负责人"
            placeholder="批量改负责人"
            includeUnassigned
            disabled={pending}
            className="w-auto min-w-[8rem]"
            onValueChange={(assigneeId) => runBulkUpdate({ kind: 'assignee', assigneeId })}
          />
          <PrioritySelect
            compact
            value=""
            ariaLabel="批量改优先级"
            placeholder="批量改优先级"
            disabled={pending}
            className="w-auto min-w-[7.5rem]"
            onValueChange={(priority) => runBulkUpdate({ kind: 'priority', priority })}
          />
          {options.length > 0 && (
            <span className="ws-bulk-move">
              <span className="ws-bulk-target">
                <span>迁移到</span>
                <Select
                  value={target || null}
                  disabled={pending}
                  onValueChange={(next) => {
                    if (next === null) return;
                    setTarget(next);
                  }}
                >
                  <SelectTrigger aria-label="迁移到" className="h-7 w-auto min-w-[7.5rem] px-2 text-xs">
                    {target ? (options.find((i) => i.id === target)?.name ?? '选择范围') : '选择范围'}
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((i) => (
                      <SelectItem key={i.id} value={i.id}>
                        {i.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </span>
              <button
                type="button"
                className="ws-btn ws-btn-primary ws-btn-sm"
                disabled={pending || !target || !picked.length}
                onClick={() =>
                  run({
                    kind: 'move',
                    ids: picked,
                    source: scope,
                    target: target === 'backlog' ? { kind: 'backlog' } : { kind: 'iteration', iterationId: target },
                  })
                }
              >
                迁移选中项
              </button>
            </span>
          )}
          <button
            type="button"
            className="ws-btn ws-btn-sm ws-bulk-archive"
            disabled={pending || !picked.length}
            onClick={() => runBulkUpdate({ kind: 'archive' })}
          >
            批量归档
          </button>
          <button
            type="button"
            className="ws-btn ws-btn-sm ws-bulk-clear"
            disabled={pending}
            onClick={() => {
              select([]);
              setTarget('');
            }}
          >
            取消选择
          </button>
        </div>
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
          {allowQuickCreate && config.groupBy[0] !== 'status' && (
            <QuickCreateRow
              disabled={pending}
              onSubmit={(title, clear) => submitQuickCreate(title, undefined, clear)}
            />
          )}
        </>
      ) : (
        <>
          {rows(result.items)}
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
    </section>
  );
}

function QuickCreateRow({
  groupLabel,
  disabled,
  onSubmit,
}: {
  groupLabel?: string;
  disabled: boolean;
  onSubmit: (title: string, clear: () => void) => void;
}) {
  const [title, setTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(title, () => setTitle(''));
  }

  return (
    <form className="work-quick-create" onSubmit={handleSubmit}>
      <input
        ref={inputRef}
        type="text"
        className="work-quick-create-input"
        aria-label={groupLabel ? `快速新建工作项（${groupLabel}）` : '快速新建工作项'}
        placeholder="+ 快速新建工作项，回车保存..."
        maxLength={240}
        value={title}
        disabled={disabled}
        onChange={(event) => setTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setTitle('');
            inputRef.current?.blur();
          }
        }}
      />
      {title.trim().length > 0 && (
        <button type="submit" className="ws-btn ws-btn-primary ws-btn-xs" disabled={disabled}>
          创建
        </button>
      )}
    </form>
  );
}

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}

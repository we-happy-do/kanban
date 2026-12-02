'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import type { Id, Scope } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { Iteration, Status } from '@/server/work-items/types';
import type { ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import type { TableMutation } from './actions';
import { columnLabels, priorityLabels, typeLabels } from './config';
import './table.css';

type Props = {
  project: ProjectRef;
  scope: Scope;
  statuses: Status[];
  members: ProjectMember[];
  iterations: Iteration[];
  config: ViewConfig;
  result: TableResult;
  archived: boolean;
  href: string;
  mutate: TableMutation;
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
  members,
  iterations,
  config,
  result,
  archived,
  href,
  mutate,
}: Props) {
  const router = useRouter();
  const [selected, select] = useState<Id[]>([]);
  const [target, setTarget] = useState('');
  const [editingId, setEditingId] = useState<Id | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean; id?: Id }>();
  const [pending, start] = useTransition();

  const detail = (id: Id) => `/projects/${project.id}/items/${id}`;
  const currentScope = scope.kind === 'backlog' ? 'backlog' : scope.iterationId;
  const options = [
    { id: 'backlog', name: '待办池' },
    ...iterations.filter((i) => !i.archivedAt),
  ].filter((i) => i.id !== currentScope);

  const run = (
    operation: Parameters<TableMutation>[0],
    row?: TableRow,
    callbacks?: { reset?: () => void; onSuccess?: () => void },
  ) =>
    start(async () => {
      try {
        const res = await mutate(operation);
        if (!res.ok) {
          callbacks?.reset?.();
          setNotice({ text: res.error, error: true, id: row?.id });
          return;
        }
        if (operation.kind === 'move') {
          select([]);
          setTarget('');
        }
        callbacks?.onSuccess?.();
        const text =
          operation.kind === 'edit'
            ? '已更新，工作项可能已移位或不再匹配。'
            : operation.kind === 'move'
              ? `已迁移 ${res.moved} 项。`
              : operation.kind === 'archive'
                ? '已归档。'
                : '已恢复。';
        setNotice({ text, id: row?.id });
        router.refresh();
      } catch {
        callbacks?.reset?.();
        setNotice({ text: '保存失败，请刷新后重试。', error: true, id: row?.id });
      }
    });

  const columns = config.titlePinned
    ? (['title' as const, ...config.columns.filter((c) => c !== 'title')])
    : config.columns;
  const visible =
    result.kind === 'flat' ? result.items : result.kind === 'grouped' ? flatten(result.groups) : [];
  const picked = selected.filter((id) => visible.some((w) => w.id === id));
  const pinned = (name: ColumnKey) =>
    name === 'title' ? `work-title${config.titlePinned ? ' work-table-pinned' : ''}` : undefined;
  const statusLabel = (row: TableRow) =>
    row.statusName + (statuses.find((s) => s.id === row.statusId)?.enabled ? '' : '（已停用）');

  function value(row: TableRow, column: ColumnKey): ReactNode {
    const short = `${project.code}-${row.number}`;
    const choice = (
      label: string,
      key: 'statusId' | 'assigneeId' | 'type' | 'priority',
      currentValue: string,
      values: [string, string][],
      empty = false,
      extra?: { className?: string; statusCategory?: TableRow['statusCategory'] },
    ) => (
      <select
        className={extra?.className ?? 'work-cell-select'}
        data-status-category={extra?.statusCategory}
        aria-label={label}
        defaultValue={currentValue}
        disabled={pending}
        onChange={(event) => {
          const element = event.currentTarget;
          run(
            {
              kind: 'edit',
              id: row.id,
              version: row.version,
              patch: { [key]: element.value || (empty ? null : '') },
            },
            row,
            {
              reset: () => {
                element.value = currentValue;
              },
            },
          );
        }}
      >
        {values.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    );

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
                run(
                  { kind: 'edit', id: row.id, version: row.version, patch: { title } },
                  row,
                  { onSuccess: () => setEditingId((cur) => (cur === row.id ? null : cur)) },
                );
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
              <button
                type="button"
                className="ws-btn ws-btn-xs"
                disabled={pending}
                onClick={() => setEditingId(null)}
              >
                取消
              </button>
            </form>
          );
        }
        return (
          <div className="work-title-view">
            <Link href={detail(row.id)} className="work-title-link">
              {row.title}
            </Link>
            {!archived && (
              <button
                type="button"
                className="work-title-edit-btn"
                aria-label={`编辑标题 ${short}`}
                title={`编辑标题 ${short}`}
                disabled={pending}
                onClick={() => setEditingId(row.id)}
              >
                ✎
              </button>
            )}
          </div>
        );
      case 'number':
        return <span className="work-cell-number">{short}</span>;
      case 'status':
        return archived ? (
          <span className="work-status-badge" data-status-category={row.statusCategory}>
            {statusLabel(row)}
          </span>
        ) : (
          choice(
            '状态',
            'statusId',
            row.statusId,
            statuses.filter((s) => s.enabled).map((s) => [s.id, s.name]),
            false,
            { className: 'work-cell-select work-status-select', statusCategory: row.statusCategory },
          )
        );
      case 'assignee':
        return archived
          ? (row.assigneeName ?? '未分配') + (row.assigneeActive === false ? '（已退出）' : '')
          : choice(
              '负责人',
              'assigneeId',
              row.assigneeId ?? '',
              [
                ['', '未分配'],
                ...members
                  .filter((m) => m.active || m.id === row.assigneeId)
                  .map((m) => [m.id, m.displayName + (m.active ? '' : '（已退出）')] as [string, string]),
              ],
              true,
            );
      case 'type':
        return archived ? typeLabels[row.type] : choice('类型', 'type', row.type, Object.entries(typeLabels));
      case 'priority':
        return archived
          ? priorityLabels[row.priority]
          : choice('优先级', 'priority', row.priority, Object.entries(priorityLabels));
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
    }
  }

  function rows(items: TableRow[]) {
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
                  {columnLabels[c]}
                </th>
              ))}
              <th scope="col" className="work-col-action">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((w) => (
              <tr key={`${w.id}:${w.version}`}>
                {!archived && (
                  <td className="work-col-check">
                    <input
                      type="checkbox"
                      aria-label={`选中 ${project.code}-${w.number}`}
                      checked={selected.includes(w.id)}
                      onChange={(e) =>
                        select((list) => (e.target.checked ? [...list, w.id] : list.filter((id) => id !== w.id)))
                      }
                    />
                  </td>
                )}
                {columns.map((c) => (
                  <td key={c} className={pinned(c)}>
                    {value(w, c)}
                  </td>
                ))}
                <td className="work-col-action">
                  {archived && !statuses.some((s) => s.id === w.statusId && s.enabled) ? (
                    <Link href={detail(w.id)} className="work-row-link">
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
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function groups(all: RowGroup<TableRow>[], level: number): ReactNode {
    return all.map((g) => (
      <details open key={g.key} className="work-group" data-group-level={level}>
        <summary>
          {g.label}（{g.count}）
        </summary>
        {g.children.length ? groups(g.children, level + 1) : rows(g.rows)}
      </details>
    ));
  }

  return (
    <section aria-label="工作项表格" className="work-table-section">
      {!archived && options.length > 0 && picked.length > 0 && (
        <div role="region" aria-label="批量操作" className="ws-bulk-bar">
          <span className="ws-bulk-count">已选 {picked.length} 项</span>
          <label className="ws-bulk-target">
            <span>迁移到</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={pending}>
              <option value="">选择范围</option>
              {options.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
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
          <button
            type="button"
            className="ws-btn ws-btn-sm"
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

      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'ws-alert' : 'ws-notice'}>
          {notice.text}{' '}
          {notice.id && (
            <Link href={detail(notice.id)} className="work-notice-link">
              查看详情
            </Link>
          )}
        </p>
      )}

      {result.kind === 'group_limit' ? (
        <p role="alert" className="ws-alert">
          超过 1,000 项，请收窄筛选或{' '}
          <Link href={link(href, { config: JSON.stringify({ ...config, groupBy: [] }), cursor: null })}>
            切回平铺
          </Link>
          。
        </p>
      ) : visible.length === 0 ? (
        <p className="work-table-empty">没有匹配的工作项。</p>
      ) : result.kind === 'grouped' ? (
        groups(result.groups, 1)
      ) : (
        rows(result.items)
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

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap((g) => (g.children.length ? flatten(g.children) : g.rows));
}

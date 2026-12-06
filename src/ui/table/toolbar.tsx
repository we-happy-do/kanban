'use client';

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  Layers,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useQueryStates } from 'nuqs';
import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/app/projects/[projectId]/actions';
import type { Id } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { SavedView } from '@/server/views/preferences';
import type {
  BuiltinColumnKey,
  BuiltinGroupKey,
  ColumnKey,
  Filters,
  GroupKey,
  SortKey,
  ViewConfig,
} from '@/server/views/queries';
import type { QuickFilterKey } from '@/server/views/quick-filters';
import type { CustomFieldDef, Status } from '@/server/work-items/types';
import type { ProjectWorkflowConfig } from '../workspace/workflow-helpers';
import { CreateItemDialog } from '@/ui/workspace/create-item-dialog';
import { customFieldColumnKey, parseCustomFieldKey } from '@/ui/workspace/custom-field-view';
import { countActiveFilters } from '@/ui/workspace/model';
import { WorkspacePopover } from '@/ui/workspace/popover';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { SortableList, SortableRow } from '@/ui/workspace/sortable-list';
import { columnLabels, priorityLabels, typeLabels } from './config';
import { SavedViews } from './saved-views';

export type TableToolbarProps = {
  project: ProjectRef;
  path: string;
  scopeValue: string;
  config: ViewConfig;
  search: string;
  quickFilters?: QuickFilterKey[];
  href: string;
  exportHref: string;
  archived: boolean;
  canCreate: boolean;
  views: SavedView[];
  selectedView?: SavedView;
  admin: boolean;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  createView: (form: FormData) => Promise<void>;
  updateView: (form: FormData) => Promise<void>;
  removeView: (form: FormData) => Promise<void>;
  createItem: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
};

type FilterDraft = {
  statusIds: string[];
  assignees: string[];
  types: NonNullable<Filters['types']>;
  priorities: NonNullable<Filters['priorities']>;
  customFields: Record<Id, Id[]>;
};

type ColumnsDraft = {
  columns: ColumnKey[];
  titlePinned: boolean;
};

const builtinColumns = Object.keys(columnLabels) as BuiltinColumnKey[];
const builtinGroupOptions: readonly BuiltinGroupKey[] = ['status', 'assignee', 'type', 'priority'];

function cloneFilters(filters: Filters): FilterDraft {
  const customFields: Record<Id, Id[]> = {};
  if (filters.customFields) {
    for (const [fieldId, optionIds] of Object.entries(filters.customFields)) {
      if (optionIds.length > 0) customFields[fieldId] = [...optionIds];
    }
  }
  return {
    statusIds: [...(filters.statusIds ?? [])],
    assignees: [...(filters.assignees ?? [])],
    types: [...(filters.types ?? [])],
    priorities: [...(filters.priorities ?? [])],
    customFields,
  };
}

function packFilters(draft: FilterDraft): Filters {
  const next: Filters = {};
  if (draft.statusIds.length > 0) next.statusIds = draft.statusIds;
  if (draft.assignees.length > 0) next.assignees = draft.assignees;
  if (draft.types.length > 0) next.types = draft.types;
  if (draft.priorities.length > 0) next.priorities = draft.priorities;
  const customFields: Record<Id, Id[]> = {};
  for (const [fieldId, optionIds] of Object.entries(draft.customFields)) {
    if (optionIds.length > 0) customFields[fieldId] = optionIds;
  }
  if (Object.keys(customFields).length > 0) next.customFields = customFields;
  return next;
}

function toggleValue<T extends string>(list: T[], value: T, checked: boolean): T[] {
  if (checked) return list.includes(value) ? list : [...list, value];
  return list.filter((item) => item !== value);
}

function swap<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

function withQuery(href: string, changes: Record<string, string | null>): string {
  const [pathname, query = ''] = href.split('?');
  const next = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  const qs = next.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

const smallBtnClass = 'ws-btn h-[26px] px-2 text-xs';
const smallPrimaryBtnClass = 'ws-btn ws-btn-primary h-[26px] px-2 text-xs';
const fieldsetClass = 'm-0 rounded-sm border border-border px-2 py-1.5';
const legendClass = 'px-1 text-xs font-semibold text-[var(--ws-text-secondary)]';
const checkLabelClass = 'inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-foreground';
const selectClass = 'h-[30px] rounded-sm border border-input bg-card px-2 text-[13px] text-foreground';

export function TableToolbar({
  project,
  path,
  scopeValue,
  config,
  search,
  quickFilters = [],
  href,
  exportHref,
  archived,
  canCreate,
  views,
  selectedView,
  admin,
  statuses,
  workflow,
  members,
  customFields = [],
  createView,
  updateView,
  removeView,
  createItem,
}: TableToolbarProps) {
  const [isQueryPending, startQueryTransition] = useTransition();
  const [workspaceQuery, setWorkspaceQuery] = useQueryStates(workspaceQueryParsers, {
    ...SERVER_QUERY_OPTIONS,
    startTransition: startQueryTransition,
  });
  const enabledCustomFields = customFields.filter((field) => field.enabled);
  const customFieldById = new Map(customFields.map((field) => [field.id, field]));
  const filterableCustomFields = enabledCustomFields.filter(
    (field) => field.fieldType === 'single_select' || field.fieldType === 'multi_select',
  );
  const groupOptions: GroupKey[] = [
    ...builtinGroupOptions,
    ...enabledCustomFields
      .filter((field) => field.fieldType === 'single_select')
      .map((field) => customFieldColumnKey(field.id)),
  ];
  const allColumns: ColumnKey[] = [
    ...builtinColumns,
    ...enabledCustomFields.map((field) => customFieldColumnKey(field.id)),
  ];
  const getColumnLabel = (key: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(key);
    if (fieldId) return customFieldById.get(fieldId)?.name ?? key;
    return columnLabels[key as BuiltinColumnKey];
  };
  const [prevConfig, setPrevConfig] = useState(config);
  const [prevSearch, setPrevSearch] = useState(search);
  const [searchInput, setSearchInput] = useState(search);
  const [filterDraft, setFilterDraft] = useState<FilterDraft>(() => cloneFilters(config.filters));
  const [groupDraft, setGroupDraft] = useState<GroupKey[]>(() => [...config.groupBy]);
  const [sortDraft, setSortDraft] = useState<SortKey[]>(() => config.sort.map((s) => ({ ...s })));
  const [columnsDraft, setColumnsDraft] = useState<ColumnsDraft>(() => ({
    columns: [...config.columns],
    titlePinned: config.titlePinned,
  }));

  if (prevConfig !== config) {
    setPrevConfig(config);
    setFilterDraft(cloneFilters(config.filters));
    setGroupDraft([...config.groupBy]);
    setSortDraft(config.sort.map((s) => ({ ...s })));
    setColumnsDraft({
      columns: [...config.columns],
      titlePinned: config.titlePinned,
    });
  }

  if (prevSearch !== search) {
    setPrevSearch(search);
    setSearchInput(search);
  }

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composingRef = useRef(false);

  const cancelPendingSearch = useCallback(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingSearch, [cancelPendingSearch]);

  const scheduleSearchSync = useCallback(
    (rawValue: string) => {
      cancelPendingSearch();
      const trimmed = rawValue.trim();
      if (trimmed === search.trim()) return;
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        void setWorkspaceQuery({ q: trimmed || null, cursor: null }, { shallow: false, history: 'replace' });
      }, 250);
    },
    [cancelPendingSearch, search, setWorkspaceQuery],
  );

  function applyConfig(nextConfig: ViewConfig) {
    void setWorkspaceQuery({ config: nextConfig, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    cancelPendingSearch();
    const trimmed = searchInput.trim();
    void setWorkspaceQuery({ q: trimmed || null, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  function clearSearch() {
    cancelPendingSearch();
    setSearchInput('');
    if (search.trim() || workspaceQuery.q.trim()) {
      void setWorkspaceQuery({ q: null, cursor: null }, SERVER_QUERY_OPTIONS);
    }
  }

  const activeFilterCount = countActiveFilters(config.filters);
  const activeHref = withQuery(href, { archived: null, cursor: null });
  const archivedHref = withQuery(href, { archived: '1', cursor: null });

  const assigneeOptions: [string, string][] = [
    ['unassigned', '未分配'],
    ...members.map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : '（已退出）')]),
  ];

  return (
    <>
      <div
        className="ws-toolbar mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2"
        role="toolbar"
        aria-label="表格工具栏"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <WorkspacePopover
            key={`${href}:${selectedView ? `${selectedView.id}:${selectedView.name}` : 'default-view'}`}
            label="视图"
            icon={<Columns3 size={14} strokeWidth={1.75} aria-hidden="true" />}
            disabled={isQueryPending}
          >
            {(close) => (
              <SavedViews
                path={path}
                scope={scopeValue}
                q={search}
                views={views}
                selected={selectedView}
                admin={admin}
                create={createView}
                update={updateView}
                remove={removeView}
                onDone={close}
              />
            )}
          </WorkspacePopover>

          <form onSubmit={submitSearch} className="inline-flex items-center gap-1">
            <span className="relative inline-flex max-w-full items-center">
              <Search
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
                className="pointer-events-none absolute left-[9px] text-muted-foreground"
              />
              <input
                aria-label="搜索标题或编号"
                name="q"
                type="search"
                placeholder="搜索标题或编号"
                value={searchInput}
                maxLength={240}
                onChange={(event) => {
                  const next = event.target.value;
                  setSearchInput(next);
                  const isComposing =
                    composingRef.current ||
                    ('isComposing' in event.nativeEvent && Boolean((event.nativeEvent as InputEvent).isComposing));
                  if (!isComposing) {
                    scheduleSearchSync(next);
                  }
                }}
                onCompositionStart={() => {
                  composingRef.current = true;
                  cancelPendingSearch();
                }}
                onCompositionEnd={(event) => {
                  composingRef.current = false;
                  scheduleSearchSync(event.currentTarget.value);
                }}
                className="h-8 w-52 max-w-full rounded-sm border border-border bg-secondary pr-7 pl-7 text-[13px] text-foreground placeholder:text-muted-foreground"
              />
              {searchInput.length > 0 && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={clearSearch}
                  className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </span>
            <button type="submit" className="ws-btn">
              搜索
            </button>
          </form>

          <QuickFilterBar active={quickFilters} href={href} includeOpen={true} />

          <WorkspacePopover
            label="筛选"
            icon={<SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />}
            badge={activeFilterCount}
            onDismiss={() => setFilterDraft(cloneFilters(config.filters))}
          >
            {(close) => (
              <div className="flex min-w-[17rem] flex-col gap-2.5">
                <div className="flex max-h-[22rem] flex-col gap-2.5 overflow-y-auto pr-0.5">
                  <fieldset className={fieldsetClass}>
                    <legend className={legendClass}>状态</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {statuses.map((status) => (
                        <label key={status.id} className={checkLabelClass}>
                          <input
                            type="checkbox"
                            checked={filterDraft.statusIds.includes(status.id)}
                            onChange={(event) =>
                              setFilterDraft((draft) => ({
                                ...draft,
                                statusIds: toggleValue(draft.statusIds, status.id, event.target.checked),
                              }))
                            }
                          />
                          {status.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className={fieldsetClass}>
                    <legend className={legendClass}>负责人</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {assigneeOptions.map(([value, label]) => (
                        <label key={value} className={checkLabelClass}>
                          <input
                            type="checkbox"
                            checked={filterDraft.assignees.includes(value)}
                            onChange={(event) =>
                              setFilterDraft((draft) => ({
                                ...draft,
                                assignees: toggleValue(draft.assignees, value, event.target.checked),
                              }))
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className={fieldsetClass}>
                    <legend className={legendClass}>类型</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {(Object.entries(typeLabels) as [NonNullable<Filters['types']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} className={checkLabelClass}>
                            <input
                              type="checkbox"
                              checked={filterDraft.types.includes(value)}
                              onChange={(event) =>
                                setFilterDraft((draft) => ({
                                  ...draft,
                                  types: toggleValue(draft.types, value, event.target.checked),
                                }))
                              }
                            />
                            {label}
                          </label>
                        ),
                      )}
                    </div>
                  </fieldset>

                  <fieldset className={fieldsetClass}>
                    <legend className={legendClass}>优先级</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {(Object.entries(priorityLabels) as [NonNullable<Filters['priorities']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} className={checkLabelClass}>
                            <input
                              type="checkbox"
                              checked={filterDraft.priorities.includes(value)}
                              onChange={(event) =>
                                setFilterDraft((draft) => ({
                                  ...draft,
                                  priorities: toggleValue(draft.priorities, value, event.target.checked),
                                }))
                              }
                            />
                            {label}
                          </label>
                        ),
                      )}
                    </div>
                  </fieldset>

                  {filterableCustomFields.map((field) => {
                    const selectedIds = filterDraft.customFields[field.id] ?? [];
                    const visibleOptions = field.options.filter((opt) => opt.enabled || selectedIds.includes(opt.id));
                    if (visibleOptions.length === 0) return null;
                    return (
                      <fieldset key={field.id} className={fieldsetClass}>
                        <legend className={legendClass}>{field.name}</legend>
                        <div className="mt-1 flex flex-col gap-1">
                          {visibleOptions.map((opt) => (
                            <label key={opt.id} className={checkLabelClass}>
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(opt.id)}
                                onChange={(event) =>
                                  setFilterDraft((draft) => {
                                    const current = draft.customFields[field.id] ?? [];
                                    const updated = toggleValue(current, opt.id, event.target.checked);
                                    const nextCustom = { ...draft.customFields };
                                    if (updated.length > 0) nextCustom[field.id] = updated;
                                    else delete nextCustom[field.id];
                                    return { ...draft, customFields: nextCustom };
                                  })
                                }
                              />
                              {opt.label}
                              {!opt.enabled ? '（已停用）' : ''}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>

                <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
                  <button
                    type="button"
                    className={smallBtnClass}
                    onClick={() =>
                      setFilterDraft({ statusIds: [], assignees: [], types: [], priorities: [], customFields: {} })
                    }
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    className={smallBtnClass}
                    onClick={() => {
                      setFilterDraft(cloneFilters(config.filters));
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className={smallPrimaryBtnClass}
                    onClick={() => {
                      applyConfig({ ...config, filters: packFilters(filterDraft) });
                      close();
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          <WorkspacePopover
            label="分组"
            icon={<Layers size={14} strokeWidth={1.75} aria-hidden="true" />}
            badge={config.groupBy.length}
            onDismiss={() => setGroupDraft([...config.groupBy])}
          >
            {(close) => (
              <div className="flex min-w-[17rem] flex-col gap-2.5">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="flex items-center justify-between gap-1.5 text-[13px]">
                    <label className="inline-flex items-center gap-1.5">
                      <span>第 {index + 1} 级分组</span>
                      <select
                        className={selectClass}
                        value={groupDraft[index] ?? ''}
                        disabled={index > groupDraft.length}
                        onChange={(event) => {
                          const selected = event.target.value as GroupKey | '';
                          setGroupDraft((prev) => {
                            const next = [...prev];
                            if (selected) next[index] = selected;
                            else next.splice(index, 1);
                            return next;
                          });
                        }}
                      >
                        <option value="">不分组</option>
                        {groupOptions.map((key) => (
                          <option
                            key={key}
                            value={key}
                            disabled={groupDraft.includes(key) && groupDraft[index] !== key}
                          >
                            {getColumnLabel(key)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span className="inline-flex gap-1">
                      <button
                        type="button"
                        className={smallBtnClass}
                        aria-label={`向上移动分组 ${index + 1}`}
                        disabled={index === 0 || index >= groupDraft.length}
                        onClick={() => setGroupDraft((prev) => swap(prev, index, index - 1))}
                      >
                        <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={smallBtnClass}
                        aria-label={`向下移动分组 ${index + 1}`}
                        disabled={index >= groupDraft.length - 1}
                        onClick={() => setGroupDraft((prev) => swap(prev, index, index + 1))}
                      >
                        <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
                  <button
                    type="button"
                    className={smallBtnClass}
                    onClick={() => {
                      setGroupDraft([...config.groupBy]);
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className={smallPrimaryBtnClass}
                    onClick={() => {
                      applyConfig({ ...config, groupBy: groupDraft });
                      close();
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          <WorkspacePopover
            label="排序"
            icon={<ArrowUpDown size={14} strokeWidth={1.75} aria-hidden="true" />}
            badge={config.sort.length}
            onDismiss={() => setSortDraft(config.sort.map((s) => ({ ...s })))}
          >
            {(close) => (
              <div className="flex min-w-[17rem] flex-col gap-2.5">
                {sortDraft.length > 0 && (
                  <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-[18px]">
                    {sortDraft.map((rule, index) => (
                      <li key={rule.key} className="text-[13px]">
                        <div className="flex items-center justify-between gap-1.5 text-[13px]">
                          <span>{columnLabels[rule.key]}</span>
                          <span className="inline-flex gap-1">
                            <button
                              type="button"
                              className={smallBtnClass}
                              onClick={() =>
                                setSortDraft((prev) =>
                                  prev.map((s) =>
                                    s.key === rule.key
                                      ? { ...s, direction: s.direction === 'asc' ? 'desc' : 'asc' }
                                      : s,
                                  ),
                                )
                              }
                            >
                              {rule.direction === 'asc' ? '升序' : '降序'}
                            </button>
                            <button
                              type="button"
                              className={smallBtnClass}
                              disabled={index === 0}
                              onClick={() => setSortDraft((prev) => swap(prev, index, index - 1))}
                            >
                              优先
                            </button>
                            <button
                              type="button"
                              className={smallBtnClass}
                              onClick={() => setSortDraft((prev) => prev.filter((s) => s.key !== rule.key))}
                            >
                              移除
                            </button>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                <label className="flex items-center justify-between gap-2 text-[13px]">
                  <span>添加排序字段</span>
                  <select
                    className={selectClass}
                    value=""
                    onChange={(event) => {
                      const key = event.target.value as BuiltinColumnKey;
                      if (key) setSortDraft((prev) => [...prev, { key, direction: 'asc' }]);
                    }}
                  >
                    <option value="">请选择</option>
                    {builtinColumns
                      .filter((key) => !sortDraft.some((s) => s.key === key))
                      .map((key) => (
                        <option key={key} value={key}>
                          {columnLabels[key]}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
                  <button
                    type="button"
                    className={smallBtnClass}
                    onClick={() => {
                      setSortDraft(config.sort.map((s) => ({ ...s })));
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className={smallPrimaryBtnClass}
                    onClick={() => {
                      applyConfig({ ...config, sort: sortDraft });
                      close();
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          <WorkspacePopover
            label="更多"
            icon={<MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />}
            align="right"
            onDismiss={() => setColumnsDraft({ columns: [...config.columns], titlePinned: config.titlePinned })}
          >
            {(close) => (
              <div className="flex min-w-[17rem] flex-col gap-2.5">
                <fieldset className={fieldsetClass}>
                  <legend className={legendClass}>列设置</legend>
                  <div className="mt-1 flex flex-col gap-2">
                    <label className={checkLabelClass}>
                      <input
                        type="checkbox"
                        checked={columnsDraft.titlePinned}
                        onChange={(event) =>
                          setColumnsDraft((prev) => ({ ...prev, titlePinned: event.target.checked }))
                        }
                      />
                      冻结标题列
                    </label>
                    <SortableList
                      as="ul"
                      className="m-0 flex list-none flex-col gap-1 p-0"
                      items={columnsDraft.columns}
                      getId={(key) => key}
                      onReorder={(orderedIds) =>
                        setColumnsDraft((prev) => ({
                          ...prev,
                          columns: orderedIds as ColumnKey[],
                        }))
                      }
                    >
                      {(orderedColumns) =>
                        orderedColumns.map((key) => (
                          <SortableRow
                            key={key}
                            id={key}
                            handleLabel={`拖动排序 ${getColumnLabel(key)}列`}
                            className="flex items-center justify-between gap-1.5 rounded-sm py-0.5 text-[13px]"
                          >
                            <span className="flex-1 truncate">{getColumnLabel(key)}</span>
                            {key !== 'title' && (
                              <button
                                type="button"
                                className={smallBtnClass}
                                onClick={() =>
                                  setColumnsDraft((prev) => ({
                                    ...prev,
                                    columns: prev.columns.filter((c) => c !== key),
                                  }))
                                }
                              >
                                隐藏
                              </button>
                            )}
                          </SortableRow>
                        ))
                      }
                    </SortableList>
                    {allColumns.some((k) => !columnsDraft.columns.includes(k)) && (
                      <div className="flex flex-wrap gap-1">
                        {allColumns
                          .filter((k) => !columnsDraft.columns.includes(k))
                          .map((k) => (
                            <button
                              key={k}
                              type="button"
                              className={smallBtnClass}
                              onClick={() => setColumnsDraft((prev) => ({ ...prev, columns: [...prev.columns, k] }))}
                            >
                              显示{getColumnLabel(k)}
                            </button>
                          ))}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        className={smallPrimaryBtnClass}
                        onClick={() => {
                          applyConfig({
                            ...config,
                            columns: columnsDraft.columns,
                            titlePinned: columnsDraft.titlePinned,
                          });
                          close();
                        }}
                      >
                        应用
                      </button>
                    </div>
                  </div>
                </fieldset>

                <div className="flex flex-col gap-1 border-t border-border pt-2">
                  <a
                    href={exportHref}
                    onClick={() => {
                      setColumnsDraft({ columns: [...config.columns], titlePinned: config.titlePinned });
                      close();
                    }}
                    className="flex items-center gap-1.5 rounded-sm px-2 py-1.5 text-[13px] text-foreground no-underline transition-colors hover:bg-muted"
                  >
                    <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                    导出 CSV
                  </a>
                  {!archived && (
                    <Link
                      href={archivedHref}
                      onClick={() => {
                        setColumnsDraft({ columns: [...config.columns], titlePinned: config.titlePinned });
                        close();
                      }}
                      className="flex items-center gap-1.5 rounded-sm px-2 py-1.5 text-[13px] text-foreground no-underline transition-colors hover:bg-muted"
                    >
                      已归档
                    </Link>
                  )}
                </div>
              </div>
            )}
          </WorkspacePopover>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canCreate && (
            <CreateItemDialog
              project={project}
              statuses={statuses}
              workflow={workflow}
              members={members}
              createAction={createItem}
            />
          )}
        </div>
      </div>

      {archived && (
        <div
          role="region"
          aria-label="归档模式"
          className="ws-archive-banner mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--ws-warn-fg)]"
        >
          <span>当前正在查看已归档工作项（只读列表，可恢复工作项）。</span>
          <Link href={activeHref} className="ws-btn">
            返回当前工作项
          </Link>
        </div>
      )}
    </>
  );
}

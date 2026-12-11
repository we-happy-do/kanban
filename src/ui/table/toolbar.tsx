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
import { useState, useTransition } from 'react';
import { cn } from '@/lib/utils';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { SavedView } from '@/server/views/preferences';
import {
  customFieldColumnKey,
  parseCustomFieldKey,
  serializeViewConfigKey,
  type BuiltinColumnKey,
  type BuiltinGroupKey,
  type ColumnKey,
  type Filters,
  type GroupKey,
  type SortKey,
  type ViewConfig,
} from '@/shared/view-config';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { QuickFilterKey } from '@/shared/quick-filters';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { ActiveFilterBar, CustomFieldFilterFieldsets } from '@/ui/workspace/active-filter-bar';
import { CreateItemDialog, type SelectedParentRef } from '@/ui/workspace/create-item-dialog';
import { syncHrefSearchQuery, useWorkspaceSearchSync } from '@/ui/workspace/use-workspace-search-sync';
import { countActiveFilters } from '@/shared/workspace-model';
import { WorkspacePopover } from '@/ui/workspace/popover';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { SortableList, SortableRow } from '@/ui/workspace/sortable-list';
import { columnLabels, priorityLabels, typeLabels } from './config';
import { DensitySwitcher } from './density-switcher';
import { SavedViews } from './saved-views';
import type { TableDensity } from './table-density';
import { cloneFilters, packFilters, toggleCustomFieldDraft, toggleValue, type FilterDraft } from './toolbar-filters';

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
  readOnly?: boolean;
  canCreate: boolean;
  views: SavedView[];
  selectedView?: SavedView;
  admin: boolean;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  itemTemplates?: ProjectItemTemplatesMap;
  createView: (form: FormData) => Promise<void>;
  updateView: (form: FormData) => Promise<void>;
  removeView: (form: FormData) => Promise<void>;
  createItem: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  density?: TableDensity;
  onDensityChange?: (next: TableDensity) => void;
  selectedParent?: SelectedParentRef | null;
  /** Whether contextual bulk actions replace the regular toolbar in place. */
  bulkSelectionActive?: boolean;
  /** Callback ref for the inline bulk-action slot rendered in place of toolbar controls. */
  bulkSlotRef?: (element: HTMLDivElement | null) => void;
};

type ColumnsDraft = {
  columns: ColumnKey[];
  titlePinned: boolean;
};

const builtinColumns = Object.keys(columnLabels) as BuiltinColumnKey[];
const builtinGroupOptions: readonly BuiltinGroupKey[] = ['status', 'assignee', 'type', 'priority'];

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

const smallBtnClass = 'ws-btn h-6.5 px-2 text-xs';
const smallPrimaryBtnClass = 'ws-btn ws-btn-primary h-6.5 px-2 text-xs';
const fieldsetClass = 'm-0 rounded-sm border border-border px-2 py-1.5';
const legendClass = 'px-1 text-xs font-semibold text-[var(--ws-text-secondary)]';
const checkLabelClass = 'inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-foreground';
const selectClass = 'h-7.5 rounded-sm border border-input bg-card px-2 text-[13px] text-foreground';
const bulkOverlayClass =
  'absolute inset-0 flex min-w-0 flex-wrap content-center items-center justify-between gap-2 px-3 py-2 xl:flex-nowrap xl:gap-2.5 min-[1760px]:px-3.5';
const filterBodyClass =
  'flex max-h-[calc(min(var(--available-height,100vh),100vh-1.5rem)-5.5rem)] flex-col gap-2.5 overflow-y-auto pr-0.5 pb-1';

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
  readOnly = false,
  canCreate,
  views,
  selectedView,
  admin,
  statuses,
  workflow,
  members,
  customFields = [],
  itemTemplates,
  createView,
  updateView,
  removeView,
  createItem,
  density,
  onDensityChange,
  selectedParent = null,
  bulkSelectionActive = false,
  bulkSlotRef,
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
  const cloneColumns = (c: ViewConfig): ColumnsDraft => ({ columns: [...c.columns], titlePinned: c.titlePinned });
  const configKey = serializeViewConfigKey(config);
  const [prevConfigKey, setPrevConfigKey] = useState(configKey);
  const [filterDraft, setFilterDraft] = useState<FilterDraft>(() => cloneFilters(config.filters));
  const [groupDraft, setGroupDraft] = useState<GroupKey[]>(() => [...config.groupBy]);
  const [sortDraft, setSortDraft] = useState<SortKey[]>(() => config.sort.map((s) => ({ ...s })));
  const [columnsDraft, setColumnsDraft] = useState<ColumnsDraft>(() => cloneColumns(config));

  if (prevConfigKey !== configKey) {
    setPrevConfigKey(configKey);
    setFilterDraft(cloneFilters(config.filters));
    setGroupDraft([...config.groupBy]);
    setSortDraft(config.sort.map((s) => ({ ...s })));
    setColumnsDraft(cloneColumns(config));
  }

  const { searchInput, handleSearchChange, handleCompositionStart, handleCompositionEnd, submitSearch, clearSearch } =
    useWorkspaceSearchSync({
      search,
      clientQuery: workspaceQuery.q,
      setWorkspaceQuery,
    });

  function applyConfig(nextConfig: ViewConfig) {
    void setWorkspaceQuery({ config: nextConfig, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  const activeFilterCount = countActiveFilters(config.filters);
  const effectiveHref = syncHrefSearchQuery(href, workspaceQuery.q);
  const activeHref = withQuery(effectiveHref, { archived: null, cursor: null });
  const archivedHref = withQuery(effectiveHref, { archived: '1', cursor: null });

  const assigneeOptions: [string, string][] = [
    ['unassigned', '未分配'],
    ...members
      .filter((m) => m.assignable)
      .map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : '（已退出）')]),
  ];
  const createItemDialog = canCreate ? (
    <CreateItemDialog
      project={project}
      statuses={statuses}
      workflow={workflow}
      members={members}
      customFields={customFields}
      itemTemplates={itemTemplates}
      defaultParent={selectedParent}
      createAction={createItem}
    />
  ) : null;

  return (
    <>
      <div
        className={cn(
          'ws-toolbar relative mb-1 flex min-h-15 flex-wrap items-center justify-between gap-2 rounded-[var(--ws-radius-md)] border px-3 py-2.5 shadow-xs transition-colors min-[1760px]:gap-2.5 min-[1760px]:px-3.5',
          bulkSelectionActive
            ? 'border-[var(--ws-status-started-border)] bg-[var(--ws-primary-soft)]'
            : 'border-border bg-card',
        )}
        role="toolbar"
        aria-label="表格工具栏"
      >
        <div
          aria-hidden={bulkSelectionActive || undefined}
          inert={bulkSelectionActive || undefined}
          className={cn(
            'flex w-full min-w-0 flex-wrap items-center justify-between gap-1.5 min-[1760px]:gap-2.5',
            bulkSelectionActive && 'pointer-events-none invisible select-none',
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 min-[1760px]:gap-2">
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
                  readOnly={readOnly}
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
                  className="pointer-events-none absolute left-2.5 text-muted-foreground"
                />
                <input
                  aria-label="搜索标题或编号"
                  name="q"
                  type="search"
                  placeholder="搜索标题或编号"
                  value={searchInput}
                  maxLength={240}
                  onChange={handleSearchChange}
                  onCompositionStart={handleCompositionStart}
                  onCompositionEnd={handleCompositionEnd}
                  className={`h-9.5 w-38 max-w-full rounded-[var(--ws-radius-sm)] border border-border bg-secondary pl-8 text-sm text-foreground placeholder:text-muted-foreground min-[1440px]:w-48 min-[1760px]:w-60 ${searchInput.length > 0 ? 'pr-7' : 'pr-2.5'}`}
                />
                {searchInput.length > 0 && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={clearSearch}
                    className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X size={13} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </span>
              <button type="submit" className="ws-btn h-9.5 px-2.5 text-sm min-[1760px]:px-3.5">
                搜索
              </button>
            </form>

            <QuickFilterBar active={quickFilters} href={effectiveHref} includeOpen={true} />

            <WorkspacePopover
              label="筛选"
              icon={<SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />}
              badge={activeFilterCount}
              onDismiss={() => setFilterDraft(cloneFilters(config.filters))}
            >
              {(close) => (
                <div className="flex min-w-[17rem] flex-col gap-2.5">
                  <div className={filterBodyClass} tabIndex={0}>
                    <CustomFieldFilterFieldsets
                      fields={filterableCustomFields}
                      selectedByField={filterDraft.customFields}
                      onToggle={(fieldId, value, checked) =>
                        setFilterDraft((draft) => ({
                          ...draft,
                          customFields: toggleCustomFieldDraft(draft.customFields, fieldId, value, checked),
                        }))
                      }
                      classNames={{
                        fieldset: fieldsetClass,
                        legend: legendClass,
                        label: `${checkLabelClass} min-w-0 max-w-full`,
                      }}
                    />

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
                    <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-4.5">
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

          <div className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-1.5 min-[1760px]:gap-2">
            {density && onDensityChange && <DensitySwitcher value={density} onChange={onDensityChange} />}
            {createItemDialog}
          </div>
        </div>

        <div className={bulkSelectionActive ? bulkOverlayClass : 'hidden'}>
          {bulkSlotRef && <div ref={bulkSlotRef} className="flex min-w-0 flex-1 items-center" />}
          {bulkSelectionActive && Boolean(selectedParent) && createItemDialog && (
            <div className="flex shrink-0 items-center">{createItemDialog}</div>
          )}
        </div>
      </div>

      <ActiveFilterBar
        filters={config.filters}
        statuses={statuses}
        members={members}
        customFields={customFields}
        onUpdateFilters={(nextFilters) => applyConfig({ ...config, filters: nextFilters })}
      />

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

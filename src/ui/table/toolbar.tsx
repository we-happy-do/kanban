'use client';

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  Layers,
  MoreHorizontal,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type CSSProperties, type FormEvent } from 'react';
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
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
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

const toolbarStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: '8px',
  padding: '8px 12px',
  marginBottom: '12px',
  border: '1px solid var(--ws-border)',
  borderRadius: 'var(--ws-radius-md)',
  background: 'var(--ws-surface)',
};

const leftGroupStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '6px',
  minWidth: 0,
};

const rightGroupStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  flexShrink: 0,
};

const searchFormStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
};

const searchInputWrapStyle: CSSProperties = {
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  maxWidth: '100%',
};

const searchIconStyle: CSSProperties = {
  position: 'absolute',
  left: '9px',
  color: 'var(--ws-text-muted)',
  pointerEvents: 'none',
};

const searchInputStyle: CSSProperties = {
  height: '32px',
  width: '13rem',
  maxWidth: '100%',
  padding: '0 10px 0 28px',
  border: '1px solid var(--ws-border)',
  borderRadius: 'var(--ws-radius-sm)',
  background: 'var(--ws-surface-subtle)',
  color: 'var(--ws-text)',
  fontSize: '13px',
};

const panelBodyStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  minWidth: '17rem',
};

const filterScrollStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  maxHeight: '22rem',
  overflowY: 'auto',
  paddingRight: '2px',
};

const fieldsetStyle: CSSProperties = {
  margin: 0,
  padding: '6px 8px',
  border: '1px solid var(--ws-border)',
  borderRadius: 'var(--ws-radius-sm)',
};

const legendStyle: CSSProperties = {
  padding: '0 4px',
  fontSize: '12px',
  fontWeight: 600,
  color: 'var(--ws-text-secondary)',
};

const checkListStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  marginTop: '4px',
};

const checkLabelStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  fontSize: '13px',
  color: 'var(--ws-text)',
  cursor: 'pointer',
};

const panelFooterStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: '6px',
  paddingTop: '8px',
  borderTop: '1px solid var(--ws-border)',
};

const smallBtnStyle: CSSProperties = {
  height: '26px',
  padding: '0 8px',
  fontSize: '12px',
};

const selectStyle: CSSProperties = {
  height: '30px',
  padding: '0 8px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 'var(--ws-radius-sm)',
  background: 'var(--ws-surface)',
  color: 'var(--ws-text)',
  fontSize: '13px',
};

const rowItemStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '6px',
  fontSize: '13px',
};

const menuLinksStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  paddingTop: '8px',
  borderTop: '1px solid var(--ws-border)',
};

const menuLinkStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  padding: '6px 8px',
  borderRadius: 'var(--ws-radius-sm)',
  color: 'var(--ws-text)',
  textDecoration: 'none',
  fontSize: '13px',
};

const archiveBannerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: '8px 12px',
  padding: '10px 14px',
  marginBottom: '12px',
  border: '1px solid var(--ws-warn-border)',
  borderRadius: 'var(--ws-radius-md)',
  background: 'var(--ws-warn-bg)',
  color: 'var(--ws-warn-fg)',
  fontSize: '13px',
  fontWeight: 500,
};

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
  const router = useRouter();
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

  function applyConfig(nextConfig: ViewConfig) {
    const url = new URL(href, window.location.origin);
    url.searchParams.set('config', JSON.stringify(nextConfig));
    url.searchParams.delete('cursor');
    router.push(url.pathname + url.search);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const url = new URL(href, window.location.origin);
    const trimmed = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (trimmed) url.searchParams.set('q', trimmed);
    else url.searchParams.delete('q');
    url.searchParams.delete('cursor');
    router.push(url.pathname + url.search);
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
      <div className="ws-toolbar" role="toolbar" aria-label="表格工具栏" style={toolbarStyle}>
        <div style={leftGroupStyle}>
          <WorkspacePopover
            key={`${href}:${selectedView ? `${selectedView.id}:${selectedView.name}` : 'default-view'}`}
            label="视图"
            icon={<Columns3 size={14} strokeWidth={1.75} aria-hidden="true" />}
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

          <form onSubmit={submitSearch} style={searchFormStyle}>
            <span style={searchInputWrapStyle}>
              <Search size={14} strokeWidth={1.75} aria-hidden="true" style={searchIconStyle} />
              <input
                key={search}
                aria-label="搜索标题或编号"
                name="q"
                type="search"
                placeholder="搜索标题或编号"
                defaultValue={search}
                maxLength={240}
                style={searchInputStyle}
              />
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
              <div style={panelBodyStyle}>
                <div style={filterScrollStyle}>
                  <fieldset style={fieldsetStyle}>
                    <legend style={legendStyle}>状态</legend>
                    <div style={checkListStyle}>
                      {statuses.map((status) => (
                        <label key={status.id} style={checkLabelStyle}>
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

                  <fieldset style={fieldsetStyle}>
                    <legend style={legendStyle}>负责人</legend>
                    <div style={checkListStyle}>
                      {assigneeOptions.map(([value, label]) => (
                        <label key={value} style={checkLabelStyle}>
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

                  <fieldset style={fieldsetStyle}>
                    <legend style={legendStyle}>类型</legend>
                    <div style={checkListStyle}>
                      {(Object.entries(typeLabels) as [NonNullable<Filters['types']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} style={checkLabelStyle}>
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

                  <fieldset style={fieldsetStyle}>
                    <legend style={legendStyle}>优先级</legend>
                    <div style={checkListStyle}>
                      {(Object.entries(priorityLabels) as [NonNullable<Filters['priorities']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} style={checkLabelStyle}>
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
                      <fieldset key={field.id} style={fieldsetStyle}>
                        <legend style={legendStyle}>{field.name}</legend>
                        <div style={checkListStyle}>
                          {visibleOptions.map((opt) => (
                            <label key={opt.id} style={checkLabelStyle}>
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

                <div style={panelFooterStyle}>
                  <button
                    type="button"
                    className="ws-btn"
                    style={smallBtnStyle}
                    onClick={() =>
                      setFilterDraft({ statusIds: [], assignees: [], types: [], priorities: [], customFields: {} })
                    }
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    className="ws-btn"
                    style={smallBtnStyle}
                    onClick={() => {
                      setFilterDraft(cloneFilters(config.filters));
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="ws-btn ws-btn-primary"
                    style={smallBtnStyle}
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
              <div style={panelBodyStyle}>
                {[0, 1, 2].map((index) => (
                  <div key={index} style={rowItemStyle}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <span>第 {index + 1} 级分组</span>
                      <select
                        style={selectStyle}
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
                    <span style={{ display: 'inline-flex', gap: '4px' }}>
                      <button
                        type="button"
                        className="ws-btn"
                        style={smallBtnStyle}
                        aria-label={`向上移动分组 ${index + 1}`}
                        disabled={index === 0 || index >= groupDraft.length}
                        onClick={() => setGroupDraft((prev) => swap(prev, index, index - 1))}
                      >
                        <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="ws-btn"
                        style={smallBtnStyle}
                        aria-label={`向下移动分组 ${index + 1}`}
                        disabled={index >= groupDraft.length - 1}
                        onClick={() => setGroupDraft((prev) => swap(prev, index, index + 1))}
                      >
                        <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                ))}
                <div style={panelFooterStyle}>
                  <button
                    type="button"
                    className="ws-btn"
                    style={smallBtnStyle}
                    onClick={() => {
                      setGroupDraft([...config.groupBy]);
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="ws-btn ws-btn-primary"
                    style={smallBtnStyle}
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
              <div style={panelBodyStyle}>
                {sortDraft.length > 0 && (
                  <ol style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {sortDraft.map((rule, index) => (
                      <li key={rule.key} style={{ fontSize: '13px' }}>
                        <div style={rowItemStyle}>
                          <span>{columnLabels[rule.key]}</span>
                          <span style={{ display: 'inline-flex', gap: '4px' }}>
                            <button
                              type="button"
                              className="ws-btn"
                              style={smallBtnStyle}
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
                              className="ws-btn"
                              style={smallBtnStyle}
                              disabled={index === 0}
                              onClick={() => setSortDraft((prev) => swap(prev, index, index - 1))}
                            >
                              优先
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={smallBtnStyle}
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
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    fontSize: '13px',
                  }}
                >
                  <span>添加排序字段</span>
                  <select
                    style={selectStyle}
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
                <div style={panelFooterStyle}>
                  <button
                    type="button"
                    className="ws-btn"
                    style={smallBtnStyle}
                    onClick={() => {
                      setSortDraft(config.sort.map((s) => ({ ...s })));
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="ws-btn ws-btn-primary"
                    style={smallBtnStyle}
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
              <div style={panelBodyStyle}>
                <fieldset style={fieldsetStyle}>
                  <legend style={legendStyle}>列设置</legend>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                    <label style={checkLabelStyle}>
                      <input
                        type="checkbox"
                        checked={columnsDraft.titlePinned}
                        onChange={(event) =>
                          setColumnsDraft((prev) => ({ ...prev, titlePinned: event.target.checked }))
                        }
                      />
                      冻结标题列
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      {columnsDraft.columns.map((key, index) => (
                        <div key={key} style={rowItemStyle}>
                          <span>{getColumnLabel(key)}</span>
                          <span style={{ display: 'inline-flex', gap: '4px' }}>
                            <button
                              type="button"
                              className="ws-btn"
                              style={smallBtnStyle}
                              aria-label={`向左移动${getColumnLabel(key)}列`}
                              disabled={index === 0}
                              onClick={() =>
                                setColumnsDraft((prev) => ({
                                  ...prev,
                                  columns: swap(prev.columns, index, index - 1),
                                }))
                              }
                            >
                              <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="ws-btn"
                              style={smallBtnStyle}
                              aria-label={`向右移动${getColumnLabel(key)}列`}
                              disabled={index >= columnsDraft.columns.length - 1}
                              onClick={() =>
                                setColumnsDraft((prev) => ({
                                  ...prev,
                                  columns: swap(prev.columns, index, index + 1),
                                }))
                              }
                            >
                              <ArrowRight size={14} strokeWidth={1.75} aria-hidden="true" />
                            </button>
                            {key !== 'title' && (
                              <button
                                type="button"
                                className="ws-btn"
                                style={smallBtnStyle}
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
                          </span>
                        </div>
                      ))}
                    </div>
                    {allColumns.some((k) => !columnsDraft.columns.includes(k)) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                        {allColumns
                          .filter((k) => !columnsDraft.columns.includes(k))
                          .map((k) => (
                            <button
                              key={k}
                              type="button"
                              className="ws-btn"
                              style={smallBtnStyle}
                              onClick={() => setColumnsDraft((prev) => ({ ...prev, columns: [...prev.columns, k] }))}
                            >
                              显示{getColumnLabel(k)}
                            </button>
                          ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="ws-btn ws-btn-primary"
                        style={smallBtnStyle}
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

                <div style={menuLinksStyle}>
                  <a
                    href={exportHref}
                    onClick={() => {
                      setColumnsDraft({ columns: [...config.columns], titlePinned: config.titlePinned });
                      close();
                    }}
                    style={menuLinkStyle}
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
                      style={menuLinkStyle}
                    >
                      已归档
                    </Link>
                  )}
                </div>
              </div>
            )}
          </WorkspacePopover>
        </div>

        <div style={rightGroupStyle}>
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
        <div role="region" aria-label="归档模式" className="ws-archive-banner" style={archiveBannerStyle}>
          <span>当前正在查看已归档工作项（只读列表，可恢复工作项）。</span>
          <Link href={activeHref} className="ws-btn">
            返回当前工作项
          </Link>
        </div>
      )}
    </>
  );
}

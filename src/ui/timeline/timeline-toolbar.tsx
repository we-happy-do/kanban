'use client';

import { Crosshair, ListTree, Search, SlidersHorizontal, Users, X } from 'lucide-react';
import { useQueryStates } from 'nuqs';
import { useState, useTransition } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { cn } from '@/lib/utils';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { QuickFilterKey } from '@/shared/quick-filters';
import type { TimelineGroupBy, TimelineScale } from '@/shared/timeline-model';
import { serializeFiltersKey, type Filters, type ViewConfig } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { countActiveFilters } from '@/shared/workspace-model';
import { priorityLabels, typeLabels } from '@/ui/table/config';
import { cloneFilters, packFilters, toggleValue, withQueryParams, type FilterDraft } from '@/ui/table/toolbar-filters';
import { ActiveFilterBar } from '@/ui/workspace/active-filter-bar';
import { CreateItemDialog } from '@/ui/workspace/create-item-dialog';
import { WorkspacePopover } from '@/ui/workspace/popover';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { syncHrefSearchQuery, useWorkspaceSearchSync } from '@/ui/workspace/use-workspace-search-sync';

type Props = {
  project: ProjectRef;
  href: string;
  config: ViewConfig;
  search: string;
  quickFilters: QuickFilterKey[];
  scale: TimelineScale;
  group: TimelineGroupBy;
  showConnectors: boolean;
  hasTodayInViewport: boolean;
  members: ProjectMember[];
  statuses: Status[];
  customFields?: CustomFieldDef[];
  workflow?: ProjectWorkflowConfig;
  canCreate: boolean;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  itemTemplates?: ProjectItemTemplatesMap;
  onScrollToday: () => void;
  onToggleConnectors: (next: boolean) => void;
};

const scaleOptions: readonly { value: TimelineScale; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
];

const groupOptions: readonly { value: TimelineGroupBy; label: string }[] = [
  { value: 'hierarchy', label: '层级树' },
  { value: 'assignee', label: '按负责人' },
];

const smallBtnClass = 'ws-btn h-6.5 px-2 text-xs';
const smallPrimaryBtnClass = 'ws-btn ws-btn-primary h-6.5 px-2 text-xs';
const fieldsetClass = 'm-0 rounded-sm border border-border px-2 py-1.5';
const legendClass = 'px-1 text-xs font-semibold text-[var(--ws-text-secondary)]';
const checkLabelClass = 'inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-foreground';

/**
 * Toolbar for the project timeline tab: search, quick filters, filter popover, group/scale switchers, today scroll, and connector toggle.
 */
export function TimelineToolbar({
  project,
  href,
  config,
  search,
  quickFilters,
  scale,
  group,
  showConnectors,
  hasTodayInViewport,
  members,
  statuses,
  customFields = [],
  workflow,
  canCreate,
  createItem,
  itemTemplates,
  onScrollToday,
  onToggleConnectors,
}: Props) {
  const [, startTransition] = useTransition();
  const [workspaceQuery, setWorkspaceQuery] = useQueryStates(workspaceQueryParsers, {
    ...SERVER_QUERY_OPTIONS,
    startTransition,
  });

  const filtersKey = serializeFiltersKey(config.filters);
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  const [filterDraft, setFilterDraft] = useState<FilterDraft>(() => cloneFilters(config.filters));

  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    setFilterDraft(cloneFilters(config.filters));
  }

  const { searchInput, handleSearchChange, handleCompositionStart, handleCompositionEnd, submitSearch, clearSearch } =
    useWorkspaceSearchSync({
      search,
      clientQuery: workspaceQuery.q,
      setWorkspaceQuery,
    });

  const activeScale = workspaceQuery.scale ?? scale;
  const activeGroup = workspaceQuery.group ?? group;
  const effectiveHref = withQueryParams(syncHrefSearchQuery(href, workspaceQuery.q), {
    tab: 'timeline',
    scale: activeScale === 'week' ? null : activeScale,
    group: activeGroup === 'hierarchy' ? null : activeGroup,
  });

  const activeFilterCount = countActiveFilters(config.filters);
  const filterableCustomFields = customFields.filter(
    (field) => field.enabled && (field.fieldType === 'single_select' || field.fieldType === 'multi_select'),
  );
  const assigneeOptions: [string, string][] = [
    ['unassigned', '未分配'],
    ...members
      .filter((m) => m.assignable)
      .map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : '（已退出）')]),
  ];

  function applyFilters(nextFilters: Filters) {
    void setWorkspaceQuery({ config: { ...config, filters: nextFilters }, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  return (
    <>
      <div role="toolbar" aria-label="时间线工具栏" className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <form role="search" onSubmit={submitSearch} className="inline-flex max-w-full items-center gap-1">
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
                className="h-8 w-44 max-w-full rounded-sm border border-border bg-secondary pr-7 pl-7 text-[13px] text-foreground placeholder:text-muted-foreground sm:w-40"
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

          <QuickFilterBar active={quickFilters} href={effectiveHref} includeOpen />

          <WorkspacePopover
            label="筛选"
            icon={<SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />}
            badge={activeFilterCount}
            onDismiss={() => setFilterDraft(cloneFilters(config.filters))}
          >
            {(close) => (
              <div className="flex min-w-[17rem] flex-col gap-2.5">
                <div
                  className="flex max-h-[calc(min(var(--available-height,100vh),100vh-1.5rem)-5.5rem)] flex-col gap-2.5 overflow-y-auto pr-0.5 pb-1"
                  tabIndex={0}
                >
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
                      applyFilters(packFilters(filterDraft));
                      close();
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          <div
            role="group"
            aria-label="分组方式"
            className="inline-flex h-8 items-center rounded-md border border-border bg-secondary p-0.5"
          >
            {groupOptions.map((option) => {
              const active = activeGroup === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void setWorkspaceQuery({ group: option.value }, SERVER_QUERY_OPTIONS)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-xs whitespace-nowrap transition-colors',
                    active
                      ? 'bg-card font-semibold text-[var(--ws-primary)] shadow-xs'
                      : 'font-medium text-[var(--ws-text-secondary)] hover:text-foreground',
                  )}
                >
                  {option.value === 'hierarchy' ? (
                    <ListTree size={13} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Users size={13} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="时间刻度"
            className="inline-flex h-8 items-center rounded-md border border-border bg-secondary p-0.5"
          >
            {scaleOptions.map((option) => {
              const active = activeScale === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void setWorkspaceQuery({ scale: option.value }, SERVER_QUERY_OPTIONS)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center justify-center rounded-[4px] px-2.5 text-xs whitespace-nowrap transition-colors',
                    active
                      ? 'bg-card font-semibold text-[var(--ws-primary)] shadow-xs'
                      : 'font-medium text-[var(--ws-text-secondary)] hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="ws-btn"
            disabled={!hasTodayInViewport}
            title={hasTodayInViewport ? '定位到今日线' : '当前时间轴范围不包含今天'}
            onClick={onScrollToday}
          >
            <Crosshair size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>今天</span>
          </button>

          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-transparent px-2.5 text-[13px] font-medium whitespace-nowrap text-foreground hover:border-[var(--ws-border-strong)] hover:bg-[var(--ws-surface-subtle)]">
            <input
              type="checkbox"
              checked={showConnectors}
              onChange={(event) => onToggleConnectors(event.target.checked)}
              className="size-3.5 accent-[var(--ws-primary)]"
            />
            <span>依赖连线</span>
          </label>
        </div>

        {canCreate && createItem && (
          <div className="flex shrink-0 items-center gap-2">
            <CreateItemDialog
              project={project}
              statuses={statuses}
              workflow={workflow}
              members={members}
              customFields={customFields}
              itemTemplates={itemTemplates}
              createAction={createItem}
            />
          </div>
        )}
      </div>
      <ActiveFilterBar
        filters={config.filters}
        statuses={statuses}
        members={members}
        customFields={customFields}
        onUpdateFilters={applyFilters}
      />
    </>
  );
}

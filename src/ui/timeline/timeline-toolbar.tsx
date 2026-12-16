'use client';

import { Crosshair, ListTree, Search, SlidersHorizontal, Users, X } from 'lucide-react';
import { useQueryStates } from 'nuqs';
import { useState, useTransition } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { cn } from '@/lib/utils';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { MessageKey } from '@/shared/i18n';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { QuickFilterKey } from '@/shared/quick-filters';
import type { TimelineGroupBy, TimelineScale } from '@/shared/timeline-model';
import { serializeFiltersKey, type Filters, type ViewConfig } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { countActiveFilters } from '@/shared/workspace-model';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getPriorityLabelsT, getTypeLabelsT } from '@/ui/table/config';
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

const scaleOptions: readonly { value: TimelineScale; labelKey: MessageKey }[] = [
  { value: 'day', labelKey: 'ins.tl.scaleDay' },
  { value: 'week', labelKey: 'ins.tl.scaleWeek' },
];

const groupOptions: readonly { value: TimelineGroupBy; labelKey: MessageKey }[] = [
  { value: 'hierarchy', labelKey: 'ins.tl.groupHierarchy' },
  { value: 'assignee', labelKey: 'ins.tl.groupAssignee' },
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
  const { t } = useLocale();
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
    ['unassigned', t('ins.tl.unassigned')],
    ...members
      .filter((m) => m.assignable)
      .map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : t('ins.tl.inactiveSuffix'))]),
  ];

  function applyFilters(nextFilters: Filters) {
    void setWorkspaceQuery({ config: { ...config, filters: nextFilters }, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  return (
    <>
      <div
        role="toolbar"
        aria-label={t('ins.tl.toolbarAria')}
        className="mb-3 flex flex-wrap items-center justify-between gap-2"
      >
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
                aria-label={t('ins.tl.searchPlaceholder')}
                name="q"
                type="search"
                placeholder={t('workspace.searchPlaceholder')}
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
                  aria-label={t('ins.tl.clearSearch')}
                  onClick={clearSearch}
                  className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </span>
            <button type="submit" className="ws-btn">
              {t('ins.tl.search')}
            </button>
          </form>

          <QuickFilterBar active={quickFilters} href={effectiveHref} includeOpen />

          <WorkspacePopover
            label={t('ins.tl.filter')}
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
                    <legend className={legendClass}>{t('ins.tl.fStatus')}</legend>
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
                          {statusLabel(status.name, t)}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className={fieldsetClass}>
                    <legend className={legendClass}>{t('ins.tl.fAssignee')}</legend>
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
                    <legend className={legendClass}>{t('ins.tl.fType')}</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {(Object.entries(getTypeLabelsT(t)) as [NonNullable<Filters['types']>[number], string][]).map(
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
                    <legend className={legendClass}>{t('ins.tl.fPriority')}</legend>
                    <div className="mt-1 flex flex-col gap-1">
                      {(
                        Object.entries(getPriorityLabelsT(t)) as [NonNullable<Filters['priorities']>[number], string][]
                      ).map(([value, label]) => (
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
                      ))}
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
                              {!opt.enabled ? t('ins.tl.disabledSuffix') : ''}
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
                    disabled={activeFilterCount === 0 && countActiveFilters(packFilters(filterDraft)) === 0}
                    onClick={() => {
                      setFilterDraft({ statusIds: [], assignees: [], types: [], priorities: [], customFields: {} });
                      if (activeFilterCount > 0) applyFilters({});
                      close();
                    }}
                  >
                    {t('ins.tl.clear')}
                  </button>
                  <button
                    type="button"
                    className={smallBtnClass}
                    onClick={() => {
                      setFilterDraft(cloneFilters(config.filters));
                      close();
                    }}
                  >
                    {t('ins.tl.cancel')}
                  </button>
                  <button
                    type="button"
                    className={smallPrimaryBtnClass}
                    onClick={() => {
                      applyFilters(packFilters(filterDraft));
                      close();
                    }}
                  >
                    {t('ins.tl.apply')}
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>
        </div>
        <div className="flex min-w-0 flex-auto flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label={t('ins.tl.groupAria')}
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
                  <span>{t(option.labelKey)}</span>
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label={t('ins.tl.scaleAria')}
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
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="ws-btn"
            disabled={!hasTodayInViewport}
            title={hasTodayInViewport ? t('ins.tl.scrollToday') : t('ins.tl.noTodayInRange')}
            onClick={onScrollToday}
          >
            <Crosshair size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>{t('ins.tl.today')}</span>
          </button>

          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-transparent px-2.5 text-[13px] font-medium whitespace-nowrap text-foreground hover:border-[var(--ws-border-strong)] hover:bg-[var(--ws-surface-subtle)]">
            <input
              type="checkbox"
              checked={showConnectors}
              onChange={(event) => onToggleConnectors(event.target.checked)}
              className="size-3.5 accent-[var(--ws-primary)]"
            />
            <span>{t('ins.tl.connectors')}</span>
          </label>
          {canCreate && createItem && (
            <div className="ml-auto flex shrink-0 items-center gap-2">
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
      </div>
      <ActiveFilterBar
        t={t}
        filters={config.filters}
        statuses={statuses}
        members={members}
        customFields={customFields}
        onUpdateFilters={applyFilters}
      />
    </>
  );
}

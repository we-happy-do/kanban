'use client';

import { Columns3, Layers, Search, Settings, SlidersHorizontal, X } from 'lucide-react';
import Link from 'next/link';
import { useQueryStates } from 'nuqs';
import { useState } from 'react';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type { Id } from '@/shared/contracts';
import type { CustomFieldFilterValue, Filters, ViewConfig } from '@/shared/view-config';
import { serializeFiltersKey } from '@/shared/view-config';
import type { QuickFilterKey } from '@/shared/quick-filters';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import type { MessageKey } from '@/shared/i18n';
import { useLocale } from '@/ui/i18n/locale-context';
import { getPriorityLabels, getTypeLabels } from '@/ui/table/config';
import {
  cloneCustomFieldFilters,
  packCustomFieldFilters,
  toggleCustomFieldDraft,
  toggleValue,
} from '@/ui/table/toolbar-filters';
import { ActiveFilterBar, CustomFieldFilterFieldsets } from '@/ui/workspace/active-filter-bar';
import { CreateItemDialog } from '@/ui/workspace/create-item-dialog';
import { WorkspacePopover } from '@/ui/workspace/popover';
import { SERVER_QUERY_OPTIONS, workspaceQueryParsers } from '@/ui/workspace/query-parsers';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { syncHrefSearchQuery, useWorkspaceSearchSync } from '@/ui/workspace/use-workspace-search-sync';
import { defaultCardFields, type CardFieldPrefs } from '@/shared/board-model';

export type BoardToolbarProps = {
  href: string;
  config: ViewConfig;
  search: string;
  quickFilters: QuickFilterKey[];
  members: ProjectMember[];
  customFields?: CustomFieldDef[];
  swimlanes: boolean;
  ignoredFilter: boolean;
  toggleHref: string;
  firstHref?: string;
  nextHref?: string;
  cardFields: CardFieldPrefs;
  onChangeCardFields: (next: CardFieldPrefs) => void;
  admin: boolean;
  onOpenStatusManager?: () => void;
  project: ProjectRef;
  statuses: Status[];
  workflow?: ProjectWorkflowConfig;
  canCreate?: boolean;
  createItem?: (raw: CreateItemInlineInput) => Promise<CreateItemInlineResult>;
  itemTemplates?: ProjectItemTemplatesMap;
};

type BoardFilterDraft = {
  assignees: string[];
  types: NonNullable<Filters['types']>;
  priorities: NonNullable<Filters['priorities']>;
  customFields: Record<Id, CustomFieldFilterValue[]>;
};

type BuiltinCardFieldKey = Exclude<keyof CardFieldPrefs, 'customFields'>;
const cardFieldOptions: readonly { key: BuiltinCardFieldKey; label: MessageKey }[] = [
  { key: 'number', label: 'shl.bd.tb.fieldNumber' },
  { key: 'type', label: 'shl.bd.tb.fieldType' },
  { key: 'priority', label: 'shl.bd.tb.fieldPriority' },
  { key: 'assignee', label: 'shl.bd.tb.fieldAssignee' },
  { key: 'startDate', label: 'shl.bd.tb.fieldStartDate' },
  { key: 'dueDate', label: 'shl.bd.tb.fieldDueDate' },
  { key: 'estimateDays', label: 'shl.bd.tb.fieldEstimate' },
  { key: 'childProgress', label: 'shl.bd.tb.fieldChildProgress' },
];

function cloneBoardFilters(filters: Filters): BoardFilterDraft {
  return {
    assignees: [...(filters.assignees ?? [])],
    types: [...(filters.types ?? [])],
    priorities: [...(filters.priorities ?? [])],
    customFields: cloneCustomFieldFilters(filters.customFields),
  };
}

function countBoardFilters(filters: Filters): number {
  let count = 0;
  if (filters.assignees && filters.assignees.length > 0) count += 1;
  if (filters.types && filters.types.length > 0) count += 1;
  if (filters.priorities && filters.priorities.length > 0) count += 1;
  if (filters.customFields) {
    for (const optionIds of Object.values(filters.customFields)) {
      if (optionIds.length > 0) count += 1;
    }
  }
  return count;
}

export function BoardToolbar({
  href,
  config,
  search,
  quickFilters,
  members,
  customFields = [],
  swimlanes,
  ignoredFilter,
  toggleHref,
  firstHref,
  nextHref,
  cardFields,
  onChangeCardFields,
  admin,
  onOpenStatusManager,
  project,
  statuses,
  workflow,
  canCreate = false,
  createItem,
  itemTemplates,
}: BoardToolbarProps) {
  const { t, locale } = useLocale();
  const typeLabels = getTypeLabels(locale);
  const priorityLabels = getPriorityLabels(locale);
  const [workspaceQuery, setWorkspaceQuery] = useQueryStates(workspaceQueryParsers, SERVER_QUERY_OPTIONS);
  const filtersKey = serializeFiltersKey(config.filters);
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  const [filterDraft, setFilterDraft] = useState<BoardFilterDraft>(() => cloneBoardFilters(config.filters));

  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    setFilterDraft(cloneBoardFilters(config.filters));
  }

  const { searchInput, handleSearchChange, handleCompositionStart, handleCompositionEnd, submitSearch, clearSearch } =
    useWorkspaceSearchSync({
      search,
      clientQuery: workspaceQuery.q,
      setWorkspaceQuery,
    });

  function updateBoardFilters(nextFilters: Filters) {
    void setWorkspaceQuery({ config: { ...config, filters: nextFilters }, cursor: null }, SERVER_QUERY_OPTIONS);
  }

  function applyBoardFilters(draft: BoardFilterDraft) {
    const nextFilters: Filters = {};
    if (config.filters.statusIds && config.filters.statusIds.length > 0) {
      nextFilters.statusIds = config.filters.statusIds;
    }
    const packedCustom = packCustomFieldFilters(draft.customFields);
    if (packedCustom) {
      nextFilters.customFields = packedCustom;
    }
    if (draft.assignees.length > 0) nextFilters.assignees = draft.assignees;
    if (draft.types.length > 0) nextFilters.types = draft.types;
    if (draft.priorities.length > 0) nextFilters.priorities = draft.priorities;

    updateBoardFilters(nextFilters);
  }

  const filterableCustomFields = customFields.filter(
    (f) => f.enabled && (f.fieldType === 'single_select' || f.fieldType === 'multi_select'),
  );
  const boardCustomFields = customFields.filter((f) => f.enabled && f.showInBoard);
  const effectiveHref = syncHrefSearchQuery(href, workspaceQuery.q);

  const activeFilterCount = countBoardFilters(config.filters);
  const assigneeOptions: [string, string][] = [
    ['unassigned', t('shl.bd.unassigned')],
    ...members
      .filter((m) => m.assignable)
      .map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : t('shl.bd.inactiveSuffix'))]),
  ];

  return (
    <>
      <div className="board-toolbar" role="toolbar" aria-label={t('board.toolbarAria')}>
        <div className="board-toolbar-left">
          <form role="search" onSubmit={submitSearch} className="board-search-form">
            <span className="relative inline-flex max-w-full items-center">
              <Search
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
                className="pointer-events-none absolute left-[9px] text-muted-foreground"
              />
              <input
                aria-label={t('board.searchPlaceholder')}
                name="q"
                type="search"
                placeholder={t('board.searchPlaceholder')}
                value={searchInput}
                maxLength={240}
                onChange={handleSearchChange}
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
                className="board-search-input pr-7 pl-7"
              />
              {searchInput.length > 0 && (
                <button
                  type="button"
                  aria-label={t('board.clearSearchAria')}
                  onClick={clearSearch}
                  className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </span>
            <button type="submit" className="ws-btn">
              {t('board.searchBtn')}
            </button>
          </form>

          <QuickFilterBar active={quickFilters} href={effectiveHref} includeOpen={false} />

          <WorkspacePopover
            label={t('board.filterBtn')}
            icon={<SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />}
            badge={activeFilterCount}
            onDismiss={() => setFilterDraft(cloneBoardFilters(config.filters))}
          >
            {(close) => (
              <div className="board-popover-body">
                <div className="board-filter-scroll" tabIndex={0}>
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
                      fieldset: 'board-fieldset',
                      legend: 'board-legend',
                      list: 'board-check-list',
                      label: 'board-check-label',
                    }}
                  />

                  <fieldset className="board-fieldset">
                    <legend className="board-legend">{t('shl.bd.tb.legendAssignee')}</legend>
                    <div className="board-check-list">
                      {assigneeOptions.map(([value, label]) => (
                        <label key={value} className="board-check-label">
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

                  <fieldset className="board-fieldset">
                    <legend className="board-legend">{t('shl.bd.tb.legendType')}</legend>
                    <div className="board-check-list">
                      {(Object.entries(typeLabels) as [NonNullable<Filters['types']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} className="board-check-label">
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

                  <fieldset className="board-fieldset">
                    <legend className="board-legend">{t('shl.bd.tb.legendPriority')}</legend>
                    <div className="board-check-list">
                      {(Object.entries(priorityLabels) as [NonNullable<Filters['priorities']>[number], string][]).map(
                        ([value, label]) => (
                          <label key={value} className="board-check-label">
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

                <div className="board-popover-footer">
                  <button
                    type="button"
                    className="ws-btn board-btn-sm"
                    disabled={
                      activeFilterCount === 0 &&
                      filterDraft.assignees.length === 0 &&
                      filterDraft.types.length === 0 &&
                      filterDraft.priorities.length === 0 &&
                      Object.values(filterDraft.customFields).every((values) => values.length === 0)
                    }
                    onClick={() => {
                      const emptyDraft: BoardFilterDraft = {
                        assignees: [],
                        types: [],
                        priorities: [],
                        customFields: {},
                      };
                      setFilterDraft(emptyDraft);
                      if (activeFilterCount > 0) applyBoardFilters(emptyDraft);
                      close();
                    }}
                  >
                    {t('shl.bd.tb.clear')}
                  </button>
                  <button
                    type="button"
                    className="ws-btn board-btn-sm"
                    onClick={() => {
                      setFilterDraft(cloneBoardFilters(config.filters));
                      close();
                    }}
                  >
                    {t('shl.bd.tb.cancel')}
                  </button>
                  <button
                    type="button"
                    className="ws-btn ws-btn-primary board-btn-sm"
                    onClick={() => {
                      applyBoardFilters(filterDraft);
                      close();
                    }}
                  >
                    {t('shl.bd.tb.apply')}
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>
        </div>
        <div className="board-toolbar-left flex-auto">
          <Link
            href={toggleHref}
            className={swimlanes ? 'ws-btn board-btn-active' : 'ws-btn'}
            data-active={swimlanes ? 'true' : undefined}
          >
            <Layers size={14} strokeWidth={1.75} aria-hidden="true" />
            {swimlanes ? t('board.swimlanesOn') : t('board.swimlanesOff')}
          </Link>

          <WorkspacePopover
            label={t('board.cardFieldsBtn')}
            icon={<Columns3 size={14} strokeWidth={1.75} aria-hidden="true" />}
            ariaLabel={t('board.cardFieldsBtn')}
          >
            {() => (
              <div className="board-popover-body board-fields-popover">
                <div className="board-check-list">
                  {cardFieldOptions.map((option) => (
                    <label key={option.key} className="board-check-label">
                      <input
                        type="checkbox"
                        checked={cardFields[option.key]}
                        onChange={(event) =>
                          onChangeCardFields({
                            ...cardFields,
                            [option.key]: event.target.checked,
                          })
                        }
                      />
                      {t(option.label)}
                    </label>
                  ))}
                  {boardCustomFields.map((field) => (
                    <label key={field.id} className="board-check-label">
                      <input
                        type="checkbox"
                        checked={cardFields.customFields[field.id] ?? true}
                        onChange={(event) =>
                          onChangeCardFields({
                            ...cardFields,
                            customFields: {
                              ...cardFields.customFields,
                              [field.id]: event.target.checked,
                            },
                          })
                        }
                      />
                      {field.name}
                    </label>
                  ))}
                </div>
                <div className="board-popover-footer">
                  <button
                    type="button"
                    className="ws-btn board-btn-sm"
                    onClick={() => onChangeCardFields({ ...defaultCardFields, customFields: {} })}
                  >
                    {t('shl.bd.tb.resetDefault')}
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          {firstHref && (
            <Link href={firstHref} className="ws-btn">
              {t('shl.bd.tb.backHome')}
            </Link>
          )}
          {nextHref && (
            <Link href={nextHref} className="ws-btn" prefetch={false}>
              {t('shl.bd.tb.nextPage')}
            </Link>
          )}
          {(firstHref || nextHref) && <span className="board-toolbar-note">{t('shl.bd.tb.noteCounts')}</span>}
          {ignoredFilter && <span className="board-toolbar-note">{t('shl.bd.tb.noteStatusFilter')}</span>}
          {quickFilters.includes('open') && <span className="board-toolbar-note">{t('shl.bd.tb.noteOpenFilter')}</span>}
          {(admin || (canCreate && createItem)) && (
            <div className="board-toolbar-right ml-auto">
              {admin && onOpenStatusManager && (
                <button type="button" className="ws-btn" onClick={onOpenStatusManager}>
                  <Settings size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t('board.manageStatusesBtn')}
                </button>
              )}
              {canCreate && createItem && (
                <CreateItemDialog
                  project={project}
                  statuses={statuses}
                  workflow={workflow}
                  members={members}
                  customFields={customFields}
                  itemTemplates={itemTemplates}
                  createAction={createItem}
                />
              )}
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
        ignoreStatusIds
        onUpdateFilters={updateBoardFilters}
      />
    </>
  );
}

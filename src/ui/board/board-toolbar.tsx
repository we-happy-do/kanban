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
import { priorityLabels, typeLabels } from '@/ui/table/config';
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
const cardFieldOptions: readonly { key: BuiltinCardFieldKey; label: string }[] = [
  { key: 'number', label: '编号' },
  { key: 'type', label: '类型' },
  { key: 'priority', label: '优先级' },
  { key: 'assignee', label: '负责人' },
  { key: 'startDate', label: '计划开始' },
  { key: 'dueDate', label: '截止日期' },
  { key: 'estimateDays', label: '预估人天' },
  { key: 'childProgress', label: '子任务进度' },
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
    ['unassigned', '未分配'],
    ...members
      .filter((m) => m.assignable)
      .map((m): [string, string] => [m.id, m.displayName + (m.active ? '' : '（已退出）')]),
  ];

  return (
    <>
      <div className="board-toolbar" role="toolbar" aria-label="看板工具栏">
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
                aria-label="搜索标题或编号"
                name="q"
                type="search"
                placeholder="搜索标题或编号"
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

          <QuickFilterBar active={quickFilters} href={effectiveHref} includeOpen={false} />

          <WorkspacePopover
            label="筛选"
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
                    <legend className="board-legend">负责人</legend>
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
                    <legend className="board-legend">类型</legend>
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
                    <legend className="board-legend">优先级</legend>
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
                    onClick={() => setFilterDraft({ assignees: [], types: [], priorities: [], customFields: {} })}
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    className="ws-btn board-btn-sm"
                    onClick={() => {
                      setFilterDraft(cloneBoardFilters(config.filters));
                      close();
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="ws-btn ws-btn-primary board-btn-sm"
                    onClick={() => {
                      applyBoardFilters(filterDraft);
                      close();
                    }}
                  >
                    应用
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          <Link
            href={toggleHref}
            className={swimlanes ? 'ws-btn board-btn-active' : 'ws-btn'}
            data-active={swimlanes ? 'true' : undefined}
          >
            <Layers size={14} strokeWidth={1.75} aria-hidden="true" />
            {swimlanes ? '关闭负责人泳道' : '按负责人分泳道'}
          </Link>

          <WorkspacePopover
            label="卡片字段"
            icon={<Columns3 size={14} strokeWidth={1.75} aria-hidden="true" />}
            ariaLabel="卡片字段"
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
                      {option.label}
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
                    恢复默认
                  </button>
                </div>
              </div>
            )}
          </WorkspacePopover>

          {firstHref && (
            <Link href={firstHref} className="ws-btn">
              返回首页
            </Link>
          )}
          {nextHref && (
            <Link href={nextHref} className="ws-btn" prefetch={false}>
              下一页
            </Link>
          )}
          {(firstHref || nextHref) && <span className="board-toolbar-note">列计数仅含当前页</span>}
          {ignoredFilter && <span className="board-toolbar-note">表格的状态筛选不作用于看板</span>}
          {quickFilters.includes('open') && <span className="board-toolbar-note">「未完成」快捷筛选不作用于看板</span>}
        </div>

        {(admin || (canCreate && createItem)) && (
          <div className="board-toolbar-right">
            {admin && onOpenStatusManager && (
              <button type="button" className="ws-btn" onClick={onOpenStatusManager}>
                <Settings size={14} strokeWidth={1.75} aria-hidden="true" />
                管理状态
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
      <ActiveFilterBar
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

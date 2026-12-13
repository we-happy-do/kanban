'use client';

import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import {
  createChildItemAction,
  createItemInline,
  getItemDetailAction,
  searchParentCandidatesAction,
} from '@/actions/project';
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { ChildItemSummary, ParentCandidate } from '@/server/work-items/hierarchy';
import type { Id, Scope } from '@/shared/contracts';
import type { ProjectItemTemplatesMap } from '@/shared/item-templates';
import type {
  CustomFieldDef,
  CustomFieldValue,
  ItemProgress,
  Iteration,
  Status,
  WorkItem,
} from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { CreateItemDialog, type CreateItemPrefill } from '@/ui/workspace/create-item-dialog';
import { resolveHierarchyChildCreation } from '@/ui/workspace/required-field-helpers';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import type { SaveItemAction } from './item-detail-editor';

type ParentInfo = (ParentCandidate & { archived: boolean }) | null;

type Props = {
  mode: 'page' | 'drawer';
  project: ProjectRef;
  projectId: Id;
  projectCode: string;
  item: WorkItem;
  statuses: Status[];
  workflow: ProjectWorkflowConfig;
  members: ProjectMember[];
  customFields: CustomFieldDef[];
  customFieldValues: Record<Id, CustomFieldValue>;
  itemTemplates?: ProjectItemTemplatesMap;
  iterations: Iteration[];
  parent: ParentInfo;
  childrenItems: ChildItemSummary[];
  childProgress: ItemProgress | null;
  saveAction: SaveItemAction;
  onItemUpdated: (item: WorkItem) => void;
  onHierarchyChange?: () => void;
  readOnly?: boolean;
};

function computeProgress(items: readonly ChildItemSummary[]): ItemProgress | null {
  const active = items.filter((child) => !child.archivedAt);
  if (active.length === 0) return null;
  return {
    completed: active.filter((child) => child.statusCategory === 'completed').length,
    total: active.length,
  };
}

export function HierarchySection({
  mode,
  project,
  projectId,
  projectCode,
  item,
  statuses,
  workflow,
  members,
  customFields,
  customFieldValues,
  itemTemplates,
  iterations,
  parent,
  childrenItems,
  childProgress,
  saveAction,
  onItemUpdated,
  onHierarchyChange,
  readOnly: externalReadOnly = false,
}: Props) {
  const headingId = useId();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const [updatedChildren, setUpdatedChildren] = useState<{
    previous: ChildItemSummary[];
    items: ChildItemSummary[];
  }>();
  const [parentOverride, setParentOverride] = useState<{ itemId: Id; parentId: Id | null; info: ParentInfo }>();
  const [childTitle, setChildTitle] = useState('');
  const [childPrefill, setChildPrefill] = useState<CreateItemPrefill | null>(null);
  const [error, setError] = useState('');

  const [pickerOpen, setPickerOpen] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [candidates, setCandidates] = useState<ParentCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const searchSeqRef = useRef(0);

  const readOnly = externalReadOnly || Boolean(item.archivedAt);
  const children = updatedChildren?.previous === childrenItems ? updatedChildren.items : childrenItems;
  const progress = updatedChildren?.previous === childrenItems ? computeProgress(children) : childProgress;
  const activeChildren = children.filter((child) => !child.archivedAt);
  const activeEstimateSum =
    activeChildren.length > 0 && activeChildren.some((child) => child.estimateDays !== null)
      ? Math.round(activeChildren.reduce((sum, child) => sum + (child.estimateDays ?? 0), 0) * 100) / 100
      : null;

  const currentParent: ParentInfo =
    parentOverride && parentOverride.itemId === item.id && parentOverride.parentId === item.parentId
      ? parentOverride.info
      : item.parentId
        ? parent
        : null;

  const iterationById = new Map(iterations.map((iter) => [iter.id, iter]));
  const scopeLabel = (scope: Scope) =>
    scope.kind === 'backlog' ? '待办池' : (iterationById.get(scope.iterationId)?.name ?? '迭代');

  const currentIterationArchived =
    item.scope.kind === 'iteration' && Boolean(iterationById.get(item.scope.iterationId)?.archivedAt);
  const writableScope: Scope = currentIterationArchived ? { kind: 'backlog' } : item.scope;

  function itemHref(targetId: Id) {
    if (mode === 'drawer') {
      const next = new URLSearchParams(searchParams.toString());
      next.set('item', targetId);
      const qs = next.toString();
      return qs ? `${pathname}?${qs}` : pathname;
    }
    return `/projects/${projectId}/items/${targetId}`;
  }

  async function loadCandidates(query: string) {
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setError('');
    try {
      const res = await searchParentCandidatesAction(projectId, item.id, query);
      if (seq !== searchSeqRef.current) return;
      if (!res.ok) {
        setError(res.error);
        setCandidates([]);
        return;
      }
      setCandidates(res.items);
    } catch {
      if (seq !== searchSeqRef.current) return;
      setError('加载父工作项候选列表失败，请重试。');
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  }

  function closePicker() {
    searchSeqRef.current += 1;
    setSearching(false);
    setPopupOpen(false);
    setPickerOpen(false);
  }

  function handleOpenPicker() {
    setPickerOpen(true);
    setPopupOpen(true);
    setSearch('');
    void loadCandidates('');
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPopupOpen(true);
    void loadCandidates(search);
  }

  function handleLinkParent(candidate: ParentCandidate) {
    setError('');
    startTransition(async () => {
      try {
        const res = await saveAction(item.id, item.version, { parentId: candidate.id });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setParentOverride({
          itemId: item.id,
          parentId: res.item.parentId,
          info: { ...candidate, archived: false },
        });
        closePicker();
        onItemUpdated(res.item);
        onHierarchyChange?.();
        router.refresh();
      } catch {
        setError('关联父工作项失败，请重试。');
      }
    });
  }

  function handleUnlinkParent() {
    setError('');
    startTransition(async () => {
      try {
        const res = await saveAction(item.id, item.version, { parentId: null });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setParentOverride({ itemId: item.id, parentId: null, info: null });
        onItemUpdated(res.item);
        onHierarchyChange?.();
        router.refresh();
      } catch {
        setError('解除父工作项关联失败，请重试。');
      }
    });
  }

  function handleCreateChild(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = childTitle.trim();
    if (!trimmed) return;
    setError('');
    const decision = resolveHierarchyChildCreation({
      project,
      customFields,
      customFieldValues,
      parentId: item.id,
      title: trimmed,
    });
    if (decision.kind === 'dialog') {
      setChildPrefill(decision.prefill);
      return;
    }
    startTransition(async () => {
      try {
        const res = await createChildItemAction(projectId, item.id, writableScope, decision.title);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setUpdatedChildren({ previous: childrenItems, items: res.children });
        setChildTitle('');
        onHierarchyChange?.();
        router.refresh();
      } catch {
        setError('创建子任务失败，请重试。');
      }
    });
  }

  return (
    <section className="app-card item-collaboration-card" aria-labelledby={headingId}>
      <div className="app-card-header">
        <div className="item-hierarchy-header">
          <h2 id={headingId} className="app-card-title">
            子工作项
          </h2>
          {progress && (
            <span className="app-chip item-hierarchy-progress" aria-label="子工作项完成进度">
              {progress.completed}/{progress.total}
            </span>
          )}
          {activeEstimateSum !== null && (
            <span className="app-chip" aria-label="子任务预估人天合计">
              子任务合计 {activeEstimateSum} 人天
            </span>
          )}
        </div>
        {!item.parentId && children.length === 0 && !readOnly && !pickerOpen && (
          <button type="button" className="ws-btn" disabled={pending} onClick={handleOpenPicker}>
            关联父工作项
          </button>
        )}
      </div>

      <div className="app-card-body item-collaboration-body">
        {error && (
          <p role="alert" className="ws-alert">
            {error}
          </p>
        )}

        {currentParent && (
          <div className="item-hierarchy-parent">
            <div className="item-hierarchy-parent-info">
              <span className="item-hierarchy-parent-label">父工作项</span>
              <Link
                href={itemHref(currentParent.id)}
                scroll={mode !== 'drawer'}
                data-detail-scroll={mode === 'drawer' ? 'false' : undefined}
                className="item-hierarchy-link"
              >
                {projectCode}-{currentParent.number} · {currentParent.title}
              </Link>
              {currentParent.archived && <span className="ws-badge ws-badge-archived">已归档</span>}
            </div>
            {!readOnly && (
              <button type="button" className="ws-btn" disabled={pending} onClick={handleUnlinkParent}>
                解除关联
              </button>
            )}
          </div>
        )}

        {pickerOpen && !item.parentId && children.length === 0 && !readOnly && (
          <div className="item-hierarchy-picker">
            <Combobox
              open={popupOpen}
              onOpenChange={setPopupOpen}
              filter={null}
              inputValue={search}
              value={null}
              disabled={pending}
              onInputValueChange={(nextQuery, details) => {
                setSearch(nextQuery);
                if (details.reason === 'input-change') {
                  setPopupOpen(true);
                  void loadCandidates(nextQuery);
                }
              }}
              onValueChange={(nextId) => {
                if (!nextId) return;
                const matched = candidates.find((c) => c.id === nextId);
                if (matched) handleLinkParent(matched);
              }}
            >
              <form className="item-collaboration-controls" onSubmit={handleSearchSubmit}>
                <ComboboxInput
                  aria-label="搜索父工作项"
                  placeholder={`搜索父工作项标题或编号（如 ${projectCode}-1）`}
                  className="h-[34px] flex-1"
                  disabled={pending}
                />
                <button type="submit" className="ws-btn" disabled={pending || searching}>
                  <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                  搜索
                </button>
                <button type="button" className="ws-btn" disabled={pending} onClick={closePicker}>
                  取消
                </button>
              </form>
              <ComboboxContent className="min-w-[min(24rem,calc(100vw-2rem))]">
                {searching ? (
                  <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">正在搜索候选父工作项...</p>
                ) : candidates.length === 0 ? (
                  <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">暂无可关联的未归档根工作项</p>
                ) : (
                  <ComboboxList>
                    {candidates.map((candidate) => (
                      <ComboboxItem key={candidate.id} value={candidate.id} disabled={pending}>
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <span className="item-hierarchy-key shrink-0">
                            {projectCode}-{candidate.number}
                          </span>
                          <span className="truncate font-medium">{candidate.title}</span>
                          <span className="app-chip shrink-0">{scopeLabel(candidate.scope)}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{candidate.statusName}</span>
                        </span>
                      </ComboboxItem>
                    ))}
                  </ComboboxList>
                )}
              </ComboboxContent>
            </Combobox>
          </div>
        )}

        {children.length > 0 ? (
          <ul className="item-hierarchy-list">
            {children.map((child) => {
              const color = resolveStatusColor(child.statusColor, child.statusCategory);
              return (
                <li key={child.id} className="item-hierarchy-row" data-archived={Boolean(child.archivedAt)}>
                  <Link
                    href={itemHref(child.id)}
                    scroll={mode !== 'drawer'}
                    data-detail-scroll={mode === 'drawer' ? 'false' : undefined}
                    className="item-hierarchy-row-link"
                  >
                    <span className="item-hierarchy-key">
                      {projectCode}-{child.number}
                    </span>
                    <span className="item-hierarchy-title">{child.title}</span>
                  </Link>
                  <div className="item-hierarchy-row-meta">
                    <span className="app-chip">{scopeLabel(child.scope)}</span>
                    {child.estimateDays !== null && <span className="app-chip">{child.estimateDays} 天</span>}
                    <span className="ws-status-pill" data-category={child.statusCategory} data-status-color={color}>
                      <span className="ws-status-dot" data-status-color={color} aria-hidden="true" />
                      {child.statusName}
                    </span>
                    {child.assigneeName && <span className="item-hierarchy-assignee">{child.assigneeName}</span>}
                    {child.archivedAt && <span className="ws-badge ws-badge-archived">已归档</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          !item.parentId && <p className="item-collaboration-empty">暂无子工作项</p>
        )}

        {readOnly ? (
          <p className="item-collaboration-empty">
            {project.archivedAt ? '所属项目已归档，当前不可添加子任务。' : '已归档工作项不可添加子任务。'}
          </p>
        ) : item.parentId ? (
          <p className="item-collaboration-empty">当前工作项已是子工作项，仅支持两层层级，不可再添加子任务。</p>
        ) : (
          <div className="item-hierarchy-add">
            <form className="item-collaboration-controls" onSubmit={handleCreateChild}>
              <input
                className="app-input"
                aria-label="新子任务标题"
                placeholder="输入子任务标题"
                required
                maxLength={240}
                value={childTitle}
                disabled={pending}
                onChange={(event) => setChildTitle(event.currentTarget.value)}
              />
              <button
                type="submit"
                className="ws-btn"
                aria-label="+ 添加子任务"
                disabled={pending || !childTitle.trim()}
              >
                <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                添加子任务
              </button>
            </form>
            {currentIterationArchived && (
              <p className="item-collaboration-empty">当前迭代已归档，新子任务将创建在待办池。</p>
            )}
            <CreateItemDialog
              hideTrigger
              project={project}
              statuses={statuses}
              workflow={workflow}
              members={members}
              customFields={customFields}
              itemTemplates={itemTemplates}
              createAction={createItemInline.bind(null, projectId, writableScope)}
              externalOpen={childPrefill !== null}
              onExternalOpenChange={(nextOpen) => {
                if (!nextOpen) setChildPrefill(null);
              }}
              initialPrefill={childPrefill}
              onCreated={() => {
                setChildTitle('');
                onHierarchyChange?.();
                void getItemDetailAction(projectId, item.id).then((res) => {
                  if (res.ok) {
                    setUpdatedChildren({ previous: childrenItems, items: res.data.children });
                  }
                });
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

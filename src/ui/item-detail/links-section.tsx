'use client';

import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import {
  createWorkItemLinkAction,
  deleteWorkItemLinkAction,
  searchLinkCandidatesAction,
} from '@/actions/work-item-links';
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';
import type { Id, Scope } from '@/shared/contracts';
import {
  LINK_MAX_PER_ITEM,
  linkDirectionLabels,
  type LinkCandidate,
  type WorkItemLinkDirection,
  type WorkItemLinkItem,
} from '@/shared/work-item-links';
import type { WorkItem } from '@/shared/work-item-types';
import { typeLabels } from '@/ui/table/config';
import { resolveStatusColor } from '@/ui/workspace/status-colors';
import { notifySuccess } from '@/ui/workspace/toast';

type Props = {
  mode: 'page' | 'drawer';
  projectId: Id;
  item: WorkItem;
  links: WorkItemLinkItem[];
  readOnly?: boolean;
  onLinksChange: (links: WorkItemLinkItem[]) => void;
};

const directionOrder: readonly WorkItemLinkDirection[] = ['blocked_by', 'blocks', 'relates_to'];
const directionRank: Record<WorkItemLinkDirection, number> = {
  blocked_by: 1,
  blocks: 2,
  relates_to: 3,
};

function sortLinks(items: readonly WorkItemLinkItem[]): WorkItemLinkItem[] {
  return [...items].sort(
    (a, b) =>
      directionRank[a.direction] - directionRank[b.direction] ||
      a.target.number - b.target.number ||
      a.id.localeCompare(b.id),
  );
}

function scopeLabel(scope: Scope, iterationName: string | null): string {
  return scope.kind === 'backlog' ? '待办池' : (iterationName ?? '迭代');
}

/**
 * Work item links & dependency management panel grouped by relationship semantics.
 */
export function LinksSection({ mode, projectId, item, links, readOnly = false, onLinksChange }: Props) {
  const headingId = useId();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [direction, setDirection] = useState<WorkItemLinkDirection>('blocked_by');
  const [search, setSearch] = useState('');
  const [candidates, setCandidates] = useState<LinkCandidate[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const searchSeqRef = useRef(0);

  const atLimit = links.length >= LINK_MAX_PER_ITEM;

  function itemHref(targetId: Id): string {
    if (mode === 'drawer') {
      const next = new URLSearchParams(searchParams?.toString() ?? '');
      next.set('item', targetId);
      const qs = next.toString();
      const base = pathname ?? `/projects/${projectId}`;
      return qs ? `${base}?${qs}` : base;
    }
    return `/projects/${projectId}/items/${targetId}`;
  }

  async function loadCandidates(query: string, dir: WorkItemLinkDirection, cursor?: string) {
    const seq = ++searchSeqRef.current;
    setSearching(true);
    setError('');
    try {
      const res = await searchLinkCandidatesAction(projectId, {
        itemId: item.id,
        direction: dir,
        search: query,
        cursor,
      });
      if (seq !== searchSeqRef.current) return;
      if (!res.ok) {
        setError(res.error);
        if (!cursor) {
          setCandidates([]);
          setNextCursor(null);
        }
        return;
      }
      setCandidates((prev) => (cursor ? [...prev, ...res.candidates] : res.candidates));
      setNextCursor(res.nextCursor);
    } catch {
      if (seq !== searchSeqRef.current) return;
      setError('加载可关联工作项失败，请重试。');
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  }

  function closePicker() {
    searchSeqRef.current += 1;
    setError('');
    setSearching(false);
    setPopupOpen(false);
    setPickerOpen(false);
  }

  function handleOpenPicker() {
    setError('');
    setDirection('blocked_by');
    setSearch('');
    setCandidates([]);
    setNextCursor(null);
    setPickerOpen(true);
    setPopupOpen(true);
    void loadCandidates('', 'blocked_by');
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPopupOpen(true);
    void loadCandidates(search, direction);
  }

  function handleCreateLink(candidate: LinkCandidate) {
    setError('');
    startTransition(async () => {
      try {
        const res = await createWorkItemLinkAction(projectId, {
          itemId: item.id,
          targetItemId: candidate.id,
          direction,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        onLinksChange(sortLinks([...links, res.link]));
        closePicker();
        notifySuccess('已添加工作项关联');
        router.refresh();
      } catch {
        setError('添加关联失败，请重试。');
      }
    });
  }

  function handleDeleteLink(link: WorkItemLinkItem) {
    setError('');
    startTransition(async () => {
      try {
        const res = await deleteWorkItemLinkAction(projectId, {
          itemId: item.id,
          linkId: link.id,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        onLinksChange(links.filter((entry) => entry.id !== link.id));
        notifySuccess('已移除关联');
        router.refresh();
      } catch {
        setError('移除关联失败，请重试。');
      }
    });
  }

  const groups = directionOrder
    .map((dir) => ({
      direction: dir,
      label: linkDirectionLabels[dir],
      items: links.filter((link) => link.direction === dir),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <section className="app-card item-collaboration-card" aria-labelledby={headingId}>
      <div className="app-card-header">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id={headingId} className="app-card-title">
            关联与依赖
          </h2>
          {links.length > 0 && (
            <span className="app-chip tabular-nums" aria-label="关联总数">
              {links.length}
            </span>
          )}
        </div>
        {!readOnly && !pickerOpen && !atLimit && (
          <button
            type="button"
            className="ws-btn"
            aria-label="+ 添加关联"
            disabled={pending}
            onClick={handleOpenPicker}
          >
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
            添加关联
          </button>
        )}
      </div>

      <div className="app-card-body item-collaboration-body">
        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}

        {!readOnly && atLimit && (
          <p className="m-0 text-xs text-[var(--ws-text-muted)]">
            已达单工作项关联上限（{LINK_MAX_PER_ITEM} 条），移除旧关联后可继续添加。
          </p>
        )}

        {!readOnly && pickerOpen && (
          <div className="flex flex-col gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-2.5 sm:flex-row sm:items-center">
            <select
              aria-label="关联方向"
              className="app-select h-[34px] shrink-0 text-[13px] sm:w-[11.5rem]"
              value={direction}
              disabled={pending}
              onChange={(event) => {
                const nextDirection = event.currentTarget.value as WorkItemLinkDirection;
                setDirection(nextDirection);
                setCandidates([]);
                setNextCursor(null);
                setPopupOpen(true);
                void loadCandidates(search, nextDirection);
              }}
            >
              {directionOrder.map((dir) => (
                <option key={dir} value={dir}>
                  {linkDirectionLabels[dir]}
                </option>
              ))}
            </select>

            <div className="min-w-0 flex-1">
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
                    void loadCandidates(nextQuery, direction);
                  }
                }}
                onValueChange={(nextId) => {
                  if (!nextId) return;
                  const matched = candidates.find((c) => c.id === nextId);
                  if (matched) handleCreateLink(matched);
                }}
              >
                <form className="flex flex-wrap items-center gap-2" onSubmit={handleSearchSubmit}>
                  <ComboboxInput
                    aria-label="搜索关联工作项"
                    placeholder="搜索标题或编号（如 DEV-1）"
                    className="h-[34px] min-w-[9rem] flex-1"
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

                <ComboboxContent className="min-w-[min(26rem,calc(100vw-2rem))]">
                  {searching && candidates.length === 0 ? (
                    <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">正在搜索候选工作项...</p>
                  ) : candidates.length === 0 ? (
                    <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">暂无可关联的未归档工作项</p>
                  ) : (
                    <>
                      <ComboboxList>
                        {candidates.map((candidate) => (
                          <ComboboxItem key={candidate.id} value={candidate.id} disabled={pending}>
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                                {candidate.shortNumber}
                              </span>
                              <span className="truncate font-medium">{candidate.title}</span>
                              <span className="app-chip shrink-0">
                                {scopeLabel(candidate.scope, candidate.iterationName)}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">{candidate.statusName}</span>
                            </span>
                          </ComboboxItem>
                        ))}
                      </ComboboxList>
                      {nextCursor && (
                        <div className="mt-1 border-t border-[var(--ws-border)] pt-1 text-center">
                          <button
                            type="button"
                            className="ws-btn h-7 w-full justify-center text-xs"
                            disabled={searching || pending}
                            onClick={() => void loadCandidates(search, direction, nextCursor)}
                          >
                            {searching ? '加载中…' : '加载更多候选'}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </ComboboxContent>
              </Combobox>
            </div>
          </div>
        )}

        {groups.length === 0 ? (
          <p className="item-collaboration-empty">
            {readOnly ? '暂无关联工作项' : '暂无关联工作项，可点击「+ 添加关联」建立前置依赖或普通关联'}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map((group) => (
              <div key={group.direction} className="flex flex-col gap-1.5">
                <h3 className="m-0 flex items-center gap-1.5 text-xs font-semibold text-[var(--ws-text-secondary)]">
                  <span>{group.label}</span>
                  <span className="font-normal text-[var(--ws-text-muted)] tabular-nums">({group.items.length})</span>
                </h3>
                <ul className="m-0 flex list-none flex-col divide-y divide-[var(--ws-border)] rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface)] p-0">
                  {group.items.map((link) => {
                    const color = resolveStatusColor(link.target.statusColor, link.target.statusCategory);
                    const isArchived = link.target.archivedAt !== null;
                    return (
                      <li
                        key={link.id}
                        className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2"
                        data-archived={isArchived || undefined}
                      >
                        <Link
                          href={itemHref(link.target.id)}
                          scroll={mode !== 'drawer'}
                          data-detail-scroll={mode === 'drawer' ? 'false' : undefined}
                          className="group flex min-w-[12rem] flex-1 items-center gap-2 text-inherit no-underline"
                        >
                          <span className="shrink-0 font-mono text-xs font-medium text-[var(--ws-text-muted)]">
                            {link.target.shortNumber}
                          </span>
                          <span
                            className={
                              isArchived
                                ? 'min-w-0 truncate text-[13px] font-medium text-[var(--ws-text-muted)] group-hover:text-[var(--ws-primary)] group-hover:underline'
                                : 'min-w-0 truncate text-[13px] font-medium text-[var(--ws-text)] group-hover:text-[var(--ws-primary)] group-hover:underline'
                            }
                          >
                            {link.target.title}
                          </span>
                        </Link>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <span
                            className="ws-status-pill"
                            data-category={link.target.statusCategory}
                            data-status-color={color}
                          >
                            <span className="ws-status-dot" data-status-color={color} aria-hidden="true" />
                            {link.target.statusName}
                          </span>
                          <span className="app-chip">{typeLabels[link.target.type]}</span>
                          <span className="app-chip">{scopeLabel(link.target.scope, link.target.iterationName)}</span>
                          {isArchived && <span className="ws-badge ws-badge-archived">已归档</span>}
                          {!readOnly && (
                            <button
                              type="button"
                              aria-label={`移除关联 ${link.target.shortNumber}`}
                              disabled={pending}
                              onClick={() => handleDeleteLink(link)}
                              className="inline-flex h-6 cursor-pointer items-center rounded border border-transparent bg-transparent px-1.5 text-xs text-[var(--ws-danger-fg)] transition-colors hover:border-[var(--ws-danger-border)] hover:bg-[var(--ws-danger-bg)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              移除
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

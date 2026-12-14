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
  type LinkCandidate,
  type WorkItemLinkDirection,
  type WorkItemLinkItem,
} from '@/shared/work-item-links';
import type { WorkItem } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';
import type { DetailT } from './detail-i18n';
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

function scopeLabel(scope: Scope, iterationName: string | null, t: DetailT): string {
  return scope.kind === 'backlog' ? t('dtl.scope.backlog') : (iterationName ?? t('dtl.scope.iteration'));
}

/**
 * Work item links & dependency management panel grouped by relationship semantics.
 */
export function LinksSection({ mode, projectId, item, links, readOnly = false, onLinksChange }: Props) {
  const { t } = useLocale();
  const typeLabels = getTypeLabelsT(t);
  const linkDirectionLabels: Record<WorkItemLinkDirection, string> = {
    blocked_by: t('dtl.link.dir.blocked_by'),
    blocks: t('dtl.link.dir.blocks'),
    relates_to: t('dtl.link.dir.relates_to'),
  };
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
      setError(t('dtl.link.loadFailed'));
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
        notifySuccess(t('dtl.link.added'));
        router.refresh();
      } catch {
        setError(t('dtl.link.addFailed'));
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
        notifySuccess(t('dtl.link.removed'));
        router.refresh();
      } catch {
        setError(t('dtl.link.removeFailed'));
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
            {t('dtl.link.heading')}
          </h2>
          {links.length > 0 && (
            <span className="app-chip tabular-nums" aria-label={t('dtl.link.totalAria')}>
              {links.length}
            </span>
          )}
        </div>
        {!readOnly && !pickerOpen && !atLimit && (
          <button
            type="button"
            className="ws-btn"
            aria-label={t('dtl.link.addAria')}
            disabled={pending}
            onClick={handleOpenPicker}
          >
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('dtl.link.add')}
          </button>
        )}
      </div>

      <div className="app-card-body item-collaboration-body @container">
        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}

        {!readOnly && atLimit && (
          <p className="m-0 text-xs text-[var(--ws-text-muted)]">{t('dtl.link.limit', { max: LINK_MAX_PER_ITEM })}</p>
        )}

        {!readOnly && pickerOpen && (
          <div className="grid grid-cols-1 gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-surface-subtle)] p-2.5 @min-[38rem]:grid-cols-[14rem_minmax(0,1fr)]">
            <select
              aria-label={t('dtl.link.directionAria')}
              className="app-select h-[34px] w-full text-[13px]"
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

            <div className="min-w-0">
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
                    aria-label={t('dtl.link.searchAria')}
                    placeholder={t('dtl.link.searchPlaceholder')}
                    className="h-[34px] min-w-[9rem] flex-1"
                    disabled={pending}
                  />
                  <button type="submit" className="ws-btn" disabled={pending || searching}>
                    <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                    {t('dtl.search')}
                  </button>
                  <button type="button" className="ws-btn" disabled={pending} onClick={closePicker}>
                    {t('dtl.cancel')}
                  </button>
                </form>

                <ComboboxContent className="min-w-[min(26rem,calc(100vw-2rem))]">
                  {searching && candidates.length === 0 ? (
                    <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">{t('dtl.link.searching')}</p>
                  ) : candidates.length === 0 ? (
                    <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                      {t('dtl.link.noCandidates')}
                    </p>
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
                                {scopeLabel(candidate.scope, candidate.iterationName, t)}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {statusLabel(candidate.statusName, t)}
                              </span>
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
                            {searching ? t('dtl.loading') : t('dtl.link.loadMore')}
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
          <p className="item-collaboration-empty">{readOnly ? t('dtl.link.emptyReadOnly') : t('dtl.link.empty')}</p>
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
                            {statusLabel(link.target.statusName, t)}
                          </span>
                          <span className="app-chip">{typeLabels[link.target.type]}</span>
                          <span className="app-chip">
                            {scopeLabel(link.target.scope, link.target.iterationName, t)}
                          </span>
                          {isArchived && <span className="ws-badge ws-badge-archived">{t('dtl.archived')}</span>}
                          {!readOnly && (
                            <button
                              type="button"
                              aria-label={t('dtl.link.removeAria', { key: link.target.shortNumber })}
                              disabled={pending}
                              onClick={() => handleDeleteLink(link)}
                              className="inline-flex h-6 cursor-pointer items-center rounded border border-transparent bg-transparent px-1.5 text-xs text-[var(--ws-danger-fg)] transition-colors hover:border-[var(--ws-danger-border)] hover:bg-[var(--ws-danger-bg)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {t('dtl.remove')}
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

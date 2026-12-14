'use client';

import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { searchParentCandidatesAction } from '@/actions/project';
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ParentCandidate } from '@/server/work-items/hierarchy';
import type { Id, Scope } from '@/shared/contracts';
import type { TableRow } from '@/shared/view-config';
import type { Iteration } from '@/shared/work-item-types';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';

export type BulkMoveMode = 'scope' | 'parent' | 'unlink';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: Id;
  projectCode: string;
  currentScope: Scope;
  iterations: Iteration[];
  pickedRows: readonly TableRow[];
  pending: boolean;
  initialMode?: BulkMoveMode;
  onMoveScope: (target: Scope) => Promise<{ ok: boolean; error?: string }>;
  onReparent: (parentId: Id | null, syncScopeWithParent: boolean) => Promise<{ ok: boolean; error?: string }>;
};

const tabClass = (active: boolean) => `ws-btn h-8 px-3 text-xs ${active ? 'ws-btn-primary' : ''}`;

export function BulkMoveDialog({
  open,
  onOpenChange,
  projectId,
  projectCode,
  currentScope,
  iterations,
  pickedRows,
  pending,
  initialMode = 'scope',
  onMoveScope,
  onReparent,
}: Props) {
  const { t } = useLocale();
  const [prevOpen, setPrevOpen] = useState(open);
  const [mode, setMode] = useState<BulkMoveMode>(initialMode);
  const [error, setError] = useState<string | null>(null);

  const [targetScopeId, setTargetScopeId] = useState('');
  const [search, setSearch] = useState('');
  const [popupOpen, setPopupOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [candidatesFetched, setCandidatesFetched] = useState(false);
  const [candidates, setCandidates] = useState<ParentCandidate[]>([]);
  const [selectedParent, setSelectedParent] = useState<ParentCandidate | null>(null);
  const [syncScopeWithParent, setSyncScopeWithParent] = useState(true);
  const searchSeqRef = useRef(0);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setMode(initialMode);
      setError(null);
      setTargetScopeId('');
      setSearch('');
      setPopupOpen(false);
      setSearching(false);
      setCandidatesFetched(false);
      setCandidates([]);
      setSelectedParent(null);
      setSyncScopeWithParent(true);
    }
  }

  const pickedIdSet = useMemo(() => new Set(pickedRows.map((row) => row.id)), [pickedRows]);
  const iterationById = useMemo(() => new Map(iterations.map((iter) => [iter.id, iter])), [iterations]);

  const scopeOptions = useMemo(() => {
    const list: Array<{ id: string; name: string }> = [];
    if (currentScope.kind !== 'backlog') list.push({ id: 'backlog', name: t('tbl.bulk.backlog') });
    for (const iter of iterations) {
      if (iter.archivedAt) continue;
      if (currentScope.kind === 'iteration' && currentScope.iterationId === iter.id) continue;
      list.push({ id: iter.id, name: iter.name });
    }
    return list;
  }, [currentScope, iterations, t]);

  const hasParentRows = useMemo(() => pickedRows.some((row) => row.childProgress !== null), [pickedRows]);

  const targetParentIterationArchived = useMemo(() => {
    if (!selectedParent || selectedParent.scope.kind !== 'iteration') return false;
    return Boolean(iterationById.get(selectedParent.scope.iterationId)?.archivedAt);
  }, [iterationById, selectedParent]);

  const scopeLabel = (scope: Scope) =>
    scope.kind === 'backlog'
      ? t('tbl.bulk.backlog')
      : (iterationById.get(scope.iterationId)?.name ?? t('tbl.bulk.iteration'));

  const loadCandidates = useCallback(
    async (query: string) => {
      const seq = ++searchSeqRef.current;
      setCandidatesFetched(true);
      setSearching(true);
      setError(null);
      try {
        const res = await searchParentCandidatesAction(projectId, undefined, query);
        if (seq !== searchSeqRef.current) return;
        if (!res.ok) {
          setError(res.error);
          setCandidates([]);
          return;
        }
        setCandidates(res.items.filter((item) => !pickedIdSet.has(item.id)));
      } catch {
        if (seq !== searchSeqRef.current) return;
        setError(t('tbl.bulk.errLoadParents'));
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    },
    [pickedIdSet, projectId, t],
  );

  useEffect(() => {
    if (!open) {
      searchSeqRef.current += 1;
      return;
    }
    if (mode !== 'parent' || candidatesFetched) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void loadCandidates('');
    });
    return () => {
      cancelled = true;
    };
  }, [candidatesFetched, loadCandidates, mode, open]);

  function handleModeSwitch(nextMode: BulkMoveMode) {
    setMode(nextMode);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    if (mode === 'scope') {
      if (!targetScopeId) {
        setError(t('tbl.bulk.errPickScope'));
        return;
      }
      const target: Scope =
        targetScopeId === 'backlog' ? { kind: 'backlog' } : { kind: 'iteration', iterationId: targetScopeId };
      const res = await onMoveScope(target);
      if (!res.ok) {
        setError(res.error ?? t('tbl.bulk.errMove'));
        return;
      }
      onOpenChange(false);
      return;
    }

    if (mode === 'parent') {
      if (hasParentRows) {
        setError(t('tbl.bulk.errHasChildren'));
        return;
      }
      if (!selectedParent) {
        setError(t('tbl.bulk.errPickParent'));
        return;
      }
      const effectiveSync = !targetParentIterationArchived && syncScopeWithParent;
      const res = await onReparent(selectedParent.id, effectiveSync);
      if (!res.ok) {
        setError(res.error ?? t('tbl.bulk.errReparent'));
        return;
      }
      onOpenChange(false);
      return;
    }

    const res = await onReparent(null, false);
    if (!res.ok) {
      setError(res.error ?? t('tbl.bulk.errUnlink'));
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={open} preventClose={pending} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {pickedRows.length === 1
                ? t('tbl.bulk.moveTitleOne', { key: `${projectCode}-${pickedRows[0].number}` })
                : t('tbl.bulk.moveTitleMany', { n: pickedRows.length })}
            </DialogTitle>
            <button
              type="button"
              className="ws-btn h-7 px-2"
              aria-label={t('tbl.bulk.close')}
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              <X size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4.5 py-4">
            {error && (
              <p role="alert" className="ws-alert m-0">
                {error}
              </p>
            )}

            <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('tbl.bulk.moveMethod')}>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'scope'}
                className={tabClass(mode === 'scope')}
                disabled={pending}
                onClick={() => handleModeSwitch('scope')}
              >
                {t('tbl.bulk.tabScope')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'parent'}
                className={tabClass(mode === 'parent')}
                disabled={pending}
                onClick={() => handleModeSwitch('parent')}
              >
                {t('tbl.bulk.tabParent')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'unlink'}
                className={tabClass(mode === 'unlink')}
                disabled={pending}
                onClick={() => handleModeSwitch('unlink')}
              >
                {t('tbl.bulk.tabUnlink')}
              </button>
            </div>

            {mode === 'scope' && (
              <label className="flex flex-col gap-1.5 text-[13px] font-medium text-foreground">
                {t('tbl.bulk.targetScope')}
                {scopeOptions.length === 0 ? (
                  <p className="m-0 text-xs font-normal text-muted-foreground">{t('tbl.bulk.noScopes')}</p>
                ) : (
                  <select
                    aria-label={t('tbl.bulk.ariaTargetScope')}
                    className="h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground"
                    value={targetScopeId}
                    disabled={pending}
                    onChange={(event) => setTargetScopeId(event.currentTarget.value)}
                  >
                    <option value="">{t('tbl.bulk.pickTargetScope')}</option>
                    {scopeOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            )}

            {mode === 'parent' && (
              <div className="flex flex-col gap-3">
                {hasParentRows && (
                  <p className="m-0 rounded-[var(--ws-radius-sm)] border border-[var(--ws-warn-border)] bg-[var(--ws-warn-bg)] px-3 py-2 text-xs text-[var(--ws-warn-fg)]">
                    {t('tbl.bulk.twoLevelWarn')}
                  </p>
                )}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium text-foreground">{t('tbl.bulk.targetParent')}</span>
                  <Combobox
                    open={popupOpen}
                    onOpenChange={setPopupOpen}
                    filter={null}
                    inputValue={search}
                    value={selectedParent?.id ?? null}
                    disabled={pending}
                    onInputValueChange={(nextQuery, details) => {
                      setSearch(nextQuery);
                      if (
                        details.reason === 'input-change' ||
                        details.reason === 'input-clear' ||
                        (nextQuery === '' && selectedParent !== null)
                      ) {
                        setSelectedParent(null);
                        setPopupOpen(true);
                        void loadCandidates(nextQuery);
                      }
                    }}
                    onValueChange={(nextId) => {
                      if (!nextId) return;
                      const matched = candidates.find((c) => c.id === nextId);
                      if (matched) {
                        setSelectedParent(matched);
                        setSearch(`${projectCode}-${matched.number} · ${matched.title}`);
                        setPopupOpen(false);
                      }
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <ComboboxInput
                        aria-label={t('tbl.bulk.ariaSearchParent')}
                        placeholder={t('tbl.bulk.searchParentPlaceholder', { example: `${projectCode}-1` })}
                        className="h-9 flex-1"
                        disabled={pending}
                        onFocus={() => {
                          setPopupOpen(true);
                          if (candidates.length === 0) void loadCandidates(search);
                        }}
                      />
                      <button
                        type="button"
                        className="ws-btn h-9"
                        disabled={pending || searching}
                        onClick={() => {
                          setPopupOpen(true);
                          void loadCandidates(search);
                        }}
                      >
                        <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                        {t('tbl.bulk.search')}
                      </button>
                    </div>
                    <ComboboxContent className="min-w-[min(26rem,calc(100vw-3rem))]">
                      {searching ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                          {t('tbl.bulk.searching')}
                        </p>
                      ) : candidates.length === 0 ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                          {t('tbl.bulk.noCandidates')}
                        </p>
                      ) : (
                        <ComboboxList>
                          {candidates.map((candidate) => (
                            <ComboboxItem key={candidate.id} value={candidate.id} disabled={pending}>
                              <span className="inline-flex min-w-0 items-center gap-2">
                                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                                  {projectCode}-{candidate.number}
                                </span>
                                <span className="truncate font-medium">{candidate.title}</span>
                                <span className="app-chip shrink-0">{scopeLabel(candidate.scope)}</span>
                                <span className="shrink-0 text-xs text-muted-foreground">
                                  {statusLabel(candidate.statusName, t)}
                                </span>
                              </span>
                            </ComboboxItem>
                          ))}
                        </ComboboxList>
                      )}
                    </ComboboxContent>
                  </Combobox>
                </div>

                {selectedParent && (
                  <div className="rounded-[var(--ws-radius-sm)] border border-border bg-secondary px-3 py-2 text-xs text-foreground">
                    {t('tbl.bulk.selectedParent')}
                    <strong className="font-mono">
                      {projectCode}-{selectedParent.number}
                    </strong>{' '}
                    {t('tbl.bulk.parentScope', {
                      title: selectedParent.title,
                      scope: scopeLabel(selectedParent.scope),
                    })}
                  </div>
                )}

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={!targetParentIterationArchived && syncScopeWithParent}
                    disabled={pending || targetParentIterationArchived}
                    onChange={(event) => setSyncScopeWithParent(event.currentTarget.checked)}
                  />
                  {t('tbl.bulk.syncScope')}
                </label>
                {targetParentIterationArchived && (
                  <p className="m-0 text-xs text-muted-foreground">{t('tbl.bulk.parentArchived')}</p>
                )}
              </div>
            )}

            {mode === 'unlink' && (
              <p className="m-0 text-sm text-muted-foreground">{t('tbl.bulk.unlinkDesc', { n: pickedRows.length })}</p>
            )}
          </div>
          <DialogFooter>
            <button type="button" className="ws-btn" disabled={pending} onClick={() => onOpenChange(false)}>
              {t('tbl.bulk.cancel')}
            </button>
            <button
              type="submit"
              className="ws-btn ws-btn-primary"
              disabled={
                pending ||
                (mode === 'scope' && scopeOptions.length === 0) ||
                (mode === 'parent' &&
                  (hasParentRows ||
                    (candidatesFetched && !searching && candidates.length === 0 && !selectedParent && !search.trim())))
              }
            >
              {t('tbl.bulk.confirmMove')}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

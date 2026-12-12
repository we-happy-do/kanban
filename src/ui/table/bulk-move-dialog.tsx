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
    if (currentScope.kind !== 'backlog') list.push({ id: 'backlog', name: '待办池' });
    for (const iter of iterations) {
      if (iter.archivedAt) continue;
      if (currentScope.kind === 'iteration' && currentScope.iterationId === iter.id) continue;
      list.push({ id: iter.id, name: iter.name });
    }
    return list;
  }, [currentScope, iterations]);

  const hasParentRows = useMemo(() => pickedRows.some((row) => row.childProgress !== null), [pickedRows]);

  const targetParentIterationArchived = useMemo(() => {
    if (!selectedParent || selectedParent.scope.kind !== 'iteration') return false;
    return Boolean(iterationById.get(selectedParent.scope.iterationId)?.archivedAt);
  }, [iterationById, selectedParent]);

  const scopeLabel = (scope: Scope) =>
    scope.kind === 'backlog' ? '待办池' : (iterationById.get(scope.iterationId)?.name ?? '迭代');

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
        setError('加载候选父工作项失败，请重试。');
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    },
    [pickedIdSet, projectId],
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
        setError('请选择目标迭代或待办池。');
        return;
      }
      const target: Scope =
        targetScopeId === 'backlog' ? { kind: 'backlog' } : { kind: 'iteration', iterationId: targetScopeId };
      const res = await onMoveScope(target);
      if (!res.ok) {
        setError(res.error ?? '迁移失败，请重试。');
        return;
      }
      onOpenChange(false);
      return;
    }

    if (mode === 'parent') {
      if (hasParentRows) {
        setError('所选包含已有子工作项的父工作项，无法迁移到其他父任务名下。');
        return;
      }
      if (!selectedParent) {
        setError('请先搜索并选择一个目标父工作项。');
        return;
      }
      const effectiveSync = !targetParentIterationArchived && syncScopeWithParent;
      const res = await onReparent(selectedParent.id, effectiveSync);
      if (!res.ok) {
        setError(res.error ?? '迁移到父工作项失败，请重试。');
        return;
      }
      onOpenChange(false);
      return;
    }

    const res = await onReparent(null, false);
    if (!res.ok) {
      setError(res.error ?? '解除父工作项关联失败，请重试。');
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
                ? `迁移 ${projectCode}-${pickedRows[0].number}`
                : `批量迁移（已选 ${pickedRows.length} 项）`}
            </DialogTitle>
            <button
              type="button"
              className="ws-btn h-7 px-2"
              aria-label="关闭"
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

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="迁移方式">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'scope'}
                className={tabClass(mode === 'scope')}
                disabled={pending}
                onClick={() => handleModeSwitch('scope')}
              >
                迁移到迭代 / 待办池
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'parent'}
                className={tabClass(mode === 'parent')}
                disabled={pending}
                onClick={() => handleModeSwitch('parent')}
              >
                迁移到父任务
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'unlink'}
                className={tabClass(mode === 'unlink')}
                disabled={pending}
                onClick={() => handleModeSwitch('unlink')}
              >
                解除父任务关联
              </button>
            </div>

            {mode === 'scope' && (
              <label className="flex flex-col gap-1.5 text-[13px] font-medium text-foreground">
                目标范围
                {scopeOptions.length === 0 ? (
                  <p className="m-0 text-xs font-normal text-muted-foreground">暂无其他可迁移的未归档迭代或待办池。</p>
                ) : (
                  <select
                    aria-label="迁移目标范围"
                    className="h-9 w-full rounded-[var(--ws-radius-sm)] border border-[var(--ws-border-strong)] bg-card px-2.5 text-sm text-foreground"
                    value={targetScopeId}
                    disabled={pending}
                    onChange={(event) => setTargetScopeId(event.currentTarget.value)}
                  >
                    <option value="">选择目标范围</option>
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
                    所选包含已有子工作项的父工作项，仅支持两层层级，无法迁移到其他父任务名下。
                  </p>
                )}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-medium text-foreground">目标父工作项（同项目内，支持跨迭代）</span>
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
                        aria-label="搜索目标父工作项"
                        placeholder={`搜索父工作项标题或编号（如 ${projectCode}-1）`}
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
                        搜索
                      </button>
                    </div>
                    <ComboboxContent className="min-w-[min(26rem,calc(100vw-3rem))]">
                      {searching ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">正在搜索候选父工作项...</p>
                      ) : candidates.length === 0 ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted-foreground">
                          暂无可关联的未归档根工作项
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
                                <span className="shrink-0 text-xs text-muted-foreground">{candidate.statusName}</span>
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
                    已选目标父项：
                    <strong className="font-mono">
                      {projectCode}-{selectedParent.number}
                    </strong>{' '}
                    · {selectedParent.title}（所在范围：{scopeLabel(selectedParent.scope)}）
                  </div>
                )}

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={!targetParentIterationArchived && syncScopeWithParent}
                    disabled={pending || targetParentIterationArchived}
                    onChange={(event) => setSyncScopeWithParent(event.currentTarget.checked)}
                  />
                  同时迁移到目标父任务所在范围（迭代 / 待办池）
                </label>
                {targetParentIterationArchived && (
                  <p className="m-0 text-xs text-muted-foreground">
                    目标父任务所在迭代已归档，仅变更父子关系，不迁移迭代。
                  </p>
                )}
              </div>
            )}

            {mode === 'unlink' && (
              <p className="m-0 text-sm text-muted-foreground">
                将所选 {pickedRows.length} 个工作项的父工作项关联清空，转为独立根工作项（保留各自所在迭代与字段）。
              </p>
            )}
          </div>
          <DialogFooter>
            <button type="button" className="ws-btn" disabled={pending} onClick={() => onOpenChange(false)}>
              取消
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
              确认迁移
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

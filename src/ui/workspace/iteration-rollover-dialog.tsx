'use client';

import { Plus, RefreshCw, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { executeRolloverAction, loadRolloverPreviewAction } from '@/actions/project-rollover';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Id } from '@/shared/contracts';
import type { RolloverPreview, RolloverTarget } from '@/server/work-items/rollover';
import { DatePicker } from '@/ui/date/date-picker';
import { stepIsoDate } from '@/ui/date/date-utils';
import { typeLabels } from '@/ui/table/config';
import { formatIterationRange } from '@/shared/workspace-model';

type TargetMode = 'iteration' | 'backlog' | 'new_iteration';

type Props = {
  projectId: Id;
  projectCode?: string;
  iterationId: Id;
  iterationName: string;
  navigateOnSuccess?: boolean;
  className?: string;
};

export function IterationRolloverButton({
  projectId,
  projectCode,
  iterationId,
  iterationName,
  navigateOnSuccess = false,
  className = 'ws-btn',
}: Props) {
  const router = useRouter();
  const baseId = useId();
  const [open, setOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<RolloverPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<Id>>(() => new Set());
  const [targetMode, setTargetMode] = useState<TargetMode>('backlog');
  const [targetIterationId, setTargetIterationId] = useState<Id>('');
  const [newName, setNewName] = useState('');
  const [newStartsOn, setNewStartsOn] = useState('');
  const [newEndsOn, setNewEndsOn] = useState('');
  const [archiveSource, setArchiveSource] = useState(true);
  const [pending, startTransition] = useTransition();
  const fetchSeqRef = useRef(0);

  function initializeForm(data: RolloverPreview) {
    setSelectedIds(new Set(data.candidates.map((c) => c.id)));
    if (data.suggestedTarget.kind === 'iteration') {
      setTargetMode('iteration');
      setTargetIterationId(data.suggestedTarget.iterationId);
    } else {
      setTargetMode('backlog');
      setTargetIterationId(data.targetIterations[0]?.id ?? '');
    }
    setNewName('');
    setNewStartsOn(stepIsoDate(data.iteration.endsOn, 1));
    setNewEndsOn(stepIsoDate(data.iteration.endsOn, 14));
    setArchiveSource(true);
  }

  async function fetchPreview() {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await loadRolloverPreviewAction(projectId, iterationId);
      if (seq !== fetchSeqRef.current) return;
      if (!res.ok) {
        setPreview(null);
        setError(res.error);
        return;
      }
      setPreview(res.data);
      initializeForm(res.data);
    } catch {
      if (seq !== fetchSeqRef.current) return;
      setPreview(null);
      setError('加载迭代结转预览失败，请稍后重试。');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }

  function openDialog() {
    setPreview(null);
    setError(null);
    setOpen(true);
    void fetchPreview();
  }

  function closeDialog() {
    if (pending) return;
    fetchSeqRef.current += 1;
    setLoading(false);
    setError(null);
    setOpen(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      if (pending) return;
      fetchSeqRef.current += 1;
      setLoading(false);
      setError(null);
    }
    setOpen(nextOpen);
  }

  function toggleAll(checked: boolean) {
    if (!preview) return;
    setSelectedIds(checked ? new Set(preview.candidates.map((c) => c.id)) : new Set());
  }

  function toggleItem(id: Id, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;

    const zeroCandidates = preview.candidates.length === 0;
    const selected = zeroCandidates
      ? []
      : preview.candidates.filter((c) => selectedIds.has(c.id)).map((c) => ({ id: c.id, version: c.version }));
    const effectiveArchive = zeroCandidates ? true : archiveSource;

    if (selected.length === 0 && !effectiveArchive) {
      setError('请至少选择一个待结转工作项，或勾选归档当前迭代。');
      return;
    }

    let target: RolloverTarget = { kind: 'backlog' };
    if (selected.length > 0) {
      if (targetMode === 'iteration') {
        if (!targetIterationId) {
          setError('请选择目标迭代。');
          return;
        }
        target = { kind: 'iteration', iterationId: targetIterationId };
      } else if (targetMode === 'new_iteration') {
        const trimmedName = newName.trim();
        if (!trimmedName) {
          setError('请输入新建迭代的名称。');
          return;
        }
        if (!newStartsOn || !newEndsOn) {
          setError('请填写新建迭代的开始与结束日期。');
          return;
        }
        if (newEndsOn < newStartsOn) {
          setError('新建迭代的结束日期不能早于开始日期。');
          return;
        }
        target = { kind: 'new_iteration', name: trimmedName, startsOn: newStartsOn, endsOn: newEndsOn };
      } else {
        target = { kind: 'backlog' };
      }
    }

    setError(null);
    startTransition(async () => {
      try {
        const res = await executeRolloverAction(projectId, {
          sourceIterationId: preview.iteration.id,
          selected,
          target,
          archiveSource: effectiveArchive,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setError(null);
        setOpen(false);
        if (navigateOnSuccess && res.data.moved > 0) {
          const nextScope = res.data.targetScope.kind === 'backlog' ? 'backlog' : res.data.targetScope.iterationId;
          router.push(`/projects/${projectId}?scope=${nextScope}`);
          router.refresh();
        } else {
          router.refresh();
        }
      } catch {
        setError('结转失败，请刷新后重试。');
      }
    });
  }

  const allChecked = Boolean(
    preview && preview.candidates.length > 0 && selectedIds.size === preview.candidates.length,
  );
  const canSubmit =
    Boolean(preview) &&
    !loading &&
    !pending &&
    (preview!.candidates.length === 0 || selectedIds.size > 0 || archiveSource);

  const submitLabel = pending
    ? '处理中...'
    : preview && (preview.candidates.length === 0 || selectedIds.size === 0)
      ? '确认归档迭代'
      : '确认结转';

  return (
    <>
      <button type="button" className={className} onClick={openDialog}>
        <RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />
        结束并结转
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent className="ws-rollover-dialog w-[min(44rem,calc(100vw-1.5rem))]">
          <form onSubmit={handleSubmit} className="ws-rollover-form">
            <DialogHeader>
              <DialogTitle>结束并结转「{preview?.iteration.name ?? iterationName}」</DialogTitle>
              <button
                type="button"
                className="ws-btn ws-dialog-close"
                aria-label="关闭"
                disabled={pending}
                onClick={closeDialog}
              >
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </DialogHeader>

            <div className="ws-dialog-body ws-rollover-body" tabIndex={0}>
              {error && (
                <p role="alert" className="ws-alert m-0">
                  {error}
                </p>
              )}

              {loading && <p className="ws-rollover-loading">正在加载迭代统计与待结转工作项...</p>}

              {!loading && preview && (
                <>
                  <div className="ws-rollover-summary" aria-label="迭代完成统计">
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">已完成</span>
                      <strong className="ws-rollover-stat-value">{preview.completedCount}</strong>
                    </div>
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">待结转</span>
                      <strong className="ws-rollover-stat-value">{preview.incompleteCount}</strong>
                    </div>
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">完成率</span>
                      <strong className="ws-rollover-stat-value">
                        {preview.completionRate === null ? '—' : `${Math.round(preview.completionRate * 100)}%`}
                      </strong>
                    </div>
                  </div>

                  {preview.candidates.length === 0 ? (
                    <div className="ws-rollover-empty">
                      <p className="ws-rollover-empty-title">当前迭代没有未完成的工作项</p>
                      <p className="ws-rollover-empty-desc">
                        所有活跃工作项均已完成（或迭代为空），无需迁移工作项，确认后将直接归档「{preview.iteration.name}
                        」。
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="ws-rollover-section">
                        <div className="ws-rollover-section-head">
                          <span className="ws-rollover-section-title">选择要结转的未完成工作项</span>
                          <span className="ws-rollover-section-meta">
                            已选 {selectedIds.size} / {preview.candidates.length} 项
                          </span>
                        </div>
                        <div className="ws-rollover-table-wrap" tabIndex={0}>
                          <table className="ws-rollover-table">
                            <thead>
                              <tr>
                                <th className="ws-rollover-col-check">
                                  <input
                                    type="checkbox"
                                    aria-label="全选待结转工作项"
                                    checked={allChecked}
                                    disabled={pending}
                                    onChange={(e) => toggleAll(e.currentTarget.checked)}
                                  />
                                </th>
                                <th>工作项</th>
                                <th>类型</th>
                                <th>状态</th>
                                <th>负责人</th>
                                <th>截止日期</th>
                              </tr>
                            </thead>
                            <tbody>
                              {preview.candidates.map((item) => {
                                const checked = selectedIds.has(item.id);
                                const itemCode = projectCode ? `${projectCode}-${item.number}` : `#${item.number}`;
                                return (
                                  <tr key={item.id}>
                                    <td className="ws-rollover-col-check">
                                      <input
                                        type="checkbox"
                                        aria-label={`选择 ${itemCode} ${item.title}`}
                                        checked={checked}
                                        disabled={pending}
                                        onChange={(e) => toggleItem(item.id, e.currentTarget.checked)}
                                      />
                                    </td>
                                    <td className="ws-rollover-col-title">
                                      <span className="ws-rollover-item-code">{itemCode}</span>
                                      <span className="ws-rollover-item-title">{item.title}</span>
                                    </td>
                                    <td>{typeLabels[item.type]}</td>
                                    <td>
                                      <span className="ws-status-pill" data-status-color={item.statusColor ?? 'slate'}>
                                        <span
                                          className="ws-status-dot"
                                          data-status-color={item.statusColor ?? 'slate'}
                                          aria-hidden="true"
                                        />
                                        {item.statusName}
                                      </span>
                                    </td>
                                    <td>{item.assigneeName ?? '未分配'}</td>
                                    <td className="ws-rollover-col-date">{item.dueDate ?? '—'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {selectedIds.size > 0 && (
                        <fieldset className="ws-rollover-targets" disabled={pending}>
                          <legend className="ws-rollover-section-title">结转目标</legend>

                          <label className="ws-rollover-radio-row">
                            <input
                              type="radio"
                              name="rolloverTargetMode"
                              value="iteration"
                              checked={targetMode === 'iteration'}
                              disabled={preview.targetIterations.length === 0}
                              onChange={() => setTargetMode('iteration')}
                            />
                            <span>已有未归档迭代</span>
                          </label>
                          {targetMode === 'iteration' && preview.targetIterations.length > 0 && (
                            <div className="ws-rollover-subpanel">
                              <select
                                className="ws-rollover-control"
                                aria-label="选择目标迭代"
                                value={targetIterationId}
                                onChange={(e) => setTargetIterationId(e.currentTarget.value)}
                              >
                                {preview.targetIterations.map((iter) => (
                                  <option key={iter.id} value={iter.id}>
                                    {iter.name}（{formatIterationRange(iter)}）
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <label className="ws-rollover-radio-row">
                            <input
                              type="radio"
                              name="rolloverTargetMode"
                              value="backlog"
                              checked={targetMode === 'backlog'}
                              onChange={() => setTargetMode('backlog')}
                            />
                            <span>退回待办池</span>
                          </label>

                          <label className="ws-rollover-radio-row">
                            <input
                              type="radio"
                              name="rolloverTargetMode"
                              value="new_iteration"
                              aria-label="+ 快速新建下一迭代"
                              checked={targetMode === 'new_iteration'}
                              onChange={() => setTargetMode('new_iteration')}
                            />
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                              快速新建下一迭代
                            </span>
                          </label>
                          {targetMode === 'new_iteration' && (
                            <div className="ws-rollover-subpanel ws-rollover-new-grid">
                              <label className="ws-rollover-field ws-rollover-field-wide">
                                <span>迭代名称</span>
                                <input
                                  type="text"
                                  className="ws-rollover-control"
                                  value={newName}
                                  maxLength={120}
                                  placeholder="例如：迭代 08"
                                  required
                                  onChange={(e) => setNewName(e.currentTarget.value)}
                                />
                              </label>
                              <div className="ws-rollover-field">
                                <label htmlFor={`${baseId}-starts-on`}>开始日期</label>
                                <DatePicker
                                  id={`${baseId}-starts-on`}
                                  value={newStartsOn}
                                  onChange={setNewStartsOn}
                                  ariaLabel="开始日期"
                                  disabled={pending}
                                />
                              </div>
                              <div className="ws-rollover-field">
                                <label htmlFor={`${baseId}-ends-on`}>结束日期</label>
                                <DatePicker
                                  id={`${baseId}-ends-on`}
                                  value={newEndsOn}
                                  onChange={setNewEndsOn}
                                  ariaLabel="结束日期"
                                  disabled={pending}
                                />
                              </div>
                            </div>
                          )}
                        </fieldset>
                      )}

                      <label className="ws-rollover-archive-check">
                        <input
                          type="checkbox"
                          checked={archiveSource}
                          disabled={pending}
                          onChange={(e) => setArchiveSource(e.currentTarget.checked)}
                        />
                        <span>结转完成后立即归档「{preview.iteration.name}」</span>
                      </label>
                    </>
                  )}
                </>
              )}
            </div>

            <DialogFooter>
              <button type="button" className="ws-btn" disabled={pending} onClick={closeDialog}>
                取消
              </button>
              {preview ? (
                <button type="submit" className="ws-btn ws-btn-primary" disabled={!canSubmit}>
                  {submitLabel}
                </button>
              ) : (
                !loading && (
                  <button type="button" className="ws-btn ws-btn-primary" onClick={() => void fetchPreview()}>
                    重试加载
                  </button>
                )
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

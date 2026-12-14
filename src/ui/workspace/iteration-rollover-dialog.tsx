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
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getTypeLabelsT } from '@/ui/table/config';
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
  const { t } = useLocale();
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
      setError(t('shl.wk.rlLoadFailed'));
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
      setError(t('shl.wk.rlSelectAtLeastOne'));
      return;
    }

    let target: RolloverTarget = { kind: 'backlog' };
    if (selected.length > 0) {
      if (targetMode === 'iteration') {
        if (!targetIterationId) {
          setError(t('shl.wk.rlSelectTarget'));
          return;
        }
        target = { kind: 'iteration', iterationId: targetIterationId };
      } else if (targetMode === 'new_iteration') {
        const trimmedName = newName.trim();
        if (!trimmedName) {
          setError(t('shl.wk.rlEnterName'));
          return;
        }
        if (!newStartsOn || !newEndsOn) {
          setError(t('shl.wk.rlFillDates'));
          return;
        }
        if (newEndsOn < newStartsOn) {
          setError(t('shl.wk.rlEndBeforeStart'));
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
        setError(t('shl.wk.rlFailed'));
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
    ? t('shl.wk.rlProcessing')
    : preview && (preview.candidates.length === 0 || selectedIds.size === 0)
      ? t('shl.wk.rlConfirmArchive')
      : t('shl.wk.rlConfirmRollover');

  return (
    <>
      <button type="button" className={className} onClick={openDialog}>
        <RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />
        {t('shl.wk.rlButton')}
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent className="ws-rollover-dialog w-[min(44rem,calc(100vw-1.5rem))]">
          <form onSubmit={handleSubmit} className="ws-rollover-form">
            <DialogHeader>
              <DialogTitle>{t('shl.wk.rlTitle', { name: preview?.iteration.name ?? iterationName })}</DialogTitle>
              <button
                type="button"
                className="ws-btn ws-dialog-close"
                aria-label={t('shl.wk.close')}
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

              {loading && <p className="ws-rollover-loading">{t('shl.wk.rlLoading')}</p>}

              {!loading && preview && (
                <>
                  <div className="ws-rollover-summary" aria-label={t('shl.wk.rlSummaryAria')}>
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">{t('shl.wk.rlStatDone')}</span>
                      <strong className="ws-rollover-stat-value">{preview.completedCount}</strong>
                    </div>
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">{t('shl.wk.rlStatPending')}</span>
                      <strong className="ws-rollover-stat-value">{preview.incompleteCount}</strong>
                    </div>
                    <div className="ws-rollover-stat">
                      <span className="ws-rollover-stat-label">{t('shl.wk.rlStatRate')}</span>
                      <strong className="ws-rollover-stat-value">
                        {preview.completionRate === null ? '—' : `${Math.round(preview.completionRate * 100)}%`}
                      </strong>
                    </div>
                  </div>

                  {preview.candidates.length === 0 ? (
                    <div className="ws-rollover-empty">
                      <p className="ws-rollover-empty-title">{t('shl.wk.rlNoOpen')}</p>
                      <p className="ws-rollover-empty-desc">
                        {t('shl.wk.rlNoOpenDesc', { name: preview.iteration.name })}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="ws-rollover-section">
                        <div className="ws-rollover-section-head">
                          <span className="ws-rollover-section-title">{t('shl.wk.rlPickItems')}</span>
                          <span className="ws-rollover-section-meta">
                            {t('shl.wk.rlSelectedCount', {
                              selected: selectedIds.size,
                              total: preview.candidates.length,
                            })}
                          </span>
                        </div>
                        <div className="ws-rollover-table-wrap" tabIndex={0}>
                          <table className="ws-rollover-table">
                            <thead>
                              <tr>
                                <th className="ws-rollover-col-check">
                                  <input
                                    type="checkbox"
                                    aria-label={t('shl.wk.rlSelectAll')}
                                    checked={allChecked}
                                    disabled={pending}
                                    onChange={(e) => toggleAll(e.currentTarget.checked)}
                                  />
                                </th>
                                <th>{t('shl.wk.rlColItem')}</th>
                                <th>{t('shl.wk.rlColType')}</th>
                                <th>{t('shl.wk.rlColStatus')}</th>
                                <th>{t('shl.wk.rlColAssignee')}</th>
                                <th>{t('shl.wk.rlColDue')}</th>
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
                                        aria-label={t('shl.wk.rlSelectItem', { code: itemCode, title: item.title })}
                                        checked={checked}
                                        disabled={pending}
                                        onChange={(e) => toggleItem(item.id, e.currentTarget.checked)}
                                      />
                                    </td>
                                    <td className="ws-rollover-col-title">
                                      <span className="ws-rollover-item-code">{itemCode}</span>
                                      <span className="ws-rollover-item-title">{item.title}</span>
                                    </td>
                                    <td>{getTypeLabelsT(t)[item.type]}</td>
                                    <td>
                                      <span className="ws-status-pill" data-status-color={item.statusColor ?? 'slate'}>
                                        <span
                                          className="ws-status-dot"
                                          data-status-color={item.statusColor ?? 'slate'}
                                          aria-hidden="true"
                                        />
                                        {statusLabel(item.statusName, t)}
                                      </span>
                                    </td>
                                    <td>{item.assigneeName ?? t('shl.wk.unassigned')}</td>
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
                          <legend className="ws-rollover-section-title">{t('shl.wk.rlTargetLegend')}</legend>

                          <label className="ws-rollover-radio-row">
                            <input
                              type="radio"
                              name="rolloverTargetMode"
                              value="iteration"
                              checked={targetMode === 'iteration'}
                              disabled={preview.targetIterations.length === 0}
                              onChange={() => setTargetMode('iteration')}
                            />
                            <span>{t('shl.wk.rlExisting')}</span>
                          </label>
                          {targetMode === 'iteration' && preview.targetIterations.length > 0 && (
                            <div className="ws-rollover-subpanel">
                              <select
                                className="ws-rollover-control"
                                aria-label={t('shl.wk.rlSelectTargetAria')}
                                value={targetIterationId}
                                onChange={(e) => setTargetIterationId(e.currentTarget.value)}
                              >
                                {preview.targetIterations.map((iter) => (
                                  <option key={iter.id} value={iter.id}>
                                    {t('app.qualifiedName', { name: iter.name, detail: formatIterationRange(iter) })}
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
                            <span>{t('shl.wk.rlBacklog')}</span>
                          </label>

                          <label className="ws-rollover-radio-row">
                            <input
                              type="radio"
                              name="rolloverTargetMode"
                              value="new_iteration"
                              aria-label={t('shl.wk.rlNewIterAria')}
                              checked={targetMode === 'new_iteration'}
                              onChange={() => setTargetMode('new_iteration')}
                            />
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Plus size={14} strokeWidth={1.75} aria-hidden="true" />
                              {t('shl.wk.rlNewIter')}
                            </span>
                          </label>
                          {targetMode === 'new_iteration' && (
                            <div className="ws-rollover-subpanel ws-rollover-new-grid">
                              <label className="ws-rollover-field ws-rollover-field-wide">
                                <span>{t('shl.wk.rlIterName')}</span>
                                <input
                                  type="text"
                                  className="ws-rollover-control"
                                  value={newName}
                                  maxLength={120}
                                  placeholder={t('shl.wk.rlIterPlaceholder')}
                                  required
                                  onChange={(e) => setNewName(e.currentTarget.value)}
                                />
                              </label>
                              <div className="ws-rollover-field">
                                <label htmlFor={`${baseId}-starts-on`}>{t('shl.wk.rlStartDate')}</label>
                                <DatePicker
                                  id={`${baseId}-starts-on`}
                                  value={newStartsOn}
                                  onChange={setNewStartsOn}
                                  ariaLabel={t('shl.wk.rlStartDate')}
                                  disabled={pending}
                                />
                              </div>
                              <div className="ws-rollover-field">
                                <label htmlFor={`${baseId}-ends-on`}>{t('shl.wk.rlEndDate')}</label>
                                <DatePicker
                                  id={`${baseId}-ends-on`}
                                  value={newEndsOn}
                                  onChange={setNewEndsOn}
                                  ariaLabel={t('shl.wk.rlEndDate')}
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
                        <span>{t('shl.wk.rlArchiveAfter', { name: preview.iteration.name })}</span>
                      </label>
                    </>
                  )}
                </>
              )}
            </div>

            <DialogFooter>
              <button type="button" className="ws-btn" disabled={pending} onClick={closeDialog}>
                {t('shl.wk.cancel')}
              </button>
              {preview ? (
                <button type="submit" className="ws-btn ws-btn-primary" disabled={!canSubmit}>
                  {submitLabel}
                </button>
              ) : (
                !loading && (
                  <button type="button" className="ws-btn ws-btn-primary" onClick={() => void fetchPreview()}>
                    {t('shl.wk.rlRetry')}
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

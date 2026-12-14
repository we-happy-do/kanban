'use client';

import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import { deleteProjectAction, loadProjectDeletionSummaryAction } from '@/actions/project-lifecycle';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ProjectRef } from '@/server/projects/access';
import type { ProjectDeletionSummary } from '@/server/projects/lifecycle';
import { useLocale } from '@/ui/i18n/locale-context';
import { notifySuccess } from '@/ui/workspace/toast';

export type DeleteProjectDialogProps = {
  project: Pick<ProjectRef, 'id' | 'code' | 'name'>;
  triggerLabel?: string;
  triggerClassName?: string;
  redirectTo?: string;
  onDeleted?: () => void;
};

export function DeleteProjectDialog({
  project,
  triggerLabel,
  triggerClassName = 'ws-btn app-btn-danger',
  redirectTo,
  onDeleted,
}: DeleteProjectDialogProps) {
  const router = useRouter();
  const { t } = useLocale();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<ProjectDeletionSummary | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function fetchSummary() {
    setLoading(true);
    setError(null);
    try {
      const res = await loadProjectDeletionSummaryAction(project.id);
      if (!res.ok) {
        setSummary(null);
        setError(res.error);
        return;
      }
      setSummary(res.data);
    } catch {
      setSummary(null);
      setError(t('shl.pj.summaryFailed'));
    } finally {
      setLoading(false);
    }
  }

  function openDialog() {
    setConfirmInput('');
    setSummary(null);
    setError(null);
    setOpen(true);
    void fetchSummary();
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && pending) return;
    if (!nextOpen) {
      setError(null);
      setConfirmInput('');
    }
    setOpen(nextOpen);
  }

  const codeMatched = confirmInput.trim() === project.code;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!codeMatched) return;
    setError(null);
    startTransition(async () => {
      try {
        const res = await deleteProjectAction(project.id, confirmInput.trim());
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setOpen(false);
        notifySuccess(t('shl.pj.deleted', { code: res.deleted.code, name: res.deleted.name }));
        onDeleted?.();
        if (redirectTo) {
          router.push(redirectTo);
        } else {
          router.refresh();
        }
      } catch {
        setError(t('shl.pj.deleteFailed'));
      }
    });
  }

  return (
    <>
      <button type="button" className={triggerClassName} onClick={openDialog}>
        <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
        {triggerLabel ?? t('shl.pj.deleteProject')}
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent>
          {open && (
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-destructive">
                  <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
                  {t('shl.pj.deleteForever')}
                </DialogTitle>
                <button
                  type="button"
                  className="ws-btn px-2"
                  aria-label={t('shl.pj.closeDialog')}
                  disabled={pending}
                  onClick={() => handleOpenChange(false)}
                >
                  <X size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </DialogHeader>
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                <div className="rounded-[var(--ws-radius-sm)] border border-danger-border bg-danger-surface px-3.5 py-3 text-sm text-destructive">
                  <p className="m-0 font-medium wrap-anywhere">
                    {t('shl.pj.delWarnPre', { name: project.name })}
                    <code>{project.code}</code>
                    {t('shl.pj.delWarnPost')}
                  </p>
                  <p className="mt-1 mb-0 text-xs leading-relaxed text-destructive">
                    {t('shl.pj.delDetailPre')} <code>{project.code}</code> {t('shl.pj.delDetailPost')}
                  </p>
                </div>

                {loading ? (
                  <p className="m-0 text-xs text-[var(--ws-text-secondary)]">{t('shl.pj.counting')}</p>
                ) : summary ? (
                  <dl className="m-0 grid grid-cols-2 gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">{t('shl.pj.activeItems')}</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeItems}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">{t('shl.pj.archivedItems')}</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.archivedItems}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">{t('shl.pj.iterations')}</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.iterations}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">{t('shl.pj.activeMembers')}</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeMembers}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">{t('shl.pj.activeTokens')}</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeTokens}</dd>
                    </div>
                  </dl>
                ) : null}

                <label className="app-field" htmlFor={inputId}>
                  <span className="app-label">
                    {t('shl.pj.confirmPre')} <code>{project.code}</code> {t('shl.pj.confirmPost')}
                  </span>
                  <input
                    id={inputId}
                    className="app-input"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    placeholder={project.code}
                    autoComplete="off"
                    disabled={pending}
                  />
                </label>

                {error && (
                  <p role="alert" className="ws-alert m-0">
                    {error}
                  </p>
                )}
              </div>
              <DialogFooter>
                <button type="button" className="ws-btn" disabled={pending} onClick={() => handleOpenChange(false)}>
                  {t('shl.pj.cancel')}
                </button>
                <button type="submit" className="ws-btn app-btn-danger" disabled={!codeMatched || pending}>
                  {pending ? t('shl.pj.deleting') : t('shl.pj.deleteForever')}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

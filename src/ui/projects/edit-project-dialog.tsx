'use client';

import { Pencil, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import { updateProjectProfileAction } from '@/actions/project-lifecycle';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ProjectRef } from '@/server/projects/access';
import type { ProjectColor } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';
import { notifySuccess } from '@/ui/workspace/toast';
import { ProjectColorPicker } from './project-color-picker';

export type EditProjectDialogProps = {
  project: ProjectRef;
  triggerLabel?: string;
  triggerClassName?: string;
  disabled?: boolean;
  disabledTitle?: string;
  onSaved?: (project: ProjectRef) => void;
};

export function EditProjectDialog({
  project,
  triggerLabel,
  triggerClassName = 'ws-btn',
  disabled = false,
  disabledTitle,
  onSaved,
}: EditProjectDialogProps) {
  const router = useRouter();
  const { t } = useLocale();
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [color, setColor] = useState<ProjectColor | null>(project.color);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openDialog() {
    setName(project.name);
    setDescription(project.description);
    setColor(project.color);
    setError(null);
    setOpen(true);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && pending) return;
    if (!nextOpen) setError(null);
    setOpen(nextOpen);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('shl.pj.nameRequired'));
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const res = await updateProjectProfileAction(project.id, {
          name: trimmedName,
          description: description.trim(),
          color,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setOpen(false);
        notifySuccess(t('shl.pj.updated', { code: res.project.code, name: res.project.name }));
        onSaved?.(res.project);
        router.refresh();
      } catch {
        setError(t('shl.pj.saveFailed'));
      }
    });
  }

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
        onClick={openDialog}
      >
        <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
        {triggerLabel ?? t('shl.pj.edit')}
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent>
          {open && (
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
              <DialogHeader>
                <DialogTitle>{t('shl.pj.editTitle')}</DialogTitle>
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
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4" tabIndex={0}>
                <div className="flex items-center justify-between rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] px-3 py-2 text-xs">
                  <span className="text-[var(--ws-text-secondary)]">{t('shl.pj.codeReadonly')}</span>
                  <span className="ws-project-code">{project.code}</span>
                </div>
                <label className="app-field" htmlFor={`${baseId}-name`}>
                  <span className="app-label">{t('shl.pj.name')}</span>
                  <input
                    id={`${baseId}-name`}
                    className="app-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={120}
                    required
                    disabled={pending}
                  />
                </label>
                <label className="app-field" htmlFor={`${baseId}-desc`}>
                  <span className="flex items-center justify-between">
                    <span className="app-label">{t('shl.pj.descOptional')}</span>
                    <span className="text-xs text-[var(--ws-text-secondary)]" aria-hidden="true">
                      {description.length}/500
                    </span>
                  </span>
                  <textarea
                    id={`${baseId}-desc`}
                    className="app-input min-h-[84px] resize-y py-2"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={500}
                    rows={3}
                    placeholder={t('shl.pj.descPlaceholder')}
                    disabled={pending}
                  />
                </label>
                <ProjectColorPicker value={color} onChange={setColor} disabled={pending} />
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
                <button type="submit" className="ws-btn ws-btn-primary" disabled={pending}>
                  {pending ? t('shl.pj.saving') : t('shl.pj.saveChanges')}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

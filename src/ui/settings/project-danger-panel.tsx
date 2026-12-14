'use client';

import { Archive, ArchiveRestore } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setProjectArchivedAction } from '@/actions/project-lifecycle';
import type { ProjectRef } from '@/server/projects/access';
import { useLocale } from '@/ui/i18n/locale-context';
import { DeleteProjectDialog } from '@/ui/projects/delete-project-dialog';
import { ConfirmActionButton } from '@/ui/settings/confirm-action-button';
import { notifySuccess } from '@/ui/workspace/toast';

export type ProjectDangerPanelProps = {
  project: ProjectRef;
  workspaceAdmin: boolean;
};

export function ProjectDangerPanel({ project, workspaceAdmin }: ProjectDangerPanelProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const isArchived = Boolean(project.archivedAt);

  function handleToggleArchive() {
    setError(null);
    const nextArchived = !isArchived;
    startTransition(async () => {
      try {
        const res = await setProjectArchivedAction(project.id, nextArchived);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        notifySuccess(nextArchived ? t('set.danger.archivedToast') : t('set.danger.restoredToast'));
        router.refresh();
      } catch {
        setError(nextArchived ? t('set.danger.archiveFailed') : t('set.danger.restoreFailed'));
      }
    });
  }

  return (
    <section className="app-card border-danger-border">
      <div className="app-card-header border-danger-border bg-danger-surface">
        <h2 className="app-card-title text-destructive">{t('set.danger.title')}</h2>
        <span className="text-xs text-destructive">{t('set.danger.hint')}</span>
      </div>
      <div className="app-card-body flex flex-col gap-4">
        <div className="flex flex-col items-start gap-3 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <h3 className="m-0 text-sm font-semibold text-[var(--ws-text)]">
              {isArchived ? t('set.danger.restoreHeading') : t('set.danger.archiveHeading')}
            </h3>
            <p className="mt-1 mb-0 text-xs leading-relaxed text-[var(--ws-text-secondary)]">
              {isArchived ? t('set.danger.restoreDesc') : t('set.danger.archiveDesc')}
            </p>
          </div>
          {isArchived ? (
            <button type="button" className="ws-btn shrink-0" disabled={pending} onClick={handleToggleArchive}>
              <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
              {pending ? t('set.danger.restoring') : t('set.danger.restoreBtn')}
            </button>
          ) : (
            <ConfirmActionButton
              triggerClassName="ws-btn shrink-0"
              disabled={pending}
              pending={pending}
              triggerLabel={
                <>
                  <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
                  {pending ? t('set.danger.archiving') : t('set.danger.archiveBtn')}
                </>
              }
              title={t('set.danger.confirmTitle')}
              description={t('set.danger.confirmDesc', { name: project.name, code: project.code })}
              confirmLabel={t('set.common.confirmArchive')}
              pendingLabel={t('set.danger.archiving')}
              onConfirm={handleToggleArchive}
            />
          )}
        </div>

        {error && (
          <p role="alert" className="ws-alert m-0">
            {error}
          </p>
        )}

        {workspaceAdmin && (
          <div className="flex flex-col items-start gap-3 rounded-[var(--ws-radius-sm)] border border-danger-border bg-danger-surface p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <h3 className="m-0 text-sm font-semibold text-destructive">{t('set.danger.deleteHeading')}</h3>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-destructive">{t('set.danger.deleteDesc')}</p>
            </div>
            <DeleteProjectDialog
              project={project}
              triggerLabel={t('set.danger.deleteHeading')}
              redirectTo="/projects"
            />
          </div>
        )}
      </div>
    </section>
  );
}

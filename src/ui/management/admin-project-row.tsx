'use client';

import { Archive, ArchiveRestore, FolderKanban } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { setProjectArchivedAction, updateWorkspaceProjectAdminAction } from '@/actions/project-lifecycle';
import type { ProjectRef } from '@/server/projects/access';
import type { Id, ProjectColor } from '@/shared/contracts';
import { DeleteProjectDialog } from '@/ui/projects/delete-project-dialog';
import { EditProjectDialog } from '@/ui/projects/edit-project-dialog';
import { resolveProjectColorBgClass } from '@/ui/projects/project-color-picker';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';
import { notifySuccess } from '@/ui/workspace/toast';
import { useLocale } from '@/ui/i18n/locale-context';

export type AdminProjectMember = {
  id: Id;
  displayName: string;
  ready: boolean;
};

export type AdminProjectRowProps = {
  project: ProjectRef;
  administrators: AdminProjectMember[];
  supplementSlot: ReactNode;
};

export function ProjectBadgeIcon({ color }: { color: ProjectColor | null | undefined }) {
  return (
    <span
      className={`inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] text-primary-foreground ${resolveProjectColorBgClass(color)}`}
      aria-hidden="true"
    >
      <FolderKanban size={14} strokeWidth={1.75} />
    </span>
  );
}

type ConfirmTarget =
  { kind: 'archive' } | { kind: 'demote'; admin: AdminProjectMember } | { kind: 'remove'; admin: AdminProjectMember };

export function AdminProjectRow({ project, administrators, supplementSlot }: AdminProjectRowProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [pending, startTransition] = useTransition();

  const readyAdminCount = administrators.filter((a) => a.ready).length;
  const isArchived = Boolean(project.archivedAt);

  function handleAdminChange(admin: AdminProjectMember, targetRole: 'member' | null) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await updateWorkspaceProjectAdminAction(project.id, admin.id, targetRole);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        notifySuccess(
          targetRole === 'member'
            ? t('adm.row.demoted', { name: admin.displayName, code: project.code })
            : t('adm.row.removed', { name: admin.displayName, code: project.code }),
        );
        router.refresh();
      } catch {
        setError(t('adm.row.adminUpdateFailed'));
      }
    });
  }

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
        notifySuccess(
          nextArchived
            ? t('adm.row.archivedToast', { code: project.code, name: project.name })
            : t('adm.row.restoredToast', { code: project.code, name: project.name }),
        );
        router.refresh();
      } catch {
        setError(nextArchived ? t('adm.row.archiveFailed') : t('adm.row.restoreFailed'));
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-border bg-secondary p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${resolveProjectColorBgClass(project.color)}`}
                aria-hidden="true"
              />
              <span className="ws-project-code">{project.code}</span>
              <span className="mgmt-row-title">{project.name}</span>
              {isArchived ? (
                <span className="app-chip app-chip-warn">{t('adm.row.archivedChip')}</span>
              ) : (
                <span className="app-chip app-chip-success">{t('adm.row.activeChip')}</span>
              )}
            </div>
            <p className="mt-1.5 mb-0 wrap-anywhere text-xs leading-relaxed text-[var(--ws-text-secondary)]">
              {project.description || t('adm.row.noDescription')}
            </p>
          </div>
          <EditProjectDialog
            project={project}
            triggerLabel={t('adm.row.edit')}
            disabled={isArchived || pending}
            disabledTitle={t('adm.row.editDisabled')}
          />
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-border bg-card p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-foreground">{t('adm.row.adminsTitle')}</h3>
          <p className="m-0 text-xs text-[var(--ws-text-secondary)]">{t('adm.row.adminsHint')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {administrators.length === 0 ? (
            <span className="text-[var(--ws-text-secondary)]">{t('adm.row.noAdmins')}</span>
          ) : (
            administrators.map((admin) => {
              const protectLastAdmin = !isArchived && admin.ready && readyAdminCount <= 1;
              const disabledReason = protectLastAdmin ? t('adm.row.lastAdminTitle') : undefined;
              return (
                <div
                  key={admin.id}
                  className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] px-2.5 py-1.5"
                >
                  <span className="min-w-0 wrap-anywhere font-medium text-[var(--ws-text)]">{admin.displayName}</span>
                  {!admin.ready && <span className="app-chip app-chip-warn">{t('adm.row.pendingPassword')}</span>}
                  <button
                    type="button"
                    className="rounded border border-[var(--ws-border)] bg-card px-1.5 py-0.5 text-[11px] text-[var(--ws-text-secondary)] transition-colors hover:border-[var(--ws-border-strong)] hover:text-[var(--ws-text)] disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label={t('adm.row.demoteAria', { name: admin.displayName })}
                    disabled={pending || protectLastAdmin}
                    title={disabledReason}
                    onClick={() => setConfirmTarget({ kind: 'demote', admin })}
                  >
                    {t('adm.row.demote')}
                  </button>
                  <button
                    type="button"
                    className="rounded border border-danger-border bg-card px-1.5 py-0.5 text-[11px] text-destructive transition-colors hover:bg-danger-surface disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label={t('adm.row.removeAria', { name: admin.displayName })}
                    disabled={pending || protectLastAdmin}
                    title={disabledReason}
                    onClick={() => setConfirmTarget({ kind: 'remove', admin })}
                  >
                    {t('adm.row.remove')}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-border pt-3">{supplementSlot}</div>
      </section>

      <section className="flex flex-col gap-3 rounded-[var(--ws-radius-md)] border border-danger-border bg-danger-surface p-4">
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-sm font-semibold text-destructive">{t('adm.row.dangerTitle')}</h3>
          <p className="m-0 text-xs leading-relaxed text-destructive">
            {isArchived ? t('adm.row.dangerArchived') : t('adm.row.dangerActive')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="ws-btn"
            disabled={pending}
            onClick={() => (isArchived ? handleToggleArchive() : setConfirmTarget({ kind: 'archive' }))}
          >
            {isArchived ? (
              <>
                <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
                {pending ? t('adm.row.restoring') : t('adm.row.restore')}
              </>
            ) : (
              <>
                <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
                {pending ? t('adm.row.archiving') : t('adm.row.archive')}
              </>
            )}
          </button>
          <DeleteProjectDialog project={project} triggerLabel={t('adm.row.delete')} />
        </div>
      </section>

      {error && (
        <p role="alert" className="ws-alert m-0">
          {error}
        </p>
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirmTarget(null);
        }}
        title={
          confirmTarget?.kind === 'archive'
            ? t('adm.row.confirmArchiveTitle')
            : confirmTarget?.kind === 'demote'
              ? t('adm.row.confirmDemoteTitle')
              : t('adm.row.confirmRemoveTitle')
        }
        description={
          confirmTarget?.kind === 'archive'
            ? t('adm.row.confirmArchiveDesc', { name: project.name, code: project.code })
            : confirmTarget?.kind === 'demote'
              ? t('adm.row.confirmDemoteDesc', { name: confirmTarget.admin.displayName, code: project.code })
              : confirmTarget?.kind === 'remove'
                ? t('adm.row.confirmRemoveDesc', { name: confirmTarget.admin.displayName, code: project.code })
                : ''
        }
        confirmLabel={
          confirmTarget?.kind === 'archive'
            ? t('adm.row.confirmArchive')
            : confirmTarget?.kind === 'demote'
              ? t('adm.row.confirmDemote')
              : t('adm.row.confirmRemove')
        }
        pendingLabel={
          confirmTarget?.kind === 'archive'
            ? t('adm.row.archiving')
            : confirmTarget?.kind === 'demote'
              ? t('adm.row.demoting')
              : t('adm.row.removing')
        }
        confirmVariant={confirmTarget?.kind === 'remove' ? 'danger' : 'primary'}
        pending={pending}
        onConfirm={() => {
          if (!confirmTarget) return;
          const target = confirmTarget;
          setConfirmTarget(null);
          if (target.kind === 'archive') {
            handleToggleArchive();
          } else if (target.kind === 'demote') {
            handleAdminChange(target.admin, 'member');
          } else {
            handleAdminChange(target.admin, null);
          }
        }}
      />
    </div>
  );
}

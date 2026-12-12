'use client';

import { Archive, ArchiveRestore } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { setProjectArchivedAction, updateWorkspaceProjectAdminAction } from '@/actions/project-lifecycle';
import type { ProjectRef } from '@/server/projects/access';
import type { Id } from '@/shared/contracts';
import { DeleteProjectDialog } from '@/ui/projects/delete-project-dialog';
import { EditProjectDialog } from '@/ui/projects/edit-project-dialog';
import { resolveProjectColorBgClass } from '@/ui/projects/project-color-picker';
import { ConfirmDialog } from '@/ui/settings/confirm-action-button';
import { notifySuccess } from '@/ui/workspace/toast';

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

type ConfirmTarget =
  { kind: 'archive' } | { kind: 'demote'; admin: AdminProjectMember } | { kind: 'remove'; admin: AdminProjectMember };

export function AdminProjectRow({ project, administrators, supplementSlot }: AdminProjectRowProps) {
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
            ? `已将 ${admin.displayName} 调整为项目 ${project.code} 普通成员`
            : `已将 ${admin.displayName} 移出项目 ${project.code}`,
        );
        router.refresh();
      } catch {
        setError('更新项目管理员失败，请刷新后重试。');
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
            ? `已归档项目 ${project.code} · ${project.name}`
            : `已恢复项目 ${project.code} · ${project.name}`,
        );
        router.refresh();
      } catch {
        setError(nextArchived ? '归档项目失败，请刷新后重试。' : '恢复项目失败，请刷新后重试。');
      }
    });
  }

  return (
    <li className={`mgmt-row flex-col items-stretch gap-3 ${isArchived ? 'mgmt-row-muted' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="w-full sm:min-w-0 sm:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${resolveProjectColorBgClass(project.color)}`}
              aria-hidden="true"
            />
            <span className="ws-project-code">{project.code}</span>
            <span className="mgmt-row-title">{project.name}</span>
            {isArchived && <span className="app-chip app-chip-warn">已归档</span>}
          </div>
          {project.description && (
            <p className="mt-1 mb-0 line-clamp-2 wrap-anywhere text-xs leading-relaxed text-[var(--ws-text-secondary)]">
              {project.description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <EditProjectDialog
            project={project}
            triggerLabel="编辑"
            disabled={isArchived || pending}
            disabledTitle="请先恢复项目后再编辑"
          />
          <button
            type="button"
            className="ws-btn"
            disabled={pending}
            onClick={() => (isArchived ? handleToggleArchive() : setConfirmTarget({ kind: 'archive' }))}
          >
            {isArchived ? (
              <>
                <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
                {pending ? '恢复中...' : '恢复项目'}
              </>
            ) : (
              <>
                <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
                {pending ? '归档中...' : '归档项目'}
              </>
            )}
          </button>
          <DeleteProjectDialog project={project} triggerLabel="删除项目" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-[var(--ws-text-secondary)]">项目管理员：</span>
        {administrators.length === 0 ? (
          <span className="text-[var(--ws-text-secondary)]">暂无有效管理员，请先补位</span>
        ) : (
          administrators.map((admin) => {
            const protectLastAdmin = !isArchived && admin.ready && readyAdminCount <= 1;
            const disabledReason = protectLastAdmin
              ? '活跃项目至少保留一位已设置密码的有效管理员，请先补位'
              : undefined;
            return (
              <div
                key={admin.id}
                className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] px-2.5 py-1"
              >
                <span className="min-w-0 wrap-anywhere font-medium text-[var(--ws-text)]">{admin.displayName}</span>
                {!admin.ready && <span className="app-chip app-chip-warn">待设置密码</span>}
                <button
                  type="button"
                  className="rounded border border-[var(--ws-border)] bg-card px-1.5 py-0.5 text-[11px] text-[var(--ws-text-secondary)] transition-colors hover:border-[var(--ws-border-strong)] hover:text-[var(--ws-text)] disabled:cursor-not-allowed disabled:opacity-45"
                  aria-label={`将 ${admin.displayName} 改为普通成员`}
                  disabled={pending || protectLastAdmin}
                  title={disabledReason}
                  onClick={() => setConfirmTarget({ kind: 'demote', admin })}
                >
                  改为普通成员
                </button>
                <button
                  type="button"
                  className="rounded border border-danger-border bg-card px-1.5 py-0.5 text-[11px] text-destructive transition-colors hover:bg-danger-surface disabled:cursor-not-allowed disabled:opacity-45"
                  aria-label={`将 ${admin.displayName} 移出项目`}
                  disabled={pending || protectLastAdmin}
                  title={disabledReason}
                  onClick={() => setConfirmTarget({ kind: 'remove', admin })}
                >
                  移出项目
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2 border-t border-[var(--ws-border)] pt-2.5">
        {supplementSlot}
      </div>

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
            ? '确认归档项目'
            : confirmTarget?.kind === 'demote'
              ? '确认调整管理员角色'
              : '确认移出项目'
        }
        description={
          confirmTarget?.kind === 'archive'
            ? `归档项目「${project.name}」（${project.code}）后，项目将冻结全部写操作并进入只读状态；随时可恢复。`
            : confirmTarget?.kind === 'demote'
              ? `将「${confirmTarget.admin.displayName}」从项目 ${project.code} 管理员调整为普通成员？`
              : confirmTarget?.kind === 'remove'
                ? `将「${confirmTarget.admin.displayName}」移出项目 ${project.code}？移出后该成员将无法访问项目数据。`
                : ''
        }
        confirmLabel={
          confirmTarget?.kind === 'archive' ? '确认归档' : confirmTarget?.kind === 'demote' ? '确认调整' : '确认移出'
        }
        pendingLabel={
          confirmTarget?.kind === 'archive' ? '归档中...' : confirmTarget?.kind === 'demote' ? '调整中...' : '移出中...'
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
    </li>
  );
}

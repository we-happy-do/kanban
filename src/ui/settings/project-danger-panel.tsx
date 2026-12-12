'use client';

import { Archive, ArchiveRestore } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { setProjectArchivedAction } from '@/actions/project-lifecycle';
import type { ProjectRef } from '@/server/projects/access';
import { DeleteProjectDialog } from '@/ui/projects/delete-project-dialog';
import { ConfirmActionButton } from '@/ui/settings/confirm-action-button';
import { notifySuccess } from '@/ui/workspace/toast';

export type ProjectDangerPanelProps = {
  project: ProjectRef;
  workspaceAdmin: boolean;
};

export function ProjectDangerPanel({ project, workspaceAdmin }: ProjectDangerPanelProps) {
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
        notifySuccess(nextArchived ? '项目已归档，当前处于只读状态' : '项目已恢复为活跃状态');
        router.refresh();
      } catch {
        setError(nextArchived ? '归档项目失败，请刷新后重试。' : '恢复项目失败，请刷新后重试。');
      }
    });
  }

  return (
    <section className="app-card border-danger-border">
      <div className="app-card-header border-danger-border bg-danger-surface">
        <h2 className="app-card-title text-destructive">项目状态与危险操作</h2>
        <span className="text-xs text-destructive">影响整个项目的可见性或数据留存，请谨慎操作</span>
      </div>
      <div className="app-card-body flex flex-col gap-4">
        <div className="flex flex-col items-start gap-3 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <h3 className="m-0 text-sm font-semibold text-[var(--ws-text)]">
              {isArchived ? '恢复已归档项目' : '归档此项目'}
            </h3>
            <p className="mt-1 mb-0 text-xs leading-relaxed text-[var(--ws-text-secondary)]">
              {isArchived
                ? '恢复后，项目将重新出现在「我的工作台」与默认「团队人力」视图中，成员可继续新建与编辑工作项。'
                : '归档后，项目将冻结全部写操作，并从「我的工作台」与默认「团队人力」隐藏；项目成员与只读 API 仍可查看、筛选和导出历史数据，随时可恢复。'}
            </p>
          </div>
          {isArchived ? (
            <button type="button" className="ws-btn shrink-0" disabled={pending} onClick={handleToggleArchive}>
              <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden="true" />
              {pending ? '恢复中...' : '恢复项目'}
            </button>
          ) : (
            <ConfirmActionButton
              triggerClassName="ws-btn shrink-0"
              disabled={pending}
              pending={pending}
              triggerLabel={
                <>
                  <Archive size={14} strokeWidth={1.75} aria-hidden="true" />
                  {pending ? '归档中...' : '归档项目'}
                </>
              }
              title="确认归档项目"
              description={`归档项目「${project.name}」（${project.code}）后，项目将冻结全部写操作并从「我的工作台」与默认「团队人力」隐藏；历史数据仍可只读查看，随时可恢复。`}
              confirmLabel="确认归档"
              pendingLabel="归档中..."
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
              <h3 className="m-0 text-sm font-semibold text-destructive">永久删除项目</h3>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-destructive">
                物理清除该项目下的全部工作项、迭代、评论、自定义字段、变更历史、已保存视图与 AI
                只读令牌，操作不可恢复。仅工作区管理员可执行。
              </p>
            </div>
            <DeleteProjectDialog project={project} triggerLabel="永久删除项目" redirectTo="/projects" />
          </div>
        )}
      </div>
    </section>
  );
}

'use client';

import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import { deleteProjectAction, loadProjectDeletionSummaryAction } from '@/actions/project-lifecycle';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ProjectRef } from '@/server/projects/access';
import type { ProjectDeletionSummary } from '@/server/projects/lifecycle';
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
  triggerLabel = '删除项目',
  triggerClassName = 'ws-btn app-btn-danger',
  redirectTo,
  onDeleted,
}: DeleteProjectDialogProps) {
  const router = useRouter();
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
      setError('加载项目删除影响摘要失败，请稍后重试。');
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
        notifySuccess(`已永久删除项目 ${res.deleted.code} · ${res.deleted.name}`);
        onDeleted?.();
        if (redirectTo) {
          router.push(redirectTo);
        } else {
          router.refresh();
        }
      } catch {
        setError('删除项目失败，请刷新后重试。');
      }
    });
  }

  return (
    <>
      <button type="button" className={triggerClassName} onClick={openDialog}>
        <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
        {triggerLabel}
      </button>
      <Dialog open={open} preventClose={pending} onOpenChange={handleOpenChange}>
        <DialogContent>
          {open && (
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleSubmit}>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-destructive">
                  <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
                  永久删除项目
                </DialogTitle>
                <button
                  type="button"
                  className="ws-btn px-2"
                  aria-label="关闭弹窗"
                  disabled={pending}
                  onClick={() => handleOpenChange(false)}
                >
                  <X size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </DialogHeader>
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                <div className="rounded-[var(--ws-radius-sm)] border border-danger-border bg-danger-surface px-3.5 py-3 text-sm text-destructive">
                  <p className="m-0 font-medium wrap-anywhere">
                    即将永久删除「{project.name}」（代号 <code>{project.code}</code>），此操作不可恢复。
                  </p>
                  <p className="mt-1 mb-0 text-xs leading-relaxed text-destructive">
                    将同步清空该项目下全部工作项、迭代、评论、自定义字段、变更历史、已保存视图与 AI 只读令牌；项目代号{' '}
                    <code>{project.code}</code> 删除后可重新使用。成员账户与工作区共享模板不受影响。
                  </p>
                </div>

                {loading ? (
                  <p className="m-0 text-xs text-[var(--ws-text-secondary)]">正在统计将清除的数据...</p>
                ) : summary ? (
                  <dl className="m-0 grid grid-cols-2 gap-2 rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-[var(--ws-bg)] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">活跃工作项</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeItems}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">已归档工作项</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.archivedItems}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">迭代</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.iterations}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">有效成员</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeMembers}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--ws-text-secondary)]">有效 AI 令牌</dt>
                      <dd className="m-0 mt-0.5 font-semibold text-[var(--ws-text)]">{summary.counts.activeTokens}</dd>
                    </div>
                  </dl>
                ) : null}

                <label className="app-field" htmlFor={inputId}>
                  <span className="app-label">
                    请输入项目代号 <code>{project.code}</code> 以确认删除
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
                  取消
                </button>
                <button type="submit" className="ws-btn app-btn-danger" disabled={!codeMatched || pending}>
                  {pending ? '删除中...' : '永久删除项目'}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

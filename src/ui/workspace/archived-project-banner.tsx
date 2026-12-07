import { Archive } from 'lucide-react';
import Link from 'next/link';
import type { Id } from '@/shared/contracts';

export type ArchivedProjectBannerProps = {
  projectId: Id;
  admin: boolean;
};

export function ArchivedProjectBanner({ projectId, admin }: ArchivedProjectBannerProps) {
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--ws-radius-sm)] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
    >
      <div className="flex items-center gap-2">
        <Archive size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-amber-700" />
        <span>该项目已归档，当前仅支持查看、筛选与导出，无法新增或编辑内容。</span>
      </div>
      {admin && (
        <Link
          href={`/projects/${projectId}/settings`}
          className="font-medium text-amber-900 underline underline-offset-2 hover:text-amber-950"
        >
          前往项目设置恢复
        </Link>
      )}
    </div>
  );
}

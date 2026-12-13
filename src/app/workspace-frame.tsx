import type { ReactNode } from 'react';
import { signOut } from '@/actions/auth';
import type { UserActor } from '@/actions/session';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listVisibleProjects } from '@/server/projects/access';
import type { Id } from '@/shared/contracts';
import { DetailNavigationProvider } from '@/ui/item-detail/detail-navigation';
import { WorkspaceRail } from '@/ui/shell/workspace-rail';

type WorkspaceFrameProps = {
  actor: UserActor;
  projectId?: Id;
  children: ReactNode;
  className?: string;
  canAdmin?: boolean;
  visibleIds?: readonly Id[];
};

export async function WorkspaceFrame({
  actor,
  projectId,
  children,
  className = '',
  canAdmin,
  visibleIds,
}: WorkspaceFrameProps) {
  // 项目页已校验访问权限，项目库已取得含归档项目的完整列表。
  const [admin, ids] = await Promise.all([
    canAdmin ?? canAdministerWorkspace(actor),
    visibleIds ??
      (projectId
        ? [projectId]
        : listVisibleProjects(actor, { includeArchived: true }).then((projects) =>
            projects.map((project) => project.id),
          )),
  ]);
  return (
    <DetailNavigationProvider>
      <div className="grid grid-cols-[76px_minmax(0,1fr)]">
        <WorkspaceRail
          key={actor.userId}
          userId={actor.userId}
          projectId={projectId}
          visibleIds={ids}
          canAdmin={admin}
          signOut={signOut}
        />
        <div className={`ws-page bg-card ${className}`}>{children}</div>
      </div>
    </DetailNavigationProvider>
  );
}

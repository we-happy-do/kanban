import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { requirePageActor } from '@/actions/session';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listProjectCards } from '@/server/projects/favorites';
import { ProjectsHome } from '@/ui/projects/projects-home';
import { AppTopBar } from '@/ui/shell/app-topbar';

export default async function ProjectsPage() {
  const actor = await requirePageActor();
  const [projects, admin] = await Promise.all([listProjectCards(actor), canAdministerWorkspace(actor)]);
  return (
    <WorkspaceFrame actor={actor} canAdmin={admin} visibleIds={projects.map((project) => project.id)}>
      <AppTopBar title="我的项目" />
      <main className="app-container">
        <div className="projects-header">
          <div>
            <h1 className="projects-title">我的项目</h1>
            <p className="mt-1 mb-0 text-[13px] text-muted-foreground">收藏常用项目，或直接打开表格、看板和时间线。</p>
          </div>
          {admin && (
            <Link href="/admin" className="ws-btn inline-flex items-center gap-1.5 text-[13px]">
              <ShieldCheck size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>管理项目</span>
            </Link>
          )}
        </div>

        {projects.length > 0 ? (
          <ProjectsHome projects={projects} />
        ) : (
          <div className="projects-empty">
            <p className="projects-empty-text">暂无项目。请联系管理员。</p>
          </div>
        )}
      </main>
    </WorkspaceFrame>
  );
}

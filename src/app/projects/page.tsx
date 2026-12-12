import Link from 'next/link';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listProjectCards } from '@/server/projects/favorites';
import { ProjectsHome } from '@/ui/projects/projects-home';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { signOut } from '@/actions/auth';
import { requirePageActor } from '@/actions/session';

export default async function ProjectsPage() {
  const actor = await requirePageActor();
  const [projects, admin] = await Promise.all([listProjectCards(actor), canAdministerWorkspace(actor)]);
  return (
    <div className="ws-page bg-[var(--ws-surface)]">
      <AppTopBar
        title="团队项目管理"
        actions={
          <>
            <Link href="/my-tasks" className="ws-btn">
              我的工作台
            </Link>
            <Link href="/projects" className="ws-btn ws-btn-primary" aria-current="page">
              我的项目
            </Link>
            <Link href="/workload" className="ws-btn">
              团队人力
            </Link>
            {admin && (
              <Link href="/admin" className="ws-btn">
                工作区管理
              </Link>
            )}
            <form action={signOut}>
              <button type="submit" className="ws-btn">
                退出登录
              </button>
            </form>
          </>
        }
      />
      <main className="app-container">
        <div className="projects-header">
          <h1 className="projects-title">我的项目</h1>
          {admin && (
            <Link href="/admin" className="text-[13px] text-primary hover:underline">
              管理项目和成员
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
    </div>
  );
}

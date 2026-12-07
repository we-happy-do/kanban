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
  const activeCount = projects.filter((p) => !p.archivedAt).length;
  const archivedCount = projects.length - activeCount;

  return (
    <div className="ws-page">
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
          <p className="projects-subtitle">
            {projects.length > 0
              ? archivedCount > 0
                ? `共 ${activeCount} 个活跃项目、${archivedCount} 个已归档项目 · 选择项目进入工作台`
                : `共 ${projects.length} 个可访问项目 · 选择项目进入工作台`
              : '当前账号暂无已分配的项目'}
          </p>
        </div>

        {projects.length > 0 ? (
          <ProjectsHome projects={projects} />
        ) : (
          <div className="app-card projects-empty">
            <p className="projects-empty-text">暂无项目。请联系管理员。</p>
          </div>
        )}

        {admin && (
          <p className="projects-footnote">
            如需新建项目或管理团队成员账户，请前往{' '}
            <Link href="/admin" className="projects-footnote-link">
              「工作区管理」
            </Link>
            。
          </p>
        )}
      </main>
    </div>
  );
}

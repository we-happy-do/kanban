import Link from 'next/link';
import '@/ui/workspace/workspace.css';
import '@/ui/shell/app-shell.css';
import '@/ui/management/management.css';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listVisibleProjects } from '@/server/projects/access';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { signOut } from '../auth-actions';
import { requirePageActor } from '../login/session';

export default async function ProjectsPage() {
  const actor = await requirePageActor();
  const [projects, admin] = await Promise.all([listVisibleProjects(actor), canAdministerWorkspace(actor)]);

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
              ? `共 ${projects.length} 个可访问项目 · 选择项目进入工作台`
              : '当前账号暂无已分配的项目'}
          </p>
        </div>

        {projects.length > 0 ? (
          <ul className="projects-grid">
            {projects.map((p) => (
              <li key={p.id} className="project-card">
                <Link href={`/projects/${p.id}`} className="project-card-link">
                  <div>
                    <div className="project-card-meta">
                      <span className="ws-project-code">{p.code}</span>
                    </div>
                    <h2 className="project-card-title">{p.name}</h2>
                  </div>
                  <span className="project-card-cta">进入工作台 →</span>
                </Link>
              </li>
            ))}
          </ul>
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

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { canAdministerWorkspace, listWorkspaceAccounts, listWorkspaceProjects } from '@/server/accounts/admin';
import { listWorkflowTemplates } from '@/server/work-items/templates';
import { AdminProjectRow } from '@/ui/management/admin-project-row';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { requirePageActor } from '@/actions/session';
import { signOut } from '@/actions/auth';
import { AdminForm } from './form';

export default async function AdminPage() {
  const actor = await requirePageActor();
  if (!(await canAdministerWorkspace(actor))) notFound();
  const [accounts, projects, templates] = await Promise.all([
    listWorkspaceAccounts(actor),
    listWorkspaceProjects(actor),
    listWorkflowTemplates(actor),
  ]);
  const people = accounts.filter((a) => a.active);
  const readyById = new Map(accounts.map((a) => [a.id, a.ready]));
  const select = (label: string, readyOnly = false, excludeIds?: ReadonlySet<string>) => (
    <label className="app-field mgmt-field-grow">
      <span className="app-label">{label}</span>
      <select className="app-select" name="userId" required defaultValue="">
        <option value="" disabled>
          请选择
        </option>
        {people
          .filter((a) => (!readyOnly || a.ready) && (!excludeIds || !excludeIds.has(a.id)))
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}（{a.login}）{!a.ready && ' · 待设置密码'}
            </option>
          ))}
      </select>
    </label>
  );

  return (
    <div className="ws-page">
      <AppTopBar
        title="工作区管理"
        actions={
          <>
            <Link href="/my-tasks" className="ws-btn">
              我的工作台
            </Link>
            <Link href="/projects" className="ws-btn">
              我的项目
            </Link>
            <Link href="/workload" className="ws-btn">
              团队人力
            </Link>
            <Link href="/admin" className="ws-btn ws-btn-primary" aria-current="page">
              工作区管理
            </Link>
            <form action={signOut}>
              <button type="submit" className="ws-btn">
                退出登录
              </button>
            </form>
          </>
        }
      />
      <main className="app-container">
        <div className="mgmt-section-head">
          <h1 className="mgmt-page-title">工作区管理</h1>
          <p className="mgmt-page-subtitle">集中管理工作区团队账户与项目管理员分配</p>
        </div>

        <div className="mgmt-stack">
          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">账户</h2>
              <span className="app-card-meta">共 {accounts.length} 个团队账户</span>
            </div>
            <div className="app-card-body">
              <div className="mgmt-create-strip">
                <AdminForm
                  operation="create-account"
                  label="发放临时凭据"
                  className="app-inline-form"
                  variant="primary"
                >
                  <label className="app-field mgmt-field-grow">
                    <span className="app-label">新账户登录名</span>
                    <input className="app-input" name="login" maxLength={120} required />
                  </label>
                  <label className="app-field mgmt-field-grow">
                    <span className="app-label">展示名</span>
                    <input className="app-input" name="displayName" maxLength={120} required />
                  </label>
                  <label className="app-field mgmt-field-grow">
                    <span className="app-label">邮箱（可选）</span>
                    <input className="app-input" type="email" name="email" maxLength={254} />
                  </label>
                </AdminForm>
              </div>
              <ul className="mgmt-list">
                {accounts.map((account) => (
                  <li key={account.id} className={account.active ? 'mgmt-row' : 'mgmt-row mgmt-row-muted'}>
                    <div className="mgmt-row-main">
                      <span className="mgmt-row-title">{account.displayName}</span>
                      <span className="mgmt-row-sub">（{account.login}）</span>
                      {!account.active ? (
                        <span className="app-chip app-chip-muted">已停用</span>
                      ) : (
                        <>
                          {account.workspaceAdmin && <span className="app-chip app-chip-primary">工作区管理员</span>}
                          {!account.ready && <span className="app-chip app-chip-warn">待设置密码</span>}
                        </>
                      )}
                    </div>
                    {account.active && (
                      <div className="mgmt-actions">
                        <AdminForm operation="reset-account" label="重置临时凭据">
                          <input type="hidden" name="userId" value={account.id} />
                        </AdminForm>
                        <AdminForm operation="disable-account" label="停用账户" variant="danger">
                          <input type="hidden" name="userId" value={account.id} />
                        </AdminForm>
                        <AdminForm
                          operation={account.workspaceAdmin ? 'revoke-workspace' : 'grant-workspace'}
                          label={account.workspaceAdmin ? '撤销工作区管理员' : '设为工作区管理员'}
                        >
                          <input type="hidden" name="userId" value={account.id} />
                        </AdminForm>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="app-card">
            <div className="app-card-header">
              <h2 className="app-card-title">项目</h2>
              <span className="app-card-meta">共 {projects.length} 个项目</span>
            </div>
            <div className="app-card-body">
              <div className="mgmt-create-strip">
                <AdminForm operation="create-project" label="创建项目" className="app-inline-form" variant="primary">
                  <label className="app-field mgmt-field-compact">
                    <span className="app-label">代号</span>
                    <input className="app-input" name="code" pattern="[A-Z0-9]{1,12}" required />
                  </label>
                  <label className="app-field mgmt-field-grow">
                    <span className="app-label">项目名称</span>
                    <input className="app-input" name="name" maxLength={120} required />
                  </label>
                  {select('首位管理员', true)}
                  <label className="app-field mgmt-field-grow">
                    <span className="app-label">初始流程模板</span>
                    <select
                      className="app-select"
                      name="templateId"
                      defaultValue={templates.find((t) => t.isBuiltin && t.name === '精简三态（默认）')?.id}
                    >
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </AdminForm>
              </div>
              <ul className="mgmt-list">
                {projects.length === 0 ? (
                  <li className="mgmt-empty-row">暂无项目，可在上方创建第一个项目。</li>
                ) : (
                  projects.map((project) => {
                    const adminIds = new Set(project.administrators.map((a) => a.id));
                    const administrators = project.administrators.map((a) => ({
                      ...a,
                      ready: readyById.get(a.id) ?? false,
                    }));
                    const hasCandidates = people.some((a) => !adminIds.has(a.id));
                    return (
                      <AdminProjectRow
                        key={project.id}
                        project={project}
                        administrators={administrators}
                        supplementSlot={
                          hasCandidates ? (
                            <AdminForm
                              operation="supplement-project"
                              label="补位项目管理员"
                              className="app-inline-form mgmt-supplement-form"
                            >
                              <input type="hidden" name="projectId" value={project.id} />
                              {select('补位账户', false, adminIds)}
                            </AdminForm>
                          ) : (
                            <span className="text-xs text-[var(--ws-text-secondary)]">
                              全部活跃账户已是该项目管理员
                            </span>
                          )
                        }
                      />
                    );
                  })
                )}
              </ul>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

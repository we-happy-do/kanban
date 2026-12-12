import { ShieldCheck } from 'lucide-react';
import { notFound } from 'next/navigation';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { requirePageActor } from '@/actions/session';
import { canAdministerWorkspace, listWorkspaceAccounts, listWorkspaceProjects } from '@/server/accounts/admin';
import { listWorkflowTemplates } from '@/server/work-items/templates';
import { AdminBrowser, type AdminBrowserRow, type AdminBrowserSectionConfig } from '@/ui/management/admin-browser';
import { AdminCreateProjectForm } from '@/ui/management/admin-create-project-form';
import { AdminProjectRow, ProjectBadgeIcon } from '@/ui/management/admin-project-row';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { AdminAccountActions, AdminForm } from './form';

export default async function AdminPage() {
  const actor = await requirePageActor();
  const admin = await canAdministerWorkspace(actor);
  if (!admin) notFound();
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

  const accountRows: AdminBrowserRow[] = accounts.map((account) => {
    const state = !account.active ? '已停用' : !account.ready ? '待设置密码' : '正常';
    const dotClass = !account.active
      ? 'bg-[var(--ws-slate-dot)]'
      : !account.ready
        ? 'bg-[var(--ws-amber-dot)]'
        : 'bg-[var(--ws-emerald-dot)]';
    const statusTextClass = !account.active
      ? 'text-[var(--ws-text-muted)]'
      : !account.ready
        ? 'text-[var(--ws-amber-fg)]'
        : 'text-[var(--ws-emerald-fg)]';

    return {
      id: account.id,
      label: account.displayName,
      search: `${account.displayName} ${account.login} ${state}`,
      state,
      summary: (
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                account.active ? 'bg-accent text-primary' : 'bg-muted text-[var(--ws-text-secondary)]'
              }`}
              aria-hidden="true"
            >
              {account.displayName.slice(0, 1)}
            </span>
            <span
              className={`truncate text-sm font-medium ${
                account.active ? 'text-foreground' : 'text-[var(--ws-text-secondary)]'
              }`}
            >
              {account.displayName}
            </span>
            {account.id === actor.userId && <span className="app-chip app-chip-primary">我</span>}
          </div>
          <span className="truncate text-[13px] text-[var(--ws-text-secondary)]">{account.login}</span>
          <div className="min-w-0">
            {account.workspaceAdmin ? (
              <span className="app-chip app-chip-primary">
                <ShieldCheck size={12} strokeWidth={1.75} aria-hidden="true" />
                工作区管理员
              </span>
            ) : (
              <span className="text-[13px] text-[var(--ws-text-secondary)]">普通成员</span>
            )}
          </div>
          <span className={`inline-flex items-center gap-1.5 text-[13px] ${statusTextClass}`}>
            <span className={`inline-block size-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
            <span>{state}</span>
          </span>
        </>
      ),
      actions: (
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2.5 rounded-[var(--ws-radius-md)] border border-border bg-secondary p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mgmt-row-title">{account.displayName}</span>
              <span className="mgmt-row-sub">（{account.login}）</span>
              {account.id === actor.userId && <span className="app-chip app-chip-primary">当前账户</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {account.workspaceAdmin ? (
                <span className="app-chip app-chip-primary">工作区管理员</span>
              ) : (
                <span className="app-chip">普通成员</span>
              )}
              {!account.active ? (
                <span className="app-chip app-chip-muted">已停用</span>
              ) : !account.ready ? (
                <span className="app-chip app-chip-warn">待设置密码</span>
              ) : (
                <span className="app-chip app-chip-success">正常</span>
              )}
            </div>
            {account.email && (
              <p className="m-0 wrap-anywhere text-xs text-[var(--ws-text-secondary)]">邮箱：{account.email}</p>
            )}
          </section>

          {account.active && admin ? (
            <AdminAccountActions
              accountId={account.id}
              displayName={account.displayName}
              login={account.login}
              workspaceAdmin={account.workspaceAdmin}
            />
          ) : (
            <p className="m-0 rounded-[var(--ws-radius-md)] border border-border bg-secondary px-4 py-3 text-[13px] text-[var(--ws-text-secondary)]">
              该账户已停用，无法登录系统或执行权限变更；历史工作项与评论记录会保留。
            </p>
          )}
        </div>
      ),
    };
  });

  const projectRows: AdminBrowserRow[] = projects.map((project) => {
    const isArchived = Boolean(project.archivedAt);
    const state = isArchived ? '已归档' : '活跃';
    const adminIds = new Set(project.administrators.map((a) => a.id));
    const administrators = project.administrators.map((a) => ({
      ...a,
      ready: readyById.get(a.id) ?? false,
    }));
    const hasCandidates = people.some((a) => !adminIds.has(a.id));
    const primaryAdmin = administrators[0];

    return {
      id: project.id,
      label: project.name,
      search: `${project.name} ${project.code} ${state}`,
      state,
      summary: (
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            <ProjectBadgeIcon color={project.color} />
            <span
              className={`truncate text-sm font-medium ${
                isArchived ? 'text-[var(--ws-text-secondary)]' : 'text-foreground'
              }`}
            >
              {project.name}
            </span>
          </div>
          <span className="ws-project-code">{project.code}</span>
          <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
            {primaryAdmin ? (
              <>
                <span
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary"
                  aria-hidden="true"
                >
                  {primaryAdmin.displayName.slice(0, 1)}
                </span>
                <span className="truncate text-foreground">{primaryAdmin.displayName}</span>
                {administrators.length > 1 && (
                  <span className="shrink-0 text-xs text-muted-foreground">+{administrators.length - 1}</span>
                )}
                {administrators.some((a) => a.id === actor.userId) && (
                  <span className="app-chip app-chip-primary">我</span>
                )}
              </>
            ) : (
              <span className="text-[var(--ws-amber-fg)]">暂无有效管理员</span>
            )}
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-[13px] ${
              isArchived ? 'text-[var(--ws-text-muted)]' : 'text-[var(--ws-emerald-fg)]'
            }`}
          >
            <span
              className={`inline-block size-2 shrink-0 rounded-full ${
                isArchived ? 'bg-[var(--ws-slate-dot)]' : 'bg-[var(--ws-emerald-dot)]'
              }`}
              aria-hidden="true"
            />
            <span>{state}</span>
          </span>
        </>
      ),
      actions: admin ? (
        <AdminProjectRow
          project={project}
          administrators={administrators}
          supplementSlot={
            hasCandidates ? (
              <AdminForm
                operation="supplement-project"
                label="补位项目管理员"
                pendingLabel="补位中..."
                className="app-inline-form mgmt-supplement-form"
              >
                <input type="hidden" name="projectId" value={project.id} />
                {select('补位账户', false, adminIds)}
              </AdminForm>
            ) : (
              <span className="text-xs text-[var(--ws-text-secondary)]">全部活跃账户已是该项目管理员</span>
            )
          }
        />
      ) : null,
    };
  });

  const sections: Record<'accounts' | 'projects', AdminBrowserSectionConfig> = {
    accounts: {
      section: 'accounts',
      tabLabel: '账户',
      rows: accountRows,
      columnHeaders: ['账户', '登录名', '工作区角色', '状态'],
      searchLabel: '搜索账户',
      searchPlaceholder: '搜索姓名或登录名',
      stateFilterLabel: '筛选账户状态',
      stateOptions: [
        { value: '正常', label: '正常' },
        { value: '待设置密码', label: '待设置密码' },
        { value: '已停用', label: '已停用' },
      ],
      createLabel: admin ? '新建账户' : undefined,
      createTitle: '新建账户',
      createDescription: '为新成员生成一次性 24 小时有效临时凭据，首次登录须立即修改密码。',
      createSlot: admin ? (
        <AdminForm
          operation="create-account"
          label="发放临时凭据"
          pendingLabel="发放中..."
          className="mgmt-admin-form-stacked flex flex-col gap-3.5"
          variant="primary"
        >
          <label className="app-field">
            <span className="app-label">新账户登录名</span>
            <input className="app-input" name="login" maxLength={120} required />
          </label>
          <label className="app-field">
            <span className="app-label">展示名</span>
            <input className="app-input" name="displayName" maxLength={120} required />
          </label>
          <label className="app-field">
            <span className="app-label">邮箱（可选）</span>
            <input className="app-input" type="email" name="email" maxLength={254} />
          </label>
        </AdminForm>
      ) : undefined,
      drawerSubtitle: '账户权限与凭据管理',
      footerSummaryUnit: '个账户',
      footerNote: '工作区至少保留一位有效管理员',
      emptyText: '暂无团队账户。',
      emptyFilterText: '未找到匹配的团队账户。',
    },
    projects: {
      section: 'projects',
      tabLabel: '项目',
      rows: projectRows,
      columnHeaders: ['项目', '代号', '项目管理员', '状态'],
      searchLabel: '搜索项目',
      searchPlaceholder: '搜索名称、代号或状态',
      stateFilterLabel: '筛选项目状态',
      stateOptions: [
        { value: '活跃', label: '活跃' },
        { value: '已归档', label: '已归档' },
      ],
      createLabel: admin ? '创建项目' : undefined,
      createTitle: '创建项目',
      createDescription: '可基于流程模板初始化，或只复制已有项目的结构配置（不带走业务数据与成员）。',
      createSlot: admin ? (
        <AdminCreateProjectForm
          readyAccounts={people
            .filter((a) => a.ready)
            .map((a) => ({ id: a.id, login: a.login, displayName: a.displayName, ready: a.ready }))}
          templates={templates.map((t) => ({ id: t.id, name: t.name, isBuiltin: t.isBuiltin }))}
          sourceProjects={projects.map((p) => ({
            id: p.id,
            code: p.code,
            name: p.name,
            archivedAt: p.archivedAt,
          }))}
        />
      ) : undefined,
      drawerSubtitle: '项目基本信息、管理员与生命周期',
      footerSummaryUnit: '个项目',
      footerNote: '活跃项目至少保留一位有效管理员',
      emptyText: '暂无项目，可点击右上角「创建项目」添加。',
      emptyFilterText: '未找到匹配的项目。',
    },
  };

  return (
    <WorkspaceFrame actor={actor} canAdmin={admin}>
      <AppTopBar title="工作区管理" />
      <main className="app-container">
        <AdminBrowser sections={sections} />
      </main>
    </WorkspaceFrame>
  );
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { canAdministerWorkspace, listWorkspaceAccounts, listWorkspaceProjects } from '@/server/accounts/admin';
import { requirePageActor } from '../login/session';
import { signOut } from '../auth-actions';
import { AdminForm } from './form';

export default async function AdminPage() {
  const actor = await requirePageActor();
  if (!await canAdministerWorkspace(actor)) notFound();
  const [accounts, projects] = await Promise.all([listWorkspaceAccounts(actor), listWorkspaceProjects(actor)]);
  const people = accounts.filter(a => a.active);
  const select = (label: string, readyOnly = false) => <label>{label} <select name="userId" required defaultValue="">
    <option value="" disabled>请选择</option>
    {people.filter(a=>!readyOnly||a.ready).map(a => <option key={a.id} value={a.id}>{a.displayName}（{a.login}）{!a.ready&&' · 待设置密码'}</option>)}
  </select></label>;
  return <main>
    <h1>工作区管理</h1><Link href="/projects">我的项目</Link><form action={signOut}><button>退出登录</button></form>
    <section><h2>账户</h2>
      <AdminForm operation="create-account" label="发放临时凭据">
        <label>新账户登录名 <input name="login" maxLength={120} required/></label>{' '}
        <label>展示名 <input name="displayName" maxLength={120} required/></label>{' '}
        <label>邮箱（可选） <input type="email" name="email" maxLength={254}/></label>
      </AdminForm>
      <ul>{accounts.map(account => <li key={account.id}>
        <strong>{account.displayName}</strong>（{account.login}）{!account.active ? ' · 已停用' : <>{account.workspaceAdmin&&' · 工作区管理员'}{!account.ready&&' · 待设置密码'}</>}
        {account.active && <>
          <AdminForm operation="reset-account" label="重置临时凭据"><input type="hidden" name="userId" value={account.id}/></AdminForm>
          <AdminForm operation="disable-account" label="停用账户"><input type="hidden" name="userId" value={account.id}/></AdminForm>
          <AdminForm operation={account.workspaceAdmin ? 'revoke-workspace' : 'grant-workspace'} label={account.workspaceAdmin ? '撤销工作区管理员' : '设为工作区管理员'}><input type="hidden" name="userId" value={account.id}/></AdminForm>
        </>}
      </li>)}</ul>
    </section>
    <section><h2>项目</h2>
      <AdminForm operation="create-project" label="创建项目">
        <label>代号 <input name="code" pattern="[A-Z0-9]{1,12}" required/></label>{' '}
        <label>项目名称 <input name="name" maxLength={120} required/></label>{' '}{select('首位管理员',true)}
      </AdminForm>
      <ul>{projects.map(project => <li key={project.id}>{project.code} · {project.name} — 管理员：{project.administrators.map(a => a.displayName).join('、')}
        <AdminForm operation="supplement-project" label="补位项目管理员">
          <input type="hidden" name="projectId" value={project.id}/>{select('补位账户')}
        </AdminForm>
      </li>)}</ul>
    </section>
  </main>;
}

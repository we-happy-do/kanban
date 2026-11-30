import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, statusCategorySchema } from '@/server/contracts';
import { getProject, listProjectMembers, requireProject } from '@/server/projects/access';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import type { Iteration } from '@/server/work-items/types';
import { requirePageActor } from '../../../login/session';
import { changeSettings } from '../actions';

const categoryNames = { unstarted: '未开始', started: '进行中', completed: '已完成' };

export default async function SettingsPage({ params, searchParams }: { params: Promise<{projectId:string}>; searchParams: Promise<{error?:string}> }) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  try { await requireProject(actor, projectId, 'admin'); }
  catch (error) { if (error instanceof DomainError) notFound(); throw error; }
  const [project, iterations, statuses, members, { error }] = await Promise.all([
    getProject(actor, projectId), listIterations(actor, projectId), listStatuses(actor, projectId), listProjectMembers(actor, projectId), searchParams,
  ]);
  const action = (operation: string, id?: string) => changeSettings.bind(null, projectId, operation, id);
  const iterationFields = (i?: Iteration) => <>
    <label>迭代名称 <input name="name" defaultValue={i?.name} required maxLength={120}/></label>{' '}
    <label>开始日期 <input type="date" name="startsOn" defaultValue={i?.startsOn} required/></label>{' '}
    <label>结束日期 <input type="date" name="endsOn" defaultValue={i?.endsOn} required/></label>
  </>;
  return <main>
    <Link href={`/projects/${projectId}`}>返回项目</Link><h1>{project.name} · 项目设置</h1>
    <Link href={`/projects/${projectId}/settings/tokens`}>管理 AI 只读令牌</Link>
    {error && <p role="alert">{error === 'conflict' ? '操作冲突：请检查管理员、状态或迭代限制。' : '无法保存，请检查输入和权限。'}</p>}
    <section><h2>迭代</h2>
      <form action={action('iteration')}>{iterationFields()} <button>新建迭代</button></form>
      <ul>{iterations.map(i => <li key={i.id}>
        {i.archivedAt && <p>已归档</p>}
        <form action={action('iteration', i.id)}>{iterationFields(i)} <button>保存迭代</button></form>
        <form action={action(i.archivedAt ? 'unarchive-iteration' : 'archive-iteration', i.id)}><button>{i.archivedAt ? '取消归档迭代' : '归档迭代'}</button></form>
      </li>)}</ul>
    </section>
    <section><h2>状态</h2>
      <form action={action('status')}><label>新状态名称 <input name="name" required maxLength={120}/></label>{' '}
        <label>状态语义 <select name="category">{statusCategorySchema.options.map(c => <option key={c} value={c}>{categoryNames[c]}</option>)}</select></label> <button>添加状态</button>
      </form>
      <ol>{statuses.map((s, index) => <li key={s.id}>
        <form action={action('status',s.id)}><label>状态名 <input name="name" defaultValue={s.name} required maxLength={120}/></label>{' '}
          {categoryNames[s.category]} {s.isDefault && '（默认）'} {!s.enabled && '（已停用）'} <button>保存名称</button></form>
        <form><button formAction={action('status-up',s.id)} disabled={index === 0}>上移</button>{' '}
          <button formAction={action('status-down',s.id)} disabled={index === statuses.length - 1}>下移</button>{' '}
          <button formAction={action(s.enabled ? 'status-disable' : 'status-enable',s.id)} disabled={s.isDefault}>{s.enabled ? '停用状态' : '启用状态'}</button>{' '}
          {s.category === 'unstarted' && s.enabled && !s.isDefault && <button formAction={action('status-default',s.id)}>设为默认</button>}
        </form>
      </li>)}</ol>
    </section>
    <section><h2>成员</h2>
      <form action={action('member-add')}><label>成员登录名 <input name="login" maxLength={120} required/></label> <button>添加成员</button></form>
      <ul>{members.map(m => <li key={m.id}>{m.displayName} · {m.active ? (m.role === 'admin' ? '项目管理员' : '成员') : '已退出'}
        {m.active && <form>
          <button formAction={action(m.role === 'admin' ? 'member-normal' : 'member-admin',m.id)}>{m.role === 'admin' ? '改为普通成员' : '设为项目管理员'}</button>{' '}
          <button formAction={action('member-remove',m.id)}>移出项目</button>
        </form>}
      </li>)}</ul>
    </section>
  </main>;
}

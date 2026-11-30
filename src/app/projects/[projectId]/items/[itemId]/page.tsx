import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, itemTypeSchema, prioritySchema } from '@/server/contracts';
import { getProject, listProjectMembers } from '@/server/projects/access';
import { getItem } from '@/server/work-items/commands';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { requirePageActor } from '../../../../login/session';
import { changeArchive, saveItem } from '../../actions';

const types = {task:'任务',requirement:'需求',defect:'缺陷'};
const priorities = {low:'低',normal:'普通',high:'高',urgent:'紧急'};
export default async function ItemPage({ params, searchParams }: {params: Promise<{projectId:string;itemId:string}>;searchParams: Promise<{error?:string}>}) {
  const actor = await requirePageActor();
  const { projectId, itemId } = await params;
  const { error } = await searchParams;
  const [item, project, statuses, members, iterations] = await Promise.all([
      getItem(actor, projectId,itemId), getProject(actor, projectId), listStatuses(actor, projectId), listProjectMembers(actor,projectId), listIterations(actor,projectId),
  ]).catch(problem => {
    if (problem instanceof DomainError && problem.code === 'not_found') notFound();
    throw problem;
  });
    const stage = statuses.find(s => s.id === item.statusId);
    const scopeValue = item.scope.kind === 'iteration' ? item.scope.iterationId : 'backlog';
    const currentAssignee = members.find(m => m.id === item.assigneeId);
    return <main>
      <Link href={`/projects/${projectId}?scope=${scopeValue}`}>返回{scopeValue === 'backlog' ? '待办池' : iterations.find(i => i.id === scopeValue)?.name ?? '迭代'}</Link>
      <h1>{project.code}-{item.number} · {item.title}</h1>
      {error && <p role="alert">{error === 'conflict' ? '工作项已更改，请检查当前版本后重试。' : '无法保存，请检查字段或选择有效状态与负责人。'}</p>}
      {item.archivedAt ? <>
        <p>工作项已归档 · {stage?.name} · {currentAssignee?.displayName ?? '未分配'}</p><p style={{whiteSpace:'pre-wrap'}}>{item.description}</p>
        <form action={changeArchive.bind(null,projectId,itemId,item.version,true)}>
          {!stage?.enabled && <label>恢复后状态 <select name="statusId" required defaultValue=""><option value="" disabled>请选择启用的状态</option>
            {statuses.filter(s => s.enabled).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></label>}
          <button>恢复工作项</button>
        </form>
      </> : <>
        <form action={saveItem.bind(null,projectId,itemId,item.version)}>
          <p><label>标题 <input name="title" defaultValue={item.title} required maxLength={240}/></label></p>
          <p><label>详情描述 <textarea name="description" defaultValue={item.description} rows={8} cols={60} maxLength={50_000}/></label></p>
          <p><label>类型 <select name="type" defaultValue={item.type}>{itemTypeSchema.options.map(t => <option key={t} value={t}>{types[t]}</option>)}</select></label>{' '}
          <label>状态 <select name="statusId" defaultValue={item.statusId}>{statuses.filter(s => s.enabled).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{' '}
          <label>负责人 <select name="assigneeId" defaultValue={item.assigneeId ?? ''}><option value="">未分配</option>
            {members.filter(m => m.active || m.id === item.assigneeId).map(m => <option key={m.id} value={m.id}>{m.displayName}{m.active ? '' : '（已退出）'}</option>)}
          </select></label>{' '}
          <label>优先级 <select name="priority" defaultValue={item.priority}>{prioritySchema.options.map(p => <option key={p} value={p}>{priorities[p]}</option>)}</select></label>{' '}
          <label>截止日期 <input type="date" name="dueDate" defaultValue={item.dueDate ?? ''}/></label></p>
          <button>保存工作项</button>
        </form>
        <form action={changeArchive.bind(null,projectId,itemId,item.version,false)}><button>归档工作项</button></form>
      </>}
    </main>;
}

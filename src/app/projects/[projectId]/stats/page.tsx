import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError,typeFilterSchema } from '@/server/contracts';
import { getProject,requireProject } from '@/server/projects/access';
import { getIterationMemberStats,listMemberItems } from '@/server/reporting/members';
import { listIterations } from '@/server/work-items/settings';
import { resolveScope,urlScope } from '@/server/views/preferences';
import { typeLabels } from '@/ui/reporting/labels';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '../../../login/session';
import { setScopeAction } from '../view-actions';

type Search={scope?:string;type?:string;a?:string;completed?:string;cursor?:string};
export default async function StatsPage({params,searchParams}:{params:Promise<{projectId:string}>;searchParams:Promise<Search>}) {
  const actor=await requirePageActor();
  const {projectId}=await params;
  const query=await searchParams;
  const missing=(error:unknown):never=>{if(error instanceof DomainError) notFound(); throw error;};
  const scope=await Promise.resolve().then(()=>resolveScope(actor,projectId,urlScope(query.scope))).catch(missing);
  const path=`/projects/${projectId}`;
  if (scope.kind==='backlog') return <main><Link href={`${path}?scope=backlog`}>返回待办池</Link><h1>待办池不提供成员统计，请选择一个迭代。</h1></main>;
  const {iterationId}=scope;
  const type=typeFilterSchema.safeParse(query.type).data??'task';
  const [project,report,iterations,admin]=await Promise.all([
    getProject(actor,projectId),getIterationMemberStats(actor,projectId,iterationId,type),listIterations(actor,projectId),
    requireProject(actor,projectId,'admin').then(()=>true,problem=>{
      if (problem instanceof DomainError && problem.code==='forbidden') return false;
      throw problem;
    }),
  ]).catch(missing);
  const selected=query.a==='unassigned'?null:query.a;
  const member=selected===undefined?undefined:report.members.find(m=>m.assigneeId===selected);
  const completedOnly=query.completed==='1';
  const details=member?await listMemberItems(actor,projectId,iterationId,{type,assigneeId:member.assigneeId,completedOnly,cursor:query.cursor}).catch(missing):null;
  const reportPath=`${path}/stats?scope=${iterationId}&type=${type}`;
  const a=(id:string|null)=>id??'unassigned';
  const tabHrefs={
    table:`${path}?scope=${iterationId}`,
    board:`${path}?scope=${iterationId}&tab=board`,
    stats:`${path}/stats?scope=${iterationId}`,
    changes:`${path}/changes?scope=${iterationId}`,
  };
  return <div className="ws-page">
    <ProjectHeader project={project} scope={scope} iterations={iterations} activeTab="stats" admin={admin} tabHrefs={tabHrefs}
      switchScope={setScopeAction.bind(null,projectId,{scope:iterationId,tab:'stats',type})}/>
    <main className="ws-main">
      <form action={`${path}/stats`}><input type="hidden" name="scope" value={iterationId}/>
        <label>统计类型 <select name="type" defaultValue={type}>{Object.entries(typeLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>{' '}<button>应用</button>
      </form>
      <p>计入类型：{typeLabels[type]}。完成率为当前完成事项 ÷ 总数，不代表绩效。</p>
      <div className="ws-scroll-x">
        <table><thead><tr><th>负责人</th><th>已完成</th><th>总数</th><th>完成率</th></tr></thead><tbody>
          {report.members.map(m=><tr key={a(m.assigneeId)}><th scope="row">{m.displayName}{!m.active&&'（已退出）'}</th>
            <td><Link href={`${reportPath}&a=${a(m.assigneeId)}&completed=1`}>{m.completed}</Link></td>
            <td><Link href={`${reportPath}&a=${a(m.assigneeId)}`}>{m.total}</Link></td>
            <td>{m.rate===null?'—':new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(m.rate)}</td>
          </tr>)}
        </tbody></table>
      </div>
      {member&&details&&<section><h2>{member.displayName} · {completedOnly?'已完成':'全部'}明细</h2>
        {details.items.length?<ul>{details.items.map(item=><li key={item.id}><Link href={`${path}/items/${item.id}`}>{project.code}-{item.number} · {item.title}</Link></li>)}</ul>:<p>没有匹配的工作项。</p>}
        {details.nextCursor&&<Link href={`${reportPath}&a=${a(member.assigneeId)}&completed=${completedOnly?'1':'0'}&cursor=${details.nextCursor}`}>下一页明细</Link>}
      </section>}
    </main>
  </div>;
}

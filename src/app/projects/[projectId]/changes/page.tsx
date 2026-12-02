import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError,typeFilterSchema } from '@/server/contracts';
import { getProject,requireProject } from '@/server/projects/access';
import { getIterationChangeSummary,listChanges } from '@/server/reporting/changes';
import { recentRange } from '@/server/reporting/queries';
import { categories,changeCategorySchema } from '@/server/reporting/types';
import { listIterations,listStatuses } from '@/server/work-items/settings';
import { resolveScope,urlScope } from '@/server/views/preferences';
import { typeLabels,categoryLabels,eventLabels } from '@/ui/reporting/labels';
import { LocalTime } from '@/ui/reporting/local-time';
import { ProjectHeader } from '@/ui/workspace/project-header';
import { requirePageActor } from '../../../login/session';
import { setScopeAction } from '../view-actions';

type Search={scope?:string;type?:string;from?:string;to?:string;category?:string;cursor?:string};
export default async function ChangesPage({params,searchParams}:{params:Promise<{projectId:string}>;searchParams:Promise<Search>}) {
  const actor=await requirePageActor();
  const {projectId}=await params;
  const query=await searchParams;
  const missing=(error:unknown):never=>{if(error instanceof DomainError&&error.code==='not_found') notFound(); throw error;};
  const scope=await Promise.resolve().then(()=>resolveScope(actor,projectId,urlScope(query.scope))).catch(missing);
  const type=typeFilterSchema.safeParse(query.type).data??(scope.kind==='backlog'?'all':'task');
  const category=changeCategorySchema.safeParse(query.category).data;
  const recent=recentRange();
  const from=typeof query.from==='string'?query.from:recent.from;
  const to=typeof query.to==='string'?query.to:recent.to;
  const input={type,from,to,category,cursor:query.cursor};
  const path=`/projects/${projectId}`;
  const scopeValue=scope.kind==='backlog'?'backlog':scope.iterationId;
  const [project,iterations,statuses,admin]=await Promise.all([
    getProject(actor,projectId),listIterations(actor,projectId),listStatuses(actor,projectId),
    requireProject(actor,projectId,'admin').then(()=>true,problem=>{
      if (problem instanceof DomainError && problem.code==='forbidden') return false;
      throw problem;
    }),
  ]).catch(missing);
  const reports=await Promise.all([listChanges(actor,projectId,scope,input),scope.kind==='iteration'
    ?getIterationChangeSummary(actor,projectId,scope.iterationId,{type,from,to}):null]).catch(error=>{
    if (error instanceof DomainError&&error.code==='invalid') return null;
    return missing(error);
  });
  const url=(changes:Record<string,string|undefined>)=>{
    const search=new URLSearchParams({scope:scopeValue,type,from,to});
    for(const [k,v] of Object.entries(changes)) if(v!==undefined) search.set(k,v);
    return `${path}/changes?${search}`;
  };
  const iterationName=(id:string)=>iterations.find(i=>i.id===id)?.name??'迭代';
  const statusName=(id:string)=>statuses.find(s=>s.id===id)?.name??'—';
  const [events,summary]=reports??[null,null];
  const tabHrefs={
    table:`${path}?scope=${scopeValue}`,
    board:`${path}?scope=${scopeValue}&tab=board`,
    stats:scope.kind==='iteration'?`${path}/stats?scope=${scopeValue}`:undefined,
    changes:`${path}/changes?scope=${scopeValue}`,
  };
  return <div className="ws-page">
    <ProjectHeader project={project} scope={scope} iterations={iterations} activeTab="changes" admin={admin} tabHrefs={tabHrefs}
      switchScope={setScopeAction.bind(null,projectId,{scope:scopeValue,tab:'changes',type,from,to})}/>
    <main className="ws-main">
      <form action={`${path}/changes`}>
        <input type="hidden" name="scope" value={scopeValue}/>
        <label>开始时间（含时区） <input name="from" defaultValue={from} required maxLength={40}/></label>{' '}
        <label>结束时间（不含该时刻） <input name="to" defaultValue={to} required maxLength={40}/></label>{' '}
        <label>工作项类型 <select name="type" defaultValue={type}>{Object.entries(typeLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>{' '}
        <label>变更类别 <select name="category" defaultValue={category??''}><option value="">全部原始事件</option>{categories.map(key=><option key={key} value={key}>{categoryLabels[key]}</option>)}</select></label>{' '}
        <button>查询变更</button>
      </form>
      {!reports && <p role="alert">区间或游标无效。请使用带时区的 ISO 时间，例如 2026-01-01T09:00:00+08:00，且结束时间晚于开始时间。</p>}
      {summary&&<section><h2>完整摘要 · {typeLabels[type]}</h2>
        <p>新建即完成是新建的子集，不计作流转完成。</p>
        <div className="ws-scroll-x">
          <table><thead><tr><th>类别</th><th>事件数</th><th>去重工作项数</th></tr></thead><tbody>
            {categories.map(c=><tr key={c}><th scope="row"><Link href={url({category:c})}>{categoryLabels[c]}</Link></th><td>{summary.counts[c].eventCount}</td><td>{summary.counts[c].distinctItemCount}</td></tr>)}
          </tbody></table>
        </div>
      </section>}
      {events&&<section><h2>事件来源 · {category?categoryLabels[category]:'全部原始事件'}</h2>
        {events.items.length ? <div className="ws-scroll-x">
          <table><thead><tr><th>时间</th><th>变更</th><th>工作项</th><th>操作者</th><th>变更前 → 后</th></tr></thead><tbody>
            {events.items.map(e=>{
              const snapshot=(s:typeof e.before,name:string|null)=>s?`${s.scope.kind==='backlog'?'待办池':iterationName(s.scope.iterationId)} · ${typeLabels[s.type]} · ${statusName(s.statusId)} · ${name??'未分配'}${s.archivedAt?' · 已归档':''}`:'—';
              return <tr key={e.id}><td><LocalTime value={e.occurredAt}/></td><td>{e.createdCompleted?'新建即完成':e.category?categoryLabels[e.category]:eventLabels[e.kind]}</td>
                <td><Link href={`${path}/items/${e.itemId}`}>{project.code}-{e.item.number} · {e.item.title}</Link></td><td>{e.actorName}</td>
                <td>{snapshot(e.before,e.beforeAssigneeName)} → {snapshot(e.after,e.afterAssigneeName)}</td>
              </tr>;
            })}
          </tbody></table>
        </div>:<p>没有匹配的变更。</p>}
        {events.nextCursor&&<Link href={url({category,cursor:events.nextCursor})}>下一页事件</Link>}
      </section>}
    </main>
  </div>;
}

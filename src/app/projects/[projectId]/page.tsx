import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError } from '@/server/contracts';
import { getProject, listProjectMembers, requireProject } from '@/server/projects/access';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import { queryTable } from '@/server/views/queries';
import { queryBoard } from '@/server/views/board';
import { Board } from '@/ui/board/board';
import { listViews, resolveScope, urlScope, viewSelection } from '@/server/views/preferences';
import { SavedViews } from '@/ui/table/saved-views';
import { TableConfig } from '@/ui/table/config';
import { WorkTable } from '@/ui/table/work-table';
import { tableMutation } from '@/ui/table/actions';
import { requirePageActor } from '../../login/session';
import { addItem, updateBoardStatus } from './actions';
import { changeSavedView, setScopeAction } from './view-actions';

type Query = { scope?:string;error?:string;config?:string;q?:string;archived?:string;cursor?:string;view?:string;tab?:string;lanes?:string };
type Props = { params: Promise<{projectId:string}>; searchParams: Promise<Query> };
export default async function ProjectPage({ params, searchParams }: Props) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const { scope:raw,error,config:rawConfig,q,archived:archive,cursor,view,tab,lanes } = await searchParams;
  const boardTab = tab==='board';
  const swimlanes = lanes==='1';
  const search = typeof q==='string' ? q.slice(0,240) : '';
  const archived = !boardTab && archive==='1';
  const notVisible = (problem: unknown): never => {
    if (problem instanceof DomainError && problem.code==='not_found') notFound();
    throw problem;
  };
  const [scope,views] = await Promise.all([
    Promise.resolve().then(()=>resolveScope(actor,projectId,urlScope(raw))),listViews(actor,projectId),
  ]).catch(notVisible);
  const {selected:selectedView,unavailable,custom,config} = viewSelection(views,view,rawConfig);
  const tableInput = {config,search,archived};
  const [project,iterations,statuses,members,result,admin] = await Promise.all([
    getProject(actor,projectId),listIterations(actor,projectId),listStatuses(actor,projectId),listProjectMembers(actor,projectId),
    boardTab ? queryBoard(actor,projectId,scope,{filters:config.filters,search,swimlanes}) : queryTable(actor,projectId,scope,{...tableInput,cursor}).catch(problem=>{
      if (cursor && problem instanceof DomainError && problem.code==='invalid') return queryTable(actor,projectId,scope,tableInput);
      throw problem;
    }),
    requireProject(actor,projectId,'admin').then(()=>true,problem=>{
      if (problem instanceof DomainError && problem.code==='forbidden') return false;
      throw problem;
    }),
  ]).catch(notVisible);
  const active = iterations.filter(i=>!i.archivedAt);
  const historic = iterations.filter(i=>i.archivedAt);
  const selected = scope.kind==='iteration' ? iterations.find(i=>i.id===scope.iterationId) : undefined;
  const path = `/projects/${projectId}`;
  const scopeValue = scope.kind==='iteration' ? scope.iterationId : 'backlog';
  const query = new URLSearchParams({scope:scopeValue});
  if (selectedView) query.set('view',selectedView.id);
  if (custom&&!unavailable) query.set('config',JSON.stringify(custom));
  if (search) query.set('q',search);
  if (archived) query.set('archived','1');
  const exportHref = `${path}/export?${query}`;
  if (swimlanes) query.set('lanes','1');
  const tabHref = (board: boolean,laneMode=swimlanes) => {
    const next=new URLSearchParams(query);
    next.delete('cursor');
    if (board) {
      next.set('tab','board');
      next.delete('archived');
    }
    if (laneMode) next.set('lanes','1'); else next.delete('lanes');
    return `${path}?${next}`;
  };
  if (cursor) query.set('cursor',cursor);
  const href = `${path}?${query}`;
  const at = {scope:scopeValue,q:search,archived,view:selectedView?.id,override:unavailable?undefined:custom??undefined,
    tab:boardTab?'board' as const:undefined,swimlanes};
  const change = changeSavedView.bind(null,projectId,at,config,selectedView);
  return <main>
    <nav><Link href="/projects">我的项目</Link>{admin&&<> · <Link href={`${path}/settings`}>项目设置</Link></>}</nav>
    <h1>{project.code} · {project.name}</h1>
    <form action={setScopeAction.bind(null,projectId,at)}>
      <label>范围 <select name="scope" defaultValue={scopeValue} key={scopeValue}><option value="backlog">待办池</option>
        {active.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
        {historic.length>0&&<optgroup label="历史迭代">{historic.map(i=><option key={i.id} value={i.id}>{i.name}（已归档）</option>)}</optgroup>}
      </select></label>{' '}<button>切换范围</button>
    </form>
    <h2>{selected?.name??'待办池'}</h2>
    <nav aria-label="项目视图">{boardTab?<Link href={tabHref(false)}>表格</Link>:<strong>表格</strong>} · {boardTab?<strong>看板</strong>:<Link href={tabHref(true)}>看板</Link>} · {scope.kind==='iteration'&&<><Link href={`${path}/stats?scope=${scopeValue}`}>成员统计</Link> · </>}
      <Link href={`${path}/changes?scope=${scopeValue}`}>变更记录</Link>
    </nav>
    {unavailable&&<p role="alert">所选视图已删除或不可见，已恢复默认视图。</p>}
    {(error || rawConfig&&!custom)&&<p role="alert">无法使用所选配置或保存操作，请检查输入。</p>}
    {!selected?.archivedAt&&!archived&&<form action={addItem.bind(null,projectId,scope)}>
      <label>新建标题 <input name="title" required maxLength={240}/></label>{' '}
      <label>初始状态 <select name="statusId" defaultValue=""><option value="">默认</option>
        {statuses.filter(s=>s.enabled).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>{' '}<button>新建工作项</button>
    </form>}
    {'lanes' in result ? <Board board={result} project={project} swimlanes={swimlanes} ignoredFilter={!!config.filters.statusIds?.length}
      toggleHref={tabHref(true,!swimlanes)} changeStatus={updateBoardStatus.bind(null,projectId)}/> : <>
      <SavedViews {...{path,scope:scopeValue,q:search,views,selected:selectedView,admin}} create={change.bind(null,'create')} update={change.bind(null,'update')} remove={change.bind(null,'delete')}/>
      <a href={exportHref}>导出 CSV</a>
      <TableConfig key={JSON.stringify([config,search])} {...{config,href,search,statuses,members}}/>
      <WorkTable key={href} {...{project,scope,statuses,members,iterations,config,result,archived,href}} mutate={tableMutation.bind(null,projectId)}/>
    </>}
  </main>;
}

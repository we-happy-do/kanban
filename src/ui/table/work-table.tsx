'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import type { Id, Scope } from '@/server/contracts';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { Iteration, Status } from '@/server/work-items/types';
import type { ColumnKey, RowGroup, TableResult, TableRow, ViewConfig } from '@/server/views/queries';
import type { TableMutation } from './actions';
import { columnLabels, priorityLabels, typeLabels } from './config';
import './table.css';

type Props = { project:ProjectRef;scope:Scope;statuses:Status[];members:ProjectMember[];iterations:Iteration[];config:ViewConfig;
  result:TableResult;archived:boolean;href:string;mutate:TableMutation };
function link(href: string, changes: Record<string,string|null>) {
  const [path, query] = href.split('?');
  const next = new URLSearchParams(query);
  for (const [name,value] of Object.entries(changes)) { if (value === null) next.delete(name); else next.set(name,value); }
  return `${path}?${next}`;
}

export function WorkTable({ project, scope, statuses, members, iterations, config, result, archived, href, mutate }: Props) {
  const router = useRouter();
  const [selected, select] = useState<Id[]>([]);
  const [target, setTarget] = useState('');
  const [notice, setNotice] = useState<{text:string;error?:boolean;id?:Id}>();
  const [pending, start] = useTransition();
  const detail = (id: Id) => `/projects/${project.id}/items/${id}`;
  const currentScope = scope.kind==='backlog' ? 'backlog' : scope.iterationId;
  const options = [{ id:'backlog',name:'待办池' },...iterations.filter(i=>!i.archivedAt)].filter(i=>i.id!==currentScope);
  const run = (operation: Parameters<TableMutation>[0], row?: TableRow, reset?: () => void) => start(async () => {
    try {
      const result = await mutate(operation);
      if (!result.ok) { reset?.(); setNotice({text:result.error,error:true,id:row?.id}); return; }
      if (operation.kind==='move') { select([]); setTarget(''); }
      const text = operation.kind==='edit' ? '已更新，工作项可能已移位或不再匹配。' : operation.kind==='move' ? `已迁移 ${result.moved} 项。` : operation.kind==='archive' ? '已归档。' : '已恢复。';
      setNotice({text,id:row?.id});
      router.refresh();
    } catch { reset?.(); setNotice({text:'保存失败，请刷新后重试。',error:true,id:row?.id}); }
  });
  const columns = config.titlePinned ? ['title' as const,...config.columns.filter(c=>c!=='title')] : config.columns;
  const visible = result.kind==='flat' ? result.items : result.kind==='grouped' ? flatten(result.groups) : [];
  const picked = selected.filter(id=>visible.some(w=>w.id===id));
  const pinned = (name: ColumnKey) => name==='title' ? `work-title${config.titlePinned?' work-table-pinned':''}` : undefined;
  const statusLabel = (row: TableRow) => row.statusName + (statuses.find(s=>s.id===row.statusId)?.enabled ? '' : '（已停用）');
  function value(row: TableRow, column: ColumnKey): ReactNode {
    const short = `${project.code}-${row.number}`;
    const choice = (label: string, key: 'statusId'|'assigneeId'|'type'|'priority', selected: string, values: [string,string][], empty = false) =>
      <select aria-label={label} defaultValue={selected} disabled={pending} onChange={event=>{
        const element=event.currentTarget;
        run({kind:'edit',id:row.id,version:row.version,patch:{[key]:element.value || (empty?null:'')}},row,()=>{element.value=selected;});
      }}>{values.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>;
    switch (column) {
      case 'title': return <><Link href={detail(row.id)}>{row.title}</Link>{!archived&&<form onSubmit={e=>{e.preventDefault();const title=String(new FormData(e.currentTarget).get('title')??''); run({kind:'edit',id:row.id,version:row.version,patch:{title}},row);}}>
        <input aria-label={`编辑标题 ${short}`} name="title" defaultValue={row.title} maxLength={240} required disabled={pending}/><button disabled={pending}>保存</button>
      </form>}</>;
      case 'number': return short;
      case 'status': return archived ? statusLabel(row) : choice('状态','statusId',row.statusId,statuses.filter(s=>s.enabled).map(s=>[s.id,s.name]));
      case 'assignee': return archived ? (row.assigneeName ?? '未分配')+(row.assigneeActive===false?'（已退出）':'') : choice('负责人','assigneeId',row.assigneeId??'', [['','未分配'],...members.filter(m=>m.active || m.id===row.assigneeId).map(m=>[m.id,m.displayName+(m.active?'':'（已退出）')] as [string,string])],true);
      case 'type': return archived ? typeLabels[row.type] : choice('类型','type',row.type,Object.entries(typeLabels));
      case 'priority': return archived ? priorityLabels[row.priority] : choice('优先级','priority',row.priority,Object.entries(priorityLabels));
      case 'dueDate': return archived ? row.dueDate ?? '—' : <input aria-label="截止日期" type="date" defaultValue={row.dueDate??''} disabled={pending} onBlur={event=>{
        const element=event.currentTarget;
        if ((element.value||null)!==row.dueDate) run({kind:'edit',id:row.id,version:row.version,patch:{dueDate:element.value||null}},row,()=>{element.value=row.dueDate??'';});
      }}/>;
    }
  }
  function rows(items: TableRow[]) {
    return <div className="work-table-scroll"><table className="work-table">
      <thead><tr>{!archived&&<th scope="col">选择</th>}{columns.map(c=><th scope="col" key={c} className={pinned(c)}>{columnLabels[c]}</th>)}<th scope="col">操作</th></tr></thead>
      <tbody>{items.map(w=><tr key={`${w.id}:${w.version}`}>
        {!archived&&<td><input type="checkbox" aria-label={`选中 ${project.code}-${w.number}`} checked={selected.includes(w.id)} onChange={e=>select(list=>e.target.checked?[...list,w.id]:list.filter(id=>id!==w.id))}/></td>}
        {columns.map(c=><td key={c} className={pinned(c)}>{value(w,c)}</td>)}
        <td>{archived && !statuses.some(s=>s.id===w.statusId&&s.enabled) ? <Link href={detail(w.id)}>选择恢复状态</Link> :
          <button disabled={pending} onClick={()=>run({kind:archived?'restore':'archive',id:w.id,version:w.version},w)}>{archived?'恢复':'归档'}</button>}</td>
      </tr>)}</tbody>
    </table></div>;
  }
  function groups(all: RowGroup<TableRow>[], level: number): ReactNode {
    return all.map(g=><details open key={g.key} className="work-group" data-group-level={level}><summary>{g.label}（{g.count}）</summary>
      {g.children.length ? groups(g.children,level+1) : rows(g.rows)}
    </details>);
  }
  return <section aria-label="工作项表格">
    <div className="work-table-ops"><Link href={link(href,{archived:archived?null:'1',cursor:null})}>{archived?'当前工作项':'已归档'}</Link>
      {!archived && options.length>0 && <>
        <label>迁移到 <select value={target} onChange={e=>setTarget(e.target.value)}><option value="">选择范围</option>{options.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <button disabled={pending||!target||!picked.length} onClick={()=>run({kind:'move',ids:picked,source:scope,target:target==='backlog'?{kind:'backlog'}:{kind:'iteration',iterationId:target}})}>迁移选中项</button>
        <span>已选 {picked.length} 项</span>
      </>}
    </div>
    {notice&&<p role={notice.error?'alert':'status'}>{notice.text} {notice.id&&<Link href={detail(notice.id)}>查看详情</Link>}</p>}
    {result.kind==='group_limit' ? <p role="alert">超过 1,000 项，请收窄筛选或 <Link href={link(href,{config:JSON.stringify({...config,groupBy:[]}),cursor:null})}>切回平铺</Link>。</p> :
      visible.length===0 ? <p>没有匹配的工作项。</p> : result.kind==='grouped' ? groups(result.groups,1) : rows(result.items)}
    {result.kind==='flat'&&result.nextCursor&&<p><Link href={link(href,{cursor:result.nextCursor})}>下一页</Link></p>}
  </section>;
}

function flatten(groups: RowGroup<TableRow>[]): TableRow[] {
  return groups.flatMap(g=>g.children.length?flatten(g.children):g.rows);
}

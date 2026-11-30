'use client';

import { type FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ColumnKey, Filters, GroupKey, ViewConfig } from '@/server/views/queries';
import type { ProjectMember } from '@/server/projects/access';
import type { Status } from '@/server/work-items/types';

export const columnLabels = { number:'编号', title:'标题', status:'状态', assignee:'负责人', type:'类型', priority:'优先级', dueDate:'截止日期' };
export const typeLabels = {task:'任务',requirement:'需求',defect:'缺陷'};
export const priorityLabels = {low:'低',normal:'普通',high:'高',urgent:'紧急'};
const columns = Object.keys(columnLabels) as ColumnKey[];
const groupOptions = ['status','assignee','type','priority'] as const;
function swap<T>(list: T[], from: number, to: number) {
  const next = [...list]; [next[from],next[to]] = [next[to],next[from]]; return next;
}

type Props = { config:ViewConfig; href:string; search:string; statuses:Status[]; members:ProjectMember[] };
export function TableConfig({ config, href, search, statuses, members }: Props) {
  const [draft, set] = useState(config);
  const router = useRouter();
  const arrange = (key: 'columns'|'groupBy', from: number, to: number) => set(value=>({...value,[key]:swap(value[key] as Array<ColumnKey|GroupKey>,from,to)}));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const filters: Filters = {
      statusIds:data.getAll('statusIds').map(String), assignees:data.getAll('assignees').map(String),
      types:data.getAll('types') as Filters['types'], priorities:data.getAll('priorities') as Filters['priorities'],
    };
    const url = new URL(href,window.location.origin);
    url.searchParams.set('config',JSON.stringify({...draft,filters}));
    url.searchParams.delete('cursor');
    const q = String(data.get('q') ?? '').trim();
    if (q) url.searchParams.set('q',q); else url.searchParams.delete('q');
    router.push(url.pathname+url.search);
  }
  const multiselect = (name: keyof Filters, label: string, options: [string,string][]) => <label>{label} <select name={name} multiple size={Math.min(4,options.length || 1)} defaultValue={config.filters[name] ?? []}>
    {options.map(([value,title])=><option key={value} value={value}>{title}</option>)}
  </select></label>;
  return <form onSubmit={submit} className="table-config">
    <label>搜索标题或编号 <input name="q" type="search" defaultValue={search} maxLength={240}/></label>{' '}
    <button>应用表格配置</button>
    <div className="table-filters">
      {multiselect('statusIds','筛选状态',statuses.map(s=>[s.id,s.name]))}
      {multiselect('assignees','筛选负责人',[['unassigned','未分配'],...members.map(m=>[m.id,m.displayName+(m.active?'':'（已退出）')] as [string,string])])}
      {multiselect('types','筛选类型',Object.entries(typeLabels))}
      {multiselect('priorities','筛选优先级',Object.entries(priorityLabels))}
    </div>
    <fieldset><legend>分组（最多三级）</legend>
      {[0,1,2].map(index=><span key={index} className="table-option">
        <label>第 {index+1} 级分组 <select value={draft.groupBy[index] ?? ''} disabled={index>draft.groupBy.length} onChange={event=>{
          const selected = event.target.value as GroupKey|'';
          set(value=>{ const groups = [...value.groupBy]; if (selected) groups[index] = selected; else groups.splice(index,1); return {...value,groupBy:groups}; });
        }}><option value="">不分组</option>{groupOptions.map(k=><option key={k} value={k} disabled={draft.groupBy.includes(k)&&draft.groupBy[index]!==k}>{columnLabels[k]}</option>)}</select></label>
        <button type="button" aria-label={`向上移动分组 ${index+1}`} disabled={index===0 || index>=draft.groupBy.length} onClick={()=>arrange('groupBy',index,index-1)}>↑</button>
        <button type="button" aria-label={`向下移动分组 ${index+1}`} disabled={index>=draft.groupBy.length-1} onClick={()=>arrange('groupBy',index,index+1)}>↓</button>
      </span>)}
    </fieldset>
    <details><summary>列和排序</summary>
      <label><input type="checkbox" checked={draft.titlePinned} onChange={event=>set(value=>({...value,titlePinned:event.target.checked}))}/>冻结标题列</label>
      <div><strong>可见列：</strong>{draft.columns.map((key,index)=><span key={key} className="table-option">{columnLabels[key]}
        <button type="button" aria-label={`向左移动${columnLabels[key]}列`} disabled={index===0} onClick={()=>arrange('columns',index,index-1)}>←</button>
        <button type="button" aria-label={`向右移动${columnLabels[key]}列`} disabled={index>=draft.columns.length-1} onClick={()=>arrange('columns',index,index+1)}>→</button>
        {key!=='title'&&<button type="button" onClick={()=>set(value=>({...value,columns:value.columns.filter(c=>c!==key)}))}>隐藏</button>}
      </span>)}
      {columns.filter(k=>!draft.columns.includes(k)).map(k=><button type="button" key={k} onClick={()=>set(value=>({...value,columns:[...value.columns,k]}))}>显示{columnLabels[k]}</button>)}</div>
      <ol>{draft.sort.map((rule,index)=><li key={rule.key}>{columnLabels[rule.key]}{' '}
        <button type="button" onClick={()=>set(value=>({...value,sort:value.sort.map(s=>s.key===rule.key?{...s,direction:s.direction==='asc'?'desc':'asc'}:s)}))}>{rule.direction==='asc'?'升序':'降序'}</button>{' '}
        <button type="button" disabled={index===0} onClick={()=>set(value=>({...value,sort:swap(value.sort,index,index-1)}))}>优先</button>{' '}
        <button type="button" onClick={()=>set(value=>({...value,sort:value.sort.filter(s=>s.key!==rule.key)}))}>移除</button>
      </li>)}</ol>
      <label>添加排序字段 <select value="" onChange={event=>{const key=event.target.value as ColumnKey; if (key) set(value=>({...value,sort:[...value.sort,{key,direction:'asc'}]}));}}>
        <option value="">请选择</option>{columns.filter(k=>!draft.sort.some(s=>s.key===k)).map(k=><option key={k} value={k}>{columnLabels[k]}</option>)}
      </select></label>
    </details>
  </form>;
}

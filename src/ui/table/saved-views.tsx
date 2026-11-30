import type { SavedView } from '@/server/views/preferences';

type Props={path:string;scope:string;q:string;views:SavedView[];selected?:SavedView;admin:boolean;
  create:(form:FormData)=>Promise<void>;update:(form:FormData)=>Promise<void>;remove:(form:FormData)=>Promise<void>};
export function SavedViews({path,scope,q,views,selected,admin,create,update,remove}:Props) {
  const editable=selected&&(selected.kind==='personal'||admin);
  return <section aria-label="保存视图" className="table-config">
    <form action={path}>
      <input type="hidden" name="scope" value={scope}/>{q&&<input type="hidden" name="q" value={q}/>}
      <label>已保存视图 <select name="view" defaultValue={selected?.id??''} key={selected?.id??'default'}><option value="">默认视图</option>
        {views.map(v=><option key={v.id} value={v.id}>{v.kind==='team'?'团队':'个人'} · {v.name}</option>)}
      </select></label>{' '}<button>打开视图</button>
    </form>
    <form action={create}>
      <label>视图名称 <input name="name" required maxLength={100}/></label>{' '}
      {admin ? <label>视图可见性 <select name="kind" defaultValue="personal"><option value="personal">个人视图</option><option value="team">团队视图</option></select></label> : <input type="hidden" name="kind" value="personal"/>}{' '}
      <button>保存新视图</button>
    </form>
    {editable&&<form action={update} key={selected.id}>
      <label>当前视图名称 <input name="name" defaultValue={selected.name} required maxLength={100}/></label>{' '}
      <button>更新当前视图</button>{' '}<button formAction={remove} formNoValidate>删除当前视图</button>
    </form>}
  </section>;
}

import Link from 'next/link';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listVisibleProjects } from '@/server/projects/access';
import { signOut } from '../auth-actions';
import { requirePageActor } from '../login/session';

export default async function ProjectsPage() {
  const actor = await requirePageActor();
  const [projects, admin] = await Promise.all([listVisibleProjects(actor), canAdministerWorkspace(actor)]);
  return <main><h1>我的项目</h1>
    {admin && <Link href="/admin">工作区管理</Link>}
    <form action={signOut}><button>退出登录</button></form>
    {projects.length ? <ul>{projects.map(p => <li key={p.id}><Link href={`/projects/${p.id}`}>{p.code} · {p.name}</Link></li>)}</ul> : <p>暂无项目。请联系管理员。</p>}
  </main>;
}

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageActor } from '@/app/login/session';
import { DomainError } from '@/server/contracts';
import { listTokens } from '@/server/integrations/tokens';
import { getProject } from '@/server/projects/access';
import { LocalTime } from '@/ui/reporting/local-time';
import { IssueToken,RevokeToken } from './form';

export default async function TokensPage({params}:{params:Promise<{projectId:string}>}) {
  const actor=await requirePageActor();
  const {projectId}=await params;
  const [project,tokens]=await Promise.all([getProject(actor,projectId),listTokens(actor,projectId)]).catch(error=>{
    if(error instanceof DomainError) notFound(); throw error;
  });
  return <main>
    <Link href={`/projects/${projectId}/settings`}>返回项目设置</Link>
    <h1>{project.code} · AI 只读令牌</h1>
    <p>令牌只读取当前项目。请通过安全渠道交付，不要放在 URL、日志或聊天记录中。</p>
    <IssueToken projectId={projectId}/>
    <table><thead><tr><th>名称</th><th>签发人</th><th>签发时间</th><th>到期时间</th><th>操作</th></tr></thead><tbody>
      {tokens.map(t=><tr key={t.id}><th scope="row">{t.name}</th><td>{t.issuedBy}</td>
        <td><LocalTime value={t.createdAt.toISOString()}/></td><td><LocalTime value={t.expiresAt.toISOString()}/></td>
        <td>{t.revokedAt?<>已撤销：<LocalTime value={t.revokedAt.toISOString()}/></>:<RevokeToken projectId={projectId} tokenId={t.id}/>}</td>
      </tr>)}
    </tbody></table>
  </main>;
}

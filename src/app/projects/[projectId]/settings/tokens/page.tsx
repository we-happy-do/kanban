import { WorkspaceFrame } from '@/app/workspace-frame';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageActor } from '@/actions/session';
import { DomainError } from '@/shared/contracts';
import { listTokens } from '@/server/integrations/tokens';
import { getProject } from '@/server/projects/access';
import { LocalTime } from '@/ui/reporting/local-time';
import { IssueToken, RevokeToken } from './form';

export default async function TokensPage({ params }: { params: Promise<{ projectId: string }> }) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const [project, tokens] = await Promise.all([getProject(actor, projectId), listTokens(actor, projectId)]).catch(
    (error) => {
      if (error instanceof DomainError) notFound();
      throw error;
    },
  );

  const projectArchived = Boolean(project.archivedAt);

  return (
    <WorkspaceFrame actor={actor} projectId={projectId}>
      <header className="app-subbar sticky top-0 z-40 min-h-14">
        <div className="app-subbar-inner min-h-full max-w-[1080px] py-2">
          <div className="app-subbar-left min-w-0">
            <Link href={`/projects/${projectId}/settings`} className="app-subbar-back min-h-[36px] px-3 text-sm">
              ← 返回项目设置
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <h1 className="app-subbar-title min-w-0 truncate text-base">{project.code} · AI 只读令牌</h1>
            {projectArchived && <span className="app-chip app-chip-warn">已归档</span>}
          </div>
        </div>
      </header>

      <main className="app-container">
        <div className="app-status-banner app-status-banner-warn mgmt-tokens-banner">
          <span>令牌只读取当前项目。请通过安全渠道交付，不要放在 URL、日志或聊天记录中。</span>
        </div>

        <section className="app-card mgmt-tokens-issue-card">
          <div className="app-card-header">
            <h2 className="app-card-title">签发只读令牌</h2>
          </div>
          <div className="app-card-body">
            {projectArchived ? (
              <p className="m-0 text-sm text-[var(--ws-text-secondary)]">
                项目已归档，无法签发新令牌，仅可撤销已有令牌。
              </p>
            ) : (
              <IssueToken projectId={projectId} />
            )}
          </div>
        </section>

        <section className="app-card">
          <div className="app-card-header">
            <h2 className="app-card-title">已签发令牌</h2>
            <span className="app-card-meta">共 {tokens.length} 条记录</span>
          </div>
          <div className="ws-scroll-x">
            <table className="app-table min-w-[680px]">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>权限</th>
                  <th>签发人</th>
                  <th>签发时间</th>
                  <th>到期时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {tokens.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="mgmt-empty-row">
                      尚未签发任何只读令牌。
                    </td>
                  </tr>
                ) : (
                  tokens.map((t) => (
                    <tr key={t.id}>
                      <th scope="row" className="max-w-[16rem] truncate" title={t.name}>
                        {t.name}
                      </th>
                      <td>
                        <span className={t.allowComments ? 'app-chip app-chip-primary' : 'app-chip app-chip-muted'}>
                          {t.allowComments ? '含评论' : '仅元数据'}
                        </span>
                      </td>
                      <td className="max-w-[16rem] truncate" title={t.issuedBy}>
                        {t.issuedBy}
                      </td>
                      <td className="whitespace-nowrap">
                        <LocalTime value={t.createdAt.toISOString()} />
                      </td>
                      <td className="whitespace-nowrap">
                        <LocalTime value={t.expiresAt.toISOString()} />
                      </td>
                      <td>
                        {t.revokedAt ? (
                          <span className="app-chip app-chip-muted">
                            已撤销：
                            <LocalTime value={t.revokedAt.toISOString()} />
                          </span>
                        ) : (
                          <RevokeToken projectId={projectId} tokenId={t.id} tokenName={t.name} />
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </WorkspaceFrame>
  );
}

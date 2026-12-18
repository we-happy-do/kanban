import { WorkspaceFrame } from '@/app/workspace-frame';
import { getRequestLocale } from '@/app/locale';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePageActor } from '@/actions/session';
import { DomainError } from '@/shared/contracts';
import { translate } from '@/shared/i18n';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listTokens } from '@/server/integrations/tokens';
import { getProject, withProjectAccessScope } from '@/server/projects/access';
import { LocalTime } from '@/ui/reporting/local-time';
import { IssueToken, RevokeToken } from './form';

export default async function TokensPage({ params }: { params: Promise<{ projectId: string }> }) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  const [project, tokens, locale, workspaceAdmin] = await withProjectAccessScope(() =>
    Promise.all([
      getProject(actor, projectId),
      listTokens(actor, projectId),
      getRequestLocale(),
      canAdministerWorkspace(actor),
    ]),
  ).catch((error) => {
    if (error instanceof DomainError) notFound();
    throw error;
  });

  const projectArchived = Boolean(project.archivedAt);

  return (
    <WorkspaceFrame actor={actor} projectId={projectId} canAdmin={workspaceAdmin}>
      <header className="app-subbar sticky top-0 z-40 min-h-14">
        <div className="app-subbar-inner min-h-full max-w-[1080px] py-2">
          <div className="app-subbar-left min-w-0">
            <Link href={`/projects/${projectId}/settings`} className="app-subbar-back min-h-[36px] px-3 text-sm">
              {translate(locale, 'tokens.backToSettings')}
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <h1 className="app-subbar-title min-w-0 truncate text-base">
              {translate(locale, 'tokens.pageTitle', { code: project.code })}
            </h1>
            {projectArchived && (
              <span className="app-chip app-chip-warn">{translate(locale, 'workspace.archivedBadge')}</span>
            )}
          </div>
        </div>
      </header>

      <main className="app-container">
        <div className="app-status-banner app-status-banner-warn mgmt-tokens-banner">
          <span className="leading-relaxed">{translate(locale, 'tokens.banner')}</span>
          <p className="m-0 w-full border-t border-warning-border pt-2 text-xs leading-relaxed">
            {workspaceAdmin ? (
              <>
                {translate(locale, 'tokens.globalHintAdmin')}
                <Link
                  href="/admin?section=tokens"
                  className="font-semibold text-primary underline underline-offset-2 hover:text-[var(--ws-primary-hover)]"
                >
                  {translate(locale, 'tokens.globalHintLink')}
                </Link>
                {translate(locale, 'tokens.globalHintAdminSuffix')}
              </>
            ) : (
              translate(locale, 'tokens.globalHintMember')
            )}
          </p>
        </div>

        <section className="app-card mgmt-tokens-issue-card">
          <div className="app-card-header">
            <h2 className="app-card-title">{translate(locale, 'tokens.issueSectionTitle')}</h2>
          </div>
          <div className="app-card-body">
            {projectArchived ? (
              <p className="m-0 text-sm text-[var(--ws-text-secondary)]">
                {translate(locale, 'tokens.archivedNotice')}
              </p>
            ) : (
              <IssueToken projectId={projectId} />
            )}
          </div>
        </section>

        <section className="app-card">
          <div className="app-card-header">
            <h2 className="app-card-title">{translate(locale, 'tokens.issuedSectionTitle')}</h2>
            <span className="app-card-meta">{translate(locale, 'tokens.totalRecords', { count: tokens.length })}</span>
          </div>
          <div className="ws-scroll-x">
            <table className="app-table min-w-[680px]">
              <thead>
                <tr>
                  <th>{translate(locale, 'tokens.colName')}</th>
                  <th>{translate(locale, 'tokens.colPermission')}</th>
                  <th>{translate(locale, 'tokens.colIssuedBy')}</th>
                  <th>{translate(locale, 'tokens.colCreatedAt')}</th>
                  <th>{translate(locale, 'tokens.colExpiresAt')}</th>
                  <th>{translate(locale, 'tokens.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {tokens.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="mgmt-empty-row">
                      {translate(locale, 'tokens.empty')}
                    </td>
                  </tr>
                ) : (
                  tokens.map((t) => (
                    <tr key={t.id}>
                      <th scope="row" className="max-w-[16rem] truncate" title={t.name}>
                        {t.name}
                      </th>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={t.scope === 'read_write' ? 'app-chip app-chip-warn' : 'app-chip app-chip-muted'}
                          >
                            {t.scope === 'read_write'
                              ? translate(locale, 'tokens.scopeReadWriteBadge')
                              : translate(locale, 'tokens.scopeReadOnlyBadge')}
                          </span>
                          <span className={t.allowComments ? 'app-chip app-chip-primary' : 'app-chip app-chip-muted'}>
                            {t.allowComments
                              ? translate(locale, 'tokens.withComments')
                              : translate(locale, 'tokens.metadataOnly')}
                          </span>
                        </div>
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
                            {translate(locale, 'tokens.revokedPrefix')}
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

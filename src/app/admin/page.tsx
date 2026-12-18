import { ShieldCheck } from 'lucide-react';
import { notFound } from 'next/navigation';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { requirePageActor } from '@/actions/session';
import { getRequestLocale } from '@/app/locale';
import { translate, type MessageKey } from '@/shared/i18n';
import { canAdministerWorkspace, listWorkspaceAccounts, listWorkspaceProjects } from '@/server/accounts/admin';
import { listWorkspaceTokens } from '@/server/integrations/workspace-tokens';
import { listWorkflowTemplates } from '@/server/work-items/templates';
import {
  AdminBrowser,
  type AdminBrowserRow,
  type AdminBrowserSectionConfig,
  type AdminSection,
} from '@/ui/management/admin-browser';
import { AdminCreateProjectForm } from '@/ui/management/admin-create-project-form';
import { AdminProjectRow, ProjectBadgeIcon } from '@/ui/management/admin-project-row';
import {
  AdminTokenDetails,
  AdminTokenIssueForm,
  AdminTokenSummary,
  type AdminTokenView,
} from '@/ui/management/admin-token-forms';
import { AppTopBar } from '@/ui/shell/app-topbar';
import { AdminAccountActions, AdminForm } from './form';

export default async function AdminPage({ searchParams }: { searchParams?: Promise<{ section?: string }> }) {
  const actor = await requirePageActor();
  const locale = await getRequestLocale();
  const t = (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const admin = await canAdministerWorkspace(actor);
  if (!admin) notFound();
  const [accounts, projects, templates, workspaceTokens, resolvedParams] = await Promise.all([
    listWorkspaceAccounts(actor),
    listWorkspaceProjects(actor),
    listWorkflowTemplates(actor),
    listWorkspaceTokens(actor),
    searchParams ?? Promise.resolve<{ section?: string }>({}),
  ]);
  const initialSection: AdminSection =
    resolvedParams.section === 'tokens' ? 'tokens' : resolvedParams.section === 'projects' ? 'projects' : 'accounts';
  const nowMs = new Date().getTime();
  const people = accounts.filter((a) => a.active);
  const readyById = new Map(accounts.map((a) => [a.id, a.ready]));
  const select = (label: string, readyOnly = false, excludeIds?: ReadonlySet<string>) => (
    <label className="app-field mgmt-field-grow">
      <span className="app-label">{label}</span>
      <select className="app-select" name="userId" required defaultValue="">
        <option value="" disabled>
          {t('adm.page.choose')}
        </option>
        {people
          .filter((a) => (!readyOnly || a.ready) && (!excludeIds || !excludeIds.has(a.id)))
          .map((a) => (
            <option key={a.id} value={a.id}>
              {t('app.qualifiedName', { name: a.displayName, detail: a.login })}
              {!a.ready && t('adm.page.pwdPendingSuffix')}
            </option>
          ))}
      </select>
    </label>
  );

  const accountRows: AdminBrowserRow[] = accounts.map((account) => {
    const state = !account.active ? 'disabled' : !account.ready ? 'pending' : 'normal';
    const stateLabel = !account.active
      ? t('adm.page.stateDisabled')
      : !account.ready
        ? t('adm.page.statePwdPending')
        : t('adm.page.stateNormal');
    const dotClass = !account.active
      ? 'bg-[var(--ws-slate-dot)]'
      : !account.ready
        ? 'bg-[var(--ws-amber-dot)]'
        : 'bg-[var(--ws-emerald-dot)]';
    const statusTextClass = !account.active
      ? 'text-[var(--ws-text-muted)]'
      : !account.ready
        ? 'text-[var(--ws-amber-fg)]'
        : 'text-[var(--ws-emerald-fg)]';

    return {
      id: account.id,
      label: account.displayName,
      search: `${account.displayName} ${account.login} ${stateLabel}`,
      state,
      summary: (
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                account.active ? 'bg-accent text-primary' : 'bg-muted text-[var(--ws-text-secondary)]'
              }`}
              aria-hidden="true"
            >
              {account.displayName.slice(0, 1)}
            </span>
            <span
              className={`truncate text-sm font-medium ${
                account.active ? 'text-foreground' : 'text-[var(--ws-text-secondary)]'
              }`}
            >
              {account.displayName}
            </span>
            {account.id === actor.userId && <span className="app-chip app-chip-primary">{t('adm.page.me')}</span>}
          </div>
          <span className="truncate text-[13px] text-[var(--ws-text-secondary)]">{account.login}</span>
          <div className="min-w-0">
            {account.workspaceAdmin ? (
              <span className="app-chip app-chip-primary">
                <ShieldCheck size={12} strokeWidth={1.75} aria-hidden="true" />
                {t('adm.page.roleWsAdmin')}
              </span>
            ) : (
              <span className="text-[13px] text-[var(--ws-text-secondary)]">{t('adm.page.roleMember')}</span>
            )}
          </div>
          <span className={`inline-flex items-center gap-1.5 text-[13px] ${statusTextClass}`}>
            <span className={`inline-block size-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
            <span>{stateLabel}</span>
          </span>
        </>
      ),
      actions: (
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2.5 rounded-[var(--ws-radius-md)] border border-border bg-secondary p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mgmt-row-title">{account.displayName}</span>
              <span className="mgmt-row-sub"> ({account.login})</span>
              {account.id === actor.userId && (
                <span className="app-chip app-chip-primary">{t('adm.page.currentAccount')}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {account.workspaceAdmin ? (
                <span className="app-chip app-chip-primary">{t('adm.page.roleWsAdmin')}</span>
              ) : (
                <span className="app-chip">{t('adm.page.roleMember')}</span>
              )}
              {!account.active ? (
                <span className="app-chip app-chip-muted">{t('adm.page.stateDisabled')}</span>
              ) : !account.ready ? (
                <span className="app-chip app-chip-warn">{t('adm.page.statePwdPending')}</span>
              ) : (
                <span className="app-chip app-chip-success">{t('adm.page.stateNormal')}</span>
              )}
            </div>
            {account.email && (
              <p className="m-0 wrap-anywhere text-xs text-[var(--ws-text-secondary)]">
                {t('adm.page.email', { email: account.email })}
              </p>
            )}
          </section>

          {account.active && admin ? (
            <AdminAccountActions
              accountId={account.id}
              displayName={account.displayName}
              login={account.login}
              workspaceAdmin={account.workspaceAdmin}
            />
          ) : (
            <p className="m-0 rounded-[var(--ws-radius-md)] border border-border bg-secondary px-4 py-3 text-[13px] text-[var(--ws-text-secondary)]">
              {t('adm.page.disabledNotice')}
            </p>
          )}
        </div>
      ),
    };
  });

  const projectRows: AdminBrowserRow[] = projects.map((project) => {
    const isArchived = Boolean(project.archivedAt);
    const state = isArchived ? 'archived' : 'active';
    const stateLabel = isArchived ? t('adm.page.stateArchived') : t('adm.page.stateActive');
    const adminIds = new Set(project.administrators.map((a) => a.id));
    const administrators = project.administrators.map((a) => ({
      ...a,
      ready: readyById.get(a.id) ?? false,
    }));
    const hasCandidates = people.some((a) => !adminIds.has(a.id));
    const primaryAdmin = administrators[0];

    return {
      id: project.id,
      label: project.name,
      search: `${project.name} ${project.code} ${stateLabel}`,
      state,
      summary: (
        <>
          <div className="flex min-w-0 items-center gap-2.5">
            <ProjectBadgeIcon color={project.color} />
            <span
              className={`truncate text-sm font-medium ${
                isArchived ? 'text-[var(--ws-text-secondary)]' : 'text-foreground'
              }`}
            >
              {project.name}
            </span>
          </div>
          <span className="ws-project-code">{project.code}</span>
          <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
            {primaryAdmin ? (
              <>
                <span
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary"
                  aria-hidden="true"
                >
                  {primaryAdmin.displayName.slice(0, 1)}
                </span>
                <span className="truncate text-foreground">{primaryAdmin.displayName}</span>
                {administrators.length > 1 && (
                  <span className="shrink-0 text-xs text-muted-foreground">+{administrators.length - 1}</span>
                )}
                {administrators.some((a) => a.id === actor.userId) && (
                  <span className="app-chip app-chip-primary">{t('adm.page.me')}</span>
                )}
              </>
            ) : (
              <span className="text-[var(--ws-amber-fg)]">{t('adm.page.noValidAdmin')}</span>
            )}
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-[13px] ${
              isArchived ? 'text-[var(--ws-text-muted)]' : 'text-[var(--ws-emerald-fg)]'
            }`}
          >
            <span
              className={`inline-block size-2 shrink-0 rounded-full ${
                isArchived ? 'bg-[var(--ws-slate-dot)]' : 'bg-[var(--ws-emerald-dot)]'
              }`}
              aria-hidden="true"
            />
            <span>{stateLabel}</span>
          </span>
        </>
      ),
      actions: admin ? (
        <AdminProjectRow
          project={project}
          administrators={administrators}
          supplementSlot={
            hasCandidates ? (
              <AdminForm
                operation="supplement-project"
                label={t('adm.page.supplementLabel')}
                pendingLabel={t('adm.page.supplementPending')}
                className="app-inline-form mgmt-supplement-form"
              >
                <input type="hidden" name="projectId" value={project.id} />
                {select(t('adm.page.supplementAccount'), false, adminIds)}
              </AdminForm>
            ) : (
              <span className="text-xs text-[var(--ws-text-secondary)]">{t('adm.page.allAreAdmins')}</span>
            )
          }
        />
      ) : null,
    };
  });

  const tokenRows: AdminBrowserRow[] = workspaceTokens.map((token) => {
    const isRevoked = Boolean(token.revokedAt);
    const isExpired = !isRevoked && token.expiresAt.getTime() <= nowMs;
    const state = isRevoked ? 'revoked' : isExpired ? 'expired' : 'active';
    const stateLabel = isRevoked
      ? t('adm.tok.stateRevoked')
      : isExpired
        ? t('adm.tok.stateExpired')
        : t('adm.tok.stateActive');
    const view: AdminTokenView = {
      id: token.id,
      name: token.name,
      issuedBy: token.issuedBy,
      issuedByLogin: token.issuedByLogin,
      createdAt: token.createdAt.toISOString(),
      expiresAt: token.expiresAt.toISOString(),
      revokedAt: token.revokedAt ? token.revokedAt.toISOString() : null,
      allowComments: token.allowComments,
      scope: token.scope,
      state,
    };
    return {
      id: token.id,
      label: token.name,
      search: `${token.name} ${token.issuedBy} ${token.issuedByLogin} ${stateLabel}`,
      state,
      summary: <AdminTokenSummary token={view} />,
      actions: <AdminTokenDetails token={view} />,
    };
  });

  const sections: Record<AdminSection, AdminBrowserSectionConfig> = {
    accounts: {
      section: 'accounts',
      tabLabel: t('adm.page.accTab'),
      rows: accountRows,
      columnHeaders: [
        t('adm.page.accColAccount'),
        t('adm.page.accColLogin'),
        t('adm.page.accColRole'),
        t('adm.page.colStatus'),
      ],
      searchLabel: t('adm.page.accSearch'),
      searchPlaceholder: t('adm.page.accSearchPh'),
      stateFilterLabel: t('adm.page.accFilter'),
      stateOptions: [
        { value: 'normal', label: t('adm.page.stateNormal') },
        { value: 'pending', label: t('adm.page.statePwdPending') },
        { value: 'disabled', label: t('adm.page.stateDisabled') },
      ],
      createLabel: admin ? t('adm.page.accCreate') : undefined,
      createTitle: t('adm.page.accCreate'),
      createDescription: t('adm.page.accCreateDesc'),
      createSlot: admin ? (
        <AdminForm
          operation="create-account"
          label={t('adm.page.accIssue')}
          pendingLabel={t('adm.page.accIssuing')}
          className="mgmt-admin-form-stacked flex flex-col gap-3.5"
          variant="primary"
        >
          <label className="app-field">
            <span className="app-label">{t('adm.page.accNewLogin')}</span>
            <input className="app-input" name="login" maxLength={120} required />
          </label>
          <label className="app-field">
            <span className="app-label">{t('adm.page.accDisplayName')}</span>
            <input className="app-input" name="displayName" maxLength={120} required />
          </label>
          <label className="app-field">
            <span className="app-label">{t('adm.page.accEmailOpt')}</span>
            <input className="app-input" type="email" name="email" maxLength={254} />
          </label>
        </AdminForm>
      ) : undefined,
      drawerSubtitle: t('adm.page.accDrawer'),
      footerSummaryUnit: t('adm.page.accUnit'),
      footerNote: t('adm.page.accFooter'),
      emptyText: t('adm.page.accEmpty'),
      emptyFilterText: t('adm.page.accEmptyFilter'),
    },
    projects: {
      section: 'projects',
      tabLabel: t('adm.page.prjTab'),
      rows: projectRows,
      columnHeaders: [
        t('adm.page.prjColProject'),
        t('adm.page.prjColCode'),
        t('adm.page.prjColAdmins'),
        t('adm.page.colStatus'),
      ],
      searchLabel: t('adm.page.prjSearch'),
      searchPlaceholder: t('adm.page.prjSearchPh'),
      stateFilterLabel: t('adm.page.prjFilter'),
      stateOptions: [
        { value: 'active', label: t('adm.page.stateActive') },
        { value: 'archived', label: t('adm.page.stateArchived') },
      ],
      createLabel: admin ? t('adm.page.prjCreate') : undefined,
      createTitle: t('adm.page.prjCreate'),
      createDescription: t('adm.page.prjCreateDesc'),
      createSlot: admin ? (
        <AdminCreateProjectForm
          readyAccounts={people
            .filter((a) => a.ready)
            .map((a) => ({ id: a.id, login: a.login, displayName: a.displayName, ready: a.ready }))}
          templates={templates.map((t) => ({ id: t.id, name: t.name, isBuiltin: t.isBuiltin }))}
          sourceProjects={projects.map((p) => ({
            id: p.id,
            code: p.code,
            name: p.name,
            archivedAt: p.archivedAt,
          }))}
        />
      ) : undefined,
      drawerSubtitle: t('adm.page.prjDrawer'),
      footerSummaryUnit: t('adm.page.prjUnit'),
      footerNote: t('adm.page.prjFooter'),
      emptyText: t('adm.page.prjEmpty'),
      emptyFilterText: t('adm.page.prjEmptyFilter'),
    },
    tokens: {
      section: 'tokens',
      tabLabel: t('adm.page.tokTab'),
      rows: tokenRows,
      columnHeaders: [
        t('adm.page.tokColName'),
        t('adm.page.tokColScope'),
        t('adm.page.tokColIssuer'),
        t('adm.page.colStatus'),
      ],
      searchLabel: t('adm.page.tokSearch'),
      searchPlaceholder: t('adm.page.tokSearchPh'),
      stateFilterLabel: t('adm.page.tokFilter'),
      stateOptions: [
        { value: 'active', label: t('adm.tok.stateActive') },
        { value: 'expired', label: t('adm.tok.stateExpired') },
        { value: 'revoked', label: t('adm.tok.stateRevoked') },
      ],
      createLabel: t('adm.page.tokCreate'),
      createTitle: t('adm.page.tokCreate'),
      createDescription: t('adm.page.tokCreateDesc'),
      createSlot: <AdminTokenIssueForm />,
      drawerSubtitle: t('adm.page.tokDrawer'),
      footerSummaryUnit: t('adm.page.tokUnit'),
      footerNote: t('adm.page.tokFooter'),
      emptyText: t('adm.page.tokEmpty'),
      emptyFilterText: t('adm.page.tokEmptyFilter'),
    },
  };

  return (
    <WorkspaceFrame actor={actor} canAdmin={admin}>
      <AppTopBar title={t('adm.browser.title')} />
      <main className="app-container">
        <AdminBrowser initialSection={initialSection} sections={sections} />
      </main>
    </WorkspaceFrame>
  );
}

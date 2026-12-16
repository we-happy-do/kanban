import { StatusNameInput } from '@/ui/settings/settings-row-actions';
import { WorkspaceFrame } from '@/app/workspace-frame';
import { getRequestLocale } from '@/app/locale';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, itemTypeSchema, statusCategorySchema } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';
import { listProjectAuditEvents, listWorkflowTemplates } from '@/server/work-items/templates';
import { CustomFieldsPanel } from '@/ui/settings/custom-fields-panel';
import { ItemTemplatesPanel } from '@/ui/settings/item-templates-panel';
import { IterationFields } from '@/ui/settings/iteration-fields';
import { ProjectDangerPanel } from '@/ui/settings/project-danger-panel';
import { ProjectGeneralPanel } from '@/ui/settings/project-general-panel';
import { PendingSubmitButton } from '@/ui/settings/pending-submit-button';
import { SettingsActionForm, SettingsSectionProvider } from '@/ui/settings/settings-action-form';
import { SettingsNavShell, type SettingsNavItem } from '@/ui/settings/settings-nav-shell';
import { IterationRowActions, MemberRowActions, StatusRowActions } from '@/ui/settings/settings-row-actions';
import { WorkflowSettingsPanel } from '@/ui/settings/workflow-settings-panel';
import { colorLabelKeys } from '@/ui/settings/settings-labels';
import { StatusTypeFields } from '@/ui/workspace/status-type-fields';
import { getTypeLabels } from '@/ui/table/config';
import { withProjectAccessScope } from '@/server/projects/access';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import type { Iteration } from '@/server/work-items/types';
import { resolveStatusColor, statusColorOptions } from '@/ui/workspace/status-colors';
import { requirePageActor } from '@/actions/session';
import { changeSettings } from '@/actions/project';

const categoryNameKeys = {
  unstarted: 'set.wf.catUnstarted',
  started: 'set.wf.catStarted',
  completed: 'set.wf.catCompleted',
} as const;

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string; statusType?: string }>;
}) {
  const [actor, { projectId }, { error, statusType }, locale] = await Promise.all([
    requirePageActor(),
    params,
    searchParams,
    getRequestLocale(),
  ]);
  const [meta, templates, audits] = await withProjectAccessScope(async () => {
    const results = await Promise.all([
      loadProjectWorkspaceMeta(actor, projectId, { includeItemTemplates: true }),
      listWorkflowTemplates(actor, projectId),
      listProjectAuditEvents(actor, projectId),
    ]);
    if (!results[0].isProjectAdmin) throw new DomainError('forbidden');
    return results;
  }).catch((problem) => {
    if (problem instanceof DomainError) notFound();
    throw problem;
  });
  const {
    project,
    iterations,
    statuses,
    members,
    workflow,
    customFields,
    itemTemplates,
    isWorkspaceAdmin: workspaceAdmin,
  } = meta;
  const t = (key: MessageKey, params?: Record<string, string | number>) => translate(locale, key, params);
  const typeLabels = getTypeLabels(locale);
  const selectedType = itemTypeSchema.safeParse(statusType).data;
  const action = (operation: string, id?: string) => changeSettings.bind(null, projectId, operation, id);
  const visibleStatuses = selectedType
    ? statuses.filter((status) => status.applicableTypes.includes(selectedType))
    : statuses;
  const activeMembersCount = members.filter((m) => m.active).length;
  const projectArchived = Boolean(project.archivedAt);
  const navItems: SettingsNavItem[] = [
    { id: 'settings-general', label: t('set.page.navGeneral'), icon: 'general' },
    { id: 'settings-iterations', label: t('set.page.navIterations'), icon: 'iterations' },
    { id: 'settings-statuses', label: t('set.page.navStatuses'), icon: 'statuses' },
    { id: 'settings-members', label: t('set.page.navMembers'), icon: 'members', badge: activeMembersCount },
    { id: 'settings-workflow', label: t('set.page.navWorkflow'), icon: 'audit' },
    { id: 'project-custom-fields', label: t('set.page.navFields'), icon: 'fields' },
    { id: 'settings-templates', label: t('set.page.navTemplates'), icon: 'templates' },
    {
      id: 'settings-tokens',
      label: t('set.page.navTokens'),
      icon: 'tokens',
      href: `/projects/${projectId}/settings/tokens`,
    },
    { id: 'settings-danger', label: t('set.page.navDanger'), icon: 'danger', tone: 'danger' },
  ];

  const iterationFields = (i?: Iteration) => (
    <IterationFields
      iteration={i}
      iterationCount={iterations.length}
      disabled={projectArchived}
      labels={{ name: t('set.page.iterName'), start: t('set.page.startDate'), end: t('set.page.endDate') }}
    />
  );

  return (
    <WorkspaceFrame
      actor={actor}
      projectId={projectId}
      canAdmin={workspaceAdmin}
      className="flex h-dvh flex-col overflow-hidden"
    >
      <header className="app-subbar z-40 min-h-14 shrink-0">
        <div className="app-subbar-inner min-h-full max-w-[1160px] py-2">
          <div className="app-subbar-left min-w-0">
            <Link href={`/projects/${projectId}`} className="app-subbar-back min-h-[36px] px-3 text-sm">
              {t('set.page.back')}
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <h1
              className="app-subbar-title min-w-0 truncate text-base"
              title={t('set.page.title', { name: project.name })}
            >
              {t('set.page.title', { name: project.name })}
            </h1>
            <span className="ws-project-code">{project.code}</span>
            {projectArchived && <span className="app-chip app-chip-warn">{t('set.page.archived')}</span>}
          </div>
          <div className="app-subbar-right">
            <Link href={`/projects/${projectId}/settings/tokens`} className="ws-btn min-h-[36px] px-3.5 text-sm">
              {t('set.page.manageTokens')}
            </Link>
          </div>
        </div>
      </header>

      <main className="min-h-0 w-full flex-1 overflow-hidden">
        <SettingsNavShell
          items={navItems}
          initialSectionId={selectedType && !error ? 'settings-statuses' : 'settings-general'}
          autoScrollSectionId={selectedType && !error ? 'settings-statuses' : undefined}
        >
          {error && (
            <p role="alert" className="ws-alert mb-4">
              {error === 'conflict' ? t('set.page.errConflict') : t('set.page.errGeneric')}
            </p>
          )}

          {projectArchived && (
            <div role="status" className="app-status-banner app-status-banner-warn mb-4">
              <span>{t('set.page.archivedBanner')}</span>
            </div>
          )}

          <div className="mgmt-stack gap-6">
            <div id="settings-general" className="scroll-mt-6">
              <ProjectGeneralPanel project={project} />
            </div>

            <fieldset disabled={projectArchived} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
              <section id="settings-iterations" className="app-card scroll-mt-6">
                <div className="app-card-header">
                  <h2 className="app-card-title">{t('set.page.iterations')}</h2>
                  <span className="app-card-meta">{t('set.page.iterCount', { n: iterations.length })}</span>
                </div>
                <div className="app-card-body">
                  <SettingsSectionProvider>
                    <div className="mgmt-create-strip">
                      <SettingsActionForm action={action('iteration')} resetOnSuccess className="app-inline-form">
                        {iterationFields()}
                        <PendingSubmitButton
                          className="ws-btn ws-btn-primary h-9"
                          pendingLabel={t('set.page.creating')}
                        >
                          {t('set.page.createIter')}
                        </PendingSubmitButton>
                      </SettingsActionForm>
                    </div>
                    <ul className="mgmt-list">
                      {iterations.length === 0 ? (
                        <li className="mgmt-empty-row">{t('set.page.noIter')}</li>
                      ) : (
                        iterations.map((i) => (
                          <li
                            key={i.id}
                            className={
                              i.archivedAt
                                ? 'mgmt-row mgmt-row-muted flex-col items-stretch gap-3 p-4'
                                : 'mgmt-row flex-col items-stretch gap-3 p-4'
                            }
                          >
                            <SettingsActionForm action={action('iteration', i.id)} className="app-inline-form w-full">
                              {iterationFields(i)}
                              <PendingSubmitButton className="ws-btn h-9" pendingLabel={t('set.common.saving')}>
                                {t('set.page.saveIter')}
                              </PendingSubmitButton>
                            </SettingsActionForm>
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                              <div className="flex items-center gap-2">
                                {i.archivedAt ? (
                                  <span className="app-chip app-chip-warn">{t('set.page.archived')}</span>
                                ) : (
                                  <span className="text-xs text-[var(--ws-text-muted)]">
                                    {t('set.page.activeIter')}
                                  </span>
                                )}
                              </div>
                              <IterationRowActions
                                projectId={projectId}
                                projectCode={project.code}
                                iterationId={i.id}
                                iterationName={i.name}
                                archived={Boolean(i.archivedAt)}
                                projectArchived={projectArchived}
                                archiveAction={action('archive-iteration', i.id)}
                                unarchiveAction={action('unarchive-iteration', i.id)}
                              />
                            </div>
                          </li>
                        ))
                      )}
                    </ul>
                  </SettingsSectionProvider>
                </div>
              </section>

              <section id="settings-statuses" className="app-card scroll-mt-6">
                <div className="app-card-header">
                  <h2 className="app-card-title scroll-mt-6" id="project-statuses">
                    {t('set.page.statuses')}
                  </h2>
                  <span className="app-card-meta">
                    {t('set.page.statusMeta', { n: visibleStatuses.length })}
                    {selectedType ? t('set.page.statusMetaFiltered') : ''}
                  </span>
                </div>
                <div className="app-card-body">
                  <SettingsSectionProvider>
                    <nav className="mgmt-workflow-types mgmt-status-filter" aria-label={t('set.page.statusFilterAria')}>
                      <Link
                        className="ws-btn"
                        scroll={false}
                        aria-current={selectedType ? undefined : 'true'}
                        href={`/projects/${projectId}/settings#project-statuses`}
                      >
                        {t('set.page.all')}
                      </Link>
                      {itemTypeSchema.options.map((type) => (
                        <Link
                          className="ws-btn"
                          scroll={false}
                          key={type}
                          aria-current={type === selectedType ? 'true' : undefined}
                          href={`/projects/${projectId}/settings?statusType=${type}#project-statuses`}
                        >
                          {typeLabels[type]}
                        </Link>
                      ))}
                    </nav>
                    <div className="mgmt-create-strip">
                      <SettingsActionForm action={action('status')} resetOnSuccess className="flex flex-col gap-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_144px_12rem]">
                          <label className="app-field">
                            <span className="app-label">{t('set.page.newStatusName')}</span>
                            <input
                              className="app-input"
                              name="name"
                              required
                              maxLength={120}
                              placeholder={t('set.page.newStatusPh')}
                            />
                          </label>
                          <label className="app-field">
                            <span className="app-label">{t('set.page.statusCategory')}</span>
                            <select className="app-select" name="category">
                              {statusCategorySchema.options.map((c) => (
                                <option key={c} value={c}>
                                  {t(categoryNameKeys[c])}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="app-field">
                            <span className="app-label">{t('set.page.statusColor')}</span>
                            <select className="app-select" name="color" defaultValue="">
                              <option value="">{t('set.page.colorDefault')}</option>
                              {statusColorOptions.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {t(colorLabelKeys[c.value])}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <StatusTypeFields types={selectedType ? [selectedType] : undefined} />
                          <PendingSubmitButton
                            className="ws-btn ws-btn-primary h-9"
                            pendingLabel={t('set.page.adding')}
                          >
                            {t('set.page.addStatus')}
                          </PendingSubmitButton>
                        </div>
                      </SettingsActionForm>
                    </div>
                    <ol className="mgmt-list">
                      {visibleStatuses.map((s) => (
                        <li
                          key={s.id}
                          className={
                            s.enabled
                              ? 'mgmt-row flex-col items-stretch gap-3 p-4'
                              : 'mgmt-row mgmt-row-muted flex-col items-stretch gap-3 p-4'
                          }
                        >
                          <SettingsActionForm action={action('status', s.id)} className="flex w-full flex-col gap-3">
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
                              <label className="app-field">
                                <span className="app-label">{t('set.page.statusName')}</span>
                                <StatusNameInput key={s.name} name={s.name} />
                              </label>
                              <label className="app-field">
                                <span className="app-label">{t('set.page.color')}</span>
                                <select
                                  key={s.color ?? ''}
                                  className="app-select"
                                  name="color"
                                  defaultValue={s.color ?? ''}
                                >
                                  <option value="">{t('set.page.colorDefault')}</option>
                                  {statusColorOptions.map((c) => (
                                    <option key={c.value} value={c.value}>
                                      {t(colorLabelKeys[c.value])}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <PendingSubmitButton className="ws-btn h-9" pendingLabel={t('set.common.saving')}>
                                {t('set.page.save')}
                              </PendingSubmitButton>
                            </div>
                            <StatusTypeFields key={s.applicableTypes.join()} types={s.applicableTypes} />
                          </SettingsActionForm>
                          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border pt-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className="ws-status-pill"
                                data-category={s.category}
                                data-status-color={resolveStatusColor(s.color, s.category)}
                              >
                                <span
                                  className="ws-status-dot"
                                  data-status-color={resolveStatusColor(s.color, s.category)}
                                  aria-hidden="true"
                                />
                                {t(categoryNameKeys[s.category])}
                              </span>
                              {itemTypeSchema.options
                                .filter((type) => workflow.typeDefaults[type] === s.id)
                                .map((type) => (
                                  <span key={type} className="app-chip app-chip-primary">
                                    {t('set.page.typeDefault', { type: typeLabels[type] })}
                                  </span>
                                ))}
                              {!s.enabled && (
                                <span className="app-chip app-chip-muted">{t('set.cf.disabledChip')}</span>
                              )}
                            </div>
                            <StatusRowActions
                              statusName={s.name}
                              enabled={s.enabled}
                              isFirst={s.id === statuses[0]?.id}
                              isLast={s.id === statuses.at(-1)?.id}
                              isTypeFiltered={Boolean(selectedType)}
                              isTypeDefault={Object.values(workflow.typeDefaults).includes(s.id)}
                              canSetDefault={
                                s.category === 'unstarted' &&
                                s.enabled &&
                                !s.isDefault &&
                                s.applicableTypes.includes('task')
                              }
                              projectArchived={projectArchived}
                              upAction={action('status-up', s.id)}
                              downAction={action('status-down', s.id)}
                              disableAction={action('status-disable', s.id)}
                              enableAction={action('status-enable', s.id)}
                              defaultAction={action('status-default', s.id)}
                            />
                          </div>
                        </li>
                      ))}
                    </ol>
                  </SettingsSectionProvider>
                </div>
              </section>

              <section id="settings-members" className="app-card scroll-mt-6">
                <div className="app-card-header">
                  <h2 className="app-card-title">{t('set.page.members')}</h2>
                  <span className="app-card-meta">{t('set.page.memberCount', { n: activeMembersCount })}</span>
                </div>
                <div className="app-card-body">
                  <SettingsSectionProvider>
                    <div className="mgmt-create-strip">
                      <SettingsActionForm action={action('member-add')} resetOnSuccess className="app-inline-form">
                        <label className="app-field mgmt-field-grow">
                          <span className="app-label">{t('set.page.memberLogin')}</span>
                          <input
                            className="app-input"
                            name="login"
                            maxLength={120}
                            required
                            placeholder={t('set.page.memberLoginPh')}
                          />
                        </label>
                        <PendingSubmitButton className="ws-btn ws-btn-primary h-9" pendingLabel={t('set.page.adding')}>
                          {t('set.page.addMember')}
                        </PendingSubmitButton>
                      </SettingsActionForm>
                    </div>
                    <ul className="mgmt-list">
                      {members.map((m) => {
                        const roleLabel = m.active
                          ? m.role === 'admin'
                            ? t('set.page.roleAdmin')
                            : t('set.page.roleMember')
                          : t('set.page.roleLeft');
                        return (
                          <li key={m.id} className={m.active ? 'mgmt-row' : 'mgmt-row mgmt-row-muted'}>
                            <div className="mgmt-row-main">
                              <span className="mgmt-row-title">{m.displayName}</span>
                              <span className="mgmt-dot-sep">{' · '}</span>
                              <span
                                className={
                                  m.active
                                    ? m.role === 'admin'
                                      ? 'app-chip app-chip-primary'
                                      : 'app-chip'
                                    : 'app-chip app-chip-muted'
                                }
                              >
                                {roleLabel}
                              </span>
                            </div>
                            {m.active && (
                              <MemberRowActions
                                displayName={m.displayName}
                                isAdmin={m.role === 'admin'}
                                projectArchived={projectArchived}
                                toggleRoleAction={action(m.role === 'admin' ? 'member-normal' : 'member-admin', m.id)}
                                removeAction={action('member-remove', m.id)}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </SettingsSectionProvider>
                </div>
              </section>
            </fieldset>

            <div id="settings-workflow" className="flex flex-col gap-6 scroll-mt-6">
              <WorkflowSettingsPanel
                {...{ projectId, statuses, workflow, templates, audits, workspaceAdmin }}
                readOnly={projectArchived}
              />
            </div>
            <CustomFieldsPanel
              projectId={projectId}
              fields={customFields}
              requiredBuiltinFields={project.requiredBuiltinFields}
              readOnly={projectArchived}
            />
            <div id="settings-templates" className="scroll-mt-6">
              <ItemTemplatesPanel projectId={projectId} initialTemplates={itemTemplates} readOnly={projectArchived} />
            </div>

            <div id="settings-danger" className="scroll-mt-6">
              <ProjectDangerPanel project={project} workspaceAdmin={workspaceAdmin} />
            </div>
          </div>
        </SettingsNavShell>
      </main>
    </WorkspaceFrame>
  );
}

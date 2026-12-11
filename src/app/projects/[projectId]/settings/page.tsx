import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DomainError, itemTypeSchema, statusCategorySchema } from '@/shared/contracts';
import { canAdministerWorkspace } from '@/server/accounts/admin';
import { listProjectAuditEvents, listWorkflowTemplates } from '@/server/work-items/templates';
import { getProjectWorkflowConfig } from '@/server/work-items/workflows';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { listProjectItemTemplates } from '@/server/projects/item-templates';
import { CustomFieldsPanel } from '@/ui/settings/custom-fields-panel';
import { ItemTemplatesPanel } from '@/ui/settings/item-templates-panel';
import { DatePicker } from '@/ui/date/date-picker';
import { ProjectDangerPanel } from '@/ui/settings/project-danger-panel';
import { ProjectGeneralPanel } from '@/ui/settings/project-general-panel';
import { SettingsNavShell, type SettingsNavItem } from '@/ui/settings/settings-nav-shell';
import { WorkflowSettingsPanel } from '@/ui/settings/workflow-settings-panel';
import { StatusTypeFields } from '@/ui/workspace/status-type-fields';
import { IterationRolloverButton } from '@/ui/workspace/iteration-rollover-dialog';
import { typeLabels } from '@/ui/table/config';
import { getProject, listProjectMembers, requireProject } from '@/server/projects/access';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import type { Iteration } from '@/server/work-items/types';
import { resolveStatusColor, statusColorOptions } from '@/ui/workspace/status-colors';
import { requirePageActor } from '@/actions/session';
import { changeSettings } from '@/actions/project';

const categoryNames = { unstarted: '未开始', started: '进行中', completed: '已完成' };

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ error?: string; statusType?: string }>;
}) {
  const actor = await requirePageActor();
  const { projectId } = await params;
  try {
    await requireProject(actor, projectId, 'admin');
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const [
    project,
    iterations,
    statuses,
    members,
    { error, statusType },
    workflow,
    templates,
    audits,
    workspaceAdmin,
    customFields,
    itemTemplates,
  ] = await Promise.all([
    getProject(actor, projectId),
    listIterations(actor, projectId),
    listStatuses(actor, projectId),
    listProjectMembers(actor, projectId),
    searchParams,
    getProjectWorkflowConfig(actor, projectId),
    listWorkflowTemplates(actor, projectId),
    listProjectAuditEvents(actor, projectId),
    canAdministerWorkspace(actor),
    listCustomFields(actor, projectId),
    listProjectItemTemplates(actor, projectId),
  ]);
  const selectedType = itemTypeSchema.safeParse(statusType).data;
  const action = (operation: string, id?: string) => changeSettings.bind(null, projectId, operation, id, selectedType);
  const visibleStatuses = selectedType
    ? statuses.filter((status) => status.applicableTypes.includes(selectedType))
    : statuses;
  const activeMembersCount = members.filter((m) => m.active).length;
  const projectArchived = Boolean(project.archivedAt);
  const navItems: SettingsNavItem[] = [
    { id: 'settings-general', label: '基本信息', icon: 'general' },
    { id: 'settings-iterations', label: '迭代管理', icon: 'iterations' },
    { id: 'settings-statuses', label: '状态管理', icon: 'statuses' },
    { id: 'settings-members', label: '项目成员', icon: 'members', badge: activeMembersCount },
    { id: 'settings-workflow', label: '工作流与审计', icon: 'audit' },
    { id: 'project-custom-fields', label: '自定义字段', icon: 'fields' },
    { id: 'settings-templates', label: '工作项模板', icon: 'templates' },
    { id: 'settings-tokens', label: '只读 API 令牌', icon: 'tokens', href: `/projects/${projectId}/settings/tokens` },
    { id: 'settings-danger', label: '危险操作', icon: 'danger', tone: 'danger' },
  ];

  const iterationFields = (i?: Iteration) => {
    const prefix = i ? `iter-${i.id}` : 'iter-new';
    const startsOnId = `${prefix}-starts-on`;
    const endsOnId = `${prefix}-ends-on`;
    return (
      <>
        <label className="app-field min-w-[160px] flex-1">
          <span className="app-label">迭代名称</span>
          <input className="app-input" name="name" defaultValue={i?.name} required maxLength={120} />
        </label>
        <div className="app-field w-full sm:w-[144px] sm:flex-none">
          <label htmlFor={startsOnId} className="app-label">
            开始日期
          </label>
          <DatePicker
            key={i ? `iter-${i.id}-starts-${i.startsOn}` : `iter-new-starts-${iterations.length}`}
            id={startsOnId}
            name="startsOn"
            defaultValue={i?.startsOn ?? ''}
            ariaLabel="开始日期"
            required
            disabled={projectArchived}
          />
        </div>
        <div className="app-field w-full sm:w-[144px] sm:flex-none">
          <label htmlFor={endsOnId} className="app-label">
            结束日期
          </label>
          <DatePicker
            key={i ? `iter-${i.id}-ends-${i.endsOn}` : `iter-new-ends-${iterations.length}`}
            id={endsOnId}
            name="endsOn"
            defaultValue={i?.endsOn ?? ''}
            ariaLabel="结束日期"
            required
            disabled={projectArchived}
          />
        </div>
      </>
    );
  };

  return (
    <div className="ws-page">
      <header className="app-subbar sticky top-0 z-40 min-h-14 lg:h-14">
        <div className="app-subbar-inner min-h-full max-w-[1160px] py-2">
          <div className="app-subbar-left">
            <Link href={`/projects/${projectId}`} className="app-subbar-back min-h-[36px] px-3 text-sm">
              ← 返回项目
            </Link>
            <span className="app-subbar-sep" aria-hidden="true">
              /
            </span>
            <h1 className="app-subbar-title text-base">{project.name} · 项目设置</h1>
            <span className="ws-project-code">{project.code}</span>
            {projectArchived && <span className="app-chip app-chip-warn">已归档</span>}
          </div>
          <div className="app-subbar-right">
            <Link href={`/projects/${projectId}/settings/tokens`} className="ws-btn min-h-[36px] px-3.5 text-sm">
              管理 AI 只读令牌
            </Link>
          </div>
        </div>
      </header>

      <main className="w-full pb-12">
        <SettingsNavShell
          items={navItems}
          initialSectionId={selectedType ? 'settings-statuses' : 'settings-general'}
          autoScrollSectionId={selectedType ? 'settings-statuses' : undefined}
        >
          {error && (
            <p role="alert" className="ws-alert mb-4">
              {error === 'conflict' ? '操作冲突：请检查管理员、状态或迭代限制。' : '无法保存，请检查输入和权限。'}
            </p>
          )}

          {projectArchived && (
            <div role="status" className="app-status-banner app-status-banner-warn mb-4">
              <span>该项目已归档，当前处于只读状态。如需修改配置或成员，请先在页面底部「恢复项目」。</span>
            </div>
          )}

          <div className="mgmt-stack gap-6">
            <div id="settings-general" className="scroll-mt-20">
              <ProjectGeneralPanel project={project} />
            </div>

            <fieldset disabled={projectArchived} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
              <section id="settings-iterations" className="app-card scroll-mt-20">
                <div className="app-card-header">
                  <h2 className="app-card-title">迭代</h2>
                  <span className="app-card-meta">共 {iterations.length} 个迭代</span>
                </div>
                <div className="app-card-body">
                  <div className="mgmt-create-strip">
                    <form action={action('iteration')} className="app-inline-form">
                      {iterationFields()}
                      <button type="submit" className="ws-btn ws-btn-primary h-9">
                        新建迭代
                      </button>
                    </form>
                  </div>
                  <ul className="mgmt-list">
                    {iterations.length === 0 ? (
                      <li className="mgmt-empty-row">暂无迭代，可在上方创建第一个迭代。</li>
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
                          <form action={action('iteration', i.id)} className="app-inline-form w-full">
                            {iterationFields(i)}
                            <button type="submit" className="ws-btn h-9">
                              保存迭代
                            </button>
                          </form>
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ws-border)]/70 pt-2.5">
                            <div className="flex items-center gap-2">
                              {i.archivedAt ? (
                                <span className="app-chip app-chip-warn">已归档</span>
                              ) : (
                                <span className="text-xs text-[var(--ws-text-muted)]">活跃迭代</span>
                              )}
                            </div>
                            <div className="mgmt-actions">
                              {!i.archivedAt && (
                                <IterationRolloverButton
                                  projectId={projectId}
                                  projectCode={project.code}
                                  iterationId={i.id}
                                  iterationName={i.name}
                                />
                              )}
                              <form action={action(i.archivedAt ? 'unarchive-iteration' : 'archive-iteration', i.id)}>
                                <button type="submit" className="ws-btn">
                                  {i.archivedAt ? '取消归档迭代' : '归档迭代'}
                                </button>
                              </form>
                            </div>
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              </section>

              <section id="settings-statuses" className="app-card scroll-mt-20">
                <div className="app-card-header">
                  <h2 className="app-card-title" id="project-statuses">
                    状态
                  </h2>
                  <span className="app-card-meta">
                    共 {visibleStatuses.length} 个状态 · 按看板列顺序展示
                    {selectedType ? '（切换至「全部」可调整列顺序）' : ''}
                  </span>
                </div>
                <div className="app-card-body">
                  <nav className="mgmt-workflow-types mgmt-status-filter" aria-label="按类型查看状态">
                    <Link
                      className="ws-btn"
                      aria-current={selectedType ? undefined : 'true'}
                      href={`/projects/${projectId}/settings#project-statuses`}
                    >
                      全部
                    </Link>
                    {itemTypeSchema.options.map((type) => (
                      <Link
                        className="ws-btn"
                        key={type}
                        aria-current={type === selectedType ? 'true' : undefined}
                        href={`/projects/${projectId}/settings?statusType=${type}#project-statuses`}
                      >
                        {typeLabels[type]}
                      </Link>
                    ))}
                  </nav>
                  <div className="mgmt-create-strip">
                    <form action={action('status')} className="flex flex-col gap-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_144px_144px]">
                        <label className="app-field">
                          <span className="app-label">新状态名称</span>
                          <input
                            className="app-input"
                            name="name"
                            required
                            maxLength={120}
                            placeholder="例如：待测试"
                          />
                        </label>
                        <label className="app-field">
                          <span className="app-label">状态语义</span>
                          <select className="app-select" name="category">
                            {statusCategorySchema.options.map((c) => (
                              <option key={c} value={c}>
                                {categoryNames[c]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="app-field">
                          <span className="app-label">状态颜色</span>
                          <select className="app-select" name="color" defaultValue="">
                            <option value="">按语义默认</option>
                            {statusColorOptions.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="flex flex-wrap items-end justify-between gap-3">
                        <StatusTypeFields types={selectedType ? [selectedType] : undefined} />
                        <button type="submit" className="ws-btn ws-btn-primary h-9">
                          添加状态
                        </button>
                      </div>
                    </form>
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
                        <form action={action('status', s.id)} className="flex w-full flex-col gap-3">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_150px_auto] sm:items-end">
                            <label className="app-field">
                              <span className="app-label">状态名</span>
                              <input className="app-input" name="name" defaultValue={s.name} required maxLength={120} />
                            </label>
                            <label className="app-field">
                              <span className="app-label">颜色</span>
                              <select className="app-select" name="color" defaultValue={s.color ?? ''}>
                                <option value="">按语义默认</option>
                                {statusColorOptions.map((c) => (
                                  <option key={c.value} value={c.value}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <button type="submit" className="ws-btn h-9">
                              保存名称
                            </button>
                          </div>
                          <StatusTypeFields key={s.applicableTypes.join()} types={s.applicableTypes} />
                        </form>
                        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--ws-border)]/70 pt-2.5">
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
                              {categoryNames[s.category]}
                            </span>
                            {itemTypeSchema.options
                              .filter((type) => workflow.typeDefaults[type] === s.id)
                              .map((type) => (
                                <span key={type} className="app-chip app-chip-primary">
                                  {typeLabels[type]}默认
                                </span>
                              ))}
                            {!s.enabled && <span className="app-chip app-chip-muted">已停用</span>}
                          </div>
                          <form className="mgmt-actions">
                            <button
                              className="ws-btn"
                              formAction={action('status-up', s.id)}
                              disabled={Boolean(selectedType) || s.id === statuses[0]?.id}
                              title={selectedType ? '切换至全部状态以调整列顺序' : undefined}
                            >
                              上移
                            </button>
                            <button
                              className="ws-btn"
                              formAction={action('status-down', s.id)}
                              disabled={Boolean(selectedType) || s.id === statuses.at(-1)?.id}
                              title={selectedType ? '切换至全部状态以调整列顺序' : undefined}
                            >
                              下移
                            </button>
                            <button
                              className="ws-btn"
                              formAction={action(s.enabled ? 'status-disable' : 'status-enable', s.id)}
                              disabled={Object.values(workflow.typeDefaults).includes(s.id)}
                            >
                              {s.enabled ? '停用状态' : '启用状态'}
                            </button>
                            {s.category === 'unstarted' &&
                              s.enabled &&
                              !s.isDefault &&
                              s.applicableTypes.includes('task') && (
                                <button className="ws-btn" formAction={action('status-default', s.id)}>
                                  设为默认
                                </button>
                              )}
                          </form>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </section>

              <section id="settings-members" className="app-card scroll-mt-20">
                <div className="app-card-header">
                  <h2 className="app-card-title">成员</h2>
                  <span className="app-card-meta">共 {activeMembersCount} 位有效成员</span>
                </div>
                <div className="app-card-body">
                  <div className="mgmt-create-strip">
                    <form action={action('member-add')} className="app-inline-form">
                      <label className="app-field mgmt-field-grow">
                        <span className="app-label">成员登录名</span>
                        <input
                          className="app-input"
                          name="login"
                          maxLength={120}
                          required
                          placeholder="输入成员登录名"
                        />
                      </label>
                      <button type="submit" className="ws-btn ws-btn-primary h-9">
                        添加成员
                      </button>
                    </form>
                  </div>
                  <ul className="mgmt-list">
                    {members.map((m) => {
                      const roleLabel = m.active ? (m.role === 'admin' ? '项目管理员' : '成员') : '已退出';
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
                            <form className="mgmt-actions">
                              <button
                                className="ws-btn"
                                formAction={action(m.role === 'admin' ? 'member-normal' : 'member-admin', m.id)}
                              >
                                {m.role === 'admin' ? '改为普通成员' : '设为项目管理员'}
                              </button>
                              <button className="ws-btn app-btn-danger" formAction={action('member-remove', m.id)}>
                                移出项目
                              </button>
                            </form>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
              <div id="settings-workflow" className="flex flex-col gap-6 scroll-mt-20">
                <WorkflowSettingsPanel {...{ projectId, statuses, workflow, templates, audits, workspaceAdmin }} />
              </div>
              <CustomFieldsPanel
                projectId={projectId}
                fields={customFields}
                requiredBuiltinFields={project.requiredBuiltinFields}
                readOnly={projectArchived}
              />
              <div id="settings-templates" className="scroll-mt-20">
                <ItemTemplatesPanel projectId={projectId} initialTemplates={itemTemplates} disabled={projectArchived} />
              </div>
            </fieldset>

            <div id="settings-danger" className="scroll-mt-20">
              <ProjectDangerPanel project={project} workspaceAdmin={workspaceAdmin} />
            </div>
          </div>
        </SettingsNavShell>
      </main>
    </div>
  );
}

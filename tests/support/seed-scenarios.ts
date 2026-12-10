import type { Actor, Scope } from '@/shared/contracts';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { issueToken } from '@/server/integrations/tokens';
import { createProject } from '@/server/projects/access';
import { setProjectArchived } from '@/server/projects/lifecycle';
import { saveCapacityConfig } from '@/server/reporting/capacity';
import { addUtcDays, DEFAULT_APP_TIMEZONE, todayInTimezone } from '@/server/reporting/timezone';
import { createItem, editItem } from '@/server/work-items/commands';
import { addChecklistItem, createComment, updateChecklistItem } from '@/server/work-items/comments';
import { saveCustomField } from '@/server/work-items/custom-fields';
import { createWorkItemLink } from '@/server/work-items/links';
import { listStatuses, saveIteration, saveStatus } from '@/server/work-items/settings';
import { assertDatabaseInvariants } from './db-invariants';

export type SeedScenarioName = 'default' | 'complex-workspace' | 'archived-project';

export type SeededScenarioHandle = {
  scenario: SeedScenarioName;
  adminLogin: string;
  adminPassword: string;
  memberLogin: string;
  projectId: string;
  archivedProjectId?: string;
  activeIterationId: string;
  parentItemId: string;
  childItemId: string;
};

export const SEED_SCENARIO_NAMES: readonly SeedScenarioName[] = ['default', 'complex-workspace', 'archived-project'];

const DEFAULT_ADMIN_LOGIN = 'seed_admin';
const DEFAULT_ADMIN_PASSWORD = 'SeedAdminPass2026!';
const DEFAULT_MEMBER_LOGIN = 'seed_member';
const DEFAULT_MEMBER_PASSWORD = 'SeedMemberPass2026!';
const SECOND_MEMBER_LOGIN = 'seed_member_2';

export function isSeedScenarioName(value: string): value is SeedScenarioName {
  return (SEED_SCENARIO_NAMES as readonly string[]).includes(value);
}

async function createActivatedMember(
  adminActor: Extract<Actor, { kind: 'user' }>,
  loginName: string,
  displayName: string,
  password: string,
): Promise<Extract<Actor, { kind: 'user' }>> {
  const { userId, credential } = await createAccount(adminActor, { login: loginName, displayName });
  const tempSession = await login(loginName, credential);
  await changePassword(tempSession.secret, password);
  return { kind: 'user', userId };
}

async function seedWorkspaceActors(): Promise<{
  adminActor: Extract<Actor, { kind: 'user' }>;
  memberActor: Extract<Actor, { kind: 'user' }>;
}> {
  const { userId: adminId } = await bootstrapAdmin({
    login: DEFAULT_ADMIN_LOGIN,
    displayName: '工作区管理员',
    password: DEFAULT_ADMIN_PASSWORD,
  });
  const adminActor: Extract<Actor, { kind: 'user' }> = { kind: 'user', userId: adminId };
  const memberActor = await createActivatedMember(
    adminActor,
    DEFAULT_MEMBER_LOGIN,
    '前端研发',
    DEFAULT_MEMBER_PASSWORD,
  );
  return { adminActor, memberActor };
}

async function seedDefaultScenario(): Promise<SeededScenarioHandle> {
  const { adminActor, memberActor } = await seedWorkspaceActors();
  const today = todayInTimezone(DEFAULT_APP_TIMEZONE);
  const project = await createProject(adminActor, {
    code: 'SEEDDEF',
    name: '基础演示项目',
    description: '默认单项目基础验证场景',
    color: 'blue',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, project.id, memberActor.userId, 'member');

  const iteration = await saveIteration(adminActor, project.id, {
    name: '当前迭代 S1',
    startsOn: addUtcDays(today, -3),
    endsOn: addUtcDays(today, 11),
  });
  const scope: Scope = { kind: 'iteration', iterationId: iteration.id };
  const statuses = await listStatuses(adminActor, project.id);
  const startedStatus = statuses.find((status) => status.category === 'started');
  if (!startedStatus) throw new Error('初始化项目缺少进行中状态');

  const parentItem = await createItem(adminActor, project.id, {
    title: '核心主需求：支持项目看板与表格同步',
    description: '验证基础父子工作项层级与状态流转。',
    type: 'requirement',
    scope,
    assigneeId: adminActor.userId,
    priority: 'high',
    startDate: today,
    dueDate: addUtcDays(today, 4),
    estimateDays: 3,
  });
  await editItem(adminActor, project.id, parentItem.id, parentItem.version, { statusId: startedStatus.id });

  const childItem = await createItem(memberActor, project.id, {
    title: '实现子任务：校验表格内联编辑',
    type: 'task',
    scope,
    parentId: parentItem.id,
    assigneeId: memberActor.userId,
    priority: 'normal',
    startDate: today,
    dueDate: addUtcDays(today, 2),
    estimateDays: 2,
  });

  await createItem(memberActor, project.id, {
    title: '待办池缺陷：修复边界空状态提示',
    type: 'defect',
    scope: { kind: 'backlog' },
    assigneeId: memberActor.userId,
  });

  await assertDatabaseInvariants();
  return {
    scenario: 'default',
    adminLogin: DEFAULT_ADMIN_LOGIN,
    adminPassword: DEFAULT_ADMIN_PASSWORD,
    memberLogin: DEFAULT_MEMBER_LOGIN,
    projectId: project.id,
    activeIterationId: iteration.id,
    parentItemId: parentItem.id,
    childItemId: childItem.id,
  };
}

async function seedComplexWorkspaceScenario(): Promise<SeededScenarioHandle> {
  const { adminActor, memberActor } = await seedWorkspaceActors();
  const secondMember = await createActivatedMember(
    adminActor,
    SECOND_MEMBER_LOGIN,
    '后端研发',
    DEFAULT_MEMBER_PASSWORD,
  );
  const today = todayInTimezone(DEFAULT_APP_TIMEZONE);
  const currentMonth = today.slice(0, 7);

  const project = await createProject(adminActor, {
    code: 'SEEDWS',
    name: '高可信协同工作区',
    description: '多成员、自定义状态色、父子层级、自定义字段与容量覆写全场景项目',
    color: 'indigo',
    adminUserId: adminActor.userId,
  });
  const secondaryProject = await createProject(adminActor, {
    code: 'SEEDAPI',
    name: '只读集成示例项目',
    description: '跨项目工作量与只读令牌对照项目',
    color: 'emerald',
    adminUserId: adminActor.userId,
  });

  await setProjectMembership(adminActor, project.id, memberActor.userId, 'member');
  await setProjectMembership(adminActor, project.id, secondMember.userId, 'member');
  await setProjectMembership(adminActor, secondaryProject.id, memberActor.userId, 'member');

  const initialStatuses = await listStatuses(adminActor, project.id);
  const unstarted = initialStatuses.find((status) => status.category === 'unstarted');
  const started = initialStatuses.find((status) => status.category === 'started');
  const completed = initialStatuses.find((status) => status.category === 'completed');
  if (!unstarted || !started || !completed) {
    throw new Error('初始化工作流默认状态不完整');
  }

  await saveStatus(adminActor, project.id, { id: unstarted.id, name: unstarted.name, color: 'slate' });
  await saveStatus(adminActor, project.id, { id: started.id, name: started.name, color: 'blue' });
  await saveStatus(adminActor, project.id, { id: completed.id, name: completed.name, color: 'emerald' });
  const reviewStatus = await saveStatus(adminActor, project.id, {
    name: '评审中',
    category: 'started',
    color: 'violet',
    applicableTypes: ['task', 'requirement', 'defect'],
  });

  const moduleField = await saveCustomField(adminActor, project.id, {
    name: '所属模块',
    fieldType: 'single_select',
    options: [
      { label: '前端工作台', color: 'blue' },
      { label: '服务端引擎', color: 'indigo' },
      { label: '质量门禁', color: 'emerald' },
    ],
    showInTable: true,
    showInBoard: true,
  });
  const platformField = await saveCustomField(adminActor, project.id, {
    name: '关联端',
    fieldType: 'multi_select',
    options: [
      { label: 'Web', color: 'violet' },
      { label: 'API', color: 'amber' },
    ],
    showInTable: true,
    showInBoard: false,
  });
  const pointsField = await saveCustomField(adminActor, project.id, {
    name: '故事点',
    fieldType: 'number',
    showInTable: true,
    showInBoard: true,
  });

  const activeIteration = await saveIteration(adminActor, project.id, {
    name: '当前冲刺 S1',
    startsOn: addUtcDays(today, -3),
    endsOn: addUtcDays(today, 11),
  });
  await saveIteration(adminActor, project.id, {
    name: '下期冲刺 S2',
    startsOn: addUtcDays(today, 12),
    endsOn: addUtcDays(today, 25),
  });
  const secondaryIteration = await saveIteration(adminActor, secondaryProject.id, {
    name: '协同冲刺 A1',
    startsOn: addUtcDays(today, -2),
    endsOn: addUtcDays(today, 12),
  });

  const activeScope: Scope = { kind: 'iteration', iterationId: activeIteration.id };
  const parentItem = await createItem(adminActor, project.id, {
    title: '交付验证工作台与结构化证据包',
    description: '### 验证目标\n- 验证父子工作项进度汇总\n- 验证评论提及、检查项与自定义字段投影',
    type: 'requirement',
    scope: activeScope,
    assigneeId: adminActor.userId,
    priority: 'urgent',
    startDate: today,
    dueDate: addUtcDays(today, 5),
    estimateDays: 4,
  });
  await editItem(adminActor, project.id, parentItem.id, parentItem.version, {
    statusId: started.id,
    customFields: {
      [moduleField.id]: moduleField.options[2].id,
      [platformField.id]: [platformField.options[0].id, platformField.options[1].id],
      [pointsField.id]: 8,
    },
  });

  const childItem = await createItem(memberActor, project.id, {
    title: '联调详情抽屉评论提及与自定义字段编辑器',
    description: '确认 `1280×800` 与 `390×844` 视口下抽屉布局零溢出。',
    type: 'task',
    scope: activeScope,
    parentId: parentItem.id,
    assigneeId: memberActor.userId,
    priority: 'high',
    startDate: today,
    dueDate: addUtcDays(today, 3),
    estimateDays: 2.5,
  });
  await editItem(memberActor, project.id, childItem.id, childItem.version, {
    statusId: reviewStatus.id,
    customFields: {
      [moduleField.id]: moduleField.options[0].id,
      [platformField.id]: [platformField.options[0].id],
      [pointsField.id]: 5,
    },
  });

  const completedChild = await createItem(adminActor, project.id, {
    title: '完成数据库不变量全局校验器集成',
    type: 'task',
    scope: activeScope,
    parentId: parentItem.id,
    assigneeId: adminActor.userId,
    priority: 'high',
    startDate: today,
    dueDate: addUtcDays(today, 1),
    estimateDays: 1.5,
  });
  await editItem(adminActor, project.id, completedChild.id, completedChild.version, {
    statusId: completed.id,
    customFields: {
      [moduleField.id]: moduleField.options[1].id,
      [pointsField.id]: 3,
    },
  });

  const defectItem = await createItem(secondMember, project.id, {
    title: '修正只读接口脱敏字段边界测试',
    type: 'defect',
    scope: activeScope,
    assigneeId: secondMember.userId,
    priority: 'high',
    startDate: today,
    dueDate: addUtcDays(today, 2),
    estimateDays: 2,
  });
  await editItem(secondMember, project.id, defectItem.id, defectItem.version, {
    statusId: started.id,
    customFields: {
      [moduleField.id]: moduleField.options[1].id,
      [platformField.id]: [platformField.options[1].id],
      [pointsField.id]: 2,
    },
  });

  await createItem(memberActor, project.id, {
    title: '待办池储备：补充键盘导航聚焦状态',
    type: 'task',
    scope: { kind: 'backlog' },
    assigneeId: memberActor.userId,
    estimateDays: 1,
  });

  const secondaryTask = await createItem(memberActor, secondaryProject.id, {
    title: '跨项目只读查询响应预算采样',
    type: 'task',
    scope: { kind: 'iteration', iterationId: secondaryIteration.id },
    assigneeId: memberActor.userId,
    priority: 'normal',
    startDate: today,
    dueDate: addUtcDays(today, 3),
    estimateDays: 3,
  });
  const secondaryStatuses = await listStatuses(adminActor, secondaryProject.id);
  const secondaryStarted = secondaryStatuses.find((status) => status.category === 'started');
  if (secondaryStarted) {
    await editItem(memberActor, secondaryProject.id, secondaryTask.id, secondaryTask.version, {
      statusId: secondaryStarted.id,
    });
  }

  await createComment(adminActor, project.id, parentItem.id, {
    body: '请 @前端研发 重点核查表格与详情抽屉在窄屏下的滚动表现。',
    mentionedUserIds: [memberActor.userId],
  });
  await createComment(memberActor, project.id, parentItem.id, {
    body: '已完成抽屉自测并更新关联子任务状态，待进一步验收。',
  });

  const firstCheck = await addChecklistItem(adminActor, project.id, parentItem.id, {
    title: '确认父子工作项进度条计算准确',
  });
  await updateChecklistItem(adminActor, project.id, parentItem.id, firstCheck.id, { completed: true });
  await addChecklistItem(memberActor, project.id, parentItem.id, {
    title: '确认 1280×800 与 390×844 截图无横向溢出',
  });
  await addChecklistItem(memberActor, project.id, childItem.id, {
    title: '核查自定义字段多选保存与刷新回显',
  });

  await createWorkItemLink(adminActor, project.id, {
    itemId: defectItem.id,
    targetItemId: childItem.id,
    direction: 'blocks',
  });
  await createWorkItemLink(adminActor, project.id, {
    itemId: parentItem.id,
    targetItemId: defectItem.id,
    direction: 'relates_to',
  });

  await saveCapacityConfig(adminActor, {
    month: currentMonth,
    monthOverride: { workingDays: 21 },
    memberOverrides: [{ userId: memberActor.userId, availableDays: 16, note: '专项评审周预留' }],
  });

  await issueToken(adminActor, project.id, {
    name: '验证探针只读令牌',
    allowComments: true,
    expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  });

  await assertDatabaseInvariants();
  return {
    scenario: 'complex-workspace',
    adminLogin: DEFAULT_ADMIN_LOGIN,
    adminPassword: DEFAULT_ADMIN_PASSWORD,
    memberLogin: DEFAULT_MEMBER_LOGIN,
    projectId: project.id,
    activeIterationId: activeIteration.id,
    parentItemId: parentItem.id,
    childItemId: childItem.id,
  };
}

async function seedArchivedProjectScenario(): Promise<SeededScenarioHandle> {
  const { adminActor, memberActor } = await seedWorkspaceActors();
  const today = todayInTimezone(DEFAULT_APP_TIMEZONE);

  const activeProject = await createProject(adminActor, {
    code: 'SEEDACT',
    name: '活跃对照项目',
    description: '归档场景下的活跃对照项目',
    color: 'blue',
    adminUserId: adminActor.userId,
  });
  await setProjectMembership(adminActor, activeProject.id, memberActor.userId, 'member');

  const activeIteration = await saveIteration(adminActor, activeProject.id, {
    name: '活跃迭代 S1',
    startsOn: addUtcDays(today, -2),
    endsOn: addUtcDays(today, 12),
  });
  const activeScope: Scope = { kind: 'iteration', iterationId: activeIteration.id };
  const parentItem = await createItem(adminActor, activeProject.id, {
    title: '活跃项目主需求',
    type: 'requirement',
    scope: activeScope,
    assigneeId: adminActor.userId,
    startDate: today,
    dueDate: addUtcDays(today, 4),
    estimateDays: 3,
  });
  const childItem = await createItem(memberActor, activeProject.id, {
    title: '活跃项目子任务',
    type: 'task',
    scope: activeScope,
    parentId: parentItem.id,
    assigneeId: memberActor.userId,
    startDate: today,
    dueDate: addUtcDays(today, 2),
    estimateDays: 1,
  });

  const archivedProject = await createProject(adminActor, {
    code: 'SEEDARC',
    name: '已归档历史项目',
    description: '验证归档后全链路只读拦截与历史数据保留',
    color: 'slate',
    adminUserId: adminActor.userId,
  });
  const archivedIteration = await saveIteration(adminActor, archivedProject.id, {
    name: '历史归档迭代',
    startsOn: addUtcDays(today, -20),
    endsOn: addUtcDays(today, -6),
  });
  await createItem(adminActor, archivedProject.id, {
    title: '历史只读归档工作项',
    type: 'task',
    scope: { kind: 'iteration', iterationId: archivedIteration.id },
    assigneeId: adminActor.userId,
    estimateDays: 2,
  });
  await setProjectArchived(adminActor, archivedProject.id, true);

  await assertDatabaseInvariants();
  return {
    scenario: 'archived-project',
    adminLogin: DEFAULT_ADMIN_LOGIN,
    adminPassword: DEFAULT_ADMIN_PASSWORD,
    memberLogin: DEFAULT_MEMBER_LOGIN,
    projectId: activeProject.id,
    archivedProjectId: archivedProject.id,
    activeIterationId: activeIteration.id,
    parentItemId: parentItem.id,
    childItemId: childItem.id,
  };
}

/**
 * 在已获取的隔离 `kanban_test` 数据库上下文中按确定性场景写入完整领域数据并校验全局不变量。
 */
export async function seedScenario(name: SeedScenarioName): Promise<SeededScenarioHandle> {
  if (name === 'default') return seedDefaultScenario();
  if (name === 'complex-workspace') return seedComplexWorkspaceScenario();
  if (name === 'archived-project') return seedArchivedProjectScenario();
  throw new Error(`无效的造数场景：${String(name)}，仅支持 ${SEED_SCENARIO_NAMES.join(' / ')}。`);
}

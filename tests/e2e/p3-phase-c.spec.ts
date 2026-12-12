import { desktopViewports } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import type { Actor } from '@/shared/contracts';
import { issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { listChanges } from '../../src/server/reporting/changes';
import { createItem, editItem, getItem, moveItems } from '../../src/server/work-items/commands';
import { addChecklistItem, updateChecklistItem } from '../../src/server/work-items/comments';
import { listCustomFields } from '../../src/server/work-items/custom-fields';
import {
  listIterations,
  listStatuses,
  saveIteration,
  setIterationArchived,
} from '../../src/server/work-items/settings';
import { listWorkflowTemplates } from '../../src/server/work-items/templates';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';

const backlogScope = { kind: 'backlog' } as const;
const password = 'Phase C browser fixture 2026!';
let releaseDatabase: Awaited<ReturnType<typeof withTestDatabase>> | undefined;
let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
let actor: Extract<Actor, { kind: 'user' }>;
let splitTemplate: string;
let session: string;

test.beforeAll(async () => {
  releaseDatabase = await withTestDatabase();
  try {
    actor = { kind: 'user', ...(await bootstrapAdmin({ login: 'phasec_root', displayName: '阶段C管理员', password })) };
    session = (await login('phasec_root', password)).secret;
    const templates = await listWorkflowTemplates(actor);
    splitTemplate = templates.find((template) => template.name === '产研分类型流')!.id;
    web = await startTestWeb();
  } catch (error) {
    await releaseDatabase();
    releaseDatabase = undefined;
    throw error;
  }
});

test.afterAll(async () => {
  try {
    await web?.close();
  } finally {
    await releaseDatabase?.();
  }
});

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: SESSION_COOKIE, value: session, url: web!.url }]);
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function assertNoOverflow(page: Page) {
  await expect
    .poll(() =>
      page
        .locator('.ws-page')
        .first()
        .evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    )
    .toBeLessThanOrEqual(0);
}

test('C1 两层父子层级：抽屉建子任务、跨迭代进度、树形表格、看板卡片、分组与归档提示', async ({ page }) => {
  const project = await createProject(actor, { code: 'HIER', name: '层级验收项目', adminUserId: actor.userId });
  const iterA = await saveIteration(actor, project.id, {
    name: '迭代 A',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const iterB = await saveIteration(actor, project.id, {
    name: '迭代 B',
    startsOn: '2026-11-15',
    endsOn: '2026-11-28',
  });
  const statuses = await listStatuses(actor, project.id);
  const doingStatus = statuses.find((s) => s.category === 'started')!;
  const doneStatus = statuses.find((s) => s.category === 'completed')!;

  const parent = await createItem(actor, project.id, {
    title: '父需求验收',
    type: 'requirement',
    scope: { kind: 'iteration', iterationId: iterA.id },
  });

  // 1. Add 2 child subtasks from the right detail drawer
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}&item=${parent.id}`);
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('tab', { name: /^子任务与关联/ }).click();
  await expect(drawer.getByRole('heading', { name: '子工作项' })).toBeVisible();

  for (const title of ['子任务甲', '子任务乙']) {
    await drawer.getByLabel('新子任务标题').fill(title);
    await drawer.getByRole('button', { name: '+ 添加子任务' }).click();
    await expect(drawer.locator('.item-hierarchy-row').filter({ hasText: title })).toBeVisible();
  }
  await expect(drawer.getByLabel('子工作项完成进度')).toHaveText('0/2');

  // Move 子任务乙 to iterB and complete it -> cross-iteration progress 1/2
  const childHrefA = await drawer.locator('.item-hierarchy-row-link', { hasText: '子任务甲' }).getAttribute('href');
  const childHrefB = await drawer.locator('.item-hierarchy-row-link', { hasText: '子任务乙' }).getAttribute('href');
  const childAId = new URL(childHrefA!, web!.url).searchParams.get('item')!;
  const childBId = new URL(childHrefB!, web!.url).searchParams.get('item')!;
  const childB = await getItem(actor, project.id, childBId);
  await moveItems(actor, project.id, {
    ids: [childB.id],
    source: { kind: 'iteration', iterationId: iterA.id },
    target: { kind: 'iteration', iterationId: iterB.id },
  });
  const childBMoved = await getItem(actor, project.id, childBId);
  await editItem(actor, project.id, childBMoved.id, childBMoved.version, { statusId: doneStatus.id });

  // Reload drawer and verify cross-iteration progress 1/2
  await page.reload();
  await drawer.getByRole('tab', { name: /^子任务与关联/ }).click();
  await expect(drawer.getByLabel('子工作项完成进度')).toHaveText('1/2');
  await expect(drawer.locator('.item-hierarchy-row').filter({ hasText: '子任务乙' })).toContainText('迭代 B');
  await expect(drawer.locator('.item-hierarchy-row').filter({ hasText: '子任务乙' })).toContainText('已完成');

  // 2. Tree table view: progress badge + nested child + collapse/expand toggle
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}`);
  const parentRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: '父需求验收', exact: true }) });
  const childRowA = page.getByRole('row').filter({ has: page.getByRole('link', { name: '子任务甲', exact: true }) });
  await expect(parentRow.getByLabel('子工作项进度 1/2')).toHaveText('1/2');
  await expect(childRowA.locator('.work-title-child')).toBeVisible();

  await parentRow.getByRole('button', { name: `折叠 ${project.code}-${parent.number} 的子工作项` }).click();
  await expect(childRowA).toHaveCount(0);
  await parentRow.getByRole('button', { name: `展开 ${project.code}-${parent.number} 的子工作项` }).click();
  await expect(childRowA).toBeVisible();

  // 3. Board card progress badge + 卡片字段 toggle
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}&tab=board`);
  const parentCard = page.locator('.board-card').filter({ hasText: '父需求验收' });
  await expect(parentCard.getByLabel('子任务进度 1/2')).toHaveText('1/2');
  await page.getByRole('button', { name: '卡片字段' }).click();
  await page.getByRole('checkbox', { name: '子任务进度' }).uncheck();
  await expect(parentCard.getByLabel('子任务进度 1/2')).toHaveCount(0);
  await page.getByRole('checkbox', { name: '子任务进度' }).check();
  await expect(parentCard.getByLabel('子任务进度 1/2')).toHaveText('1/2');

  // 4. Grouped table: same-leaf-group nesting vs cross-group ↳ CODE-N badge
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}`);
  await page.getByRole('button', { name: /^分组/ }).click();
  await page.getByLabel('第 1 级分组').selectOption('status');
  await page.getByRole('button', { name: '应用', exact: true }).click();
  await expect(page.locator('details.work-group > summary', { hasText: '未开始' })).toBeVisible();
  await expect(childRowA.locator('.work-title-child')).toBeVisible();
  await expect(childRowA.locator('.work-parent-chip')).toHaveCount(0);

  // Move 子任务甲 to 进行中 (different status group from parent's 未开始)
  const childA = await getItem(actor, project.id, childAId);
  await editItem(actor, project.id, childA.id, childA.version, { statusId: doingStatus.id });
  await page.reload();
  await expect(childRowA.locator('.work-parent-chip')).toHaveText(`${project.code}-${parent.number}`);

  // 5. Archiving parent displays active child count notice without archiving children
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}&item=${parent.id}`);
  await expect(drawer.getByRole('note')).toContainText('2 个活跃子工作项，归档父项不会自动归档子项。');
  await drawer.getByRole('button', { name: '归档工作项', exact: true }).click();
  await expect(drawer.getByText('工作项已归档', { exact: true })).toBeVisible();
  expect((await getItem(actor, project.id, childAId)).archivedAt).toBeNull();
  expect((await getItem(actor, project.id, childBId)).archivedAt).toBeNull();
});

test('C2 自定义字段：配置、表格与抽屉编辑、筛选分组保存视图、CSV 导出、停用与 API/MCP 只读投影', async ({
  page,
  request,
}) => {
  const project = await createProject(actor, { code: 'CF', name: '自定义字段验收', adminUserId: actor.userId });
  const itemA = await createItem(actor, project.id, {
    title: '字段项甲',
    description: '仅项目内可见敏感描述',
    scope: backlogScope,
  });
  await createItem(actor, project.id, { title: '字段项乙', scope: backlogScope });
  const check = await addChecklistItem(actor, project.id, itemA.id, { title: '检查项一' });
  await updateChecklistItem(actor, project.id, itemA.id, check.id, { completed: true });

  // 1. Admin creates single_select (showInTable + showInBoard), multi_select, and number fields in /settings
  await page.goto(`${web!.url}/projects/${project.id}/settings`);
  const cfSection = page.locator('#project-custom-fields');

  // single_select: 所属模块 with =SUM(A1) and 核心引擎
  await cfSection.locator('form').first().getByLabel('字段名称').fill('所属模块');
  await cfSection.locator('form').first().getByLabel('字段类型').selectOption('single_select');
  await cfSection.locator('form').first().getByLabel('表格显示').check();
  await cfSection.locator('form').first().getByLabel('看板显示').check();
  await cfSection.getByLabel('新选项 1 名称').fill('=SUM(A1)');
  await cfSection.locator('form').first().getByRole('button', { name: '添加选项' }).click();
  await cfSection.getByLabel('新选项 2 名称').fill('核心引擎');
  await cfSection.getByRole('button', { name: '添加字段' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已创建自定义字段' })).toBeVisible();

  // multi_select: 影响端 with Web, 移动端
  await cfSection.locator('form').first().getByLabel('字段名称').fill('影响端');
  await cfSection.locator('form').first().getByLabel('字段类型').selectOption('multi_select');
  await cfSection.getByLabel('新选项 1 名称').fill('Web');
  await cfSection.locator('form').first().getByRole('button', { name: '添加选项' }).click();
  await cfSection.getByLabel('新选项 2 名称').fill('移动端');
  await cfSection.getByRole('button', { name: '添加字段' }).click();
  await expect(cfSection.locator('.mgmt-row-title', { hasText: '影响端' })).toBeVisible();

  // number: 故事点 with showInTable
  await cfSection.locator('form').first().getByLabel('字段名称').fill('故事点');
  await cfSection.locator('form').first().getByLabel('字段类型').selectOption('number');
  await cfSection.locator('form').first().getByLabel('表格显示').check();
  await cfSection.getByRole('button', { name: '添加字段' }).click();
  await expect(cfSection.locator('.mgmt-row-title', { hasText: '故事点' })).toBeVisible();

  const defs = await listCustomFields(actor, project.id);
  const moduleField = defs.find((f) => f.name === '所属模块')!;
  const impactField = defs.find((f) => f.name === '影响端')!;
  const pointsField = defs.find((f) => f.name === '故事点')!;
  const formulaOpt = moduleField.options.find((o) => o.label === '=SUM(A1)')!;
  const engineOpt = moduleField.options.find((o) => o.label === '核心引擎')!;

  // 2. Inline table edit for single_select & number, drawer edit for multi_select
  await page.goto(`${web!.url}/projects/${project.id}`);
  const rowA = page.getByRole('row').filter({ has: page.getByRole('link', { name: '字段项甲', exact: true }) });
  const rowB = page.getByRole('row').filter({ has: page.getByRole('link', { name: '字段项乙', exact: true }) });

  await pickOption(rowA, `所属模块 ${project.code}-${itemA.number}`, formulaOpt.label, true);
  await expect(
    rowA.getByRole('combobox', { name: `所属模块 ${project.code}-${itemA.number}`, exact: true }),
  ).toContainText(formulaOpt.label);

  const pointsInput = rowA.getByLabel(`故事点 ${project.code}-${itemA.number}`);
  await pointsInput.fill('8');
  await pointsInput.press('Enter');
  await expect(pointsInput).toHaveValue('8');

  await pickOption(rowB, `所属模块 ${project.code}-2`, engineOpt.label, true);
  await expect(rowB.getByRole('combobox', { name: `所属模块 ${project.code}-2`, exact: true })).toContainText(
    engineOpt.label,
  );

  // Edit multi_select in right detail drawer
  await rowA.getByRole('link', { name: '字段项甲', exact: true }).click();
  const drawer = page.getByRole('dialog');
  const impactGroup = drawer.getByRole('group', { name: '影响端' });
  await impactGroup.getByRole('checkbox', { name: 'Web' }).check();
  await impactGroup.getByRole('checkbox', { name: '移动端' }).check();
  await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
  await expect(drawer.getByText(/已保存工作项/)).toBeVisible();
  await drawer.getByRole('button', { name: '关闭' }).click();

  // 3. Filter & group by single_select, save team view, export CSV
  await page.getByRole('button', { name: /^筛选/ }).click();
  await page.getByRole('group', { name: '所属模块' }).getByRole('checkbox', { name: '=SUM(A1)' }).check();
  await page.getByRole('button', { name: '应用', exact: true }).click();
  await expect(rowA).toBeVisible();
  await expect(rowB).toHaveCount(0);

  await page.getByRole('button', { name: /^分组/ }).click();
  await page.getByLabel('第 1 级分组').selectOption(`cf:${moduleField.id}`);
  await page.getByRole('button', { name: '应用', exact: true }).click();
  await expect(page.locator('details.work-group > summary', { hasText: '=SUM(A1)' })).toBeVisible();

  await page.getByRole('button', { name: '视图', exact: true }).click();
  await page.getByLabel('视图名称').fill('模块团队视图');
  await page.getByLabel('视图可见性').selectOption('team');
  await page.getByRole('button', { name: '保存新视图' }).click();
  await expect(page).toHaveURL(/view=/);
  const savedViewUrl = page.url();

  // Export CSV and verify dynamic columns + formula escaping
  await page.getByRole('button', { name: '更多', exact: true }).click();
  const exportHref = await page.getByRole('link', { name: '导出 CSV' }).getAttribute('href');
  expect(exportHref).toBeTruthy();
  const csvResponse = await page.request.get(`${web!.url}${exportHref}`);
  expect(csvResponse.status()).toBe(200);
  const csvText = await csvResponse.text();
  const csvLines = csvText
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  expect(csvLines[0]).toContain('所属模块');
  expect(csvLines[0]).toContain('故事点');
  expect(csvLines[1]).toContain(`"'=SUM(A1)"`);
  expect(csvLines[1]).toContain(',"8"');

  // 4. Disable option =SUM(A1) and disable field 故事点
  await page.goto(`${web!.url}/projects/${project.id}/settings`);
  const moduleRow = cfSection
    .locator('li.mgmt-row')
    .filter({ has: page.locator('.mgmt-row-title', { hasText: '所属模块' }) });
  await moduleRow.locator('summary', { hasText: '编辑字段' }).click();
  await moduleRow.locator('.mgmt-cf-option-row').first().getByLabel('启用').uncheck();
  await moduleRow.getByRole('button', { name: '保存字段' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已保存自定义字段「所属模块」' }).last()).toBeVisible();

  const pointsRow = cfSection
    .locator('li.mgmt-row')
    .filter({ has: page.locator('.mgmt-row-title', { hasText: '故事点' }) });
  await pointsRow.getByRole('button', { name: '停用字段' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已停用字段「故事点」' }).last()).toBeVisible();

  // Saved view loads cleanly with zero error; historical values are read-only
  const savedResponse = await page.goto(savedViewUrl);
  expect(savedResponse?.ok()).toBe(true);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '字段项甲', exact: true })).toBeVisible();

  await page.goto(`${web!.url}/projects/${project.id}?item=${itemA.id}`);
  await expect(drawer.getByRole('combobox', { name: '所属模块', exact: true })).toContainText('=SUM(A1)（已停用）');
  await expect(drawer.getByText('故事点（已停用）', { exact: true })).toBeVisible();
  await expect(drawer.locator('.item-cf-section .item-readonly-value', { hasText: '8' })).toBeVisible();

  // 5. /api/v1/.../items + /api/mcp list_items projection without sensitive leakage
  const issued = await issueToken(actor, project.id, {
    name: '阶段C只读验收',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const authHeaders = { Authorization: `Bearer ${issued.secret}` };

  const apiRes = await request.get(`${web!.url}/api/v1/projects/${project.id}/items`, {
    headers: authHeaders,
    params: { scope: 'backlog' },
  });
  expect(apiRes.status()).toBe(200);
  const apiBody = await apiRes.json();
  const projectedA = apiBody.items.find((it: { id: string }) => it.id === itemA.id);
  expect(projectedA).toMatchObject({
    parentId: null,
    childProgress: null,
    checklistProgress: { completed: 1, total: 1 },
  });
  expect(projectedA.customFields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        fieldId: moduleField.id,
        name: '所属模块',
        type: 'single_select',
        value: formulaOpt.id,
        displayValue: '=SUM(A1)',
      }),
      expect.objectContaining({
        fieldId: impactField.id,
        name: '影响端',
        type: 'multi_select',
        displayValue: 'Web、移动端',
      }),
      expect.objectContaining({ fieldId: pointsField.id, name: '故事点', type: 'number', value: 8, displayValue: '8' }),
    ]),
  );
  expect(JSON.stringify(apiBody)).not.toMatch(/仅项目内可见敏感描述|phasec_root|email/);

  const mcpRes = await request.post(`${web!.url}/api/mcp`, {
    headers: { ...authHeaders, Accept: 'application/json, text/event-stream' },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_items', arguments: { projectId: project.id, scope: backlogScope } },
    },
  });
  expect(mcpRes.status()).toBe(200);
  const mcpBody = (await mcpRes.json()).result.structuredContent;
  expect(mcpBody).toEqual(apiBody);
});

test('C3 我的工作台：登录后默认进项目页、顶部与面包屑导航、跨项目聚合、KPI 稳定与抽屉保存', async ({
  browser,
  page,
}) => {
  const projA = await createProject(actor, { code: 'MYA', name: '工作台项目甲', adminUserId: actor.userId });
  const projB = await createProject(actor, {
    code: 'MYB',
    name: '工作台项目乙',
    adminUserId: actor.userId,
    templateId: splitTemplate,
  });

  const iterActive = await saveIteration(actor, projA.id, {
    name: '活跃迭代',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const iterArchived = await saveIteration(actor, projA.id, {
    name: '已归档迭代',
    startsOn: '2026-10-01',
    endsOn: '2026-10-14',
  });
  const statusesA = await listStatuses(actor, projA.id);
  const doingA = statusesA.find((s) => s.category === 'started')!;

  const itemInProgress = await createItem(actor, projA.id, {
    title: '甲项目进行中任务',
    assigneeId: actor.userId,
    statusId: doingA.id,
    scope: { kind: 'iteration', iterationId: iterActive.id },
  });
  await createItem(actor, projA.id, {
    title: '甲项目归档迭代任务',
    assigneeId: actor.userId,
    scope: { kind: 'iteration', iterationId: iterArchived.id },
  });
  await setIterationArchived(actor, projA.id, iterArchived.id, true);

  await createItem(actor, projA.id, {
    title: '甲项目逾期任务',
    assigneeId: actor.userId,
    dueDate: '2020-01-01',
    scope: backlogScope,
  });

  const reqB = await createItem(actor, projB.id, {
    title: '乙项目分流需求',
    type: 'requirement',
    assigneeId: actor.userId,
    scope: backlogScope,
  });

  // 1. Verify fresh non-admin login still lands on /projects (not /my-tasks)
  const member = await createAccount(actor, { login: 'phasec_member', displayName: '阶段C成员' });
  await changePassword((await login('phasec_member', member.credential)).secret, password);
  await setProjectMembership(actor, projA.id, member.userId, 'member');

  const freshContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const freshPage = await freshContext.newPage();
  try {
    await freshPage.goto(`${web!.url}/login`);
    await freshPage.getByLabel('登录名').fill('phasec_member');
    await freshPage.getByRole('textbox', { name: '密码或临时凭据' }).fill(password);
    await freshPage.getByRole('button', { name: '登录' }).click();
    await expect(freshPage).toHaveURL(`${web!.url}/projects`);

    // Navigate via AppTopBar to /my-tasks
    await freshPage.getByRole('link', { name: '我的工作台', exact: true }).click();
    await expect(freshPage).toHaveURL(`${web!.url}/my-tasks`);
  } finally {
    await freshContext.close();
  }

  // 2. Navigate via ProjectHeader breadcrumb to /my-tasks
  await page.goto(`${web!.url}/projects/${projA.id}`);
  const breadcrumb = page.getByRole('navigation', { name: '面包屑导航' });
  await expect(breadcrumb).toContainText('我的工作台');
  await expect(breadcrumb).toContainText('我的项目');
  await breadcrumb.getByRole('link', { name: '我的工作台', exact: true }).click();
  await expect(page).toHaveURL(`${web!.url}/my-tasks`);

  // 3. Cross-project items exclude archived iterations
  await expect(page.getByRole('button', { name: '甲项目进行中任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目逾期任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '乙项目分流需求' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目归档迭代任务' })).toHaveCount(0);

  // 4. KPI cards stay stable across category & search filters
  const readKpis = async () => page.locator('.mt-kpi-value').allInnerTexts();
  const baseKpis = await readKpis();

  await page
    .getByRole('group', { name: '按状态分类筛选' })
    .getByRole('button', { name: '进行中', exact: true })
    .click();
  await expect(page).toHaveURL(/category=started/);
  expect(await readKpis()).toEqual(baseKpis);

  await page.getByLabel('搜索标题或编号').fill('甲项目进行中任务');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page).toHaveURL(/q=/);
  expect(await readKpis()).toEqual(baseKpis);

  await page.goto(`${web!.url}/my-tasks`);

  // 5. Inline status change obeys Stage B transition rules
  const statusSelectB = page.getByRole('combobox', { name: `修改 ${projB.code}-${reqB.number} 状态`, exact: true });
  await statusSelectB.click();
  await expect(page.getByRole('option').first()).toBeVisible();
  const optionLabels = await page.getByRole('option').allInnerTexts();
  expect(optionLabels).toContain('待评估');
  expect(optionLabels).toContain('待开发');
  expect(optionLabels).not.toContain('已发布');

  const statusesB = await listStatuses(actor, projB.id);
  const toDevStatus = statusesB.find((s) => s.name === '待开发')!;
  await page.getByRole('option', { name: toDevStatus.name, exact: true }).click();
  await expect(statusSelectB).toContainText(toDevStatus.name);
  expect((await getItem(actor, projB.id, reqB.id)).statusId).toBe(toDevStatus.id);

  // 6. Clicking a title slides open the right detail drawer and saves cleanly
  await page.getByRole('button', { name: '甲项目进行中任务' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await drawer.getByLabel('标题', { exact: true }).fill('甲项目进行中任务-已更新');
  await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
  await expect(drawer.getByText(/已保存工作项/)).toBeVisible();
  expect((await getItem(actor, projA.id, itemInProgress.id)).title).toBe('甲项目进行中任务-已更新');
});

test('C4 迭代结转：页头与设置入口、部分结转、快速新建下一迭代、归档源迭代与变更审计', async ({ page }) => {
  const project = await createProject(actor, { code: 'ROLL', name: '结转验收项目', adminUserId: actor.userId });
  const iter1 = await saveIteration(actor, project.id, {
    name: '迭代 01',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const statuses = await listStatuses(actor, project.id);
  const doingStatus = statuses.find((s) => s.category === 'started')!;
  const doneStatus = statuses.find((s) => s.category === 'completed')!;
  const iterScope = { kind: 'iteration', iterationId: iter1.id } as const;

  await createItem(actor, project.id, { title: '已完成项', statusId: doneStatus.id, scope: iterScope });
  const movedItem = await createItem(actor, project.id, { title: '结转项甲', scope: iterScope });
  const stayedItem = await createItem(actor, project.id, {
    title: '留存项乙',
    statusId: doingStatus.id,
    scope: iterScope,
  });

  // Verify rollover button also exists in /settings
  await page.goto(`${web!.url}/projects/${project.id}/settings`);
  await expect(page.getByRole('button', { name: '结束并结转', exact: true })).toBeVisible();

  // Open rollover dialog from workspace header
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iter1.id}`);
  await page.getByRole('button', { name: '结束并结转', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '结束并结转「迭代 01」' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('已选 2 / 2 项')).toBeVisible();

  // Uncheck 1 incomplete item
  await dialog.getByLabel(`选择 ${project.code}-${stayedItem.number} 留存项乙`).uncheck();
  await expect(dialog.getByText('已选 1 / 2 项')).toBeVisible();

  // Choose + 快速新建下一迭代 + 结转完成后立即归档
  await dialog.getByRole('radio', { name: '+ 快速新建下一迭代' }).check();
  await dialog.getByLabel('迭代名称').fill('迭代 02');
  await expect(dialog.getByLabel('结转完成后立即归档「迭代 01」')).toBeChecked();
  await dialog.getByRole('button', { name: '确认结转', exact: true }).click();

  // Verify redirected to new iteration with moved item only
  await expect(page.getByRole('link', { name: '结转项甲', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '留存项乙', exact: true })).toHaveCount(0);

  const iterations = await listIterations(actor, project.id);
  const sourceAfter = iterations.find((i) => i.id === iter1.id)!;
  const targetIter = iterations.find((i) => i.name === '迭代 02')!;
  expect(sourceAfter.archivedAt).not.toBeNull();
  expect(targetIter).toBeTruthy();

  expect((await getItem(actor, project.id, movedItem.id)).scope).toEqual({
    kind: 'iteration',
    iterationId: targetIter.id,
  });
  expect((await getItem(actor, project.id, stayedItem.id)).scope).toEqual(iterScope);

  // Verify /changes records matching moved_out / moved_in counts
  const from = new Date(Date.now() - 3_600_000).toISOString();
  const to = new Date(Date.now() + 3_600_000).toISOString();
  const outChanges = await listChanges(actor, project.id, iterScope, { category: 'moved_out', from, to });
  const inChanges = await listChanges(
    actor,
    project.id,
    { kind: 'iteration', iterationId: targetIter.id },
    { category: 'moved_in', from, to },
  );
  expect(outChanges.items).toHaveLength(1);
  expect(outChanges.items[0].itemId).toBe(movedItem.id);
  expect(inChanges.items).toHaveLength(1);
  expect(inChanges.items[0].itemId).toBe(movedItem.id);

  await page.goto(`${web!.url}/projects/${project.id}/changes?scope=${iter1.id}`);
  await expect(page.locator('.report-summary-table tr', { hasText: '迁出' }).locator('td').first()).toHaveText('1');
  await expect(page.getByRole('link', { name: /结转项甲/ }).first()).toBeVisible();

  await page.goto(`${web!.url}/projects/${project.id}/changes?scope=${targetIter.id}`);
  await expect(page.locator('.report-summary-table tr', { hasText: '迁入' }).locator('td').first()).toHaveText('1');
  await expect(page.getByRole('link', { name: /结转项甲/ }).first()).toBeVisible();
});

test('响应式验收：1280×800 与 1920×1080 下工作台、设置、树形表格、看板芯片与结转弹窗无横向溢出', async ({ page }) => {
  const project = await createProject(actor, { code: 'RESP', name: '响应式验收项目', adminUserId: actor.userId });
  const iter = await saveIteration(actor, project.id, {
    name: '响应式迭代',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const iterScope = { kind: 'iteration', iterationId: iter.id } as const;
  const parent = await createItem(actor, project.id, {
    title: '响应式父需求',
    type: 'requirement',
    assigneeId: actor.userId,
    scope: iterScope,
  });
  await createItem(actor, project.id, {
    title: '响应式子任务',
    parentId: parent.id,
    assigneeId: actor.userId,
    scope: iterScope,
  });

  // Add a custom field displayed on board and table
  await page.goto(`${web!.url}/projects/${project.id}/settings`);
  const cfSection = page.locator('#project-custom-fields');
  await cfSection.locator('form').first().getByLabel('字段名称').fill('所属端');
  await cfSection.locator('form').first().getByLabel('表格显示').check();
  await cfSection.locator('form').first().getByLabel('看板显示').check();
  await cfSection.getByLabel('新选项 1 名称').fill('前端');
  await cfSection.getByRole('button', { name: '添加字段' }).click();
  await expect(cfSection.locator('.mgmt-row-title', { hasText: '所属端' })).toBeVisible();

  const [fieldDef] = await listCustomFields(actor, project.id);
  const currentParent = await getItem(actor, project.id, parent.id);
  await editItem(actor, project.id, currentParent.id, currentParent.version, {
    customFields: { [fieldDef.id]: fieldDef.options[0].id },
  });

  for (const viewport of desktopViewports) {
    await page.setViewportSize(viewport);
    for (const path of [
      '/my-tasks',
      `/projects/${project.id}/settings`,
      `/projects/${project.id}?scope=${iter.id}`,
      `/projects/${project.id}?scope=${iter.id}&tab=board`,
    ]) {
      const response = await page.goto(`${web!.url}${path}`);
      expect(response?.ok()).toBe(true);
      await assertNoOverflow(page);
    }

    // Open rollover dialog and assert no horizontal overflow
    await page.goto(`${web!.url}/projects/${project.id}?scope=${iter.id}`);
    await page.getByRole('button', { name: '结束并结转', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '结束并结转「响应式迭代」' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('已选 2 / 2 项')).toBeVisible();
    await assertNoOverflow(page);
    await dialog.getByRole('button', { name: '关闭' }).click();
  }
});

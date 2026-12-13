import { desktopViewports } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import type { Actor } from '@/shared/contracts';
import { issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { setProjectFavorite } from '../../src/server/projects/favorites';
import { saveProjectItemTemplate } from '../../src/server/projects/item-templates';
import { setProjectArchived } from '../../src/server/projects/lifecycle';
import { db } from '../../src/server/db';
import { listChanges } from '../../src/server/reporting/changes';
import { saveView } from '../../src/server/views/preferences';
import { createItem, editItem, getItem, moveItems } from '../../src/server/work-items/commands';
import { addChecklistItem, updateChecklistItem } from '../../src/server/work-items/comments';
import { listCustomFields, saveRequiredBuiltinFields } from '../../src/server/work-items/custom-fields';
import {
  listIterations,
  listStatuses,
  saveIteration,
  saveStatus,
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
  const drawer = page.getByRole('region', { name: '工作项详情' });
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

  // 6. Partial parentId update (unlink parent) preserves unsaved field & estimate drafts and saves cleanly on the bumped version
  await page.goto(`${web!.url}/projects/${project.id}?scope=${iterA.id}&item=${childAId}`);
  const childTitleInput = drawer.getByLabel('标题', { exact: true });
  const childEstimateInput = drawer.getByLabel('预估人天', { exact: true });
  await expect(childTitleInput).toHaveValue('子任务甲');
  await childTitleInput.fill('子任务甲未保存草稿');
  await childEstimateInput.fill('2.5');
  await drawer.getByRole('tab', { name: /^子任务与关联/ }).click();
  await drawer.getByRole('button', { name: '解除关联', exact: true }).click();
  await expect(drawer.getByRole('button', { name: '解除关联', exact: true })).toHaveCount(0);
  await expect(childTitleInput).toHaveValue('子任务甲未保存草稿');
  await expect(childEstimateInput).toHaveValue('2.5');
  await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
  await expect(drawer.getByText('已保存工作项')).toBeVisible();
  const updatedChildA = await getItem(actor, project.id, childAId);
  expect(updatedChildA.title).toBe('子任务甲未保存草稿');
  expect(updatedChildA.estimateDays).toBe(2.5);
  expect(updatedChildA.parentId).toBeNull();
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
  const drawer = page.getByRole('region', { name: '工作项详情' });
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

test('C3 我的工作台：登录后默认进工作台、顶部与面包屑导航、跨项目聚合、KPI 稳定与抽屉保存', async ({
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
  const projC = await createProject(actor, { code: 'MYC', name: '工作台项目丙', adminUserId: actor.userId });
  const projD = await createProject(actor, { code: 'MYD', name: '工作台项目丁', adminUserId: actor.userId });
  await setProjectFavorite(actor, projD.id, true);

  const {
    rows: [{ today, plus2, plus8 }],
  } = await db.query<{ today: string; plus2: string; plus8: string }>(
    `select current_date::text as today, (current_date + 2)::text as plus2, (current_date + 8)::text as plus8`,
  );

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
  await createItem(actor, projA.id, {
    title: '甲项目今天任务',
    assigneeId: actor.userId,
    dueDate: today,
    scope: backlogScope,
  });
  await createItem(actor, projB.id, {
    title: '乙项目近期任务',
    type: 'requirement',
    assigneeId: actor.userId,
    dueDate: plus2,
    scope: backlogScope,
  });
  await createItem(actor, projC.id, {
    title: '丙项目更晚任务',
    assigneeId: actor.userId,
    dueDate: plus8,
    scope: backlogScope,
  });

  // 0. Zero-project user sees /projects entry on /my-tasks
  const noProjAcc = await createAccount(actor, { login: 'phasec_noproject', displayName: '无项目成员' });
  const noProjSession = (await changePassword((await login('phasec_noproject', noProjAcc.credential)).secret, password))
    .secret;
  const noProjContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const noProjPage = await noProjContext.newPage();
  try {
    await noProjContext.addCookies([{ name: SESSION_COOKIE, value: noProjSession, url: web!.url }]);
    await noProjPage.goto(`${web!.url}/my-tasks`);
    await expect(noProjPage.getByText('当前暂无归属你的未完成工作项')).toBeVisible();
    await expect(
      noProjPage.getByRole('region', { name: '常用项目' }).getByRole('link', { name: '全部项目' }),
    ).toBeVisible();
    await noProjPage.locator('.mt-empty').getByRole('link', { name: /项目/ }).click();
    await expect(noProjPage).toHaveURL(`${web!.url}/projects`);
  } finally {
    await noProjContext.close();
  }

  // 1. Verify fresh non-admin login lands on /my-tasks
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
    await expect(freshPage).toHaveURL(new URL('/my-tasks', freshPage.url()).href);
    await expect(freshPage.getByRole('heading', { name: '我的工作台' })).toBeVisible();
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

  // 3. Cross-project items exclude archived iterations and render 5 agenda buckets by default
  await expect(page.getByRole('button', { name: '甲项目进行中任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目逾期任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '乙项目分流需求' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目今天任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '乙项目近期任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '丙项目更晚任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目归档迭代任务' })).toHaveCount(0);

  for (const bucketTitle of ['已逾期', '今天到期', '近期截止', '更晚', '未设截止日期']) {
    await expect(page.getByRole('heading', { name: bucketTitle, exact: true })).toBeVisible();
  }

  // 4. KPI cards stay stable across category, search, day filter, and clear/reset
  const readKpis = async () => page.locator('.mt-kpi-value').allInnerTexts();
  const baseKpis = await readKpis();

  const agendaCard = page.getByRole('region', { name: '近期日程' });
  await expect(agendaCard).toContainText('未来 7 天有 2 项到期');
  await agendaCard.getByRole('button', { name: /^今天/ }).click();
  await expect(page).toHaveURL(new RegExp(`due=${today}`));
  expect(await readKpis()).toEqual(baseKpis);
  await expect(page.getByRole('button', { name: '甲项目今天任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '甲项目逾期任务' })).toHaveCount(0);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`due=${today}`));
  await expect(page.getByRole('button', { name: '甲项目今天任务' })).toBeVisible();
  expect(await readKpis()).toEqual(baseKpis);

  // Clicking the selected day again restores all items
  await agendaCard.getByRole('button', { name: /^今天/ }).click();
  await expect(page).not.toHaveURL(/due=/);
  await expect(page.getByRole('button', { name: '甲项目逾期任务' })).toBeVisible();
  expect(await readKpis()).toEqual(baseKpis);

  // Selecting a day clears conflicting overdueOnly filter
  await page.getByRole('button', { name: '仅看已逾期', exact: true }).click();
  await expect(page).toHaveURL(/overdue=1/);
  await agendaCard.getByRole('button', { name: /^今天/ }).click();
  await expect(page).toHaveURL(new RegExp(`due=${today}`));
  await expect(page).not.toHaveURL(/overdue=1/);
  await expect(page.getByRole('button', { name: '仅看已逾期', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await agendaCard.getByRole('button', { name: /^今天/ }).click();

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

  // Empty search reset restores default open agenda state with stable KPIs
  await page.getByLabel('搜索标题或编号').fill('不存在的工作项关键词XYZ');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.getByRole('button', { name: '重置筛选', exact: true }).click();
  await expect(page).toHaveURL(`${web!.url}/my-tasks`);
  expect(await readKpis()).toEqual(baseKpis);
  await expect(page.getByRole('button', { name: '甲项目逾期任务' })).toBeVisible();

  // Explicit order=project stays in URL and survives reload; order=dueDate shows flat list
  await page.getByRole('group', { name: '排序方式' }).getByRole('button', { name: '按项目分组', exact: true }).click();
  await expect(page).toHaveURL(/order=project/);
  await page.reload();
  await expect(page).toHaveURL(/order=project/);
  await expect(page.getByRole('link', { name: '工作台项目甲', exact: true }).first()).toBeVisible();

  await page.getByRole('group', { name: '排序方式' }).getByRole('button', { name: '按截止日期', exact: true }).click();
  await expect(page).toHaveURL(/order=dueDate/);
  await expect(page.getByRole('heading', { name: '按截止日期排序', exact: true })).toBeVisible();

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

  // 6. Clicking a title opens the inline detail region (collapsing right sidebar), saves cleanly, and restores focus on close
  const projectsSidebar = page.getByRole('region', { name: '常用项目' });
  await expect(projectsSidebar).toBeVisible();
  await page.getByRole('button', { name: '甲项目进行中任务' }).click();
  const drawer = page.getByRole('region', { name: '工作项详情' });
  await expect(drawer).toBeVisible();
  await expect(projectsSidebar).toHaveCount(0);
  await expect(agendaCard).toHaveCount(0);
  await drawer.getByLabel('标题', { exact: true }).fill('甲项目进行中任务-已更新');
  await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
  await expect(drawer.getByText(/已保存工作项/)).toBeVisible();
  expect((await getItem(actor, projA.id, itemInProgress.id)).title).toBe('甲项目进行中任务-已更新');

  const updatedTrigger = page.getByRole('button', { name: '甲项目进行中任务-已更新' });
  await drawer.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(updatedTrigger).toBeFocused();
  await expect(projectsSidebar).toBeVisible();
  await expect(agendaCard).toBeVisible();

  await updatedTrigger.click();
  await expect(drawer).toBeVisible();
  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(updatedTrigger).toBeFocused();

  // 7. Favorite-first top 3 active projects in right sidebar navigate to project workspace
  const projectLinks = projectsSidebar.locator('ul li a');
  await expect(projectLinks).toHaveCount(3);
  await expect(projectLinks.first()).toContainText('工作台项目丁');
  await expect(projectsSidebar).not.toContainText('工作台项目丙');
  await projectLinks.first().click();
  await expect(page).toHaveURL(`${web!.url}/projects/${projD.id}`);
});

test('选择项目后加载对应模板：跨项目新建、必填拦截、失权与无可写项目及快捷完成（0/1/2 目标）', async ({ browser }) => {
  const memberAcc = await createAccount(actor, { login: 'phasec_homecreate', displayName: '工作台创建成员' });
  const memberSession = (
    await changePassword((await login('phasec_homecreate', memberAcc.credential)).secret, password)
  ).secret;

  const projA = await createProject(actor, { code: 'HCA', name: '模板必填甲项目', adminUserId: actor.userId });
  const projB = await createProject(actor, {
    code: 'HCB',
    name: '分流失权乙项目',
    adminUserId: actor.userId,
    templateId: splitTemplate,
  });
  const projMulti = await createProject(actor, { code: 'HCM', name: '双完成态项目', adminUserId: actor.userId });
  const projArchived = await createProject(actor, { code: 'HCX', name: '已归档排除项目', adminUserId: actor.userId });

  await setProjectMembership(actor, projA.id, memberAcc.userId, 'member');
  await setProjectMembership(actor, projB.id, memberAcc.userId, 'member');
  await setProjectMembership(actor, projMulti.id, memberAcc.userId, 'member');
  await setProjectMembership(actor, projArchived.id, memberAcc.userId, 'member');

  // Configure projA with task description template, required estimateDays, active + archived iterations
  await saveProjectItemTemplate(actor, projA.id, 'task', '## 甲项目任务模板\n- 背景与验收');
  await saveRequiredBuiltinFields(actor, projA.id, ['estimateDays']);
  const iterActiveA = await saveIteration(actor, projA.id, {
    name: '甲活跃迭代',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const iterArchivedA = await saveIteration(actor, projA.id, {
    name: '甲归档迭代',
    startsOn: '2026-10-01',
    endsOn: '2026-10-14',
  });
  await setIterationArchived(actor, projA.id, iterArchivedA.id, true);

  // Configure projB with its own template to verify switching project clears old prefills
  await saveProjectItemTemplate(actor, projB.id, 'task', '## 乙项目任务模板');

  // Configure projMulti with 2 completed statuses
  await saveStatus(actor, projMulti.id, { name: '无需修复', category: 'completed' });

  // 1. User with zero writable projects (only archived project)
  const zeroAcc = await createAccount(actor, { login: 'phasec_nowrite', displayName: '无可写项目成员' });
  const zeroSession = (await changePassword((await login('phasec_nowrite', zeroAcc.credential)).secret, password))
    .secret;
  await setProjectMembership(actor, projArchived.id, zeroAcc.userId, 'member');
  await setProjectArchived(actor, projArchived.id, true);

  // Seed 3 items for memberAcc to test quick-complete: 0, 1, and 2 legal completed targets
  const itemZeroTarget = await createItem(actor, projB.id, {
    title: '零完成目标需求',
    type: 'requirement',
    assigneeId: memberAcc.userId,
    scope: backlogScope,
  });
  const itemOneTarget = await createItem(actor, projA.id, {
    title: '单完成目标任务',
    assigneeId: memberAcc.userId,
    estimateDays: 1,
    scope: { kind: 'iteration', iterationId: iterActiveA.id },
  });
  const itemTwoTargets = await createItem(actor, projMulti.id, {
    title: '双完成目标任务',
    assigneeId: memberAcc.userId,
    scope: backlogScope,
  });

  const zeroCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await zeroCtx.addCookies([{ name: SESSION_COOKIE, value: zeroSession, url: web!.url }]);
    const zeroPage = await zeroCtx.newPage();
    await zeroPage.goto(`${web!.url}/my-tasks`);
    await expect(zeroPage.getByRole('button', { name: '新建工作项', exact: true })).toBeDisabled();
    await zeroPage.goto(`${web!.url}/my-tasks?createProject=${projArchived.id}&createScope=backlog`);
    await expect(zeroPage.getByRole('dialog', { name: '新建工作项' })).toHaveCount(0);
    await expect(zeroPage.locator('main').getByRole('alert')).toContainText('所选项目已归档');
  } finally {
    await zeroCtx.close();
  }

  // 2. Main user flow on /my-tasks
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await ctx.addCookies([{ name: SESSION_COOKIE, value: memberSession, url: web!.url }]);
    const page = await ctx.newPage();
    await page.goto(`${web!.url}/my-tasks`);

    // 2a. Quick-complete: 0 targets hidden, 1 target submits once, 2 targets chooses before writing
    await expect(
      page.getByRole('button', { name: `快捷完成 ${projB.code}-${itemZeroTarget.number}`, exact: true }),
    ).toHaveCount(0);

    let oneTargetPostCount = 0;
    const countPosts = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      if (route.request().method() === 'POST' && route.request().headers()['next-action']) {
        oneTargetPostCount += 1;
      }
      await route.continue();
    };
    await page.route((url) => url.pathname === '/my-tasks', countPosts);
    await page.getByRole('button', { name: `快捷完成 ${projA.code}-${itemOneTarget.number}`, exact: true }).click();
    await expect(page.getByRole('button', { name: '单完成目标任务', exact: true })).toHaveCount(0);
    await page.unroute((url) => url.pathname === '/my-tasks', countPosts);
    expect(oneTargetPostCount).toBe(1);
    const statusesA = await listStatuses(actor, projA.id);
    const doneA = statusesA.find((s) => s.category === 'completed')!;
    expect((await getItem(actor, projA.id, itemOneTarget.id)).statusId).toBe(doneA.id);

    // 2 targets: opening menu does NOT write; choosing second target writes once
    let twoTargetPostCount = 0;
    const countTwoPosts = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
      if (route.request().method() === 'POST' && route.request().headers()['next-action']) {
        twoTargetPostCount += 1;
      }
      await route.continue();
    };
    await page.route((url) => url.pathname === '/my-tasks', countTwoPosts);
    await page
      .getByRole('button', { name: `快捷完成 ${projMulti.code}-${itemTwoTargets.number}`, exact: true })
      .click();
    await expect(page.getByRole('menuitem', { name: '已完成', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '无需修复', exact: true })).toBeVisible();
    expect(twoTargetPostCount).toBe(0);
    expect((await getItem(actor, projMulti.id, itemTwoTargets.id)).statusId).toBe(itemTwoTargets.statusId);

    await page.getByRole('menuitem', { name: '无需修复', exact: true }).click();
    await expect(page.getByRole('button', { name: '双完成目标任务', exact: true })).toHaveCount(0);
    await page.unroute((url) => url.pathname === '/my-tasks', countTwoPosts);
    expect(twoTargetPostCount).toBe(1);
    const statusesMulti = await listStatuses(actor, projMulti.id);
    const wontFix = statusesMulti.find((s) => s.name === '无需修复')!;
    expect((await getItem(actor, projMulti.id, itemTwoTargets.id)).statusId).toBe(wontFix.id);

    // 2b. Click create, switch to projB then projA (verifying template reload & old prefill cleared)
    await page.getByRole('button', { name: '新建工作项', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '新建工作项' });
    await expect(dialog).toBeVisible();
    await expect(page.getByLabel('新建标题')).toBeEditable();

    // Archived project must not appear in project selector
    await dialog.getByRole('combobox', { name: '目标项目', exact: true }).click();
    await expect(page.getByRole('option', { name: /已归档排除项目/ })).toHaveCount(0);
    await page.getByRole('option', { name: `${projB.code} · ${projB.name}`, exact: true }).click();
    await expect(dialog.getByLabel('描述（Markdown，可选）')).toHaveValue('## 乙项目任务模板');
    await dialog.getByLabel('新建标题').fill('乙项目临时标题');

    // Switch to projA: clears old title & loads projA template + excludes archived iteration
    await pickOption(dialog, '目标项目', `${projA.code} · ${projA.name}`, true);
    await expect(dialog.getByLabel('新建标题')).toHaveValue('');
    await expect(dialog.getByLabel('描述（Markdown，可选）')).toHaveValue('## 甲项目任务模板\n- 背景与验收');

    // Scope selector includes 待办池 and 甲活跃迭代, excludes 甲归档迭代
    await dialog.getByRole('combobox', { name: '目标范围', exact: true }).click();
    await expect(page.getByRole('option', { name: '待办池', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: '甲活跃迭代', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: '甲归档迭代', exact: true })).toHaveCount(0);
    await page.getByRole('option', { name: '待办池', exact: true }).click();

    // Missing required estimateDays blocks submit
    await dialog.getByLabel('新建标题').fill('工作台跨项目新建任务');
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('请填写必填字段：预估人天');

    // Fill required field and submit
    await dialog.getByLabel('预估人天').fill('2');
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).not.toHaveURL(/createProject=/);
    await expect(page).not.toHaveURL(/createScope=/);

    // Open newly created item via independent link
    const createdLink = page.getByRole('link', { name: /查看 HCA-/ }).first();
    await expect(createdLink).toBeVisible();
    await createdLink.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projA.id}/items/`));
    await expect(page.getByRole('heading', { name: '工作台跨项目新建任务' })).toBeVisible();

    // 2c. Revoked project B access: direct URL with createProject=projB must not load template or open dialog
    await setProjectMembership(actor, projB.id, memberAcc.userId, null);
    await page.goto(`${web!.url}/my-tasks?createProject=${projB.id}&createScope=backlog`);
    await expect(page.getByRole('dialog', { name: '新建工作项' })).toHaveCount(0);
    await expect(page.locator('main').getByRole('alert')).toContainText('不可访问或已归档');
    await expect(page.locator('body')).not.toContainText('乙项目任务模板');
  } finally {
    await ctx.close();
  }
});

test('未保存时保留原任务：切任务、关闭、改筛选、后退、站内导航、还原清除、评论草稿及保存并发冲突', async ({
  browser,
}) => {
  const unsavedLogin = 'phasec_unsaved';
  const unsavedAccount = await createAccount(actor, { login: unsavedLogin, displayName: '未保存保护成员' });
  const unsavedSession = (await changePassword((await login(unsavedLogin, unsavedAccount.credential)).secret, password))
    .secret;
  const unsavedActor: Extract<Actor, { kind: 'user' }> = { kind: 'user', userId: unsavedAccount.userId };

  const projA = await createProject(actor, { code: 'UNSA', name: '保护项目甲', adminUserId: actor.userId });
  const projB = await createProject(actor, {
    code: 'UNSB',
    name: '保护项目乙',
    adminUserId: actor.userId,
    templateId: splitTemplate,
  });
  await setProjectMembership(actor, projA.id, unsavedAccount.userId, 'admin');
  await setProjectMembership(actor, projB.id, unsavedAccount.userId, 'admin');
  const savedGuardView = await saveView(unsavedActor, projA.id, {
    name: '保护测试视图',
    kind: 'personal',
    config: {
      columns: ['title', 'status', 'priority'],
      titlePinned: false,
      groupBy: [],
      sort: [],
      filters: {},
    },
  });

  const statusesA = await listStatuses(actor, projA.id);
  const doingA = statusesA.find((s) => s.category === 'started')!;
  const itemA = await createItem(unsavedActor, projA.id, {
    title: '甲项目保留任务',
    description: '初始描述文本',
    assigneeId: unsavedAccount.userId,
    statusId: doingA.id,
    scope: backlogScope,
  });
  const itemB = await createItem(unsavedActor, projB.id, {
    title: '乙项目目标任务',
    type: 'requirement',
    assigneeId: unsavedAccount.userId,
    scope: backlogScope,
  });

  for (const viewport of desktopViewports) {
    const ctx = await browser.newContext({ viewport });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: unsavedSession, url: web!.url }]);
      const page = await ctx.newPage();

      const currentA = await getItem(unsavedActor, projA.id, itemA.id);
      const currentB = await getItem(unsavedActor, projB.id, itemB.id);

      await page.goto(`${web!.url}/my-tasks`);
      const triggerA = page.getByRole('button', { name: currentA.title, exact: true });
      const triggerB = page.getByRole('button', { name: currentB.title, exact: true });
      await expect(triggerA).toBeVisible();
      await expect(triggerB).toBeVisible();

      // Open item A
      await triggerA.click();
      const drawer = page.getByRole('region', { name: '工作项详情' });
      await expect(drawer).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`item=${itemA.id}`));
      const itemAUrl = page.url();

      const titleInput = drawer.getByLabel('标题', { exact: true });
      const confirm = page.getByRole('alertdialog', { name: '放弃未保存的修改？' });

      // Edit title -> dirty
      await titleInput.fill('未提交标题');

      const assertKeepEditingRestores = async () => {
        await expect(confirm).toBeVisible();
        await expect(confirm.getByRole('button', { name: '继续编辑' })).toBeFocused();
        await confirm.getByRole('button', { name: '继续编辑' }).click();
        await expect(confirm).toHaveCount(0);
        await expect(page).toHaveURL(itemAUrl);
        await expect(titleInput).toHaveValue('未提交标题');
      };

      // 1. 切乙
      await triggerB.click();
      await assertKeepEditingRestores();

      const dirtyBeforeUnload = await page.evaluate(() => {
        const evt = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(evt);
        return evt.defaultPrevented;
      });
      expect(dirtyBeforeUnload).toBe(true);

      // 2. 关闭（按钮与 Escape 嵌套消费）
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await assertKeepEditingRestores();

      await page.keyboard.press('Escape');
      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole('button', { name: '继续编辑' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(drawer).toBeVisible();
      await expect(page).toHaveURL(itemAUrl);
      await expect(titleInput).toHaveValue('未提交标题');

      // 3. 改变筛选
      await page
        .getByRole('group', { name: '按状态分类筛选' })
        .getByRole('button', { name: '进行中', exact: true })
        .click();
      await assertKeepEditingRestores();

      // 4. 后退
      await page.goBack();
      await assertKeepEditingRestores();

      // Second goBack still works cleanly (no duplicate history loop)
      await page.goBack();
      await assertKeepEditingRestores();

      // 5. 内部导航（Rail）拦截与放弃切换乙
      await page
        .getByRole('navigation', { name: '工作区导航' })
        .getByRole('link', { name: '项目库', exact: true })
        .click();
      await assertKeepEditingRestores();

      await triggerB.click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '放弃修改' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`item=${itemB.id}`));
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue(currentB.title);
      expect((await getItem(unsavedActor, projA.id, itemA.id)).title).toBe(currentA.title);

      // 6. 还原原值须清除脏标记 & 评论草稿聚合 & 原生离页提醒只在有修改时生效
      await triggerA.click();
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue(currentA.title);
      await titleInput.fill('未提交标题');
      await titleInput.fill(currentA.title);

      const cleanBeforeUnload = await page.evaluate(() => {
        const evt = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(evt);
        return evt.defaultPrevented;
      });
      expect(cleanBeforeUnload).toBe(false);

      // Restored value -> switches directly without confirmation
      await triggerB.click();
      await expect(confirm).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`item=${itemB.id}`));

      // Comment draft triggers confirm, clearing comment draft clears dirty flag
      await triggerA.click();
      await drawer.getByRole('tab', { name: /^评论与动态/ }).click();
      const commentBox = drawer.getByLabel('发表评论', { exact: true });
      await commentBox.fill('未提交评论草稿');
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '继续编辑' }).click();
      await expect(confirm).toHaveCount(0);
      await commentBox.fill('');
      await expect(commentBox).toHaveValue('');
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(confirm).toHaveCount(0);
      await expect(drawer).toHaveCount(0);

      // 7. 后退放弃修改使用目标历史记录
      await triggerA.click();
      await expect(drawer).toBeVisible();
      await titleInput.fill('后退放弃测试');
      await page.goBack();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '放弃修改' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(drawer).toHaveCount(0);
      await expect(page).toHaveURL(`${web!.url}/my-tasks`);

      // 7b. 三选项弹窗：点击「保存并离开」保存修改并完成切换
      await triggerA.click();
      await expect(drawer).toBeVisible();
      const saveAndLeaveTitle = `保存并离开-${viewport.width}`;
      await titleInput.fill(saveAndLeaveTitle);
      await triggerB.click();
      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole('button', { name: '放弃修改' })).toBeVisible();
      await expect(confirm.getByRole('button', { name: '继续编辑' })).toBeFocused();
      await expect(confirm.getByRole('button', { name: '保存并离开' })).toBeVisible();
      await confirm.getByRole('button', { name: '保存并离开' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`item=${itemB.id}`));
      expect((await getItem(unsavedActor, projA.id, itemA.id)).title).toBe(saveAndLeaveTitle);
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);
      const triggerAAfterSave = page.locator('[data-detail-trigger]').filter({ hasText: saveAndLeaveTitle }).first();

      // 8. 保存中只保留最后一个待执行意图，成功执行一次
      await triggerAAfterSave.click();
      await expect(drawer).toBeVisible();
      const savedTitle = `并发保存成功-${viewport.width}`;
      await titleInput.fill(savedTitle);

      let releaseSuccessSave!: () => void;
      const successGate = new Promise<void>((resolve) => {
        releaseSuccessSave = resolve;
      });
      let successIntercepted = false;
      const myTasksRouteMatcher = (url: URL) => url.pathname === '/my-tasks';
      const successHandler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
        const req = route.request();
        if (!successIntercepted && req.method() === 'POST' && req.headers()['next-action']) {
          successIntercepted = true;
          await successGate;
        }
        await route.continue();
      };
      await page.route(myTasksRouteMatcher, successHandler);

      await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
      await expect.poll(() => successIntercepted).toBe(true);
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await triggerB.click();
      await expect(confirm).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`item=${itemA.id}`));

      releaseSuccessSave();
      await expect(page).toHaveURL(new RegExp(`item=${itemB.id}`));
      await page.unroute(myTasksRouteMatcher, successHandler);
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue(currentB.title);
      expect((await getItem(unsavedActor, projA.id, itemA.id)).title).toBe(savedTitle);

      // 9. 保存失败（版本冲突）清除意图并保留编辑器与用户输入
      await page.getByRole('button', { name: savedTitle, exact: true }).click();
      await expect(drawer).toBeVisible();
      const latestBeforeConflict = await getItem(unsavedActor, projA.id, itemA.id);
      await expect(titleInput).toHaveValue(savedTitle);
      await editItem(unsavedActor, projA.id, itemA.id, latestBeforeConflict.version, {
        title: `外部并发修改-${viewport.width}`,
      });

      await titleInput.fill('冲突保留输入');
      let releaseConflictSave!: () => void;
      const conflictGate = new Promise<void>((resolve) => {
        releaseConflictSave = resolve;
      });
      let conflictIntercepted = false;
      const conflictHandler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
        const req = route.request();
        if (!conflictIntercepted && req.method() === 'POST' && req.headers()['next-action']) {
          conflictIntercepted = true;
          await conflictGate;
        }
        await route.continue();
      };
      await page.route(myTasksRouteMatcher, conflictHandler);

      await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
      await expect.poll(() => conflictIntercepted).toBe(true);
      await triggerB.click();
      await expect(confirm).toHaveCount(0);

      releaseConflictSave();
      await expect(drawer.getByRole('alert')).toContainText('工作项已更改');
      await page.unroute(myTasksRouteMatcher, conflictHandler);
      await expect(page).toHaveURL(new RegExp(`item=${itemA.id}`));
      await expect(titleInput).toHaveValue('冲突保留输入');

      // Restoring loaded title after failed save does NOT auto-execute the cleared leave intent
      await titleInput.fill(savedTitle);
      await expect(page).toHaveURL(new RegExp(`item=${itemA.id}`));
      await expect(drawer).toBeVisible();

      // 10. 项目工作区：表格选中 + 嵌套 alertdialog Escape 优先级 + ProjectHeader 页签 & Rail 退出登录保护
      await page.goto(`${web!.url}/projects/${projA.id}`);
      const rowA = page
        .getByRole('row')
        .filter({ has: page.getByRole('link', { name: `外部并发修改-${viewport.width}`, exact: true }) });
      await rowA.getByRole('checkbox').check();
      await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');
      await rowA.getByRole('link', { name: `外部并发修改-${viewport.width}`, exact: true }).click();
      await expect(drawer).toBeVisible();
      const projItemUrl = page.url();

      await drawer.getByLabel('标题', { exact: true }).fill('未提交标题');
      await page.keyboard.press('Escape');
      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole('button', { name: '继续编辑' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(drawer).toBeVisible();
      await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');

      await page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '看板', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '继续编辑' }).click();
      await expect(page).toHaveURL(projItemUrl);

      // Clicking the active 「表格」 tab link (href drops ?item=) must also be guarded
      await page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '表格', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '继续编辑' }).click();
      await expect(page).toHaveURL(projItemUrl);
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue('未提交标题');

      await page.getByRole('button', { name: '账户菜单', exact: true }).click();
      await page.getByRole('button', { name: '退出登录', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '继续编辑' }).click();
      await expect(page).toHaveURL(projItemUrl);
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue('未提交标题');

      // SavedViews "打开视图" must also guard dirty edits instead of bypassing DetailNavigationProvider
      await page.getByRole('button', { name: '取消选择', exact: true }).click();
      await page.getByRole('button', { name: '视图', exact: true }).click();
      await page.getByLabel('已保存视图').selectOption(savedGuardView.id);
      await page.getByRole('button', { name: '打开视图', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '继续编辑' }).click();
      await expect(page).toHaveURL(projItemUrl);
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue('未提交标题');

      await page.getByRole('button', { name: '视图', exact: true }).click();
      await page.getByLabel('已保存视图').selectOption(savedGuardView.id);
      await page.getByRole('button', { name: '打开视图', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '放弃修改' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`view=${savedGuardView.id}`));
      await expect(page.getByRole('button', { name: '视图', exact: true })).toHaveAttribute('aria-expanded', 'false');

      // Re-open dirty edit to verify tab navigation discard path
      await rowA.getByRole('link', { name: `外部并发修改-${viewport.width}`, exact: true }).click();
      await expect(drawer).toBeVisible();
      await drawer.getByLabel('标题', { exact: true }).fill('未提交标题');
      await page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '看板', exact: true }).click();
      await expect(confirm).toBeVisible();
      await confirm.getByRole('button', { name: '放弃修改' }).click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projA.id}\\?.*tab=board`));
    } finally {
      await ctx.close();
    }
  }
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
    name: '响应式验证超长迭代范围',
    startsOn: '2026-11-01',
    endsOn: '2026-11-14',
  });
  const iterScope = { kind: 'iteration', iterationId: iter.id } as const;
  const parent = await createItem(actor, project.id, {
    title: '响应式并排详情验证工作项：超长标题用于确认工作台窄列下标题保持可读宽度',
    type: 'requirement',
    assigneeId: actor.userId,
    dueDate: '2020-01-01',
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

    // Open inline detail on /my-tasks and verify title button stays readable (>= 180px) with zero horizontal overflow
    await page.goto(`${web!.url}/my-tasks`);
    const myTaskTitleBtn = page.getByRole('button', { name: currentParent.title, exact: true });
    await expect(myTaskTitleBtn).toBeVisible();
    await myTaskTitleBtn.click();
    const myTasksDrawer = page.getByRole('region', { name: '工作项详情' });
    await expect(myTasksDrawer).toBeVisible();
    await assertNoOverflow(page);
    const listPanelBox = (await page.locator('.mt-list-panel').boundingBox())!;
    const titleBtnBox = (await myTaskTitleBtn.boundingBox())!;
    expect(titleBtnBox.width).toBeGreaterThanOrEqual(180);
    expect(titleBtnBox.x + titleBtnBox.width).toBeLessThanOrEqual(listPanelBox.x + listPanelBox.width + 1);
    const rowMetaBox = (await page.locator('.mt-row', { has: myTaskTitleBtn }).locator('.mt-row-meta').boundingBox())!;
    expect(rowMetaBox.x + rowMetaBox.width).toBeLessThanOrEqual(listPanelBox.x + listPanelBox.width + 1);

    // Open rollover dialog and assert no horizontal overflow
    await page.goto(`${web!.url}/projects/${project.id}?scope=${iter.id}`);
    await page.getByRole('button', { name: '结束并结转', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '结束并结转「响应式验证超长迭代范围」' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('已选 2 / 2 项')).toBeVisible();
    await assertNoOverflow(page);
    await dialog.getByRole('button', { name: '关闭' }).click();
  }
});

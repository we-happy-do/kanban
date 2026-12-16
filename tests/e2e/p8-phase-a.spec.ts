import { desktopViewports } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import type { Actor } from '@/shared/contracts';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';

const password = 'P8 Phase A browser password 2026!';

async function expectNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      })),
    )
    .toEqual({ overflow: 0 });
}

test.describe.serial('P8 Phase A E2E: required fields, 8-color tags, board/table filters & active filter bar', () => {
  let releaseDatabase: Awaited<ReturnType<typeof withTestDatabase>> | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let actor: Extract<Actor, { kind: 'user' }>;
  let session = '';
  let projectId = '';
  let projectCode = '';
  let iterId = '';
  let historicalItemNumber = 0;

  test.beforeAll(async () => {
    releaseDatabase = await withTestDatabase();
    try {
      const root = await bootstrapAdmin({ login: 'p8_phase_a_root', displayName: '阶段A管理员', password });
      actor = { kind: 'user', userId: root.userId };
      session = (await login('p8_phase_a_root', password)).secret;

      const member = await createAccount(actor, { login: 'p8_phase_a_member', displayName: '开发成员' });
      await changePassword((await login('p8_phase_a_member', member.credential)).secret, password);

      const project = await createProject(actor, {
        code: 'P8A',
        name: 'P8阶段A验收项目',
        adminUserId: actor.userId,
      });
      projectId = project.id;
      projectCode = project.code;
      await setProjectMembership(actor, projectId, member.userId, 'member');

      const iter = await saveIteration(actor, projectId, {
        name: 'PhaseA 迭代',
        startsOn: '2026-12-01',
        endsOn: '2026-12-14',
      });
      iterId = iter.id;

      // Seed historical item BEFORE configuring required fields so its required fields remain empty
      const historical = await createItem(actor, projectId, {
        title: '历史未填项',
        scope: { kind: 'iteration', iterationId: iterId },
      });
      historicalItemNumber = historical.number;

      web = await startTestWeb();
    } catch (error) {
      await web?.close().catch(() => undefined);
      await releaseDatabase?.().catch(() => undefined);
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

  test('1. Admin configures required 负责人, hits empty-options deadlock error, and creates 8-color tag fields', async ({
    page,
  }) => {
    await page.goto(`${web!.url}/projects/${projectId}/settings`);
    const cfSection = page.locator('#project-custom-fields');

    // Configure built-in 负责人 as required
    const builtinGroup = cfSection.getByRole('group', { name: '内置字段必填' });
    await builtinGroup.getByRole('checkbox', { name: '负责人' }).check();
    await builtinGroup.getByRole('button', { name: '保存必填配置' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已保存内置字段必填配置' })).toBeVisible();

    // Deadlock guard: enabling required on select field with no options fails cleanly
    const createForm = cfSection.locator('form').first();
    await createForm.getByLabel('字段名称').fill('死锁校验字段');
    await createForm.getByLabel('字段类型').selectOption('single_select');
    await createForm.getByLabel('新选项 1 名称').fill('');
    await createForm.getByLabel('必填').check();
    await createForm.getByRole('button', { name: '添加字段' }).click();
    await expect(cfSection.getByRole('alert')).toContainText('选择类自定义字段开启必填时，至少需要保留 1 个启用选项');

    // Create required single_select tag field with colored options
    await createForm.getByLabel('字段名称').fill('所属领域');
    await createForm.getByLabel('字段类型').selectOption('single_select');
    await createForm.getByLabel('表格显示').check();
    await createForm.getByLabel('看板显示').check();
    await createForm.getByLabel('必填').check();
    await createForm.getByLabel('新选项 1 名称').fill('后端');
    await createForm.getByLabel('新选项 1 颜色').selectOption('indigo');
    await createForm.getByRole('button', { name: '添加选项' }).click();
    await createForm.getByLabel('新选项 2 名称').fill('前端');
    await createForm.getByLabel('新选项 2 颜色').selectOption('emerald');
    await createForm.getByRole('button', { name: '添加字段' }).click();

    await expect(page.getByRole('status').filter({ hasText: '已创建自定义字段' }).last()).toBeVisible();
    const domainRow = cfSection
      .locator('li.mgmt-row')
      .filter({ has: page.locator('.mgmt-row-title', { hasText: '所属领域' }) });
    await expect(domainRow).toContainText('* 必填');

    // Create optional multi_select colored tag field
    await createForm.getByLabel('字段名称').fill('特性标签');
    await createForm.getByLabel('字段类型').selectOption('multi_select');
    await createForm.getByLabel('表格显示').check();
    await createForm.getByLabel('看板显示').check();
    await createForm.getByLabel('必填').uncheck();
    await createForm.getByLabel('新选项 1 名称').fill('高风险');
    await createForm.getByLabel('新选项 1 颜色').selectOption('rose');
    await createForm.getByRole('button', { name: '添加选项' }).click();
    await createForm.getByLabel('新选项 2 名称').fill('阻塞');
    await createForm.getByLabel('新选项 2 颜色').selectOption('amber');
    await createForm.getByRole('button', { name: '添加字段' }).click();

    await expect(
      cfSection.locator('li.mgmt-row').filter({ has: page.locator('.mgmt-row-title', { hasText: '特性标签' }) }),
    ).toBeVisible();
  });

  test('2. CreateItemDialog enforces required fields with * marks and table/board Enter quick-create opens prefilled fallback', async ({
    page,
  }) => {
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);

    // + 新建工作项 shows * marks and blocks missing required fields
    await page.getByRole('button', { name: '新建工作项' }).click();
    const dialog = page.getByRole('dialog', { name: '新建工作项' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('label', { hasText: '负责人' })).toContainText('*');
    await expect(dialog.locator('label', { hasText: '所属领域' })).toContainText('*');
    await expect(dialog.getByRole('combobox', { name: '所属领域', exact: true })).toHaveAttribute(
      'aria-required',
      'true',
    );

    await dialog.getByLabel('新建标题').fill('必填校验弹窗任务');
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('请填写必填字段：负责人、所属领域');
    await expect(dialog).toBeVisible();

    await pickOption(dialog, '负责人', '阶段A管理员', true);
    await pickOption(dialog, '所属领域', '后端', true);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('row', { name: /必填校验弹窗任务/ })).toBeVisible();

    // Table inline Enter quick-create opens prefilled CreateItemDialog with notice
    const tableQuickInput = page.getByLabel('快速新建工作项');
    await tableQuickInput.fill('表格快速新建回退');
    await tableQuickInput.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('note')).toContainText('当前项目有必填字段，请补全后创建');
    await expect(dialog.getByLabel('新建标题')).toHaveValue('表格快速新建回退');
    await pickOption(dialog, '负责人', '开发成员', true);
    await pickOption(dialog, '所属领域', '前端', true);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('row', { name: /表格快速新建回退/ })).toBeVisible();
    await expect(tableQuickInput).toHaveValue('');

    // Board column Enter quick-create opens prefilled CreateItemDialog with notice
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
    const todoColumn = page.locator('section.board-column[aria-label="未开始"]');
    await todoColumn.getByRole('button', { name: '+ 快速新建' }).click();
    const boardQuickInput = todoColumn.getByLabel('在未开始列快速新建');
    await boardQuickInput.fill('看板快速新建回退');
    await boardQuickInput.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('note')).toContainText('当前项目有必填字段，请补全后创建');
    await expect(dialog.getByLabel('新建标题')).toHaveValue('看板快速新建回退');
    await pickOption(dialog, '负责人', '阶段A管理员', true);
    await pickOption(dialog, '所属领域', '后端', true);
    await dialog.getByRole('group', { name: '特性标签' }).getByRole('checkbox', { name: '高风险' }).check();
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(todoColumn.getByRole('link', { name: /看板快速新建回退/ })).toBeVisible();
  });

  test('3. 8-color tags, top custom-field filter popover with 未填写, board card tag click & ActiveFilterBar', async ({
    page,
  }) => {
    // Table: verify 8-color pills, filter popover order, and 未填写 filtering
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    const rowModal = page.getByRole('row', { name: /必填校验弹窗任务/ });
    const rowBoardQuick = page.getByRole('row', { name: /看板快速新建回退/ });
    await expect(
      rowModal
        .getByRole('combobox', { name: /^所属领域 / })
        .locator('[data-status-color="indigo"]', { hasText: '后端' }),
    ).toBeVisible();
    await expect(rowBoardQuick.locator('[data-status-color="rose"]', { hasText: '高风险' })).toBeVisible();

    await page.getByRole('button', { name: /^筛选/ }).click();
    const tableFilterDialog = page.getByRole('dialog');
    const tableLegends = await tableFilterDialog.locator('fieldset > legend').allInnerTexts();
    expect(tableLegends.indexOf('所属领域')).toBeGreaterThanOrEqual(0);
    expect(tableLegends.indexOf('所属领域')).toBeLessThan(tableLegends.indexOf('状态'));
    expect(tableLegends.indexOf('特性标签')).toBeLessThan(tableLegends.indexOf('负责人'));

    const tableDomainGroup = tableFilterDialog.getByRole('group', { name: '所属领域' });
    await expect(tableDomainGroup.locator('label').first()).toContainText('未填写');
    await expect(tableDomainGroup.locator('.ws-status-dot[data-status-color="indigo"]')).toBeVisible();
    await tableDomainGroup.getByRole('checkbox', { name: '未填写', exact: true }).check();
    await tableFilterDialog.getByRole('button', { name: '应用', exact: true }).click();

    await expect(page.getByRole('row', { name: /历史未填项/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /必填校验弹窗任务/ })).toHaveCount(0);

    const tableActiveBar = page.getByRole('region', { name: '当前筛选' });
    await expect(tableActiveBar).toContainText(/所属领域:\s*未填写/);
    await tableActiveBar.getByRole('button', { name: '移除筛选 所属领域：未填写' }).click();
    await expect(tableActiveBar).toHaveCount(0);
    await expect(page.getByRole('row', { name: /必填校验弹窗任务/ })).toBeVisible();

    // Board: colored tag pills, filter popover with 未填写, card tag click toggle & ActiveFilterBar ×
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
    const boardCard = page.locator('.board-card').filter({ hasText: '看板快速新建回退' });
    await expect(boardCard.locator('[data-status-color="indigo"]', { hasText: '后端' })).toBeVisible();
    await expect(boardCard.locator('[data-status-color="rose"]', { hasText: '高风险' })).toBeVisible();

    // Filter by 未填写 in Board filter popover
    await page.getByRole('button', { name: /^筛选/ }).click();
    const boardFilterDialog = page.getByRole('dialog');
    const boardLegends = await boardFilterDialog.locator('fieldset > legend').allInnerTexts();
    expect(boardLegends.indexOf('所属领域')).toBeLessThan(boardLegends.indexOf('负责人'));
    const boardDomainGroup = boardFilterDialog.getByRole('group', { name: '所属领域' });
    await expect(boardDomainGroup.locator('label').first()).toContainText('未填写');
    await boardDomainGroup.getByRole('checkbox', { name: '未填写', exact: true }).check();
    await boardFilterDialog.getByRole('button', { name: '应用', exact: true }).click();

    await expect(page.locator('.board-card').filter({ hasText: '历史未填项' })).toBeVisible();
    await expect(page.locator('.board-card').filter({ hasText: '必填校验弹窗任务' })).toHaveCount(0);

    const boardActiveBar = page.getByRole('region', { name: '当前筛选' });
    await expect(boardActiveBar).toContainText(/所属领域:\s*未填写/);
    await boardActiveBar.getByRole('button', { name: '清空筛选', exact: true }).click();
    await expect(boardActiveBar).toHaveCount(0);
    await expect(page.locator('.board-card').filter({ hasText: '必填校验弹窗任务' })).toBeVisible();

    // Filter by tag in Board filter popover, then remove via ×
    await page.getByRole('button', { name: /^筛选/ }).click();
    await page
      .getByRole('dialog')
      .getByRole('group', { name: '所属领域' })
      .getByRole('checkbox', { name: '前端', exact: true })
      .check();
    await page.getByRole('dialog').getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.locator('.board-card').filter({ hasText: '表格快速新建回退' })).toBeVisible();
    await expect(page.locator('.board-card').filter({ hasText: '看板快速新建回退' })).toHaveCount(0);
    await expect(boardActiveBar.locator('.ws-status-dot[data-status-color="emerald"]')).toBeVisible();
    await boardActiveBar.getByRole('button', { name: '移除筛选 所属领域：前端' }).click();
    await expect(boardActiveBar).toHaveCount(0);
    await expect(page.locator('.board-card').filter({ hasText: '看板快速新建回退' })).toBeVisible();

    // Clicking tag pill directly on board card toggles filter (not hijacked by @dnd-kit)
    const tagButton = boardCard.getByRole('button', { name: '高风险', exact: true });
    await tagButton.click();
    await expect(boardActiveBar).toContainText(/特性标签:\s*高风险/);
    await expect(boardActiveBar.locator('.ws-status-dot[data-status-color="rose"]')).toBeVisible();
    await expect(tagButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.board-card').filter({ hasText: '表格快速新建回退' })).toHaveCount(0);

    await boardActiveBar.getByRole('button', { name: '移除筛选 特性标签：高风险' }).click();
    await expect(boardActiveBar).toHaveCount(0);
    await expect(page.locator('.board-card').filter({ hasText: '表格快速新建回退' })).toBeVisible();
  });

  test('4. Historical unfilled item allows status transition, blocks clearing required inline, and validates on detail save', async ({
    page,
  }) => {
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
    const historicalRow = page.getByRole('row', { name: /历史未填项/ });

    // Status change on historical unfilled item succeeds without being blocked
    await pickOption(historicalRow, '状态', '进行中', true);
    await expect(historicalRow.getByRole('combobox', { name: '状态', exact: true })).toContainText('进行中');

    // Filled item cannot clear required assignee or required single_select in table
    const filledRow = page.getByRole('row', { name: /必填校验弹窗任务/ });
    await filledRow.getByRole('combobox', { name: '负责人', exact: true }).click();
    await expect(page.getByRole('option', { name: '未分配', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await filledRow.getByRole('combobox', { name: /^所属领域 / }).click();
    await expect(page.getByRole('option', { name: '—', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Full detail form blocks saving historical item until required fields are filled
    await historicalRow.getByRole('link', { name: '历史未填项', exact: true }).click();
    const drawer = page.getByRole('region', { name: '工作项详情' });
    await expect(drawer).toBeVisible();
    const saveBtn = drawer.getByRole('button', { name: '保存工作项', exact: true });
    await expect(saveBtn).toBeDisabled();
    await drawer.getByRole('textbox', { name: '详情描述', exact: true }).fill('触发历史必填校验');
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();
    await expect(drawer.getByRole('alert')).toContainText('请填写必填字段：负责人、所属领域');

    await pickOption(drawer, '负责人', '阶段A管理员', true);
    await pickOption(drawer, '所属领域', '后端', true);
    await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
    await expect(drawer.getByText(/已保存工作项/)).toBeVisible();
    await expect(drawer.getByRole('alert')).toHaveCount(0);
    await drawer.getByRole('button', { name: '关闭' }).click();
    await expect(
      page
        .getByRole('row', { name: new RegExp(`${projectCode}-${historicalItemNumber}`) })
        .getByRole('combobox', { name: /^所属领域 / }),
    ).toContainText('后端');
  });

  test('5. Zero horizontal overflow at 1280×800 and 1920×1080 across table, board (with ActiveFilterBar), and settings', async ({
    page,
  }) => {
    // Capture a URL with an active custom field filter so ActiveFilterBar is mounted on both views
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
    await page
      .locator('.board-card')
      .filter({ hasText: '看板快速新建回退' })
      .getByRole('button', { name: '高风险', exact: true })
      .click();
    await expect(page.getByRole('region', { name: '当前筛选' })).toBeVisible();
    const boardFilteredUrl = page.url();
    const tableFilteredUrl = boardFilteredUrl.replace('&tab=board', '').replace('?tab=board&', '?');

    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      for (const targetUrl of [tableFilteredUrl, boardFilteredUrl, `${web!.url}/projects/${projectId}/settings`]) {
        const res = await page.goto(targetUrl);
        expect(res?.ok()).toBe(true);
        await expectNoPageOverflow(page);
      }
    }
  });
});

import { expect, test, type Page } from '@playwright/test';
import type { Actor } from '@/shared/contracts';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { listChanges } from '../../src/server/reporting/changes';
import { createItem } from '../../src/server/work-items/commands';
import { listCustomFields } from '../../src/server/work-items/custom-fields';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'P8 Phase B browser password 2026!';

async function expectNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      })),
    )
    .toEqual({ overflow: 0 });
}

test.describe.serial('P8 Phase B E2E: multi_select inline edit, bulk custom tags & table summaries', () => {
  let releaseDatabase: Awaited<ReturnType<typeof withTestDatabase>> | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let actor: Extract<Actor, { kind: 'user' }>;
  let session = '';
  let projectId = '';
  let projectCode = '';
  let iterTagId = '';
  let iterSummaryId = '';
  let groupedSummaryUrl = '';

  test.beforeAll(async () => {
    releaseDatabase = await withTestDatabase();
    try {
      const root = await bootstrapAdmin({ login: 'p8_phase_b_root', displayName: '阶段B管理员', password });
      actor = { kind: 'user', userId: root.userId };
      session = (await login('p8_phase_b_root', password)).secret;

      const member = await createAccount(actor, { login: 'p8_phase_b_member', displayName: '协作研发' });
      await changePassword((await login('p8_phase_b_member', member.credential)).secret, password);

      const project = await createProject(actor, {
        code: 'P8B',
        name: 'P8阶段B验收项目',
        adminUserId: actor.userId,
      });
      projectId = project.id;
      projectCode = project.code;
      await setProjectMembership(actor, projectId, member.userId, 'member');

      const iterTag = await saveIteration(actor, projectId, {
        name: 'PhaseB 标签迭代',
        startsOn: '2026-12-01',
        endsOn: '2026-12-14',
      });
      iterTagId = iterTag.id;

      const iterSummary = await saveIteration(actor, projectId, {
        name: 'PhaseB 汇总迭代',
        startsOn: '2026-12-15',
        endsOn: '2026-12-28',
      });
      iterSummaryId = iterSummary.id;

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

  test('1. Admin creates required multi_select and optional single_select tag fields in /settings', async ({
    page,
  }) => {
    await page.goto(`${web!.url}/projects/${projectId}/settings`);
    const cfSection = page.locator('#project-custom-fields');
    const createForm = cfSection.locator('form').first();

    // Create required multi_select tag field
    await createForm.getByLabel('字段名称').fill('特性标签');
    await createForm.getByLabel('字段类型').selectOption('multi_select');
    await createForm.getByLabel('表格显示').check();
    await createForm.getByLabel('必填').check();
    await createForm.getByLabel('新选项 1 名称').fill('高风险');
    await createForm.getByLabel('新选项 1 颜色').selectOption('rose');
    await createForm.getByRole('button', { name: '添加选项' }).click();
    await createForm.getByLabel('新选项 2 名称').fill('加速');
    await createForm.getByLabel('新选项 2 颜色').selectOption('emerald');
    await createForm.getByRole('button', { name: '添加选项' }).click();
    await createForm.getByLabel('新选项 3 名称').fill('联调');
    await createForm.getByLabel('新选项 3 颜色').selectOption('indigo');
    await createForm.getByRole('button', { name: '添加字段' }).click();

    await expect(page.getByRole('status').filter({ hasText: '已创建自定义字段' }).last()).toBeVisible();
    const multiRow = cfSection
      .locator('li.mgmt-row')
      .filter({ has: page.locator('.mgmt-row-title', { hasText: '特性标签' }) });
    await expect(multiRow).toContainText('* 必填');

    // Create optional single_select tag field
    await createForm.getByLabel('字段名称').fill('所属模块');
    await createForm.getByLabel('字段类型').selectOption('single_select');
    await createForm.getByLabel('表格显示').check();
    await createForm.getByLabel('必填').uncheck();
    await createForm.getByLabel('新选项 1 名称').fill('网关');
    await createForm.getByLabel('新选项 1 颜色').selectOption('blue');
    await createForm.getByRole('button', { name: '添加选项' }).click();
    await createForm.getByLabel('新选项 2 名称').fill('引擎');
    await createForm.getByLabel('新选项 2 颜色').selectOption('violet');
    await createForm.getByRole('button', { name: '添加字段' }).click();

    await expect(
      cfSection.locator('li.mgmt-row').filter({ has: page.locator('.mgmt-row-title', { hasText: '所属模块' }) }),
    ).toBeVisible();
  });

  test('2. Table multi_select inline editing: toggle tags, Escape draft discard, required empty guard & save reload', async ({
    page,
  }) => {
    const fields = await listCustomFields(actor, projectId);
    const multiField = fields.find((f) => f.name === '特性标签')!;
    const optRisk = multiField.options.find((o) => o.label === '高风险')!;
    const optFast = multiField.options.find((o) => o.label === '加速')!;

    await createItem(actor, projectId, {
      title: '多选标签项甲',
      scope: { kind: 'iteration', iterationId: iterTagId },
      customFields: { [multiField.id]: [optRisk.id] },
    });
    await createItem(actor, projectId, {
      title: '多选标签项乙',
      scope: { kind: 'iteration', iterationId: iterTagId },
      customFields: { [multiField.id]: [optFast.id] },
    });

    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterTagId}`);
    const rowA = page.getByRole('row', { name: /多选标签项甲/ });
    const triggerA = rowA.getByRole('button', { name: `特性标签 ${projectCode}-1` });
    await expect(triggerA).toContainText('高风险');

    // Open popover, toggle tag, press Escape -> draft discarded with 0 POSTs
    let postCount = 0;
    const onRequest = (req: { method(): string }) => {
      if (req.method() === 'POST') postCount += 1;
    };
    page.on('request', onRequest);

    await triggerA.click();
    const editDialog = page.getByRole('dialog', { name: `特性标签 ${projectCode}-1 编辑` });
    await expect(editDialog).toBeVisible();
    await editDialog.getByRole('checkbox', { name: '加速', exact: true }).check();
    await page.keyboard.press('Escape');
    page.off('request', onRequest);

    await expect(editDialog).toHaveCount(0);
    expect(postCount).toBe(0);
    await expect(triggerA).toContainText('高风险');
    await expect(triggerA).not.toContainText('加速');

    // Reopen: verify draft was discarded, then uncheck all tags -> required inline alert blocks save
    await triggerA.click();
    await expect(editDialog).toBeVisible();
    await expect(editDialog.getByRole('checkbox', { name: '加速', exact: true })).not.toBeChecked();
    await expect(editDialog.getByRole('button', { name: '清空', exact: true })).toBeDisabled();

    await editDialog.getByRole('checkbox', { name: '高风险', exact: true }).uncheck();
    await expect(editDialog.getByRole('alert')).toContainText('该字段为必填项，至少保留一个选项');
    await expect(editDialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled();

    // Select valid tags, save, reload and verify persistence
    await editDialog.getByRole('checkbox', { name: '高风险', exact: true }).check();
    await editDialog.getByRole('checkbox', { name: '加速', exact: true }).check();
    await expect(editDialog.getByRole('alert')).toHaveCount(0);
    await editDialog.getByRole('button', { name: '保存', exact: true }).click();

    await expect(editDialog).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '已更新' }).last()).toBeVisible();
    await expect(triggerA).toContainText('高风险');
    await expect(triggerA).toContainText('加速');

    await page.reload();
    const triggerAfterReload = page
      .getByRole('row', { name: /多选标签项甲/ })
      .getByRole('button', { name: `特性标签 ${projectCode}-1` });
    await expect(triggerAfterReload).toContainText('高风险');
    await expect(triggerAfterReload).toContainText('加速');
  });

  test('3. Table bulk custom-tag update appends multi_select, sets single_select, persists and leaves /changes clean', async ({
    page,
  }) => {
    const baselineEvents = await listChanges(
      actor,
      projectId,
      { kind: 'iteration', iterationId: iterTagId },
      { type: 'all', from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z' },
    );
    expect(baselineEvents.items).toHaveLength(2);

    await page.goto(`${web!.url}/projects/${projectId}/changes?scope=${iterTagId}&type=all`);
    await expect(page.locator('.app-card-meta', { hasText: '本页 2 条记录' })).toBeVisible();

    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterTagId}`);
    await page.getByLabel(`选中 ${projectCode}-1`).check();
    await page.getByLabel(`选中 ${projectCode}-2`).check();

    const bulkBar = page.getByRole('region', { name: '批量操作' });
    await expect(bulkBar).toContainText('已选 2 项');

    // Append `联调` to `特性标签` (multi_select), preserving each row's existing tags
    await bulkBar.getByRole('button', { name: '批量改标签' }).click();
    const bulkDialog = page.getByRole('dialog', { name: '批量改标签' });
    await expect(bulkDialog).toBeVisible();
    await bulkDialog.getByRole('radio', { name: /特性标签/ }).check();
    await expect(bulkDialog.getByRole('button', { name: '追加标签', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(bulkDialog.getByRole('button', { name: '清空', exact: true })).toBeDisabled();
    await bulkDialog.getByRole('checkbox', { name: '联调', exact: true }).check();
    await bulkDialog.getByRole('button', { name: '应用到已选 2 项' }).click();

    await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();
    const rowA = page.getByRole('row', { name: /多选标签项甲/ });
    const rowB = page.getByRole('row', { name: /多选标签项乙/ });
    await expect(rowA.getByRole('button', { name: `特性标签 ${projectCode}-1` })).toContainText('高风险');
    await expect(rowA.getByRole('button', { name: `特性标签 ${projectCode}-1` })).toContainText('加速');
    await expect(rowA.getByRole('button', { name: `特性标签 ${projectCode}-1` })).toContainText('联调');
    await expect(rowB.getByRole('button', { name: `特性标签 ${projectCode}-2` })).toContainText('加速');
    await expect(rowB.getByRole('button', { name: `特性标签 ${projectCode}-2` })).toContainText('联调');
    await expect(rowB.getByRole('button', { name: `特性标签 ${projectCode}-2` })).not.toContainText('高风险');

    // Set `所属模块` (single_select) to `网关` for the same 2 selected rows
    await bulkBar.getByRole('button', { name: '批量改标签' }).click();
    await expect(bulkDialog).toBeVisible();
    await bulkDialog.getByRole('radio', { name: /所属模块/ }).check();
    await expect(bulkDialog.getByRole('button', { name: '设为', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(bulkDialog.getByRole('button', { name: '清空', exact: true })).toBeEnabled();
    await bulkDialog.getByRole('radio', { name: '网关', exact: true }).check();
    await bulkDialog.getByRole('button', { name: '应用到已选 2 项' }).click();

    await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();

    // Reload and verify persistence
    await page.reload();
    const reloadedRowA = page.getByRole('row', { name: /多选标签项甲/ });
    const reloadedRowB = page.getByRole('row', { name: /多选标签项乙/ });
    await expect(reloadedRowA.getByRole('button', { name: `特性标签 ${projectCode}-1` })).toContainText('联调');
    await expect(reloadedRowA.getByRole('combobox', { name: `所属模块 ${projectCode}-1` })).toContainText('网关');
    await expect(reloadedRowB.getByRole('button', { name: `特性标签 ${projectCode}-2` })).toContainText('加速');
    await expect(reloadedRowB.getByRole('button', { name: `特性标签 ${projectCode}-2` })).toContainText('联调');
    await expect(reloadedRowB.getByRole('combobox', { name: `所属模块 ${projectCode}-2` })).toContainText('网关');

    // Verify /changes has zero pollution from inline/bulk custom tag mutations
    const afterEvents = await listChanges(
      actor,
      projectId,
      { kind: 'iteration', iterationId: iterTagId },
      { type: 'all', from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z' },
    );
    expect(afterEvents.items).toHaveLength(2);
    await page.goto(`${web!.url}/projects/${projectId}/changes?scope=${iterTagId}&type=all`);
    await expect(page.locator('.app-card-meta', { hasText: '本页 2 条记录' })).toBeVisible();
  });

  test('4. Table summaries: flat <tfoot> and grouped subtotals + GroupedSummaryBar with Leaf-First dedup', async ({
    page,
  }) => {
    const [fields, statuses] = await Promise.all([listCustomFields(actor, projectId), listStatuses(actor, projectId)]);
    const multiField = fields.find((f) => f.name === '特性标签')!;
    const optRisk = multiField.options.find((o) => o.label === '高风险')!;
    const todoStatus = statuses.find((s) => s.category === 'unstarted')!;
    const doingStatus = statuses.find((s) => s.category === 'started')!;

    const parent = await createItem(actor, projectId, {
      title: '汇总父需求',
      type: 'requirement',
      scope: { kind: 'iteration', iterationId: iterSummaryId },
      statusId: todoStatus.id,
      estimateDays: 10,
      customFields: { [multiField.id]: [optRisk.id] },
    });
    await createItem(actor, projectId, {
      title: '汇总子任务',
      type: 'task',
      parentId: parent.id,
      scope: { kind: 'iteration', iterationId: iterSummaryId },
      statusId: doingStatus.id,
      estimateDays: 3,
      customFields: { [multiField.id]: [optRisk.id] },
    });
    await createItem(actor, projectId, {
      title: '汇总独立项',
      type: 'task',
      scope: { kind: 'iteration', iterationId: iterSummaryId },
      statusId: todoStatus.id,
      estimateDays: 2,
      customFields: { [multiField.id]: [optRisk.id] },
    });

    // Flat view: <tfoot> shows full Leaf-First deduplicated summary (3 items, 5天)
    await page.goto(`${web!.url}/projects/${projectId}?scope=${iterSummaryId}`);
    const tfoot = page.locator('.work-table tfoot');
    await expect(tfoot).toBeVisible();
    await expect(tfoot).toContainText('合计（共 3 项）');
    const flatEstimate = tfoot.getByText('5天', { exact: true });
    await expect(flatEstimate).toBeVisible();
    await expect(flatEstimate).toHaveAttribute('title', '已自动去重 1 个含子任务父项的预估人天');

    // Pin title column and confirm tfoot title cell stays sticky
    await page.getByRole('button', { name: /^更多/ }).click();
    await page.getByLabel('冻结标题列').check();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.locator('.work-table tfoot td.work-table-pinned')).toHaveCSS('position', 'sticky');

    // Switch to grouped by status: parent (rolled up 3d) & standalone (2d) in 未开始, child (3d) in 进行中
    await page.getByRole('button', { name: /^分组/ }).click();
    await page.getByLabel('第 1 级分组').selectOption('status');
    await page.getByRole('button', { name: '应用', exact: true }).click();

    await expect(page.locator('.work-table tfoot')).toHaveCount(0);
    const todoGroupSummary = page.locator('details.work-group > summary').filter({ hasText: '未开始' });
    const doingGroupSummary = page.locator('details.work-group > summary').filter({ hasText: '进行中' });
    await expect(todoGroupSummary).toContainText('未开始（2）');
    await expect(todoGroupSummary).toContainText('· 预估 5天');
    await expect(doingGroupSummary).toContainText('进行中（1）');
    await expect(doingGroupSummary).toContainText('· 预估 3天');

    // Grand-total bar below groups deduplicates parent across groups -> 3 items, 5天 + tooltip
    const grandBar = page.getByRole('region', { name: '表格汇总' });
    await expect(grandBar).toBeVisible();
    await expect(grandBar).toContainText('总计：共 3 项');
    const groupedEstimate = grandBar.getByText(/· 预估 5天/);
    await expect(groupedEstimate).toBeVisible();
    await expect(groupedEstimate).toHaveAttribute('title', '已自动去重 1 个含子任务父项的预估人天');

    groupedSummaryUrl = page.url();
  });

  test('5. Zero horizontal overflow at 1280×800 and 390×844 across flat summary, grouped summary & popovers', async ({
    page,
  }) => {
    const flatSummaryUrl = `${web!.url}/projects/${projectId}?scope=${iterSummaryId}`;
    const tagTableUrl = `${web!.url}/projects/${projectId}?scope=${iterTagId}`;

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);

      for (const targetUrl of [flatSummaryUrl, groupedSummaryUrl]) {
        const res = await page.goto(targetUrl);
        expect(res?.ok()).toBe(true);
        await expectNoPageOverflow(page);
      }

      // Open MultiSelectCell popover and BulkCustomFieldPopover at each viewport
      const res = await page.goto(tagTableUrl);
      expect(res?.ok()).toBe(true);
      await page.getByRole('button', { name: `特性标签 ${projectCode}-1` }).click();
      await expect(page.getByRole('dialog', { name: `特性标签 ${projectCode}-1 编辑` })).toBeVisible();
      await expectNoPageOverflow(page);
      await page.keyboard.press('Escape');

      await page.getByLabel(`选中 ${projectCode}-1`).check();
      await page.getByRole('region', { name: '批量操作' }).getByRole('button', { name: '批量改标签' }).click();
      await expect(page.getByRole('dialog', { name: '批量改标签' })).toBeVisible();
      await expectNoPageOverflow(page);
      await page.keyboard.press('Escape');
    }
  });
});

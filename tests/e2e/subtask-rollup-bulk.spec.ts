import { expect, test } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, getItem } from '../../src/server/work-items/commands';
import { saveCustomField } from '../../src/server/work-items/custom-fields';
import { saveIteration } from '../../src/server/work-items/settings';

test('select parent to create subtask, roll up estimate days, zero-shift floating bar, shift multi-select, bulk edit, and cross-iteration reparent', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Subtask rollup E2E 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'rollup-admin', displayName: '项目管理员', password })),
    };
    const p = await createProject(actor, { code: 'SUB', name: '子任务汇总项目', adminUserId: actor.userId });
    const iterA = await saveIteration(actor, p.id, { name: '迭代 A', startsOn: '2026-11-01', endsOn: '2026-11-14' });
    const iterB = await saveIteration(actor, p.id, { name: '迭代 B', startsOn: '2026-11-15', endsOn: '2026-11-28' });
    const pointsField = await saveCustomField(actor, p.id, {
      name: '故事点',
      fieldType: 'number',
      showInTable: true,
    });
    const parentA = await createItem(actor, p.id, {
      title: '父任务 Alpha',
      scope: { kind: 'iteration', iterationId: iterA.id },
      estimateDays: 10,
    });
    await createItem(actor, p.id, {
      title: '父任务 Beta',
      scope: { kind: 'iteration', iterationId: iterB.id },
    });

    web = await startTestWeb();
    await context.addCookies([
      { name: SESSION_COOKIE, value: (await login('rollup-admin', password)).secret, url: web.url },
    ]);
    await page.goto(`${web.url}/projects/${p.id}?scope=${iterA.id}`);

    // 1. Checking a root item causes zero vertical layout shift on the table and turns primary button into 新建子任务
    const tableEl = page.locator('.work-table').first();
    await expect(tableEl).toBeVisible();
    const topBefore = (await tableEl.boundingBox())!.y;

    await page.getByLabel(`选中 SUB-${parentA.number}`).check();
    await expect(page.getByRole('region', { name: '批量操作' })).toBeVisible();
    const topAfter = (await tableEl.boundingBox())!.y;
    expect(Math.abs(topAfter - topBefore)).toBeLessThanOrEqual(1);

    const createSubtaskBtn = page.getByRole('button', { name: '新建子任务' });
    await expect(createSubtaskBtn).toBeVisible();

    // Create two subtasks under parentA with estimateDays 2.5 and 1.5
    await createSubtaskBtn.click();
    const createDialog = page.getByRole('dialog', { name: '新建子任务' });
    await expect(createDialog.getByText(`SUB-${parentA.number}`)).toBeVisible();
    await createDialog.getByLabel('新建标题').fill('子任务 一');
    await createDialog.getByLabel('预估人天').fill('2.5');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(page.getByRole('link', { name: '子任务 一' })).toBeVisible();

    await page.getByRole('button', { name: '新建子任务' }).click();
    await createDialog.getByLabel('新建标题').fill('子任务 二');
    await createDialog.getByLabel('预估人天').fill('1.5');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(page.getByRole('link', { name: '子任务 二' })).toBeVisible();

    // Parent row shows rolled-up 4 and is read-only (no editable number input)
    const parentRow = page.getByRole('row', { name: /父任务 Alpha/ });
    await expect(parentRow.locator('[data-rolled-up="true"]')).toHaveText(/^4\s*汇总$/);
    await expect(parentRow.getByLabel(`预估人天 SUB-${parentA.number}`)).toHaveCount(0);

    // 2. Shift-click multi-select on the two subtasks and bulk edit estimateDays + custom field
    await page.getByRole('button', { name: '取消选择' }).click();
    const sub1Checkbox = page.getByRole('row', { name: /子任务 一/ }).locator('input[type="checkbox"]');
    const sub2Checkbox = page.getByRole('row', { name: /子任务 二/ }).locator('input[type="checkbox"]');
    const parentCheckbox = parentRow.getByRole('checkbox');
    await parentRow.locator('.work-tree-toggle').click();
    await expect(sub1Checkbox).toHaveCount(0);
    await parentCheckbox.check();
    await expect(sub1Checkbox).toBeChecked();
    await expect(sub2Checkbox).toBeChecked();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 3 项');
    await expect(createSubtaskBtn).toBeVisible();
    await parentCheckbox.uncheck();
    await expect(sub1Checkbox).not.toBeChecked();
    await expect(sub2Checkbox).not.toBeChecked();

    await sub1Checkbox.click();
    await sub2Checkbox.click({ modifiers: ['Shift'] });
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 2 项');

    await page.getByRole('button', { name: '批量编辑…' }).click();
    await page.getByLabel('要修改的列').selectOption('estimateDays');
    await page.getByLabel('批量预估人天').fill('2.25');
    await page.getByRole('button', { name: '应用到 2 项' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();
    await expect(parentRow.locator('[data-rolled-up="true"]')).toHaveText(/^4\.5\s*汇总$/);

    // Bulk edit custom number field
    await page.getByRole('button', { name: '批量编辑…' }).click();
    await page.getByLabel('要修改的列').selectOption(`cf:${pointsField.id}`);
    await page.getByLabel(`批量设置${pointsField.name}`).fill('8');
    await page.getByRole('button', { name: '应用到 2 项' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();

    // 3. Cross-iteration bulk reparent to parentB in iterB (syncing scope by default)
    await page.getByRole('button', { name: '迁移…' }).click();
    await page.getByRole('tab', { name: '迁移到父任务' }).click();
    const parentSearch = page.getByLabel('搜索目标父工作项');
    await parentSearch.fill('Beta');
    await page.getByRole('option', { name: /父任务 Beta/ }).click();
    await page.getByRole('button', { name: '确认迁移' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已迁移 2 项' }).last()).toBeVisible();

    const scope = { kind: 'iteration' as const, iterationId: iterB.id };
    const parentC = await createItem(actor, p.id, { title: '父任务 Gamma', scope });
    await createItem(actor, p.id, { title: '子任务 三', parentId: parentC.id, scope });
    // Navigate to iterB and verify parentB now rolls up 4.5 (subtasks collapsed by default)
    await page.goto(`${web.url}/projects/${p.id}?scope=${iterB.id}`);
    const parentBRow = page.getByRole('row', { name: /父任务 Beta/ });
    await expect(parentBRow.locator('[data-rolled-up="true"]')).toHaveText(/^4\.5\s*汇总$/);

    const expandAll = page.getByRole('button', { name: '展开全部子工作项', exact: true });
    const collapseAll = page.getByRole('button', { name: '收起全部子工作项', exact: true });
    const children = page.locator('.work-table-body .work-table-row[data-depth="1"]');
    await expect(expandAll).toBeVisible();
    await expect(collapseAll).toHaveCount(0);
    await expect(children).toHaveCount(0);

    await expandAll.click();
    await expect(collapseAll).toBeVisible();
    await expect(expandAll).toHaveCount(0);
    await expect(children).toHaveCount(3);
    await expect(page.getByRole('link', { name: '子任务 一' })).toBeVisible();
    await expect(page.getByRole('link', { name: '子任务 二' })).toBeVisible();

    await parentBRow.getByRole('checkbox').check();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 3 项');
    await collapseAll.click();
    await expect(parentBRow.getByRole('checkbox')).toBeChecked();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');
    await expect(children).toHaveCount(0);
    await expect(expandAll).toBeVisible();

    await parentBRow.locator('.work-tree-toggle').click();
    await expect(children).toHaveCount(2);
    await expect(collapseAll).toBeVisible();
    await collapseAll.click();
    await expect(children).toHaveCount(0);
    await expandAll.click();
    await expect(children).toHaveCount(3);
    await expect(children.locator('input:checked')).toHaveCount(0);

    // ParentA in iterA has no active children now and restores its original manual estimate (10)
    const parentAAfter = await getItem(actor, p.id, parentA.id);
    expect(parentAAfter.estimateDays).toBe(10);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

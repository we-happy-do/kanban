import { expect, test } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';

test('three groups, reorder, pin, inline title edit, conflict, archive/restore and contextual bulk move', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table browser password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'BOARD', name: '产品', adminUserId: actor.userId });
    const sprint = await saveIteration(actor, p.id, { name: '迭代一', startsOn: '2026-11-01', endsOn: '2026-11-08' });
    const first = await createItem(actor, p.id, { title: '排入迭代', scope: { kind: 'backlog' }, priority: 'high' });
    const second = await createItem(actor, p.id, { title: '留在待办池', scope: { kind: 'backlog' } });
    const done = (await listStatuses(actor, p.id)).find((s) => s.category === 'completed')!;
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}`);

    // Shared workspace header shows project name and code
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toContainText('产品');
    await expect(heading).toContainText('BOARD');

    // Default state: no persistent title input and no bulk action bar
    await expect(page.getByLabel('标题输入 BOARD-1')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '迁移选中项' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    const firstRow = page.getByRole('row', { name: /排入迭代/ });
    const assigneeTrigger = firstRow.getByRole('combobox', { name: '负责人', exact: true });
    await expect(assigneeTrigger).toContainText('未分配');
    await assigneeTrigger.press('Enter');
    const searchInput = page.getByRole('combobox', { name: '搜索项目成员' });
    await expect(searchInput).toBeVisible();
    await expect(page.getByRole('option', { name: '未分配', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(searchInput).toBeHidden();
    expect((await getItem(actor, p.id, first.id)).assigneeId).toBeNull();
    await pickOption(firstRow, '负责人', '工作区管理员', true);
    await expect(firstRow.getByRole('combobox', { name: '负责人', exact: true })).toContainText('工作区管理员');

    // Status control carries data-status-category and displays full status text
    const firstStatus = page
      .getByRole('row', { name: /排入迭代/ })
      .getByRole('combobox', { name: '状态', exact: true });
    await expect(firstStatus).toHaveAttribute('data-status-category', 'unstarted');
    await expect(firstStatus).toContainText('未开始');

    // Configure 3-level grouping via 分组 popover and reorder level 3 up
    await page.getByRole('button', { name: /^分组/ }).click();
    await expect(page.getByLabel('第 1 级分组')).toBeVisible();
    await page.getByLabel('第 1 级分组').selectOption('status');
    await page.getByLabel('第 2 级分组').selectOption('assignee');
    await page.getByLabel('第 3 级分组').selectOption('priority');
    await page.getByRole('button', { name: '向上移动分组 3' }).click();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.locator('[data-group-level="3"]').first()).toBeVisible();

    await page.getByRole('button', { name: /^分组/ }).click();
    await expect(page.getByLabel('第 2 级分组')).toHaveValue('priority');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByLabel('第 2 级分组')).toBeHidden();

    // Pin title column via 更多 popover -> 列设置
    await page.getByRole('button', { name: /^更多/ }).click();
    await page.getByLabel('冻结标题列').check();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    const pinnedHeader = page.getByRole('columnheader', { name: '标题' }).first();
    await expect(pinnedHeader).toHaveCSS('position', 'sticky');
    await expect(pinnedHeader).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const pinnedCell = page.locator('.work-table tbody td.work-table-pinned').first();
    await expect(pinnedCell).toHaveCSS('position', 'sticky');
    await expect(pinnedCell).toHaveCSS('background-color', 'rgb(255, 255, 255)');

    // Inline status change updates group and data-status-category
    await pickOption(page.getByRole('row', { name: /排入迭代/ }), '状态', done.name, true);
    await expect(page.getByRole('status').filter({ hasText: '已更新' }).last()).toBeVisible();
    await page.getByRole('button', { name: '关闭提示' }).first().click();
    await expect(page.locator('[data-group-level="1"] > summary').filter({ hasText: '已完成' })).toBeVisible();
    const updatedStatus = page
      .getByRole('row', { name: /排入迭代/ })
      .getByRole('combobox', { name: '状态', exact: true });
    await expect(updatedStatus).toHaveAttribute('data-status-category', 'completed');
    await expect(updatedStatus).toContainText('已完成');

    // Inline title edit: Esc cancels without firing a request
    let postsDuringCancel = 0;
    const onRequest = (req: { method(): string }) => {
      if (req.method() === 'POST') postsDuringCancel += 1;
    };
    page.on('request', onRequest);
    await page.getByRole('button', { name: '编辑标题 BOARD-1' }).click();
    const titleInput = page.getByLabel('标题输入 BOARD-1');
    await expect(titleInput).toBeVisible();
    await titleInput.fill('临时取消标题');
    await titleInput.press('Escape');
    page.off('request', onRequest);
    await expect(page.getByLabel('标题输入 BOARD-1')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '排入迭代' })).toBeVisible();
    expect(postsDuringCancel).toBe(0);

    // Inline title edit: Enter submits and shows role="status"
    await page.getByRole('button', { name: '编辑标题 BOARD-1' }).click();
    const editInput = page.getByLabel('标题输入 BOARD-1');
    await editInput.fill('排入迭代已改名');
    await editInput.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: '已更新' }).last()).toBeVisible();
    await expect(page.getByLabel('标题输入 BOARD-1')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '排入迭代已改名' })).toBeVisible();

    // Archive, enter archived view via 更多, verify banner and status category, restore and return
    await page
      .getByRole('row', { name: /留在待办池/ })
      .getByRole('button', { name: '归档' })
      .click();
    await expect(page.getByRole('link', { name: '留在待办池' })).toHaveCount(0);
    await page.getByRole('button', { name: /^更多/ }).click();
    await page.getByRole('link', { name: '已归档' }).click();
    await expect(page.getByRole('link', { name: '返回当前工作项' })).toBeVisible();
    const archivedRow = page.getByRole('row', { name: /留在待办池/ });
    const archivedStatus = archivedRow.locator('[data-status-category]');
    await expect(archivedStatus).toHaveAttribute('data-status-category', 'unstarted');
    await expect(archivedStatus).toContainText('未开始');
    await archivedRow.getByRole('button', { name: '恢复' }).click();
    await expect(page.getByRole('link', { name: '留在待办池' })).toHaveCount(0);
    await page.getByRole('link', { name: '返回当前工作项' }).click();
    await expect(page.getByRole('link', { name: '留在待办池' })).toBeVisible();

    // Contextual bulk bar: hidden when unchecked, appears on check, supports 取消选择 and bulk move
    await expect(page.getByRole('button', { name: '迁移选中项' })).toHaveCount(0);
    await page.getByLabel('选中 BOARD-1').check();
    const bulkBar = page.getByRole('region', { name: '批量操作' });
    await expect(bulkBar).toBeVisible();
    await expect(bulkBar).toContainText('已选 1 项');
    await bulkBar.getByRole('button', { name: '取消选择' }).click();
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await expect(page.getByLabel('选中 BOARD-1')).not.toBeChecked();

    await page.getByLabel('选中 BOARD-1').check();
    await pickOption(page, '迁移到', sprint.name, true);
    await page.getByRole('button', { name: '迁移选中项' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已迁移 1 项' }).last()).toBeVisible();
    expect((await getItem(actor, p.id, first.id)).scope).toEqual({ kind: 'iteration', iterationId: sprint.id });
    await expect(page.getByLabel('选中 BOARD-1')).toHaveCount(0);

    // Concurrency conflict: backend increments version before inline title submit
    const latestSecond = await getItem(actor, p.id, second.id);
    await editItem(actor, p.id, second.id, latestSecond.version, { title: '他人并发更新' });
    await page.getByRole('button', { name: '编辑标题 BOARD-2' }).click();
    const conflictInput = page.getByLabel('标题输入 BOARD-2');
    await conflictInput.fill('旧版本覆盖尝试');
    await page.getByRole('button', { name: '保存' }).click();
    await expect(page.locator('main').getByRole('alert')).toBeVisible();
    expect((await getItem(actor, p.id, second.id)).title).toBe('他人并发更新');
    await expect(conflictInput).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(page.getByLabel('标题输入 BOARD-2')).toHaveCount(0);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

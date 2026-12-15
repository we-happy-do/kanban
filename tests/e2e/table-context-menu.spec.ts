import { expect, test, type Locator, type Page } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { setProjectArchived } from '../../src/server/projects/lifecycle';
import { archiveItem, createItem, getItem } from '../../src/server/work-items/commands';
import { listItemChildren } from '../../src/server/work-items/hierarchy';
import { saveIteration, saveStatus, setStatusEnabled } from '../../src/server/work-items/settings';

async function openRowContextMenu(row: Locator, options?: { delay?: number }) {
  await row.locator('.work-title-link').click({ button: 'right', delay: options?.delay });
}

async function clickSubmenuRadio(page: Page, submenuName: string, optionName: string) {
  const trigger = page.getByRole('menuitem', { name: submenuName, exact: true });
  await trigger.hover();
  const option = page.getByRole('menuitemradio', { name: optionName, exact: true });
  await expect(option).toBeVisible();
  await option.click();
}

async function clickSubmenuItem(page: Page, submenuName: string, itemName: string) {
  const trigger = page.getByRole('menuitem', { name: submenuName, exact: true });
  await trigger.hover();
  const item = page.getByRole('menuitem', { name: itemName, exact: true });
  await expect(item).toBeVisible();
  await item.click();
}

test('context menu performs high-frequency single-row actions on 1920x1080 without horizontal scroll', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Context menu single 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const member = await createAccount(actor, {
      login: 'dev-member',
      displayName: '开发同学',
      email: 'dev@example.test',
    });
    const p = await createProject(actor, { code: 'CTX', name: '右键单行操作', adminUserId: actor.userId });
    await setProjectMembership(actor, p.id, member.userId, 'member');
    const iter = await saveIteration(actor, p.id, { name: '迭代 Alpha', startsOn: '2026-12-01', endsOn: '2026-12-14' });
    const taskOnlyStatus = await saveStatus(actor, p.id, {
      name: '任务专属',
      category: 'started',
      color: 'indigo',
      applicableTypes: ['task'],
    });
    const item = await createItem(actor, p.id, { title: '笔记本免滚操作', scope: { kind: 'backlog' } });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}`);

    const scroller = page.locator('.work-table-scroll').first();
    const row = page.getByRole('row', { name: /笔记本免滚操作/ });
    await expect(row).toBeVisible();

    // Change status via right-click menu
    await openRowContextMenu(row);
    const menu = page.getByRole('menu', { name: `CTX-${item.number} 行操作` });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(`CTX-${item.number}`);
    await expect(row).toHaveAttribute('data-context-active', 'true');
    await clickSubmenuRadio(page, '修改状态', taskOnlyStatus.name);
    await expect.poll(async () => (await getItem(actor, p.id, item.id)).statusId).toBe(taskOnlyStatus.id);

    // Change assignee via right-click menu
    await openRowContextMenu(row);
    await clickSubmenuRadio(page, '修改负责人', '开发同学');
    await expect.poll(async () => (await getItem(actor, p.id, item.id)).assigneeId).toBe(member.userId);

    // Change priority via right-click menu
    await openRowContextMenu(row);
    await clickSubmenuRadio(page, '修改优先级', '紧急');
    await expect.poll(async () => (await getItem(actor, p.id, item.id)).priority).toBe('urgent');

    // Change type to defect -> triggers remap dialog because 任务专属 does not support defect
    await openRowContextMenu(row);
    await clickSubmenuRadio(page, '修改类型', '缺陷');
    const remapDialog = page.getByRole('dialog', { name: '切换工作项类型' });
    await expect(remapDialog).toBeVisible();
    await remapDialog.getByRole('button', { name: '确认切换' }).click();
    await expect(remapDialog).toBeHidden();
    await expect.poll(async () => (await getItem(actor, p.id, item.id)).type).toBe('defect');

    // Scroll position remained at 0 throughout all right-click operations
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);

    // Move to iteration via right-click menu
    await openRowContextMenu(row);
    await clickSubmenuItem(page, '迁移到', '迭代 Alpha');
    await expect(page.getByRole('status').filter({ hasText: '已迁移 1 项' }).last()).toBeVisible();
    await expect(row).toHaveCount(0);
    expect((await getItem(actor, p.id, item.id)).scope).toEqual({ kind: 'iteration', iterationId: iter.id });

    // Archive from the destination iteration via right-click menu
    await page.goto(`${web.url}/projects/${p.id}?scope=${iter.id}`);
    const movedRow = page.getByRole('row', { name: /笔记本免滚操作/ });
    await openRowContextMenu(movedRow);
    await page.getByRole('menuitem', { name: '归档', exact: true }).click();
    await expect(movedRow).toHaveCount(0);
    expect((await getItem(actor, p.id, item.id)).archivedAt).not.toBeNull();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('context menu supports inline title edit, native input bypass, subtask creation, collapse/expand, copy URL, and scroll dismissal', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Context menu subtask 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'SUBM', name: '子任务与复制', adminUserId: actor.userId });
    const parent = await createItem(actor, p.id, { title: '主任务节点', scope: { kind: 'backlog' } });

    web = await startTestWeb();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: web.url });
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}`);

    const parentRow = page.getByRole('row', { name: /主任务节点/ });
    const scroller = page.locator('.work-table-scroll').first();

    // Edit title via context menu and verify right-clicking inside the input leaves native menu unintercepted
    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '编辑标题', exact: true }).click();
    const titleInput = page.getByLabel(`标题输入 SUBM-${parent.number}`);
    await expect(titleInput).toBeVisible();
    await titleInput.fill('保留标题草稿');
    await titleInput.click({ button: 'right' });
    await expect(titleInput).toHaveValue('保留标题草稿');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await titleInput.press('Escape');
    await expect(titleInput).toHaveCount(0);

    // Create subtask via context menu
    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '新建子工作项', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: '新建子任务' });
    await expect(createDialog).toBeVisible();
    await expect(createDialog).toContainText(`SUBM-${parent.number}`);
    await createDialog.getByLabel(/新建标题/).fill('菜单新建子项');
    await createDialog.getByRole('button', { name: '创建' }).click();
    await expect(createDialog).toBeHidden();

    const childRow = page.getByRole('row', { name: /菜单新建子项/ });
    await expect(childRow).toBeVisible();
    await expect(childRow).toHaveAttribute('data-depth', '1');
    expect((await listItemChildren(actor, p.id, parent.id)).map((c) => c.title)).toEqual(['菜单新建子项']);

    // Collapse & expand children via context menu
    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '折叠子工作项', exact: true }).click();
    await expect(childRow).toHaveCount(0);

    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '展开子工作项', exact: true }).click();
    await expect(childRow).toBeVisible();

    // Copy item code and canonical item detail link via context menu
    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '复制编号', exact: true }).click();
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: `已复制编号 SUBM-${parent.number}` })
        .last(),
    ).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`SUBM-${parent.number}`);

    await openRowContextMenu(parentRow);
    await page.getByRole('menuitem', { name: '复制链接', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '已复制工作项链接' }).last()).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${web.url}/projects/${p.id}/items/${parent.id}`,
    );

    // Scrolling inside submenu keeps menu open; scrolling table container closes menu
    await openRowContextMenu(parentRow);
    const menu = page.getByRole('menu', { name: `SUBM-${parent.number} 行操作` });
    await expect(menu).toBeVisible();
    await page.getByRole('menuitem', { name: '修改负责人', exact: true }).hover();
    const subContent = page.locator('[data-slot="dropdown-menu-sub-content"]');
    await expect(subContent).toBeVisible();
    await subContent.evaluate((el) => el.dispatchEvent(new Event('scroll')));
    await expect(menu).toBeVisible();
    await scroller.evaluate((el) => {
      if (el.scrollWidth > el.clientWidth) {
        el.scrollBy({ left: 100 });
      } else {
        el.dispatchEvent(new Event('scroll'));
      }
    });
    await expect(menu).toBeHidden();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('single vs multi selection routing: single reparent/unlink keeps selection, bulk type remap preset works', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Context menu routing 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'RTE', name: '单多选路由', adminUserId: actor.userId });
    const taskOnlyStatus = await saveStatus(actor, p.id, {
      name: '仅任务可用',
      category: 'started',
      color: 'blue',
      applicableTypes: ['task'],
    });
    const itemA = await createItem(actor, p.id, { title: '工作项甲', scope: { kind: 'backlog' } });
    const itemB = await createItem(actor, p.id, { title: '工作项乙', scope: { kind: 'backlog' } });
    const itemC = await createItem(actor, p.id, { title: '工作项丙', scope: { kind: 'backlog' } });
    const parentP = await createItem(actor, p.id, { title: '目标父项', scope: { kind: 'backlog' } });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}`);

    const rowA = page.getByRole('row', { name: /工作项甲/ });
    const rowB = page.getByRole('row', { name: /工作项乙/ });
    const rowC = page.getByRole('row', { name: /工作项丙/ });

    // Single checked item -> right-clicking it stays in single mode
    await page.getByLabel(`选中 RTE-${itemA.number}`).check();
    await openRowContextMenu(rowA);
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(`RTE-${itemA.number}`);
    await expect(menu.getByRole('menuitem', { name: '批量改优先级' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.getByLabel(`选中 RTE-${itemA.number}`)).toBeChecked();

    // Check second item (now 2 selected: A and B) -> right-clicking A shows bulk menu, Esc preserves selection
    await page.getByLabel(`选中 RTE-${itemB.number}`).check();
    await openRowContextMenu(rowA);
    await expect(menu).toContainText('已选 2 项');
    await expect(menu.getByRole('menuitem', { name: '批量改优先级' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.getByLabel(`选中 RTE-${itemA.number}`)).toBeChecked();
    await expect(page.getByLabel(`选中 RTE-${itemB.number}`)).toBeChecked();

    // Single-row reparent & unlink on unselected C preserves A+B selection
    await openRowContextMenu(rowC);
    await expect(menu).toContainText(`RTE-${itemC.number}`);
    await clickSubmenuItem(page, '迁移到', '设置父任务…');
    const moveDialog = page.getByRole('dialog', { name: `迁移 RTE-${itemC.number}` });
    await expect(moveDialog).toBeVisible();
    await moveDialog.getByLabel('搜索目标父工作项').fill('目标父项');
    await page.getByRole('option', { name: new RegExp(`RTE-${parentP.number}`) }).click();
    await moveDialog.getByRole('button', { name: '确认迁移' }).click();
    await expect(moveDialog).toBeHidden();
    await expect.poll(async () => (await getItem(actor, p.id, itemC.id)).parentId).toBe(parentP.id);
    await expect(page.getByLabel(`选中 RTE-${itemA.number}`)).toBeChecked();
    await expect(page.getByLabel(`选中 RTE-${itemB.number}`)).toBeChecked();

    await openRowContextMenu(rowC);
    await clickSubmenuItem(page, '迁移到', '解除父任务关联');
    await expect.poll(async () => (await getItem(actor, p.id, itemC.id)).parentId).toBeNull();
    await expect(page.getByLabel(`选中 RTE-${itemA.number}`)).toBeChecked();
    await expect(page.getByLabel(`选中 RTE-${itemB.number}`)).toBeChecked();

    // Right-clicking unselected C to archive also preserves A+B selection
    await openRowContextMenu(rowC);
    await page.getByRole('menuitem', { name: '归档', exact: true }).click();
    await expect(rowC).toHaveCount(0);
    expect((await getItem(actor, p.id, itemC.id)).archivedAt).not.toBeNull();
    await expect(page.getByLabel(`选中 RTE-${itemA.number}`)).toBeChecked();
    await expect(page.getByLabel(`选中 RTE-${itemB.number}`)).toBeChecked();

    // Clicking title action button ⋯ on A while A and B are checked still opens single menu for A
    const moreBtnA = rowA.getByRole('button', { name: `行操作 RTE-${itemA.number}` });
    await moreBtnA.click({ delay: 60 });
    await expect(menu).toContainText(`RTE-${itemA.number}`);
    await expect(menu.getByRole('menuitem', { name: '批量改优先级' })).toHaveCount(0);
    await clickSubmenuRadio(page, '修改状态', taskOnlyStatus.name);
    await expect.poll(async () => (await getItem(actor, p.id, itemA.id)).statusId).toBe(taskOnlyStatus.id);

    // Bulk type change with incompatible status opens BulkEditDialog preset to field='type' and target type='defect'
    await openRowContextMenu(rowB);
    await expect(menu).toContainText('已选 2 项');
    await clickSubmenuRadio(page, '批量改类型', '缺陷');
    const bulkEditDialog = page.getByRole('dialog', { name: '批量编辑（已选 2 项）' });
    await expect(bulkEditDialog).toBeVisible();
    await expect(bulkEditDialog.getByLabel('要修改的列')).toHaveValue('type');
    await expect(bulkEditDialog.getByRole('combobox', { name: '目标类型' })).toContainText('缺陷');
    await pickOption(bulkEditDialog, '不兼容项的目标状态', '未开始', true);
    await bulkEditDialog.getByRole('button', { name: '应用到 2 项' }).click();
    await expect(bulkEditDialog).toBeHidden();
    await expect.poll(async () => (await getItem(actor, p.id, itemA.id)).type).toBe('defect');
    await expect.poll(async () => (await getItem(actor, p.id, itemB.id)).type).toBe('defect');

    // Right-clicking selected B runs bulk priority update and bulk archive on A + B
    await openRowContextMenu(rowB);
    await clickSubmenuRadio(page, '批量改优先级', '高');
    await expect.poll(async () => (await getItem(actor, p.id, itemA.id)).priority).toBe('high');
    await expect.poll(async () => (await getItem(actor, p.id, itemB.id)).priority).toBe('high');

    await openRowContextMenu(rowB);
    await page.getByRole('menuitem', { name: '批量归档', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '已批量归档 2 项' }).last()).toBeVisible();
    expect((await getItem(actor, p.id, itemA.id)).archivedAt).not.toBeNull();
    expect((await getItem(actor, p.id, itemB.id)).archivedAt).not.toBeNull();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('menu handles human click delays across rows/triggers, disabled-status archived items, and read-only archived projects', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Context menu switch 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'SWI', name: '切换与归档边界', adminUserId: actor.userId });
    const customStatus = await saveStatus(actor, p.id, {
      name: '即将停用',
      category: 'started',
      color: 'amber',
      applicableTypes: ['task'],
    });
    const item1 = await createItem(actor, p.id, { title: '切换甲', scope: { kind: 'backlog' } });
    const item2 = await createItem(actor, p.id, { title: '切换乙', scope: { kind: 'backlog' } });
    const item3 = await createItem(actor, p.id, { title: '正常归档项', scope: { kind: 'backlog' } });
    const item4 = await createItem(actor, p.id, {
      title: '停用状态归档项',
      scope: { kind: 'backlog' },
      statusId: customStatus.id,
    });
    await archiveItem(actor, p.id, item3.id, item3.version);
    await archiveItem(actor, p.id, item4.id, item4.version);
    await setStatusEnabled(actor, p.id, customStatus.id, false);

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}`);

    const row1 = page.getByRole('row', { name: /切换甲/ });
    const row2 = page.getByRole('row', { name: /切换乙/ });
    const menu = page.getByRole('menu');

    // Right-click row1 status cell (to the right of title) then directly right-click focusable row2 title link with 60ms hold
    await row1.getByRole('combobox', { name: '状态' }).click({ button: 'right', delay: 60 });
    await expect(menu).toContainText(`SWI-${item1.number}`);
    await openRowContextMenu(row2, { delay: 60 });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(`SWI-${item2.number}`);

    // Right-clicking row1 back, then left-clicking row1 ⋯ button switches cleanly without flicker
    await openRowContextMenu(row1, { delay: 60 });
    await expect(menu).toContainText(`SWI-${item1.number}`);
    const btn1 = row1.getByRole('button', { name: `行操作 SWI-${item1.number}` });
    const btn2 = row2.getByRole('button', { name: `行操作 SWI-${item2.number}` });
    await btn1.click({ delay: 60 });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(`SWI-${item1.number}`);

    // Same-button toggle with realistic 60ms click closes without reopening
    await btn1.click({ delay: 60 });
    await expect(menu).toBeHidden();

    // Direct switch btn2 -> btn1 with realistic 60ms hold (btn1 stays unoccluded above btn2's downward menu)
    await btn2.click({ delay: 60 });
    await expect(menu).toContainText(`SWI-${item2.number}`);
    await btn1.click({ delay: 60 });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(`SWI-${item1.number}`);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(btn1).toBeFocused();

    // Archived view: applicable item shows 恢复, disabled-status item shows 选择恢复状态
    await page.goto(`${web.url}/projects/${p.id}?archived=1`);
    const archivedDisabledRow = page.getByRole('row', { name: /停用状态归档项/ });
    await openRowContextMenu(archivedDisabledRow);
    await expect(menu).toContainText(`SWI-${item4.number}`);
    await expect(menu.getByRole('menuitem', { name: '选择恢复状态' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '恢复', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    const archivedRow = page.getByRole('row', { name: /正常归档项/ });
    await openRowContextMenu(archivedRow);
    await expect(menu).toContainText(`SWI-${item3.number}`);
    await expect(menu.getByRole('menuitem', { name: '打开详情' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '复制编号' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '复制链接' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '编辑标题' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '修改状态' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '归档' })).toHaveCount(0);

    await menu.getByRole('menuitem', { name: '恢复', exact: true }).click();
    await expect(archivedRow).toHaveCount(0);
    expect((await getItem(actor, p.id, item3.id)).archivedAt).toBeNull();

    // Archived project (readOnly) exposes only safe read actions via context menu and ⋯ button
    await setProjectArchived(actor, p.id, true);
    await page.goto(`${web.url}/projects/${p.id}`);
    const roRow = page.getByRole('row', { name: /切换甲/ });
    await openRowContextMenu(roRow);
    await expect(menu).toContainText(`SWI-${item1.number}`);
    await expect(menu.getByRole('menuitem', { name: '打开详情' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '在新标签页打开' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '复制编号' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '复制链接' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: '编辑标题' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '修改状态' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '归档' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: '恢复' })).toHaveCount(0);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

import { expect, test, type Page } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { saveCustomField } from '../../src/server/work-items/custom-fields';
import { listItemChildren } from '../../src/server/work-items/hierarchy';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';

async function expectTableStableY(page: Page, action: () => Promise<void>, tolerancePx = 1): Promise<void> {
  const table = page.locator('.work-table-scroll table').first();
  const firstRow = table.locator('tbody tr').first();
  const beforeTable = await table.boundingBox();
  const beforeRow = await firstRow.boundingBox();
  expect(beforeTable).not.toBeNull();
  expect(beforeRow).not.toBeNull();

  await action();

  const afterTable = await table.boundingBox();
  const afterRow = await firstRow.boundingBox();
  expect(afterTable).not.toBeNull();
  expect(afterRow).not.toBeNull();
  expect(Math.abs(afterTable!.y - beforeTable!.y)).toBeLessThanOrEqual(tolerancePx);
  expect(Math.abs(afterRow!.y - beforeRow!.y)).toBeLessThanOrEqual(tolerancePx);
}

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
    await expect(page.getByRole('button', { name: '迁移…' })).toHaveCount(0);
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

    // Inline status change updates group and data-status-category silently (no edit toast)
    await pickOption(page.getByRole('row', { name: /排入迭代/ }), '状态', done.name, true);
    await expect(page.locator('[data-group-level="1"] > summary').filter({ hasText: '已完成' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '已更新' })).toHaveCount(0);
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

    // Inline title edit: Enter submits silently and updates row title
    await page.getByRole('button', { name: '编辑标题 BOARD-1' }).click();
    const editInput = page.getByLabel('标题输入 BOARD-1');
    await editInput.fill('排入迭代已改名');
    await editInput.press('Enter');
    await expect(page.getByLabel('标题输入 BOARD-1')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '排入迭代已改名' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '已更新' })).toHaveCount(0);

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
    await expect(page.getByRole('button', { name: '迁移…' })).toHaveCount(0);
    await page.getByLabel('选中 BOARD-1').check();
    const bulkBar = page.getByRole('region', { name: '批量操作' });
    await expect(bulkBar).toBeVisible();
    await expect(bulkBar).toContainText('已选 1 项');
    await bulkBar.getByRole('button', { name: '取消选择' }).click();
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await expect(page.getByLabel('选中 BOARD-1')).not.toBeChecked();

    await page.getByLabel('选中 BOARD-1').check();
    await page.getByRole('button', { name: '迁移…' }).click();
    await page.getByLabel('迁移目标范围').selectOption(sprint.id);
    await page.getByRole('button', { name: '确认迁移' }).click();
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

test('table dropdowns switch directly across triggers and show pointer cursor', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table dropdown switch 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'DROP', name: '下拉交互项目', adminUserId: actor.userId });
    await createItem(actor, p.id, { title: '下拉切换验证', scope: { kind: 'backlog' }, priority: 'normal' });
    const done = (await listStatuses(actor, p.id)).find((s) => s.category === 'completed')!;
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}`);

    const row = page.getByRole('row', { name: /下拉切换验证/ });
    const statusTrigger = row.getByRole('combobox', { name: '状态', exact: true });
    const assigneeTrigger = row.getByRole('combobox', { name: '负责人', exact: true });
    const typeTrigger = row.getByRole('combobox', { name: '类型', exact: true });
    const priorityTrigger = row.getByRole('combobox', { name: '优先级', exact: true });

    await expect(statusTrigger).toHaveCSS('cursor', 'pointer');
    await expect(assigneeTrigger).toHaveCSS('cursor', 'pointer');
    await expect(typeTrigger).toHaveCSS('cursor', 'pointer');
    await expect(priorityTrigger).toHaveCSS('cursor', 'pointer');

    // Open status dropdown, then click assignee dropdown directly -> closes status and opens assignee
    await statusTrigger.click();
    const doneOption = page.getByRole('option', { name: done.name, exact: true });
    await expect(doneOption).toBeVisible();

    const assigneeBox = await assigneeTrigger.boundingBox();
    expect(assigneeBox).not.toBeNull();
    await page.mouse.click(assigneeBox!.x + assigneeBox!.width / 2, assigneeBox!.y + assigneeBox!.height / 2);

    const searchInput = page.getByRole('combobox', { name: '搜索项目成员' });
    await expect(doneOption).toBeHidden();
    await expect(searchInput).toBeVisible();
    await expect(page.getByRole('option', { name: '工作区管理员', exact: true })).toBeVisible();

    // Open status dropdown directly while assignee dropdown is open
    const statusBox = await statusTrigger.boundingBox();
    expect(statusBox).not.toBeNull();
    await page.mouse.click(statusBox!.x + statusBox!.width / 2, statusBox!.y + statusBox!.height / 2);
    await expect(searchInput).toBeHidden();
    await expect(doneOption).toBeVisible();

    // Open priority dropdown directly while status dropdown is open
    const priorityBox = await priorityTrigger.boundingBox();
    expect(priorityBox).not.toBeNull();
    await page.mouse.click(priorityBox!.x + priorityBox!.width / 2, priorityBox!.y + priorityBox!.height / 2);
    await expect(doneOption).toBeHidden();
    await expect(page.getByRole('option', { name: '紧急', exact: true })).toBeVisible();

    // Native selects inside toolbar popovers also expose pointer cursor via global baseline
    await page.getByRole('button', { name: /^分组/ }).click();
    await expect(page.getByLabel('第 1 级分组')).toHaveCSS('cursor', 'pointer');
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table cells: only title opens detail, number and checkbox cells toggle selection', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table cell click 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'CELL', name: '单元格交互', adminUserId: actor.userId });
    await createItem(actor, p.id, { title: '单元格点击验证', scope: { kind: 'backlog' } });
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}`);
    const listUrl = page.url();

    const row = page.getByRole('row', { name: /单元格点击验证/ });
    const checkbox = row.getByRole('checkbox', { name: '选中 CELL-1' });

    // Number cell toggles selection without navigating
    await row.locator('.work-cell-number').click();
    await expect(checkbox).toBeChecked();
    expect(page.url()).toBe(listUrl);
    await row.locator('.work-cell-number').click();
    await expect(checkbox).not.toBeChecked();

    // Blank area of the checkbox cell also toggles selection without navigating
    await row.locator('td.work-col-check').click({ position: { x: 2, y: 2 } });
    await expect(checkbox).toBeChecked();
    await row.locator('td.work-col-check').click({ position: { x: 2, y: 2 } });
    await expect(checkbox).not.toBeChecked();

    // Non-title cells do not navigate
    await row.locator('td.work-col-action').click({ position: { x: 2, y: 2 } });
    expect(page.url()).toBe(listUrl);

    // Title cell opens detail
    await row
      .locator('td')
      .filter({ has: page.locator('.work-title-view') })
      .click({ position: { x: 2, y: 2 } });
    await expect.poll(() => page.url()).not.toBe(listUrl);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('single top-level selection: quick create adds a subtask and bulk bar stays on one line', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Quick create subtask 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'QSUB', name: '快速子任务', adminUserId: actor.userId });
    const parent = await createItem(actor, p.id, { title: '父任务', scope: { kind: 'backlog' } });
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web.url}/projects/${p.id}`);

    await page.getByLabel('选中 QSUB-1').check();
    const bar = page.getByRole('region', { name: '批量操作' });
    await expect(bar).toBeVisible();
    const barBox = await bar.boundingBox();
    const clearBox = await bar.getByRole('button', { name: '取消选择' }).boundingBox();
    const countBox = await bar.getByText('已选 1 项').boundingBox();
    expect(Math.abs(clearBox!.y + clearBox!.height / 2 - (countBox!.y + countBox!.height / 2))).toBeLessThan(4);
    expect(barBox!.height).toBeLessThan(56);

    const quick = page.getByLabel('在 QSUB-1 下快速新建子任务');
    await quick.fill('快速子任务');
    await quick.press('Enter');
    await expect(page.getByRole('link', { name: '快速子任务', exact: true })).toBeVisible();
    const childRow = page.getByRole('row', { name: /快速子任务/ });
    await expect(childRow).toHaveAttribute('data-depth', '1');
    expect((await listItemChildren(actor, p.id, parent.id)).map((c) => c.title)).toEqual(['快速子任务']);
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('desktop table scrolls inside its card instead of the page', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table inner scroll 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'SCRL', name: '表格内滚动', adminUserId: actor.userId });
    for (let i = 1; i <= 30; i += 1) {
      await createItem(actor, p.id, { title: `滚动验证 ${i}`, scope: { kind: 'backlog' } });
    }
    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web.url}/projects/${p.id}`);
    await expect(page.getByRole('link', { name: '滚动验证 30', exact: true })).toBeAttached();

    const scroller = page.locator('.work-table-scroll').first();
    const metrics = await scroller.evaluate((el) => ({
      pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
      inner: el.scrollHeight - el.clientHeight,
    }));
    expect(metrics.pageOverflow).toBeLessThanOrEqual(1);
    expect(metrics.inner).toBeGreaterThan(0);

    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(page.getByRole('columnheader', { name: '标题' }).first()).toBeInViewport();
    await expect(page.getByLabel('快速新建工作项')).toBeInViewport();
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table layout stays vertically stable across toolbar and selection interactions at 1080p and 800p', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table stable y 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'STBL', name: '表格稳定性', adminUserId: actor.userId });
    await saveCustomField(actor, p.id, {
      name: '所属模块',
      fieldType: 'single_select',
      options: [{ label: '核心' }, { label: '网关' }],
    });
    const firstTitle = '稳定校验任务一：确认标题换行时下方任务的位置保持不变';
    await createItem(actor, p.id, { title: firstTitle, scope: { kind: 'backlog' } });
    await createItem(actor, p.id, { title: '稳定校验任务二', scope: { kind: 'backlog' } });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);

    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 1600, height: 900 },
      { width: 1536, height: 864 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(`${web.url}/projects/${p.id}`);
      await page.evaluate(() => window.localStorage.removeItem('kanban:table-density'));
      await page.reload();
      await expect(page.getByRole('link', { name: firstTitle, exact: true })).toBeVisible();

      const densityRoot = page.locator('[data-density]').first();
      await expect(densityRoot).toHaveAttribute('data-density', 'compact');
      const compactRowBox = await page.locator('.work-table tbody tr').first().boundingBox();
      expect(compactRowBox).not.toBeNull();
      expect(compactRowBox!.height).toBeGreaterThanOrEqual(38);
      expect(compactRowBox!.height).toBeLessThanOrEqual(45);

      const toolbar = page.locator('.ws-toolbar');
      const bulkBar = page.getByRole('region', { name: '批量操作' });
      const check1 = page.getByLabel('选中 STBL-1');
      const check2 = page.getByLabel('选中 STBL-2');
      const selectAll = page.getByLabel('全选当前列表工作项');

      const idleToolbarBox = await toolbar.boundingBox();
      expect(idleToolbarBox).not.toBeNull();
      expect(idleToolbarBox!.height).toBeLessThan(68);

      // 1. Check first row -> toolbar swaps in-place with bulk bar + 新建子任务, 0 vertical shift
      await expectTableStableY(page, async () => {
        await check1.check();
        await expect(bulkBar).toBeVisible();
        await expect(page.getByRole('button', { name: '新建子任务' })).toBeVisible();
        await expect(bulkBar.getByRole('button', { name: '批量改标签' })).toBeVisible();
      });
      const bulkToolbarBox = await toolbar.boundingBox();
      const bulkBarBox = await bulkBar.boundingBox();
      expect(bulkToolbarBox).not.toBeNull();
      expect(bulkBarBox).not.toBeNull();
      expect(Math.abs(bulkToolbarBox!.height - idleToolbarBox!.height)).toBeLessThanOrEqual(1);
      expect(bulkBarBox!.height).toBeLessThan(56);

      // 2. Check second row -> multi-selection stays stable
      await expectTableStableY(page, async () => {
        await check2.check();
        await expect(bulkBar.getByText('已选 2 项')).toBeVisible();
      });

      // 3. Click 取消选择 -> restores regular toolbar without shifting table
      await expectTableStableY(page, async () => {
        await bulkBar.getByRole('button', { name: '取消选择' }).click();
        await expect(bulkBar).toBeHidden();
        await expect(page.getByRole('button', { name: '新建工作项' })).toBeVisible();
      });

      // 4. Check row then immediately press Escape (focus still on checkbox) -> clears selection stably
      await expectTableStableY(page, async () => {
        await check1.check();
        await expect(bulkBar).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(bulkBar).toBeHidden();
      });

      // 5. Header select-all -> deselect-all
      await expectTableStableY(page, async () => {
        await selectAll.check();
        await expect(bulkBar.getByText('已选 2 项')).toBeVisible();
      });
      await expectTableStableY(page, async () => {
        await selectAll.uncheck();
        await expect(bulkBar).toBeHidden();
      });

      // 6. Toolbar popovers (筛选 / 分组 / 排序) open & close without shifting table
      for (const label of ['筛选', '分组', '排序']) {
        await expectTableStableY(page, async () => {
          const trigger = toolbar.getByRole('button', { name: label });
          await trigger.click();
          if (label === '筛选' && viewport.height >= 864) {
            const filterBody = page.locator('[data-slot="popover-content"] [tabindex="0"]');
            await expect(filterBody).toBeVisible();
            const overflows = await filterBody.evaluate((el) => el.scrollHeight > el.clientHeight);
            expect(overflows).toBe(false);
          }
          await page.keyboard.press('Escape');
        });
      }

      // 7. Inline status dropdown inside first row opens & closes without shifting table
      await expectTableStableY(page, async () => {
        const firstRow = page.getByRole('row', { name: /稳定校验任务一/ });
        await firstRow.getByRole('combobox', { name: '状态' }).click();
        await page.keyboard.press('Escape');
      });

      // 8. Three densities persist across reload; at 1280px density lives inside keyboard-accessible 更多 menu
      if (viewport.width === 1280 || viewport.width === 1920) {
        const inMoreMenu = viewport.width < 1440;
        const setDensity = async (label: '紧凑' | '舒适' | '宽松') => {
          if (inMoreMenu) {
            const moreBtn = toolbar.getByRole('button', { name: '更多', exact: true });
            await moreBtn.focus();
            await page.keyboard.press('Enter');
            const switcher = page.locator('[data-slot="popover-content"]').getByRole('group', { name: '显示密度' });
            await expect(switcher).toBeVisible();
            await switcher.getByRole('button', { name: label, exact: true }).click();
            await page.keyboard.press('Escape');
          } else {
            await toolbar
              .getByRole('group', { name: '显示密度' })
              .getByRole('button', { name: label, exact: true })
              .click();
          }
        };

        for (const [value, label] of [
          ['comfortable', '舒适'],
          ['spacious', '宽松'],
          ['compact', '紧凑'],
        ] as const) {
          await setDensity(label);
          await expect(densityRoot).toHaveAttribute('data-density', value);
          await page.reload();
          await expect(densityRoot).toHaveAttribute('data-density', value);
          if (value !== 'compact') {
            const title = page.getByRole('link', { name: firstTitle, exact: true });
            await toolbar.hover();
            const nextRowY = () => check2.evaluate((el) => el.getBoundingClientRect().top);
            const idleY = await nextRowY();
            const idleHeight = await title.evaluate((el) => el.clientHeight);
            await title.hover();
            if (viewport.width === 1280) {
              expect(await title.evaluate((el) => el.clientHeight)).toBeGreaterThan(idleHeight);
            }
            expect(await nextRowY()).toBe(idleY);
            await toolbar.hover();
            await title.focus();
            await page.keyboard.press('Tab');
            await expect(page.getByRole('button', { name: '编辑标题 STBL-1' })).toBeFocused();
            expect(await nextRowY()).toBe(idleY);
          }
        }

        // 9. With inline detail open and 1 top-level row selected, BulkActionBar + 新建子任务 stay unclipped
        //    and Escape dismisses inline detail first without wiping bulk selection.
        await check1.check();
        await expect(bulkBar).toBeVisible();
        await page.getByRole('link', { name: firstTitle, exact: true }).click();
        const detailPanel = page.getByRole('region', { name: '工作项详情' });
        await expect(detailPanel).toBeVisible();
        const detailBox = (await detailPanel.boundingBox())!;
        const toolbarBox = (await toolbar.boundingBox())!;
        const openBulkBox = (await bulkBar.boundingBox())!;
        expect(openBulkBox.x).toBeGreaterThanOrEqual(toolbarBox.x - 1);
        expect(openBulkBox.x + openBulkBox.width).toBeLessThanOrEqual(detailBox.x + 1);
        for (const btnName of ['批量改标签', '批量编辑…', '迁移…', '批量归档', '取消选择']) {
          const box = (await bulkBar.getByRole('button', { name: btnName }).boundingBox())!;
          expect(box.x + box.width).toBeLessThanOrEqual(detailBox.x + 1);
        }
        const subtaskBox = (await page.getByRole('button', { name: '新建子任务', exact: true }).boundingBox())!;
        expect(subtaskBox.x + subtaskBox.width).toBeLessThanOrEqual(detailBox.x + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        await check1.focus();
        await page.keyboard.press('Escape');
        await expect(detailPanel).toHaveCount(0);
        await expect(bulkBar).toBeVisible();
        await expect(bulkBar).toContainText('已选 1 项');
        await page.keyboard.press('Escape');
        await expect(bulkBar).toHaveCount(0);
      }
    }
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table hover widths, row retraction, detail-open toolbar stability, and flicker-free item switching', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table hover polish 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const longMember = await createAccount(actor, {
      login: 'long_member',
      displayName: '欧阳轩辕超长成员名称测试',
    });
    const shortMember = await createAccount(actor, { login: 'short_member', displayName: '张三' });
    await changePassword((await login('long_member', longMember.credential)).secret, password);
    await changePassword((await login('short_member', shortMember.credential)).secret, password);

    const p = await createProject(actor, { code: 'HVR', name: '悬浮交互回归', adminUserId: actor.userId });
    await setProjectMembership(actor, p.id, longMember.userId, 'member');
    await setProjectMembership(actor, p.id, shortMember.userId, 'member');
    const cfSingle = await saveCustomField(actor, p.id, {
      name: '模块',
      fieldType: 'single_select',
      options: [{ label: '核心引擎核心引擎超长选项', color: 'blue' }],
    });
    const cfMulti = await saveCustomField(actor, p.id, {
      name: '标签',
      fieldType: 'multi_select',
      options: [{ label: '高优先级修复超长标签名称', color: 'rose' }],
    });
    const cfNum = await saveCustomField(actor, p.id, { name: '故事点', fieldType: 'number' });

    await createItem(actor, p.id, {
      title: '悬浮回归第一行',
      scope: { kind: 'backlog' },
      assigneeId: shortMember.userId,
      startDate: '2026-12-01',
      dueDate: '2026-12-15',
      estimateDays: 3,
      customFields: { [cfSingle.id]: cfSingle.options[0].id, [cfMulti.id]: [cfMulti.options[0].id], [cfNum.id]: 8 },
    });
    const second = await createItem(actor, p.id, {
      title: '悬浮回归第二行',
      scope: { kind: 'backlog' },
      assigneeId: longMember.userId,
      startDate: '2026-12-02',
      dueDate: '2026-12-10',
      estimateDays: 2,
      customFields: { [cfSingle.id]: cfSingle.options[0].id, [cfMulti.id]: [cfMulti.options[0].id], [cfNum.id]: 5 },
    });
    await createItem(actor, p.id, { title: '悬浮回归第三行', scope: { kind: 'backlog' } });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);

    const allCols = encodeURIComponent(
      JSON.stringify({
        filters: {},
        columns: [
          'number',
          'title',
          'status',
          'assignee',
          'type',
          'priority',
          'startDate',
          'dueDate',
          'estimateDays',
          `cf:${cfSingle.id}`,
          `cf:${cfMulti.id}`,
          `cf:${cfNum.id}`,
        ],
        groupBy: [],
        sort: [{ key: 'number', direction: 'asc' }],
        titlePinned: false,
      }),
    );

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}?config=${allCols}`);
    const row0 = page.locator('.work-table tbody tr').nth(0);
    const row1 = page.locator('.work-table tbody tr').nth(1);
    const row2 = page.locator('.work-table tbody tr').nth(2);

    // 1. All hovered inline controls fit inside their td padding box (including DatePicker, Estimate, MultiSelect)
    await row0.hover();
    const row0Violations = await row0.evaluate((tr) => {
      const issues: string[] = [];
      for (const td of tr.querySelectorAll('td')) {
        const ctrl = td.querySelector<HTMLElement>(
          '[data-slot="select-trigger"], [data-slot="combobox-trigger"], [data-slot="multiselect-trigger"], .ws-date-trigger, .work-cell-number-input',
        );
        if (!ctrl) continue;
        const tdRect = td.getBoundingClientRect();
        const tdStyle = getComputedStyle(td);
        const padRight = parseFloat(tdStyle.paddingRight);
        const cRect = ctrl.getBoundingClientRect();
        if (cRect.right > tdRect.right - padRight + 1.5) {
          issues.push(
            `${ctrl.getAttribute('aria-label') || ctrl.className}: overflow ${cRect.right - (tdRect.right - padRight)}`,
          );
        }
        if (getComputedStyle(ctrl).borderColor === 'rgba(0, 0, 0, 0)') {
          issues.push(`${ctrl.getAttribute('aria-label') || ctrl.className}: missing hover border`);
        }
      }
      return issues;
    });
    expect(row0Violations).toEqual([]);

    // 2. Assignee combobox keeps consistent width between idle/hover and open for both short & long names (zero overflow)
    for (const row of [row0, row1, row2]) {
      await row.hover();
      const trigger = row.getByRole('combobox', { name: '负责人', exact: true });
      const before = (await trigger.boundingBox())!;
      const tdBox = (await trigger.locator('xpath=ancestor::td[1]').boundingBox())!;
      expect(before.x + before.width).toBeLessThanOrEqual(tdBox.x + tdBox.width + 1);
      await trigger.click();
      const during = (await row.getByRole('combobox', { name: '负责人', exact: true }).boundingBox())!;
      expect(Math.abs(during.width - before.width)).toBeLessThanOrEqual(1);
      expect(during.x + during.width).toBeLessThanOrEqual(tdBox.x + tdBox.width + 1);
      await page.mouse.click(10, 10);
      await expect(page.getByRole('combobox', { name: '搜索项目成员' })).toBeHidden();
    }

    // 3. Opening row0 dropdown, moving outside table, then hovering row1 retracts row0's non-open controls
    await row0.getByRole('combobox', { name: '状态', exact: true }).click();
    await expect(page.getByRole('option', { name: '进行中', exact: true })).toBeVisible();
    await page.mouse.move(10, 10);
    await row1.locator('.work-title-link').hover();
    await expect(row0.getByRole('combobox', { name: '负责人', exact: true })).toHaveCSS(
      'border-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(row0.getByRole('combobox', { name: '类型', exact: true })).toHaveCSS(
      'border-color',
      'rgba(0, 0, 0, 0)',
    );
    await page.mouse.click(10, 10);
    await expect(row0.getByRole('combobox', { name: '状态', exact: true })).toHaveCSS(
      'border-color',
      'rgba(0, 0, 0, 0)',
    );

    // 4. Opening inline detail keeps toolbar on 1 line at 1920x1080 and 0px table jump on selection at 1920 & 1280
    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`${web.url}/projects/${p.id}`);
      const toolbar = page.locator('.ws-toolbar');
      if (vp.width === 1920) {
        await expectTableStableY(page, async () => {
          await page.getByRole('link', { name: '悬浮回归第一行', exact: true }).click();
          await expect(page.getByRole('region', { name: '工作项详情' })).toBeVisible();
        });
        expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(46);
      } else {
        await page.getByRole('link', { name: '悬浮回归第一行', exact: true }).click();
        await expect(page.getByRole('region', { name: '工作项详情' })).toBeVisible();
      }
      await expectTableStableY(page, async () => {
        await page.locator('.work-table tbody tr').nth(0).locator('.work-cell-number').click();
        await expect(page.getByRole('region', { name: '批量操作' })).toBeVisible();
      });
      await expectTableStableY(page, async () => {
        await page.locator('.work-table tbody tr').nth(1).locator('.work-cell-number').click();
        await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 2 项');
      });
      await expectTableStableY(page, async () => {
        await page.getByRole('button', { name: '取消选择', exact: true }).click();
        await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
      });
    }

    // 5. Rapidly clicking different rows keeps inline detail panel mounted without skeleton flash
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${web.url}/projects/${p.id}`);
    await page.getByRole('link', { name: '悬浮回归第一行', exact: true }).click();
    const panel = page.locator('[data-detail-inline-panel="true"]');
    await expect(panel).toBeVisible();
    await expect(panel.getByLabel('标题', { exact: true })).toHaveValue('悬浮回归第一行');

    // Track whether the inline panel node is ever removed or skeleton appears while switching items
    await page.evaluate(() => {
      const w = window as unknown as { __panelSwaps?: number; __skeletonFlashes?: number };
      w.__panelSwaps = 0;
      w.__skeletonFlashes = 0;
      const initialPanel = document.querySelector('[data-detail-inline-panel="true"]');
      const observer = new MutationObserver(() => {
        const cur = document.querySelector('[data-detail-inline-panel="true"]');
        if (cur !== initialPanel) w.__panelSwaps = (w.__panelSwaps ?? 0) + 1;
        if (cur?.querySelector('.animate-pulse')) w.__skeletonFlashes = (w.__skeletonFlashes ?? 0) + 1;
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });

    const load = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname === `/projects/${p.id}`,
      async (route) => {
        if (route.request().method() === 'POST') await load.promise;
        await route.continue();
      },
    );
    try {
      await page.getByRole('link', { name: '悬浮回归第二行', exact: true }).click();
      await expect(panel).toHaveAttribute('aria-busy', 'true');
      await expect(panel.locator('.item-drawer-open-link')).toHaveAttribute(
        'href',
        `/projects/${p.id}/items/${second.id}`,
      );
    } finally {
      load.resolve();
    }
    await expect(panel.getByLabel('标题', { exact: true })).toHaveValue('悬浮回归第二行');
    await page.getByRole('link', { name: '悬浮回归第三行', exact: true }).click();
    await expect(panel.getByLabel('标题', { exact: true })).toHaveValue('悬浮回归第三行');

    const flickerStats = await page.evaluate(() => {
      const w = window as unknown as { __panelSwaps?: number; __skeletonFlashes?: number };
      return { panelSwaps: w.__panelSwaps ?? 0, skeletonFlashes: w.__skeletonFlashes ?? 0 };
    });
    expect(flickerStats).toEqual({ panelSwaps: 0, skeletonFlashes: 0 });
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table continuous interactions: per-row pending, number shift-select, collapse selection sync, title blur, compact multi-select, lazy single-select', async ({
  page,
  context,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table continuous 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '管理员', password })),
    };
    const p = await createProject(actor, { code: 'CONT', name: '连续交互回归', adminUserId: actor.userId });
    const statuses = await listStatuses(actor, p.id);
    const todo = statuses[0];
    const cfSingle = await saveCustomField(actor, p.id, {
      name: '所属模块',
      fieldType: 'single_select',
      options: [
        { label: '核心', color: 'indigo' },
        { label: '边缘', color: 'amber' },
      ],
    });
    const cfMulti = await saveCustomField(actor, p.id, {
      name: '标签组',
      fieldType: 'multi_select',
      options: [
        { label: '标签甲', color: 'rose' },
        { label: '标签乙', color: 'emerald' },
        { label: '标签丙', color: 'indigo' },
        { label: '标签丁', color: 'amber' },
      ],
    });

    const parent = await createItem(actor, p.id, {
      title: '父任务行',
      type: 'task',
      statusId: todo.id,
      scope: { kind: 'backlog' },
      estimateDays: 2,
      customFields: {
        [cfSingle.id]: cfSingle.options[0].id,
        [cfMulti.id]: cfMulti.options.map((o) => o.id),
      },
    });
    await createItem(actor, p.id, {
      title: '子任务行',
      type: 'task',
      statusId: todo.id,
      scope: { kind: 'backlog' },
      parentId: parent.id,
      estimateDays: 1,
      customFields: { [cfSingle.id]: cfSingle.options[1].id },
    });
    await createItem(actor, p.id, {
      title: '独立第三行',
      type: 'task',
      statusId: todo.id,
      scope: { kind: 'backlog' },
      estimateDays: 3,
      customFields: { [cfSingle.id]: cfSingle.options[0].id },
    });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);

    const allCols = encodeURIComponent(
      JSON.stringify({
        filters: {},
        columns: ['number', 'title', 'status', 'startDate', 'estimateDays', `cf:${cfSingle.id}`, `cf:${cfMulti.id}`],
        groupBy: [],
        sort: [{ key: 'number', direction: 'asc' }],
        titlePinned: false,
      }),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web.url}/projects/${p.id}?config=${allCols}`);
    await page.getByRole('button', { name: '展开全部子工作项', exact: true }).click();

    const row0 = page.locator('.work-table tbody tr').nth(0);
    const row1 = page.locator('.work-table tbody tr').nth(1);
    const row2 = page.locator('.work-table tbody tr').nth(2);

    // #5: compact density multi-select with 4 tags stays single-line with +3 overflow badge
    const row0Box = (await row0.boundingBox())!;
    expect(row0Box.height).toBeLessThanOrEqual(46);
    const multiTrigger = row0.locator('[data-slot="multiselect-trigger"]');
    await expect(multiTrigger.locator('[data-slot="multiselect-overflow"]')).toHaveText('+3');
    await expect(multiTrigger).toHaveAttribute('title', '标签甲、标签乙、标签丙、标签丁');

    // #6: custom single_select uses lazy activation and unmounts portal on close
    for (const row of [row0, row1, row2]) {
      await row.getByRole('combobox', { name: /^所属模块 / }).click();
      await expect(page.getByRole('option', { name: '核心', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('option', { name: '核心', exact: true })).toHaveCount(0);
    }
    await expect(page.locator('[data-slot="select-content"][data-closed]')).toHaveCount(0);

    // #1a: editing estimateDays on row1 then directly clicking row2 status dropdown opens row2 dropdown immediately
    const row1Estimate = row1.getByLabel('预估人天 CONT-2');
    await row1Estimate.fill('4');
    await row2.getByRole('combobox', { name: '状态', exact: true }).click();
    await expect(page.getByRole('option', { name: '进行中', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // #1b: staging a date on row1 DatePicker then directly clicking row2 status dropdown opens row2 dropdown immediately
    await row1.getByLabel('计划开始 CONT-2').click();
    await page.getByRole('gridcell').locator('button').nth(10).click();
    await row2.getByRole('combobox', { name: '状态', exact: true }).click();
    await expect(page.getByRole('option', { name: '进行中', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // #2: Shift+click on number column selects range without native cross-row text selection
    await row0.locator('.work-cell-number').click();
    await expect(row1.getByRole('checkbox')).toBeChecked();
    await expect(row2.getByRole('checkbox')).not.toBeChecked();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 2 项');
    await row2.locator('.work-cell-number').click({ modifiers: ['Shift'] });
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 3 项');
    const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selectedText).toBe('');
    await page.getByRole('button', { name: '取消选择', exact: true }).click();
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);

    // #3: collapsing parent removes hidden selected child from bulk selection
    await row1.getByRole('checkbox').check();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');
    await row0.locator('.work-tree-toggle').click();
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await expect(page.locator('.work-table tbody tr')).toHaveCount(2);

    // #4: inline title edit auto-closes when clicking another row's status dropdown or opening detail drawer
    await row0.hover();
    await page.getByRole('button', { name: '编辑标题 CONT-1' }).click();
    await expect(page.getByLabel('标题输入 CONT-1')).toBeVisible();
    await page.locator('.work-table tbody tr').nth(1).getByRole('combobox', { name: '状态', exact: true }).click();
    await expect(page.getByLabel('标题输入 CONT-1')).toHaveCount(0);
    await expect(page.getByRole('option', { name: '进行中', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // 上一行的保存回执不能关闭下一行正在编辑的标题。
    await page.getByRole('button', { name: '编辑标题 CONT-1' }).click();
    const firstTitle = page.getByLabel('标题输入 CONT-1');
    await firstTitle.fill('父任务已更新');
    const save = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname === `/projects/${p.id}`,
      async (route) => {
        if (route.request().method() === 'POST') await save.promise;
        await route.continue();
      },
    );
    const nextTitle = page.getByLabel('标题输入 CONT-3');
    try {
      await firstTitle.press('Enter');
      await expect(firstTitle).toBeDisabled();
      await page.getByRole('button', { name: '编辑标题 CONT-3' }).click();
      await nextTitle.fill('未保存的草稿');
    } finally {
      save.resolve();
    }
    await expect(row0.getByRole('link', { name: '父任务已更新' })).toBeVisible();
    await expect(nextTitle).toHaveValue('未保存的草稿');

    // 修改同一行的其他字段也应保留标题草稿。
    const moduleSelect = page
      .locator('.work-table tbody tr')
      .nth(1)
      .getByRole('combobox', { name: /^所属模块 / });
    await moduleSelect.click();
    await page.getByRole('option', { name: '边缘', exact: true }).click();
    await expect(moduleSelect).toContainText('边缘');
    await expect(nextTitle).toHaveValue('未保存的草稿');
    await nextTitle.press('Escape');

    // #5: discarded drawer draft must not resurrect when switching to uncached B and returning to A before B loads
    await page.unrouteAll();
    await row0.getByRole('link', { name: '父任务已更新' }).click();
    const drawer = page.locator('[data-detail-inline-panel="true"]');
    const drawerTitle = drawer.getByLabel('标题', { exact: true });
    await expect(drawerTitle).toHaveValue('父任务已更新');
    await drawerTitle.fill('已丢弃的草稿');

    const loadB = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname === `/projects/${p.id}`,
      async (route) => {
        if (route.request().method() === 'POST') await loadB.promise;
        await route.continue();
      },
    );
    try {
      await page.locator('.work-table tbody tr').nth(1).getByRole('link').first().click();
      const confirmDialog = page.getByRole('alertdialog');
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole('button', { name: /放弃/ }).click();
      await expect(drawer.locator('.item-drawer-body')).toHaveAttribute('inert', '');

      // Return to item A before uncached item B finishes loading
      await row0.getByRole('link', { name: '父任务已更新' }).click();
      await expect(drawer.locator('.item-drawer-body')).not.toHaveAttribute('inert', '');
      await expect(drawerTitle).toHaveValue('父任务已更新');
    } finally {
      loadB.resolve();
    }
    await expect(drawerTitle).toHaveValue('父任务已更新');
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table default collapse, in-memory persistence across tabs, reload reset, group clear, and sort reset', async ({
  context,
  page,
}) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table collapse password 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'CLPS', name: '折叠与重置验收', adminUserId: actor.userId });
    const statuses = await listStatuses(actor, p.id);
    const todo = statuses.find((s) => s.category === 'unstarted')!;
    const doing = statuses.find((s) => s.category === 'started')!;
    const parent = await createItem(actor, p.id, {
      title: '折叠父任务',
      type: 'task',
      statusId: todo.id,
      scope: { kind: 'backlog' },
      priority: 'high',
    });
    await createItem(actor, p.id, {
      title: '折叠子任务',
      type: 'task',
      statusId: todo.id,
      parentId: parent.id,
      scope: { kind: 'backlog' },
      priority: 'low',
    });
    await createItem(actor, p.id, {
      title: '进行中独立任务',
      type: 'task',
      statusId: doing.id,
      scope: { kind: 'backlog' },
      priority: 'high',
    });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web.url}/projects/${p.id}`);

    // 1. Flat mode: subtasks start collapsed by default; toolbar shows icon toggle for subtasks only
    const subtaskRow = page.getByRole('row', { name: /折叠子任务/ });
    const expandAllSubtasks = page.getByRole('button', { name: '展开全部子工作项', exact: true });
    const collapseAllSubtasks = page.getByRole('button', { name: '收起全部子工作项', exact: true });
    const expandAllGroups = page.getByRole('button', { name: '展开全部分组', exact: true });
    const collapseAllGroups = page.getByRole('button', { name: '收起全部分组', exact: true });
    await expect(subtaskRow).toHaveCount(0);
    await expect(expandAllSubtasks).toBeVisible();
    await expect(collapseAllSubtasks).toHaveCount(0);
    await expect(expandAllGroups).toHaveCount(0);
    await expect(collapseAllGroups).toHaveCount(0);

    // 2. Group by status -> groups start expanded by default, subtasks still collapsed
    await page.getByRole('button', { name: /^分组/ }).click();
    await expect(page.getByRole('button', { name: '清空', exact: true })).toBeDisabled();
    await page.getByLabel('第 1 级分组').selectOption('status');
    await expect(page.getByRole('button', { name: '清空', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '应用', exact: true }).click();

    await expect(collapseAllGroups).toBeVisible();
    await expect(expandAllGroups).toHaveCount(0);
    await expect(page.locator('details.work-group[open]')).toHaveCount(2);
    await expect(subtaskRow).toHaveCount(0);

    // Collapse 进行中 group and expand 折叠父任务 inside 未开始
    const doingSummary = page.locator('details.work-group > summary', { hasText: '进行中' });
    await doingSummary.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(1);
    await page.getByRole('button', { name: `展开 ${p.code}-${parent.number} 的子工作项` }).click();
    await expect(subtaskRow).toBeVisible();
    await expect(collapseAllSubtasks).toBeVisible();

    // Critical #1 regression: moving a selected row into a collapsed group must clear hidden selection & restore toolbar
    const doingGroupCheckbox = page.getByLabel('全选分组 进行中');
    const subtaskCheckbox = page.getByLabel(`选中 ${p.code}-${parent.number + 1}`);
    await subtaskCheckbox.check();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');
    const numberHeader = page.locator('details.work-group[open] thead th').filter({ hasText: '编号' });
    await numberHeader.getByRole('button').click();
    await expect(numberHeader).toHaveAttribute('aria-sort', 'descending');
    await expect(subtaskRow).toBeVisible();
    await expect(subtaskCheckbox).not.toBeChecked();
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await numberHeader.getByRole('button').click();
    await expect(numberHeader).toHaveAttribute('aria-sort', 'ascending');
    await subtaskCheckbox.check();
    await pickOption(subtaskRow, '状态', doing.name, true);
    await expect(subtaskRow).toHaveCount(0);
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^分组/ })).toBeVisible();
    await expect(doingGroupCheckbox).not.toBeChecked();

    // Cross-group child inside collapsed 进行中 group must not be ghost-selected when checking parent in 未开始
    const parentCheckbox = page.getByLabel(`选中 ${p.code}-${parent.number}`);
    await parentCheckbox.check();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 1 项');
    await expect(doingGroupCheckbox).not.toBeChecked();
    await parentCheckbox.uncheck();

    // Important #1a: clicking collapsed group's TriCheckbox auto-expands it once and selects visible rows
    await doingGroupCheckbox.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(2);
    await expect(subtaskRow).toBeVisible();
    await expect(page.getByRole('region', { name: '批量操作' })).toContainText('已选 2 项');

    // Important #1b: collapsing a group with selected + inline-editing row clears both selection and editing state
    const doingEditBtn = page.getByRole('button', { name: `编辑标题 ${p.code}-${parent.number + 1}` });
    await doingEditBtn.click();
    await expect(page.getByLabel(`标题输入 ${p.code}-${parent.number + 1}`)).toBeVisible();
    await doingSummary.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(1);
    await expect(page.getByRole('region', { name: '批量操作' })).toHaveCount(0);
    await expect(page.getByLabel(`标题输入 ${p.code}-${parent.number + 1}`)).toHaveCount(0);

    // Move subtask back to 未开始 so subsequent tab-switch persistence assertions see parent + child in 未开始
    await doingSummary.click();
    await pickOption(subtaskRow, '状态', todo.name, true);
    await doingSummary.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(1);
    await expect(subtaskRow).toBeVisible();

    // 3. Switch to Board tab and back to Table tab (client navigation) -> collapse states preserved
    await page.getByRole('link', { name: '看板', exact: true }).click();
    await expect(page.locator('.board-card').first()).toBeVisible();
    await page.getByRole('link', { name: '表格', exact: true }).click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(1);
    await expect(subtaskRow).toBeVisible();

    // 4. Full browser reload -> resets groups to default expanded and subtasks to default collapsed
    await page.reload();
    await expect(page.locator('details.work-group[open]')).toHaveCount(2);
    await expect(collapseAllGroups).toBeVisible();
    await expect(expandAllSubtasks).toBeVisible();
    await expect(subtaskRow).toHaveCount(0);

    // Toggle all groups collapsed and expanded via single toolbar icon button
    await collapseAllGroups.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(0);
    await expect(expandAllGroups).toBeVisible();
    await expandAllGroups.click();
    await expect(page.locator('details.work-group[open]')).toHaveCount(2);
    await expect(collapseAllGroups).toBeVisible();
    await expect(subtaskRow).toHaveCount(0);

    // Important #1c: 2-level grouping starts expanded; identical child group key ('high') toggles independently
    await page.getByRole('button', { name: /^分组/ }).click();
    await page.getByLabel('第 2 级分组').selectOption('priority');
    await page.getByRole('button', { name: '应用', exact: true }).click();
    const todoHigh = page.locator('details.work-group[data-group-level="2"]').filter({ hasText: '高' }).first();
    const doingHigh = page.locator('details.work-group[data-group-level="2"]').filter({ hasText: '高' }).nth(1);
    await expect(todoHigh).toHaveAttribute('open', '');
    await expect(doingHigh).toHaveAttribute('open', '');
    await todoHigh.locator('> summary').click();
    await expect(todoHigh).not.toHaveAttribute('open', '');
    await expect(doingHigh).toHaveAttribute('open', '');

    // Manually collapsing all top-level groups in multi-level mode flips toggle to expand & single-click expands all
    const todoSummary = page.locator('details.work-group[data-group-level="1"] > summary', { hasText: '未开始' });
    await todoSummary.click();
    await doingSummary.click();
    await expect(page.locator('details.work-group[data-group-level="1"][open]')).toHaveCount(0);
    await expect(expandAllGroups).toBeVisible();
    await expandAllGroups.click();
    await expect(todoHigh).toHaveAttribute('open', '');
    await expect(doingHigh).toHaveAttribute('open', '');

    // 5. Group popover Clear button immediately applies and closes -> returns to flat table
    await page.getByRole('button', { name: /^分组/ }).click();
    const clearGroupBtn = page.getByRole('button', { name: '清空', exact: true });
    await expect(clearGroupBtn).toBeEnabled();
    await clearGroupBtn.click();
    await expect(clearGroupBtn).toBeHidden();
    await expect(page.locator('details.work-group')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '折叠父任务', exact: true })).toBeVisible();

    // 6. Filter popover Clear button immediately applies and closes
    await page.getByRole('button', { name: /^筛选/ }).click();
    const clearFilterBtn = page.getByRole('button', { name: '清空', exact: true });
    await expect(clearFilterBtn).toBeDisabled();
    await page.getByRole('checkbox', { name: doing.name, exact: true }).check();
    await expect(clearFilterBtn).toBeEnabled();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.getByRole('link', { name: '折叠父任务', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '进行中独立任务', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^筛选/ }).click();
    await expect(clearFilterBtn).toBeEnabled();
    await clearFilterBtn.click();
    await expect(clearFilterBtn).toBeHidden();
    await expect(page.getByRole('link', { name: '折叠父任务', exact: true })).toBeVisible();

    // 7. Sort popover Reset button immediately applies and closes -> restores default sort (编号 升序)
    await page.getByRole('button', { name: /^排序/ }).click();
    const resetSortBtn = page.getByRole('button', { name: '重置', exact: true });
    await expect(resetSortBtn).toBeDisabled();
    await page.getByRole('button', { name: '升序', exact: true }).click();
    await expect(resetSortBtn).toBeEnabled();
    await page.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.locator('.work-table tbody tr').first()).toContainText('进行中独立任务');

    await page.getByRole('button', { name: /^排序/ }).click();
    await expect(resetSortBtn).toBeEnabled();
    await resetSortBtn.click();
    await expect(resetSortBtn).toBeHidden();
    await expect(page.locator('.work-table tbody tr').first()).toContainText('折叠父任务');
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

test('table column header click and Shift+click multi-column sorting sync with toolbar', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const password = 'Table header sort 2026!';
    const actor = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const p = await createProject(actor, { code: 'SORT', name: '列头排序项目', adminUserId: actor.userId });
    await createItem(actor, p.id, {
      title: '低优晚截止',
      scope: { kind: 'backlog' },
      priority: 'low',
      dueDate: '2026-12-20',
    });
    await createItem(actor, p.id, {
      title: '紧急晚截止',
      scope: { kind: 'backlog' },
      priority: 'urgent',
      dueDate: '2026-12-25',
    });
    await createItem(actor, p.id, {
      title: '紧急早截止',
      scope: { kind: 'backlog' },
      priority: 'urgent',
      dueDate: '2026-12-10',
    });

    web = await startTestWeb();
    await context.addCookies([{ name: SESSION_COOKIE, value: (await login('root', password)).secret, url: web.url }]);
    await page.goto(`${web.url}/projects/${p.id}`);

    const numberTh = page.locator('.work-table thead th').filter({ hasText: '编号' });
    const priorityTh = page.locator('.work-table thead th').filter({ hasText: '优先级' });
    const dueDateTh = page.locator('.work-table thead th').filter({ hasText: '截止日期' });
    const sortToolbarBtn = page.getByRole('button', { name: /^排序/ });

    // Default sort (number asc) is visibly indicated without a rank badge
    await expect(numberTh).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.locator('.work-table thead [data-sort-rank]')).toHaveCount(0);
    await expect(sortToolbarBtn).toContainText('1');

    const draft = page.locator('.work-quick-create-input');
    await draft.fill('未提交的任务');
    const scroller = page.locator('.work-table-scroll').first();
    const offset = await scroller.evaluate((el) => {
      el.scrollLeft = 100;
      return el.scrollLeft;
    });

    // Single click on 优先级 -> sole sort (priority asc)
    await priorityTh.getByRole('button').click();
    await expect(priorityTh).toHaveAttribute('aria-sort', 'ascending');
    await expect(numberTh).toHaveAttribute('aria-sort', 'none');
    await expect(page.locator('.work-table thead [data-sort-rank]')).toHaveCount(0);
    await expect(page.locator('.work-table tbody tr').nth(0)).toContainText('低优晚截止');

    await expect(draft).toHaveValue('未提交的任务');
    await expect(priorityTh.getByRole('button')).toBeFocused();
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(offset);

    // Shift+click on 截止日期 -> multi-sort (priority asc #1, dueDate asc #2)
    await dueDateTh.getByRole('button').click({ modifiers: ['Shift'] });
    await expect(priorityTh).toHaveAttribute('aria-sort', 'ascending');
    await expect(dueDateTh).toHaveAttribute('aria-sort', 'none');
    await expect(priorityTh.locator('[data-sort-rank="1"]')).toBeVisible();
    await expect(dueDateTh.locator('[data-sort-rank="2"]')).toBeVisible();
    await expect(sortToolbarBtn).toContainText('2');
    await expect(page.locator('.work-table tbody tr').nth(1)).toContainText('紧急早截止');
    await expect(page.locator('.work-table tbody tr').nth(2)).toContainText('紧急晚截止');

    // Shift+click on 截止日期 again -> flips dueDate in place to desc (#2)
    await dueDateTh.getByRole('button').click({ modifiers: ['Shift'] });
    await expect(dueDateTh.locator('[data-sort-rank="2"]')).toBeVisible();
    await expect(dueDateTh.getByRole('button')).toHaveAttribute('aria-label', /降序/);
    await expect(page.locator('.work-table tbody tr').nth(1)).toContainText('紧急晚截止');
    await expect(page.locator('.work-table tbody tr').nth(2)).toContainText('紧急早截止');

    // Normal click on primary column 优先级 in multi-sort -> drops secondary and flips to priority desc
    await priorityTh.getByRole('button').click();
    await expect(priorityTh).toHaveAttribute('aria-sort', 'descending');
    await expect(page.locator('.work-table thead [data-sort-rank]')).toHaveCount(0);
    await expect(sortToolbarBtn).toContainText('1');
    await expect(page.locator('.work-table tbody tr').nth(2)).toContainText('低优晚截止');

    // 同一轮操作中追加排序，不等待第一次导航返回。
    await page.locator('.work-table thead').evaluate((head) => {
      const headers = Array.from(head.querySelectorAll('th'));
      const button = (label: string) => headers.find((th) => th.textContent?.includes(label))!.querySelector('button')!;
      button('截止日期').click();
      button('优先级').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    await expect(dueDateTh.locator('[data-sort-rank="1"]')).toBeVisible();
    await expect(priorityTh.locator('[data-sort-rank="2"]')).toBeVisible();

    // 选中父项并输入子工作项草稿后点击列头排序，应清空选区与子项草稿，避免误建为顶层项。
    const parentCheckbox = page.getByLabel(`选中 ${p.code}-1`);
    await parentCheckbox.check();
    const subtaskDraft = page.getByLabel(`在 ${p.code}-1 下快速新建子任务`);
    await expect(subtaskDraft).toHaveValue('');
    await subtaskDraft.fill('不应误建为顶层项');
    await numberTh.getByRole('button').click();
    await expect(numberTh).toHaveAttribute('aria-sort', 'ascending');
    await expect(parentCheckbox).not.toBeChecked();
    await expect(page.getByLabel('快速新建工作项')).toHaveValue('');

    // 应用筛选后不等服务端返回立即点击列头排序，应保留待提交筛选而非覆盖回旧配置。
    await page.getByRole('button', { name: /^筛选/ }).click();
    await page.getByRole('checkbox', { name: '紧急', exact: true }).check();
    await page.evaluate(() => {
      const popover = document.querySelector('[data-slot="popover-content"]');
      const applyBtn = Array.from(popover?.querySelectorAll('button') ?? []).find(
        (btn) => btn.textContent?.trim() === '应用',
      );
      const dueBtn = Array.from(document.querySelectorAll('.work-table thead th'))
        .find((th) => th.textContent?.includes('截止日期'))
        ?.querySelector('button');
      applyBtn?.click();
      dueBtn?.click();
    });
    await expect(dueDateTh).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.getByRole('button', { name: /^筛选/ })).toContainText('1');
    await expect(page.locator('.work-table tbody tr')).toHaveCount(2);
    await expect(page.locator('.work-table tbody tr').nth(0)).toContainText('紧急早截止');
    await expect(page.locator('.work-table tbody tr').nth(1)).toContainText('紧急晚截止');
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

import { expect, test, type Page } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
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
    await createItem(actor, p.id, { title: '稳定校验任务一', scope: { kind: 'backlog' } });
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
      await expect(page.getByRole('link', { name: '稳定校验任务一', exact: true })).toBeVisible();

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
        }

        // 9. With inline detail open and 1 top-level row selected, BulkActionBar + 新建子任务 stay unclipped
        //    and Escape dismisses inline detail first without wiping bulk selection.
        await check1.check();
        await expect(bulkBar).toBeVisible();
        await page.getByRole('link', { name: '稳定校验任务一', exact: true }).click();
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

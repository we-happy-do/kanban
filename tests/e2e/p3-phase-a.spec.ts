import { wideDesktop } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';

const password = 'P3 Phase A browser password 2026!';

async function expectNoPageOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

function localTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localPastIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test.describe.serial('P3 Phase A comprehensive E2E & zero-overflow suite', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminActor: { kind: 'user'; userId: string };
  let adminSecret = '';
  let memberSecret = '';
  let adminUserId = '';
  let memberUserId = '';
  let projectId = '';
  let iterId = '';
  let iterStartsOn = '';
  let iterEndsOn = '';
  let doneStatusId = '';
  let mineOverdueId = '';
  let memberHighId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p3_root', displayName: '工作区超管', password })),
      };
      const admin = await createAccount(root, { login: 'p3_admin', displayName: '项目管理员甲' });
      const member = await createAccount(root, { login: 'p3_member', displayName: '开发成员乙' });

      adminSecret = (await changePassword((await login('p3_admin', admin.credential)).secret, password)).secret;
      memberSecret = (await changePassword((await login('p3_member', member.credential)).secret, password)).secret;
      adminUserId = admin.userId;
      memberUserId = member.userId;
      adminActor = { kind: 'user', userId: adminUserId };

      const project = await createProject(root, {
        code: 'PHA',
        name: 'PhaseA 验收项目',
        adminUserId,
      });
      projectId = project.id;
      await setProjectMembership(adminActor, projectId, memberUserId, 'member');

      iterStartsOn = localPastIso(3);
      iterEndsOn = localTodayIso();
      const iteration = await saveIteration(adminActor, projectId, {
        name: 'PhaseA 迭代一',
        startsOn: iterStartsOn,
        endsOn: iterEndsOn,
      });
      iterId = iteration.id;

      const statuses = await listStatuses(adminActor, projectId);
      const todoStatus = statuses.find((s) => s.category === 'unstarted')!;
      const doingStatus = statuses.find((s) => s.category === 'started')!;
      doneStatusId = statuses.find((s) => s.category === 'completed')!.id;

      const mineOverdue = await createItem(adminActor, projectId, {
        title: '管理员逾期高优任务',
        scope: { kind: 'iteration', iterationId: iterId },
        type: 'task',
        priority: 'urgent',
        statusId: doingStatus.id,
        assigneeId: adminUserId,
        dueDate: localPastIso(2),
      });
      mineOverdueId = mineOverdue.id;

      const memberHigh = await createItem(adminActor, projectId, {
        title: '成员高优需求',
        scope: { kind: 'iteration', iterationId: iterId },
        type: 'requirement',
        priority: 'high',
        statusId: todoStatus.id,
        assigneeId: memberUserId,
      });
      memberHighId = memberHigh.id;

      await createItem(adminActor, projectId, {
        title: '已完成验收任务',
        scope: { kind: 'iteration', iterationId: iterId },
        type: 'task',
        priority: 'normal',
        statusId: doneStatusId,
        assigneeId: adminUserId,
        dueDate: localPastIso(2),
      });

      await createItem(adminActor, projectId, {
        title: '普通待办缺陷',
        scope: { kind: 'iteration', iterationId: iterId },
        type: 'defect',
        priority: 'normal',
        statusId: todoStatus.id,
      });

      web = await startTestWeb();
    } catch (error) {
      await web?.close().catch(() => undefined);
      await clean?.().catch(() => undefined);
      throw error;
    }
  });

  test.afterAll(async () => {
    try {
      await web?.close();
    } finally {
      await clean?.();
    }
  });

  test('1. Custom status color in settings & in-place Board StatusManagerDialog + trailing ghost column', async ({
    browser,
  }) => {
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const memberCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await adminCtx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await adminCtx.newPage();

      // Create custom colored status in settings
      await page.goto(`${web!.url}/projects/${projectId}/settings`);
      await page.getByLabel('新状态名称').fill('待验收');
      await page.getByLabel('状态语义').selectOption('started');
      await page.getByLabel('状态颜色').selectOption('violet');
      await page.getByRole('button', { name: '添加状态', exact: true }).click();

      const statusRow = page.locator('.mgmt-row').filter({ has: page.locator('input[value="待验收"]') });
      await expect(statusRow).toBeVisible();
      await expect(statusRow.locator('.ws-status-pill')).toHaveAttribute('data-status-color', 'violet');
      await expect(statusRow.locator('.ws-status-dot')).toHaveAttribute('data-status-color', 'violet');

      // Verify custom violet color actually renders in table StatusSelect (not overridden by started blue)
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
      const defectRow = page.locator('.work-table-body .work-table-row').filter({ hasText: '普通待办缺陷' });
      const tableStatusSelect = defectRow.getByRole('combobox', { name: '状态', exact: true });
      await pickOption(defectRow, '状态', '待验收', true);
      await expect(tableStatusSelect).toHaveAttribute('data-status-color', 'violet');
      await expect(tableStatusSelect.locator('.ws-status-dot')).toHaveAttribute('data-status-color', 'violet');
      await pickOption(defectRow, '状态', '未开始', true);
      await expect(tableStatusSelect).toHaveAttribute('data-status-category', 'unstarted');

      // Visit board as admin: check colored dot & trailing + 添加状态列
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
      const reviewCol = page.locator('section.board-column[aria-label="待验收"]');
      await expect(reviewCol).toBeVisible();
      await expect(reviewCol.locator('.ws-status-dot')).toHaveAttribute('data-status-color', 'violet');

      const ghostBtn = page.getByRole('button', { name: '+ 添加状态列' });
      await expect(ghostBtn).toBeVisible();
      await ghostBtn.click();

      const dialog = page.getByRole('dialog', { name: '管理看板状态' });
      await expect(dialog).toBeVisible();
      const statusLabelledBy = await dialog.getAttribute('aria-labelledby');
      expect(statusLabelledBy).toBeTruthy();
      await expect(page.locator(`#${statusLabelledBy}`)).toHaveText('管理看板状态');
      await expect(dialog.getByLabel('新状态名称')).toBeFocused();

      // Focus trap: Tab and Shift+Tab remain inside StatusManagerDialog
      for (let step = 0; step < 12; step += 1) {
        await page.keyboard.press('Tab');
        await expect
          .poll(() => dialog.evaluate((el) => Boolean(document.activeElement && el.contains(document.activeElement))), {
            message: `StatusManagerDialog Tab step ${step + 1} escaped dialog`,
          })
          .toBe(true);
      }
      await page.keyboard.press('Shift+Tab');
      await expect
        .poll(() => dialog.evaluate((el) => Boolean(document.activeElement && el.contains(document.activeElement))))
        .toBe(true);

      // In-place create with color swatch
      await dialog.getByLabel('新状态名称').fill('部署中');
      await dialog.getByLabel('新状态语义').selectOption('started');
      await dialog.getByRole('button', { name: '新状态颜色 琥珀黄' }).click();
      await dialog.getByRole('button', { name: '添加状态', exact: true }).click();
      await expect(dialog.getByLabel('状态名称 部署中')).toBeVisible();

      // Reorder up via KeyboardSensor
      const deployHandle = dialog.getByRole('button', { name: '拖动排序 部署中' });
      await expect(deployHandle).toBeEnabled();
      await deployHandle.scrollIntoViewIfNeeded();
      await deployHandle.focus();
      await page.keyboard.press('Space');
      await expect(deployHandle).toHaveAttribute('aria-pressed', 'true');
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
      await page.keyboard.press('ArrowUp');
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
      await page.keyboard.press('Space');
      await expect
        .poll(async () => {
          const names = await dialog
            .locator('.board-status-name-input')
            .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
          return names.indexOf('部署中') < names.indexOf('待验收');
        })
        .toBe(true);

      // Disable conflict error (cannot disable status with active items: 进行中)
      // Intercept action to verify Escape is ignored while pending
      let releaseStatusPending!: () => void;
      const statusPendingGate = new Promise<void>((resolve) => {
        releaseStatusPending = resolve;
      });
      let statusIntercepted = false;
      const statusRouteMatcher = (url: URL) => url.pathname === `/projects/${projectId}`;
      await page.route(statusRouteMatcher, async (route) => {
        const req = route.request();
        if (!statusIntercepted && req.method() === 'POST' && req.headers()['next-action']) {
          statusIntercepted = true;
          await statusPendingGate;
        }
        await route.continue();
      });
      await dialog.getByRole('button', { name: '停用 进行中' }).click();
      await expect.poll(() => statusIntercepted).toBe(true);
      await expect(dialog.getByRole('button', { name: '完成', exact: true })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      releaseStatusPending();
      await expect(dialog.getByRole('alert')).toContainText('无法停用');
      await page.unroute(statusRouteMatcher);

      // Closing and reopening StatusManagerDialog clears stale validation error banner
      await dialog.getByRole('button', { name: '完成', exact: true }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: '管理状态' }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.locator('section.board-column[aria-label="部署中"]')).toBeVisible();

      // Verify reordered status columns persist after page reload
      await page.reload();
      await expect
        .poll(async () => {
          const labels = await page
            .locator('section.board-column')
            .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
          return labels.indexOf('部署中') >= 0 && labels.indexOf('部署中') < labels.indexOf('待验收');
        })
        .toBe(true);

      // Ordinary member does NOT see 管理状态 or + 添加状态列
      await memberCtx.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      const memberPage = await memberCtx.newPage();
      await memberPage.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
      await expect(memberPage.getByRole('button', { name: '管理状态' })).toHaveCount(0);
      await expect(memberPage.getByRole('button', { name: '+ 添加状态列' })).toHaveCount(0);
    } finally {
      await adminCtx.close();
      await memberCtx.close();
    }
  });

  test('2. Board search, quick filters (open ignored), card field persistence, column quick-create & responsive overflow', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
      await expectNoPageOverflow(page);

      // Search
      await page.getByLabel('搜索标题或编号').fill('成员高优需求');
      await page.getByRole('button', { name: '搜索', exact: true }).click();
      await page.waitForURL(/q=/);
      await expect(page.getByRole('link', { name: /成员高优需求/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /管理员逾期高优任务/ })).toHaveCount(0);

      // Clear search
      await page.getByLabel('搜索标题或编号').fill('');
      await page.getByRole('button', { name: '搜索', exact: true }).click();
      await page.waitForURL((url) => !url.searchParams.has('q'));

      // Board quick filters omit 未完成 (open)
      const qfBar = page.getByRole('group', { name: '快捷筛选' });
      await expect(qfBar.getByRole('link', { name: '我负责的' })).toBeVisible();
      await expect(qfBar.getByRole('link', { name: '已逾期' })).toBeVisible();
      await expect(qfBar.getByRole('link', { name: '高优' })).toBeVisible();
      await expect(qfBar.getByRole('link', { name: '未完成' })).toHaveCount(0);

      // Click 我负责的 + 已逾期
      await qfBar.getByRole('link', { name: '我负责的' }).click();
      await page.waitForURL(/qf=mine/);
      await expect(page.getByRole('link', { name: /管理员逾期高优任务/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /成员高优需求/ })).toHaveCount(0);

      await qfBar.getByRole('link', { name: '已逾期' }).click();
      await page.waitForURL(/qf=mine%2Coverdue|qf=mine,overdue/);
      await expect(page.getByRole('link', { name: /管理员逾期高优任务/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /已完成验收任务/ })).toHaveCount(0);

      await qfBar.getByRole('link', { name: '重置' }).click();
      await page.waitForURL((url) => !url.searchParams.has('qf'));

      // Table `open` quick filter does NOT hide completed column on board
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board&qf=open`);
      const doneColumn = page.locator('section.board-column[aria-label="已完成"]');
      await expect(doneColumn).toBeVisible();
      await expect(doneColumn.getByRole('link', { name: /已完成验收任务/ })).toBeVisible();

      // Card field toggle persistence
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
      await expect(page.locator('.board-chip-priority').first()).toBeVisible();
      await page.getByRole('button', { name: '卡片字段' }).click();
      await page.getByRole('checkbox', { name: '优先级' }).uncheck();
      await expect(page.locator('.board-chip-priority')).toHaveCount(0);

      await page.reload();
      await expect(page.locator('.board-chip-priority')).toHaveCount(0);

      await page.getByRole('button', { name: '卡片字段' }).click();
      await page.getByRole('button', { name: '恢复默认' }).click();
      await expect(page.locator('.board-chip-priority').first()).toBeVisible();

      // Column-bottom inline quick-create
      const todoColumn = page.locator('section.board-column[aria-label="未开始"]');
      await todoColumn.getByRole('button', { name: '+ 快速新建' }).click();
      const quickInput = todoColumn.getByLabel('在未开始列快速新建');
      await quickInput.fill('看板快速新建任务');
      await quickInput.press('Enter');
      await expect(page.getByRole('status').filter({ hasText: '看板快速新建任务' })).toBeVisible();
      await expect(todoColumn.getByRole('link', { name: /看板快速新建任务/ })).toBeVisible();

      // Wide 1920x1080 zero-overflow check on board
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });

  test('3. Table CreateItemDialog toast, inline quick-create, quick filters + saved view intersection, and atomic bulk edit', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);
      await expectNoPageOverflow(page);

      // Enhanced CreateItemDialog stays on page with status toast
      await page.getByRole('button', { name: '新建工作项' }).click();
      const createDialog = page.getByRole('dialog', { name: '新建工作项' });
      await expect(createDialog).toBeVisible();
      const createLabelledBy = await createDialog.getAttribute('aria-labelledby');
      expect(createLabelledBy).toBeTruthy();
      await expect(page.locator(`#${createLabelledBy}`)).toHaveText('新建工作项');

      // Focus trap: Tab remains inside CreateItemDialog
      for (let step = 0; step < 12; step += 1) {
        await page.keyboard.press('Tab');
        await expect
          .poll(
            () => createDialog.evaluate((el) => Boolean(document.activeElement && el.contains(document.activeElement))),
            { message: `CreateItemDialog Tab step ${step + 1} escaped dialog` },
          )
          .toBe(true);
      }

      const start = createDialog.getByLabel('开始日期', { exact: true });
      const due = createDialog.getByLabel('截止日期', { exact: true });
      const calendar = page.getByRole('dialog', { name: '排期日历' });
      const today = calendar.getByRole('button', { name: '今天', exact: true });
      await start.click();
      await expect(calendar).toBeVisible();
      await today.click();
      await expect(start).toHaveValue(localTodayIso());
      await today.click();
      await expect(calendar).toBeHidden();
      await expect(due).toHaveValue(localTodayIso());
      await createDialog.getByRole('button', { name: '清除开始' }).click();
      await expect(start).toHaveValue('');
      await expect(due).toHaveValue(localTodayIso());
      await calendar.getByRole('button', { name: '全部清除' }).click();
      await expect(calendar).toBeHidden();
      await expect(due).toHaveValue('');
      await due.click();
      await today.click();
      await expect(calendar).toBeHidden();
      await expect(start).toHaveValue('');
      await createDialog.getByRole('button', { name: '清除截止' }).click();
      await start.click();
      await today.click();
      await createDialog.getByLabel('新建标题').click();
      await expect(calendar).toBeHidden();
      await expect(start).toHaveValue(localTodayIso());
      await expect(due).toHaveValue('');

      await start.fill('2026-12-10');
      await due.click();
      await expect(calendar.locator('[data-day="2026-12-09"] button')).toBeDisabled();
      const endDay = calendar.locator('[data-day="2026-12-14"] button');
      await endDay.hover();
      await expect(calendar.locator('[data-day="2026-12-12"]')).toHaveAttribute('data-selected', 'true');
      await expect(due).toHaveValue('');
      await endDay.click();
      await expect(calendar).toBeHidden();
      await expect(due).toHaveValue('2026-12-14');
      await start.click();
      await calendar.locator('[data-day="2026-12-11"] button').click();
      await expect(calendar).toBeHidden();
      await expect(due).toHaveValue('2026-12-14');

      await due.click();
      await calendar.getByRole('button', { name: '下一月' }).click();
      await calendar.locator('[data-day="2027-01-05"] button').click();
      await expect(calendar).toBeHidden();
      await expect(start).toHaveValue('2026-12-11');
      await expect(due).toHaveValue('2027-01-05');

      // Trigger validation error banner, close, and reopen to verify stale error resets
      await createDialog.getByLabel('新建标题').fill('日期倒挂校验');
      await createDialog.getByLabel('开始日期').fill('2026-12-20');
      await createDialog.getByLabel('截止日期').fill('2026-12-01');
      await createDialog.getByRole('button', { name: '创建', exact: true }).click();
      await expect(createDialog.getByRole('alert')).toBeVisible();
      await expect(createDialog.getByRole('button', { name: '创建', exact: true })).toBeEnabled();
      await page.keyboard.press('Escape');
      await expect(createDialog).toBeHidden();

      await page.getByRole('button', { name: '新建工作项' }).click();
      await expect(createDialog).toBeVisible();
      await expect(createDialog.getByRole('alert')).toHaveCount(0);

      await createDialog.getByLabel('新建标题').fill('弹窗新建需求');
      await pickOption(createDialog, '类型', '需求', true);
      await pickOption(createDialog, '优先级', '高', true);

      // Intercept submit action to verify Escape is ignored while pending
      let releaseCreatePending!: () => void;
      const createPendingGate = new Promise<void>((resolve) => {
        releaseCreatePending = resolve;
      });
      let createIntercepted = false;
      const createRouteMatcher = (url: URL) => url.pathname === `/projects/${projectId}`;
      await page.route(createRouteMatcher, async (route) => {
        const req = route.request();
        if (!createIntercepted && req.method() === 'POST' && req.headers()['next-action']) {
          createIntercepted = true;
          await createPendingGate;
        }
        await route.continue();
      });
      await createDialog.getByRole('button', { name: '创建', exact: true }).click();
      await expect.poll(() => createIntercepted).toBe(true);
      await expect(createDialog.getByRole('button', { name: '创建中...' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(createDialog).toBeVisible();
      releaseCreatePending();
      await expect(createDialog).toBeHidden();
      await page.unroute(createRouteMatcher);
      expect(page.url()).toContain(`/projects/${projectId}?scope=${iterId}`);
      expect(page.url()).not.toContain('/items/');
      const toast = page.getByRole('status').filter({ hasText: '弹窗新建需求' });
      await expect(toast).toBeVisible();
      await expect(toast.getByRole('link', { name: '查看详情' })).toBeVisible();
      await expect(page.getByRole('row', { name: /弹窗新建需求/ })).toBeVisible();

      // Table inline quick-create
      const tableQuickInput = page.getByLabel('快速新建工作项');
      await tableQuickInput.fill('表格行内新建任务');
      await tableQuickInput.press('Enter');
      await expect(page.getByRole('status').filter({ hasText: '表格行内新建任务' })).toBeVisible();
      await expect(page.getByRole('row', { name: /表格行内新建任务/ })).toBeVisible();

      // Saved view filter + quick filter pill intersection
      await page.getByRole('button', { name: /^筛选/ }).click();
      const filterPopover = page.locator('fieldset', { hasText: '类型' });
      await filterPopover.getByRole('checkbox', { name: '任务', exact: true }).check();
      await page.getByRole('button', { name: '应用', exact: true }).click();
      await page.waitForURL(/config=/);

      await page.getByRole('button', { name: '视图' }).click();
      await page.getByLabel('视图名称').fill('仅任务视图');
      await page.getByRole('button', { name: '保存新视图' }).click();
      await page.waitForURL(/view=/);

      // Intersect saved view (types=['task']) with quick filter 我负责的 (qf=mine)
      await page.getByRole('group', { name: '快捷筛选' }).getByRole('link', { name: '我负责的' }).click();
      await page.waitForURL(/qf=mine/);
      await expect(page.getByRole('row', { name: /管理员逾期高优任务/ })).toBeVisible();
      await expect(page.getByRole('row', { name: /成员高优需求/ })).toHaveCount(0);
      await expect(page.getByRole('row', { name: /弹窗新建需求/ })).toHaveCount(0);

      // Reset filters back to all items in iteration
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}`);

      // Contextual bulk edit: status, assignee, priority, archive
      const row1 = page.getByRole('row', { name: /弹窗新建需求/ });
      const row2 = page.getByRole('row', { name: /表格行内新建任务/ });
      await row1.getByRole('checkbox').check();
      await row2.getByRole('checkbox').check();

      const bulkBar = page.getByRole('region', { name: '批量操作' });
      await expect(bulkBar).toContainText('已选 2 项');

      const doingStatus = (await listStatuses(adminActor, projectId)).find((s) => s.name === '进行中')!;
      await pickOption(bulkBar, '批量改状态', doingStatus.name, true);
      await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();
      await expect(row1.getByRole('combobox', { name: '状态', exact: true })).toContainText(doingStatus.name);
      await expect(row2.getByRole('combobox', { name: '状态', exact: true })).toContainText(doingStatus.name);

      await pickOption(bulkBar, '批量改负责人', '开发成员乙', true);
      await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();
      await expect(row1.getByRole('combobox', { name: '负责人', exact: true })).toContainText('开发成员乙');

      await pickOption(bulkBar, '批量改优先级', '紧急', true);
      await expect(page.getByRole('status').filter({ hasText: '已批量更新 2 项' }).last()).toBeVisible();
      await expect(row1.getByRole('combobox', { name: '优先级', exact: true })).toContainText('紧急');

      // Archive 1 row via bulk bar
      await row1.getByRole('checkbox').uncheck();
      await expect(bulkBar).toContainText('已选 1 项');
      await bulkBar.getByRole('button', { name: '批量归档' }).click();
      await expect(page.getByRole('status').filter({ hasText: '已批量归档 1 项' }).last()).toBeVisible();
      await expect(page.getByRole('row', { name: /表格行内新建任务/ })).toHaveCount(0);

      // Wide 1920x1080 zero-overflow check on table
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });

  test('4. Slide-over ItemDetailDrawer from Table & Board, multi-field save + optimistic lock, Escape/goBack preserving filters, standalone page, and invalid ?item=', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      // Open from Table with active qf=mine filter
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&qf=mine`);
      await page.getByRole('link', { name: '管理员逾期高优任务' }).click();
      await page.waitForURL(new RegExp(`item=${mineOverdueId}`));
      expect(page.url()).toContain('qf=mine');

      const drawer = page.getByRole('region', { name: '工作项详情' });
      await expect(drawer).toBeVisible();
      await expectNoPageOverflow(page);

      // Invalid date entry in ItemDetailEditor rolls back on Enter & blur without submitting invalid value
      // Including clearing to empty first, then typing an invalid date (must restore originalDue, not empty!)
      const drawerDueInput = drawer.getByLabel('截止日期', { exact: true });
      const originalDue = await drawerDueInput.inputValue();
      expect(originalDue).not.toBe('');
      await drawerDueInput.fill('');
      await drawerDueInput.fill('2026-02-30');
      await drawerDueInput.blur();
      await expect(drawerDueInput).toHaveValue(originalDue);
      await expect(drawer.getByRole('alert')).toHaveCount(0);
      await drawerDueInput.fill('2026-02-30');
      await drawerDueInput.press('Enter');
      await expect(drawerDueInput).toHaveValue(originalDue);
      await expect(drawer.getByRole('alert')).toHaveCount(0);
      await drawerDueInput.fill('abc');
      await drawerDueInput.blur();
      await expect(drawerDueInput).toHaveValue(originalDue);
      await expect(drawer.getByRole('alert')).toHaveCount(0);

      // Calendar popover opened inside ItemDetailDrawer must layer above the Sheet (z-[70] > z-[60]) and be clickable
      const drawerDueCalendarTrigger = drawerDueInput.locator('..').getByRole('button', { name: '打开日历' });
      await drawerDueCalendarTrigger.click();
      const drawerCalendarPopover = page.locator('[data-slot="popover-content"]').last();
      await expect(drawerCalendarPopover).toBeVisible();
      await drawerCalendarPopover.getByRole('button', { name: '今天', exact: true }).click();
      await expect(drawerCalendarPopover).toBeHidden();
      // Restore original due date before saving
      await drawerDueInput.fill(originalDue);
      await drawerDueInput.blur();
      await expect(drawerDueInput).toHaveValue(originalDue);

      // Multi-field save
      await drawer.getByLabel('标题', { exact: true }).fill('管理员逾期高优任务（已更新）');
      await drawer.getByRole('textbox', { name: '详情描述' }).fill('Phase A 抽屉多字段编辑验证');
      await pickOption(drawer, '优先级', '高', true);
      await drawer.getByRole('button', { name: '保存工作项' }).click();
      await expect(drawer.getByRole('status')).toContainText('已保存工作项');

      // Optimistic lock conflict: mutate server-side while drawer holds previous version
      // Reload the saved drawer so the first save's background refresh cannot pick up the external edit.
      await page.reload();
      const latest = await getItem(adminActor, projectId, mineOverdueId);
      await expect(drawer.locator('.item-drawer-header .app-chip')).toHaveCount(0);
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue(latest.title);
      await editItem(adminActor, projectId, mineOverdueId, latest.version, {
        title: '外部并发修改标题',
      });
      await drawer.getByLabel('标题', { exact: true }).fill('抽屉滞后版本提交');
      await drawer.getByRole('button', { name: '保存工作项' }).click();
      await expect(drawer.getByRole('alert')).toContainText('工作项已更改');
      expect((await getItem(adminActor, projectId, mineOverdueId)).title).toBe('外部并发修改标题');

      // Unsaved conflict draft prompts before Escape closes drawer, preserving qf=mine
      await page.keyboard.press('Escape');
      const discardDialog = page.getByRole('alertdialog', { name: '放弃未保存的修改？' });
      await expect(discardDialog).toBeVisible();
      await discardDialog.getByRole('button', { name: '放弃修改' }).click();
      await expect(discardDialog).toHaveCount(0);
      await page.waitForURL((url) => !url.searchParams.has('item'));
      await expect(drawer).toBeHidden();
      expect(page.url()).toContain('qf=mine');

      // Re-open & page.goBack() closes drawer cleanly
      await page.getByRole('link', { name: '外部并发修改标题' }).click();
      await page.waitForURL(new RegExp(`item=${mineOverdueId}`));
      await expect(drawer).toBeVisible();
      await page.goBack();
      await page.waitForURL((url) => !url.searchParams.has('item'));
      await expect(drawer).toBeHidden();

      // Inline invalid date entry in WorkTable rolls back on Enter & blur without saving or alerting
      const targetRow = page.getByRole('row', { name: /外部并发修改标题/ });
      const inlineDueInput = targetRow.getByLabel('截止日期', { exact: true });
      const inlineOriginalDue = await inlineDueInput.inputValue();
      await inlineDueInput.fill('2026-02-30');
      await inlineDueInput.press('Enter');
      await expect(inlineDueInput).toHaveValue(inlineOriginalDue);
      await inlineDueInput.fill('abc');
      await inlineDueInput.blur();
      await expect(inlineDueInput).toHaveValue(inlineOriginalDue);
      await expect(page.locator('main').getByRole('alert')).toHaveCount(0);

      // Inline edit in table while drawer is closed, then reopen drawer to verify fresh state (no stale cache)
      const versionBeforeInline = (await getItem(adminActor, projectId, mineOverdueId)).version;
      await pickOption(targetRow, '优先级', '低', true);
      await expect(targetRow.getByRole('combobox', { name: '优先级', exact: true })).toContainText('低');
      await expect
        .poll(async () => (await getItem(adminActor, projectId, mineOverdueId)).version)
        .toBe(versionBeforeInline + 1);

      await page.getByRole('link', { name: '外部并发修改标题' }).click();
      await page.waitForURL(new RegExp(`item=${mineOverdueId}`));
      await expect(drawer).toBeVisible();
      expect((await getItem(adminActor, projectId, mineOverdueId)).version).toBe(versionBeforeInline + 1);
      await expect(drawer.locator('.item-drawer-header .app-chip')).toHaveCount(0);
      await expect(drawer.getByRole('combobox', { name: '优先级', exact: true })).toContainText('低');
      await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue('外部并发修改标题');
      await drawer.getByRole('button', { name: '关闭' }).click();
      await page.waitForURL((url) => !url.searchParams.has('item'));
      await expect(drawer).toBeHidden();

      // Open from Board and navigate to standalone page via 独立页打开 ↗
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&tab=board`);
      await page.getByRole('link', { name: /成员高优需求/ }).click();
      await page.waitForURL(new RegExp(`item=${memberHighId}`));
      const boardDrawer = page.getByRole('dialog');
      await expect(boardDrawer).toBeVisible();

      // Focus trap on modal Sheet (board overlay): repeated Tab / Shift+Tab must remain inside the dialog
      await expect
        .poll(() =>
          boardDrawer.evaluate((dialog) => Boolean(document.activeElement && dialog.contains(document.activeElement))),
        )
        .toBe(true);
      for (let step = 0; step < 25; step += 1) {
        await page.keyboard.press('Tab');
        await expect
          .poll(
            () =>
              boardDrawer.evaluate((dialog) =>
                Boolean(document.activeElement && dialog.contains(document.activeElement)),
              ),
            { message: `Tab step ${step + 1} escaped dialog` },
          )
          .toBe(true);
      }
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press('Shift+Tab');
        await expect
          .poll(
            () =>
              boardDrawer.evaluate((dialog) =>
                Boolean(document.activeElement && dialog.contains(document.activeElement)),
              ),
            { message: `Shift+Tab step ${step + 1} escaped dialog` },
          )
          .toBe(true);
      }

      // Check 1920x1080 drawer overflow before navigating away
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      await page.setViewportSize({ width: 1280, height: 800 });

      await boardDrawer.getByRole('link', { name: /独立页打开/ }).click();
      await page.waitForURL(new RegExp(`/projects/${projectId}/items/${memberHighId}$`));
      await expect(page.getByRole('heading', { level: 1 })).toContainText('成员高优需求');

      // Invalid ?item= param safely dismisses without crash or open detail panel
      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&item=00000000-0000-4000-8000-000000000000`);
      await expect(page.locator('.work-table')).toBeVisible();
      await expect(page.getByRole('region', { name: '工作项详情' })).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.goto(`${web!.url}/projects/${projectId}?scope=${iterId}&item=not-a-uuid`);
      await expect(page.locator('.work-table')).toBeVisible();
      await expect(page.getByRole('region', { name: '工作项详情' })).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('5. Changes page quick presets, date picker inputs, invalid range alert, and responsive overflow', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}/changes?scope=${iterId}`);
      await expectNoPageOverflow(page);
      await expect(page.locator('.report-tz-badge')).toContainText('本地时区');

      const presetGroup = page.getByRole('group', { name: '快捷时间范围' });
      await expect(presetGroup.getByRole('button', { name: '今天' })).toBeVisible();
      await expect(presetGroup.getByRole('button', { name: '近 7 天' })).toBeVisible();
      await expect(presetGroup.getByRole('button', { name: '本周' })).toBeVisible();
      await expect(presetGroup.getByRole('button', { name: '当前迭代' })).toBeVisible();
      await expect(presetGroup.getByRole('button', { name: '自定义' })).toBeVisible();

      // Click 今天 preset -> valid [from, to) URL
      await presetGroup.getByRole('button', { name: '今天' }).click();
      await page.waitForURL(/from=.*T00%3A00%3A00/);
      await expect(presetGroup.getByRole('button', { name: '今天' })).toHaveAttribute('aria-pressed', 'true');
      const todayUrl = new URL(page.url());
      expect(todayUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00[+-]\d{2}:\d{2}$/);
      expect(todayUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00[+-]\d{2}:\d{2}$/);

      // Click 近 7 天 preset
      await presetGroup.getByRole('button', { name: '近 7 天' }).click();
      await expect(presetGroup.getByRole('button', { name: '近 7 天' })).toHaveAttribute('aria-pressed', 'true');

      // Click 当前迭代 preset -> aligns with iteration startsOn / endsOn
      await presetGroup.getByRole('button', { name: '当前迭代' }).click();
      await expect(presetGroup.getByRole('button', { name: '当前迭代' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('开始日期')).toHaveValue(iterStartsOn);
      await expect(page.getByLabel('结束日期')).toHaveValue(iterEndsOn);

      // Verify events render for this range
      await expect(page.locator('.report-events-table')).toBeVisible();

      // Wide 1920x1080 zero-overflow check + dual-month DateRangePicker popover selection on Changes page
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);

      const urlBeforeCalendar = page.url();
      await page.getByRole('button', { name: '打开日期范围日历' }).click();
      const calendarDialog = page.getByRole('dialog', { name: '选择日期范围' });
      await expect(calendarDialog).toBeVisible();
      await expect(calendarDialog).toHaveAttribute('data-months', '2');
      await expect(calendarDialog.locator('table')).toHaveCount(2);
      await expectNoPageOverflow(page);

      const monthDays = calendarDialog.locator('tbody td:not([data-outside="true"]) button');
      await monthDays.nth(3).click();
      await monthDays.nth(7).click();
      await calendarDialog.getByRole('button', { name: '应用', exact: true }).click();
      await expect(calendarDialog).toBeHidden();
      await page.waitForURL(
        (url) => url.href !== urlBeforeCalendar && url.searchParams.has('from') && url.searchParams.has('to'),
      );
      const calendarUrl = new URL(page.url());
      expect(calendarUrl.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00[+-]\d{2}:\d{2}$/);
      expect(calendarUrl.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00[+-]\d{2}:\d{2}$/);

      // Desktop 1280x800 opens dual-month calendar popover, and end-date icon button cleanly closes it
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole('button', { name: '打开日期范围日历' }).click();
      await expect(calendarDialog).toBeVisible();
      await expect(calendarDialog).toHaveAttribute('data-months', '2');
      await expect(calendarDialog.locator('table')).toHaveCount(2);

      // Keyboard focus inside Calendar must not stack a native/Tailwind outline onto --ws-focus-ring
      const firstCalDay = calendarDialog.locator('tbody td:not([data-outside="true"]) button').first();
      await firstCalDay.focus();
      await page.keyboard.press('ArrowRight');
      const focusedDayOutline = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el ? getComputedStyle(el).outlineStyle : null;
      });
      expect(focusedDayOutline).toBe('none');

      await page.getByRole('button', { name: '展开日期范围日历' }).click();
      await expect(calendarDialog).toBeHidden();

      // Cross-month selection on dual-month calendar must not double-highlight outside days or collapse column alignment
      await page.getByLabel('开始日期').fill('2026-12-28');
      await page.getByLabel('开始日期').blur();
      await page.getByLabel('结束日期').fill('2027-01-03');
      await page.getByLabel('结束日期').blur();
      await page.getByRole('button', { name: '打开日期范围日历' }).click();
      await expect(calendarDialog).toBeVisible();
      await expect(calendarDialog.locator('td[data-outside="true"][data-selected="true"]:visible')).toHaveCount(0);
      await expect(calendarDialog.locator('td[data-outside="true"] button')).toHaveCount(0);
      const janTable = calendarDialog.locator('table').nth(1);
      const janFridayHeader = janTable.locator('thead th').nth(4);
      const janFirstCell = janTable.locator('td[data-day="2027-01-01"]');
      const [friBox, janFirstBox] = await Promise.all([janFridayHeader.boundingBox(), janFirstCell.boundingBox()]);
      expect(friBox).not.toBeNull();
      expect(janFirstBox).not.toBeNull();
      expect(Math.abs(janFirstBox!.x - friBox!.x)).toBeLessThanOrEqual(2);
      await page.keyboard.press('Escape');
      await expect(calendarDialog).toBeHidden();

      // Keyboard focus on date input must not show an inner rectangular boxShadow inside rounded shell
      await page.getByLabel('开始日期').focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      const inputFocusShadow = await page.getByLabel('开始日期').evaluate((el) => getComputedStyle(el).boxShadow);
      const hasVisibleFocusShadow =
        inputFocusShadow !== 'none' &&
        inputFocusShadow.split(/,(?![^(]*\))/).some((layer) => layer.trim() !== 'rgba(0, 0, 0, 0) 0px 0px 0px 0px');
      expect(hasVisibleFocusShadow).toBe(false);

      // Wide 1920px end-date trigger anchors popover below end-date input without covering it
      await page.setViewportSize(wideDesktop);
      await page.getByRole('button', { name: '展开日期范围日历' }).click();
      await expect(calendarDialog).toBeVisible();
      const endInputBox = await page.getByLabel('结束日期').boundingBox();
      const endPopBox = await calendarDialog.boundingBox();
      expect(endInputBox).not.toBeNull();
      expect(endPopBox).not.toBeNull();
      expect(endPopBox!.y).toBeGreaterThanOrEqual(endInputBox!.y + endInputBox!.height - 1);
      await page.keyboard.press('Escape');
      await expect(calendarDialog).toBeHidden();
      await page.setViewportSize({ width: 1280, height: 800 });

      // Invalid date range via date picker inputs shows role="alert"
      await page.getByLabel('开始日期').fill('2026-12-10');
      await page.getByLabel('结束日期').fill('2026-12-01');
      await page.getByRole('button', { name: '查询变更', exact: true }).click();
      const alert = page.locator('main').getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toHaveClass(/ws-alert/);

      // Backlog scope does not show 当前迭代 preset
      await page.goto(`${web!.url}/projects/${projectId}/changes?scope=backlog`);
      await expect(presetGroup.getByRole('button', { name: '当前迭代' })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });
});

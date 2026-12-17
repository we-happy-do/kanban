import { desktopViewports } from './evidence-routes';
import { expect, test } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'Workspace style password 2026!';

test.describe.serial('P1 workspace layout, desktop scrolling, and permission matrix', () => {
  const normalPriorityMatch = '迭代核心任务（普通优先级）';
  const highPriorityNonmatch = '迭代次要任务（高优先级）';
  const sidePanelExtraA = '并排详情辅选任务甲';
  const sidePanelExtraB = '并排详情辅选任务乙';
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let root: { kind: 'user'; userId: string };
  let adminActor: typeof root;
  let adminSecret = '';
  let memberSecret = '';
  let projectUrl = '';
  let projectId = '';
  let activeIterId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'ws_root', displayName: '工作区管理员', password })),
      };
      const admin = await createAccount(root, { login: 'ws_admin', displayName: '项目管理员' });
      const member = await createAccount(root, { login: 'ws_member', displayName: '普通成员' });
      const signIn = async (loginName: string, credential: string) =>
        changePassword((await login(loginName, credential)).secret, password);
      adminSecret = (await signIn('ws_admin', admin.credential)).secret;
      memberSecret = (await signIn('ws_member', member.credential)).secret;

      adminActor = { kind: 'user' as const, userId: admin.userId };
      const project = await createProject(root, { code: 'WSP', name: '工作台样式验收', adminUserId: admin.userId });
      await setProjectMembership(adminActor, project.id, member.userId, 'member');

      const activeIter = await saveIteration(adminActor, project.id, {
        name: '当前迭代',
        startsOn: '2026-11-01',
        endsOn: '2026-11-14',
      });
      const archivedIter = await saveIteration(adminActor, project.id, {
        name: '归档迭代',
        startsOn: '2026-10-01',
        endsOn: '2026-10-14',
      });
      activeIterId = activeIter.id;

      await createItem(adminActor, project.id, {
        title: '待办池验证工作项',
        scope: { kind: 'backlog' },
        priority: 'normal',
      });
      await createItem(adminActor, project.id, {
        title:
          '迭代核心任务：验证冻结标题列与宽表横向滚动展示效果，这是一个超长标题用于测试省略号截断不会遮挡其他列内容',
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'high',
        assigneeId: member.userId,
        dueDate: '2026-11-10',
      });
      await createItem(adminActor, project.id, {
        title: normalPriorityMatch,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'normal',
        dueDate: '2026-11-10',
      });
      await createItem(adminActor, project.id, {
        title: highPriorityNonmatch,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'high',
        dueDate: '2026-11-10',
      });
      await createItem(adminActor, project.id, {
        title: sidePanelExtraA,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'normal',
        dueDate: '2026-11-11',
      });
      await createItem(adminActor, project.id, {
        title: sidePanelExtraB,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        priority: 'low',
        dueDate: '2026-11-12',
      });
      await createItem(adminActor, project.id, {
        title: '历史归档只读项',
        scope: { kind: 'iteration', iterationId: archivedIter.id },
        priority: 'low',
      });
      await setIterationArchived(adminActor, project.id, archivedIter.id, true);

      web = await startTestWeb();
      projectId = project.id;
      projectUrl = `${web.url}/projects/${project.id}`;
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

  test('desktop 1280x800: wide table with workspace rail and seamless shared header across 4 tabs', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const header = page.locator('.ws-header');
    await expect(header).toBeVisible();
    await expect(header).toContainText('工作台样式验收');
    await expect(header).toContainText('WSP');
    await expect(
      page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '当前项目' }),
    ).toHaveAttribute('aria-current', 'page');

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();
    const tableBox = await tableScroll.boundingBox();
    expect(tableBox).not.toBeNull();
    expect(tableBox!.width).toBeGreaterThanOrEqual(1280 * 0.85);

    const title = page.getByRole('link', { name: /迭代核心任务：/ });
    const row = page.getByRole('row').filter({ has: title });
    const actions = row.locator('.work-title-edit-btn');
    const titleWidth = () => title.evaluate((el) => el.clientWidth);
    await header.hover();
    await expect(actions).toHaveCount(2);
    await expect(actions.first()).toHaveCSS('opacity', '0');
    const fullWidth = await titleWidth();
    await row.locator('.work-cell-number').hover();
    await expect(actions.first()).toHaveCSS('opacity', '1');
    await expect(actions.last()).toHaveCSS('opacity', '1');
    expect(await titleWidth()).toBeLessThan(fullWidth);
    await header.hover();
    expect(await titleWidth()).toBe(fullWidth);
    await title.focus();
    await page.keyboard.press('Tab');
    await expect(actions.first()).toBeFocused();
    await expect(actions.first()).toHaveCSS('opacity', '1');

    const tabs = ['看板', '成员统计', '变更记录', '表格'] as const;
    for (const tabName of tabs) {
      await page
        .getByRole('navigation', { name: '项目视图' })
        .getByRole('link', { name: tabName, exact: true })
        .click();
      await expect(header).toBeVisible();
      await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('当前迭代');
      await expect(
        page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: tabName, exact: true }),
      ).toHaveAttribute('aria-current', 'page');
      await expect(
        page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '当前项目' }),
      ).toHaveAttribute('aria-current', 'page');
    }
  });

  for (const viewport of desktopViewports) {
    test(`项目管理员与工作区管理员分离，旧项目失权回退项目库（${viewport.width}×${viewport.height}）`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize(viewport);
      const projectPath = `/projects/${projectId}`;
      const loginName = `ws_temp_${viewport.width}`;
      const member = await createAccount(root, { login: loginName, displayName: '临时项目成员' });
      await changePassword((await login(loginName, member.credential)).secret, password);
      await setProjectMembership(adminActor, projectId, member.userId, 'member');
      // 换号会撤销当前会话，不能复用其它回归用例的管理员凭据。
      const session = await login('ws_admin', password);
      await context.addCookies([{ name: SESSION_COOKIE, value: session.secret, url: web!.url }]);
      await page.goto(projectUrl);
      const rail = page.getByRole('navigation', { name: '工作区导航' });
      await expect(rail).toHaveCSS('width', '76px');
      const current = rail.getByRole('link', { name: '当前项目' });
      const admin = rail.getByRole('link', { name: '工作区管理' });
      await expect(admin).toHaveCount(0);
      await expect(current).toHaveAttribute('href', projectPath);
      await rail.getByRole('link', { name: '工作台' }).click();
      await expect(page).toHaveURL(`${web!.url}/my-tasks`);
      await expect(current).toHaveAttribute('href', projectPath);
      await rail.getByRole('button', { name: '账户菜单' }).click();
      await page.getByRole('button', { name: '退出登录' }).click();
      await expect(page).toHaveURL(`${web!.url}/login`);
      await expect(rail).toHaveCount(0);
      await page.getByLabel('登录名').fill(loginName);
      await page.getByLabel('密码或临时凭据').fill(password);
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await expect(rail).toBeVisible();
      await rail.getByRole('link', { name: '工作台' }).click();
      await expect(page).toHaveURL(`${web!.url}/my-tasks`);
      await expect(current).toHaveAttribute('href', '/projects');
      await current.click();
      await expect(page).toHaveURL(`${web!.url}/projects`);
      await page.goto(projectUrl);
      await rail.getByRole('link', { name: '工作台' }).click();
      await expect(page).toHaveURL(`${web!.url}/my-tasks`);
      await expect(current).toHaveAttribute('href', projectPath);
      await setProjectMembership(adminActor, projectId, member.userId, null);
      await page.reload();
      await expect(rail).toBeVisible();
      await expect(admin).toHaveCount(0);
      await expect(current).toHaveAttribute('href', '/projects');
      await current.click();
      await expect(page).toHaveURL(`${web!.url}/projects`);
    });

    test(`禁用会话存储时仅在项目内保留当前入口（${viewport.width}×${viewport.height}）`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await context.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      await page.addInitScript(() => {
        Object.defineProperty(window, 'sessionStorage', {
          get() {
            throw new DOMException('会话存储不可用', 'SecurityError');
          },
        });
      });
      await page.goto(projectUrl);
      const rail = page.getByRole('navigation', { name: '工作区导航' });
      const current = rail.getByRole('link', { name: '当前项目' });
      await expect(current).toHaveAttribute('href', `/projects/${projectId}`);
      await rail.getByRole('link', { name: '工作台' }).click();
      await expect(rail.getByRole('link', { name: '工作台' })).toHaveAttribute('aria-current', 'page');
      await expect(current).toHaveAttribute('href', '/projects');
    });

    test(`V1 三视图查询往返（${viewport.width}×${viewport.height}）`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      await page.goto(`${projectUrl}?scope=${activeIterId}`);

      const normalMatch = page.getByText(normalPriorityMatch);
      const highNonmatch = page.getByText(highPriorityNonmatch);
      await expect(normalMatch).toBeVisible();
      await expect(highNonmatch).toBeVisible();

      const search = '迭代核心任务';
      await page.getByRole('searchbox', { name: '搜索标题或编号' }).fill(search);
      await page.getByRole('button', { name: '搜索', exact: true }).click();
      await expect(page).toHaveURL((url) => url.searchParams.get('q') === search);

      const highPriority = page
        .getByRole('group', { name: '快捷筛选' })
        .getByRole('link', { name: '高优', exact: true });
      await highPriority.click();
      await expect(highPriority).toHaveAttribute('aria-current', 'true');

      const viewNav = page.getByRole('navigation', { name: '项目视图' });
      const titlePattern = /迭代核心任务：/;
      const taskTitle = page.getByText(titlePattern);
      const expectQuery = () => {
        const url = new URL(page.url());
        expect(url.searchParams.get('scope')).toBe(activeIterId);
        expect(url.searchParams.get('q')).toBe(search);
        expect(url.searchParams.get('qf')).toBe('high');
      };

      const views = [
        { view: '看板', task: page.getByRole('link', { name: titlePattern }) },
        { view: '时间线', task: taskTitle.first() },
        { view: '表格', task: taskTitle },
      ];
      for (const { view, task } of views) {
        const tab = viewNav.getByRole('link', { name: view, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-current', 'page');
        expectQuery();
        await expect(task).toBeVisible();
        await expect(normalMatch).toHaveCount(0);
        await expect(highNonmatch).toHaveCount(0);
      }

      await page.reload();
      expectQuery();
      await expect(taskTitle).toHaveCount(1);
      await expect(taskTitle).toBeVisible();
      await expect(normalMatch).toHaveCount(0);
      await expect(highNonmatch).toHaveCount(0);
    });

    test(`宽表打开详情后可继续操作（${viewport.width}×${viewport.height}）`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      await page.goto(`${projectUrl}?scope=${activeIterId}`);

      await page.getByRole('button', { name: '更多', exact: true }).click();
      const moreDialog = page.getByRole('dialog');
      await expect(moreDialog).toBeVisible();
      await moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true }).check();
      const showColumnButtons = moreDialog.getByRole('button', { name: /^显示/ });
      while ((await showColumnButtons.count()) > 0) {
        await showColumnButtons.first().click();
      }
      await moreDialog.getByRole('button', { name: '应用', exact: true }).click();
      await expect(moreDialog).toHaveCount(0);

      const pinnedTitleCell = page.locator('.work-table-body .work-table-td.work-table-pinned').first();
      await expect(pinnedTitleCell).toBeVisible();

      const headers = page.locator('.work-table-head .work-table-th');
      const selectedColumns = await headers.allTextContents();
      const trigger = page.getByRole('link', { name: /迭代核心任务：/ });
      await expect(trigger).toBeVisible();
      await trigger.click();

      const panel = page.getByRole('region', { name: '工作项详情' });
      await expect(panel).toBeVisible();
      const title = panel.getByLabel('标题', { exact: true });
      await expect(title).toHaveValue(/迭代核心任务：/);
      await expect(headers).toHaveText(selectedColumns);
      const scroll = panel.locator('.item-detail-scroll');
      const save = panel.getByRole('button', { name: '保存工作项' });
      const description = panel.getByRole('textbox', { name: '详情描述', exact: true });
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect(panel.getByLabel('负责人', { exact: true }).first()).toBeInViewport({ ratio: 1 });
      const due = panel.getByLabel('截止日期', { exact: true });
      await expect(due).toBeInViewport({ ratio: 1 });
      expect((await due.boundingBox())!.y).toBeLessThan((await description.boundingBox())!.y);
      for (const area of [title, scroll]) {
        expect(await area.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        expect(await area.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      }
      const firstTab = panel.getByRole('tab', { name: '详情描述' });
      await firstTab.press('ArrowRight');
      await expect(panel.getByRole('tab', { name: /子任务与关联/, selected: true })).toBeFocused();
      await page.keyboard.press('Home');
      await expect(firstTab).toBeFocused();
      const original = await title.inputValue();
      await title.focus();
      await page.keyboard.press('Enter');
      await expect(title).toHaveValue(original);
      await expect(save).toBeDisabled();
      await panel.getByLabel('负责人', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(panel.getByLabel('类型', { exact: true })).toBeFocused();
      await panel.getByLabel('预估人天', { exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(panel.getByLabel('开始日期', { exact: true })).toBeFocused();
      await title.fill('长'.repeat(240));
      expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(save).toBeEnabled();
      const archiveBtn = panel.getByRole('button', { name: '归档工作项' });
      await expect(archiveBtn).toBeDisabled();
      await expect(archiveBtn).toHaveAttribute('title', '请先保存或放弃当前修改后再归档');
      await scroll.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await expect(save).toBeInViewport({ ratio: 1 });
      await title.fill(original);
      await scroll.evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(save).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      await page
        .locator('.work-table-body .work-table-row', { hasText: sidePanelExtraA })
        .getByRole('checkbox')
        .check();
      await page
        .locator('.work-table-body .work-table-row', { hasText: sidePanelExtraB })
        .getByRole('checkbox')
        .check();
      const bulkBar = page.getByRole('region', { name: '批量操作' });
      await expect(bulkBar).toContainText('已选 2 项');
      await expect(panel).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      // BulkActionBar and its controls must not clip past toolbar or collide with inline detail panel
      const panelBox = (await panel.boundingBox())!;
      const toolbarBox = (await page.getByRole('toolbar', { name: '表格工具栏' }).boundingBox())!;
      const bulkBarBox = (await bulkBar.boundingBox())!;
      expect(bulkBarBox.x).toBeGreaterThanOrEqual(toolbarBox.x - 1);
      expect(bulkBarBox.x + bulkBarBox.width).toBeLessThanOrEqual(panelBox.x + 1);
      for (const btnName of ['批量编辑…', '迁移…', '批量归档', '取消选择']) {
        const btnBox = (await bulkBar.getByRole('button', { name: btnName, exact: true }).boundingBox())!;
        expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(panelBox.x + 1);
      }

      // Single top-level selection shows 新建子任务 alongside BulkActionBar without clipping
      const extraBCheck = page
        .locator('.work-table-body .work-table-row', { hasText: sidePanelExtraB })
        .getByRole('checkbox');
      await extraBCheck.uncheck();
      await expect(bulkBar).toContainText('已选 1 项');
      const createSubtaskBox = (await page.getByRole('button', { name: '新建子任务', exact: true }).boundingBox())!;
      const clearBtnBox = (await bulkBar.getByRole('button', { name: '取消选择', exact: true }).boundingBox())!;
      expect(createSubtaskBox.x + createSubtaskBox.width).toBeLessThanOrEqual(panelBox.x + 1);
      expect(clearBtnBox.x + clearBtnBox.width).toBeLessThanOrEqual(panelBox.x + 1);

      // Single Escape while focus is outside detail closes only inline detail, preserving bulk selection; second Escape clears selection
      await extraBCheck.focus();
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(bulkBar).toBeVisible();
      await expect(bulkBar).toContainText('已选 1 项');
      await page.keyboard.press('Escape');
      await expect(bulkBar).toHaveCount(0);

      await trigger.click();
      await expect(panel).toBeVisible();

      const tableScroll = page.locator('.work-table-scroll');
      const titleResizeHandle = page.getByRole('separator', { name: '调整标题列宽' }).first();
      const needsOverflow = await tableScroll.evaluate((el) => el.scrollWidth <= el.clientWidth);
      if (needsOverflow) {
        await titleResizeHandle.focus();
        for (let step = 0; step < 8; step += 1) {
          await page.keyboard.press('Shift+ArrowRight');
        }
      }
      const containerLeft = (await tableScroll.boundingBox())!.x;
      const scrolledLeft = await tableScroll.evaluate((el) => {
        el.scrollLeft = Math.min(200, el.scrollWidth - el.clientWidth);
        return el.scrollLeft;
      });
      expect(scrolledLeft).toBeGreaterThan(0);
      const pinnedLeft = (await pinnedTitleCell.boundingBox())!.x;
      expect(Math.abs(pinnedLeft - containerLeft)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (needsOverflow) {
        await titleResizeHandle.focus();
        await page.keyboard.press('Home');
      }

      await panel.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(panel).toHaveCount(0);
      const afterClose = await tableScroll.evaluate((el) => ({
        scrollLeft: el.scrollLeft,
        maxScrollLeft: Math.max(0, el.scrollWidth - el.clientWidth),
      }));
      expect(afterClose.scrollLeft).toBe(Math.min(scrolledLeft, afterClose.maxScrollLeft));
      await expect(trigger).toBeFocused();
    });
  }

  test('desktop 1280x800: no page horizontal overflow, toolbar, in-viewport popovers, scrollable table with sticky title', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    const tableScroll = page.locator('.work-table-scroll');
    await expect(tableScroll).toBeVisible();

    const checkNoPageOverflow = async () => {
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    };

    await checkNoPageOverflow();

    // Toolbar fits the viewport
    const toolbar = page.getByRole('toolbar', { name: '表格工具栏' });
    const toolbarBox = await toolbar.boundingBox();
    expect(toolbarBox).not.toBeNull();
    expect(toolbarBox!.x + toolbarBox!.width).toBeLessThanOrEqual(1280);

    // Filter popover stays within viewport bounds (x & y), including when scrolled
    await page.getByRole('button', { name: /^筛选/ }).click();
    const filterDialog = page.getByRole('dialog');
    await expect(filterDialog).toBeVisible();
    const filterBox = await filterDialog.boundingBox();
    expect(filterBox).not.toBeNull();
    expect(filterBox!.x).toBeGreaterThanOrEqual(0);
    expect(filterBox!.x + filterBox!.width).toBeLessThanOrEqual(1280);
    expect(filterBox!.y).toBeGreaterThanOrEqual(0);
    expect(filterBox!.y + filterBox!.height).toBeLessThanOrEqual(800);
    await checkNoPageOverflow();
    await page.keyboard.press('Escape');
    await expect(filterDialog).toHaveCount(0);

    // Scrolled desktop viewport
    await page.evaluate(() => window.scrollTo(0, 120));
    await page.getByRole('button', { name: /^筛选/ }).click();
    await expect(filterDialog).toBeVisible();
    const scrolledFilterBox = await filterDialog.boundingBox();
    expect(scrolledFilterBox).not.toBeNull();
    expect(scrolledFilterBox!.x).toBeGreaterThanOrEqual(0);
    expect(scrolledFilterBox!.x + scrolledFilterBox!.width).toBeLessThanOrEqual(1280);
    expect(scrolledFilterBox!.y).toBeGreaterThanOrEqual(0);
    expect(scrolledFilterBox!.y + scrolledFilterBox!.height).toBeLessThanOrEqual(800);
    await checkNoPageOverflow();
    await page.keyboard.press('Escape');
    await expect(filterDialog).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));

    // More popover stays within viewport bounds and enables frozen title column
    await page.getByRole('button', { name: '更多', exact: true }).click();
    const moreDialog = page.getByRole('dialog');
    await expect(moreDialog).toBeVisible();
    const moreBox = await moreDialog.boundingBox();
    expect(moreBox).not.toBeNull();
    expect(moreBox!.x).toBeGreaterThanOrEqual(0);
    expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(1280);
    expect(moreBox!.y).toBeGreaterThanOrEqual(0);
    expect(moreBox!.y + moreBox!.height).toBeLessThanOrEqual(800);
    await checkNoPageOverflow();

    await moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true }).check();
    await moreDialog.getByRole('button', { name: '应用', exact: true }).click();

    const pinnedTitleCell = page.locator('.work-table-body .work-table-td.work-table-pinned').first();
    await expect(pinnedTitleCell).toBeVisible();

    // Widen title column via keyboard resize handle to verify horizontal scroll keeps frozen title pinned
    const titleResizeHandle = page.getByRole('separator', { name: '调整标题列宽' }).first();
    await titleResizeHandle.focus();
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Shift+ArrowRight');
    }

    // Table container scrolls horizontally while frozen title column stays fixed at left edge
    const scrollMetrics = await tableScroll.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollMetrics.scrollWidth).toBeGreaterThan(scrollMetrics.clientWidth);

    const containerLeft = (await tableScroll.boundingBox())!.x;
    const firstScroll = await tableScroll.evaluate((el) => {
      el.scrollLeft = Math.min(80, el.scrollWidth - el.clientWidth);
      return el.scrollLeft;
    });
    expect(firstScroll).toBeGreaterThan(0);
    const stickyLeftAtFirst = (await pinnedTitleCell.boundingBox())!.x;
    expect(Math.abs(stickyLeftAtFirst - containerLeft)).toBeLessThanOrEqual(2);

    const secondScroll = await tableScroll.evaluate((el) => {
      el.scrollLeft = Math.min(260, el.scrollWidth - el.clientWidth);
      return el.scrollLeft;
    });
    expect(secondScroll).toBeGreaterThan(firstScroll);
    const stickyLeftAtSecond = (await pinnedTitleCell.boundingBox())!.x;
    expect(Math.abs(stickyLeftAtSecond - stickyLeftAtFirst)).toBeLessThanOrEqual(1);
    await titleResizeHandle.focus();
    await page.keyboard.press('Home');
    await checkNoPageOverflow();

    // Reporting pages wrap wide tables in .ws-scroll-x without page overflow
    await page
      .getByRole('navigation', { name: '项目视图' })
      .getByRole('link', { name: '成员统计', exact: true })
      .click();
    await expect(page).toHaveURL(/\/stats/);
    await expect(page.locator('.ws-scroll-x table')).toBeVisible();
    await checkNoPageOverflow();

    await page
      .getByRole('navigation', { name: '项目视图' })
      .getByRole('link', { name: '变更记录', exact: true })
      .click();
    await expect(page).toHaveURL(/\/changes/);
    const changesScroll = page.locator('.ws-scroll-x').last();
    await expect(changesScroll.locator('table')).toBeVisible();
    await checkNoPageOverflow();
    const changesMetrics = await changesScroll.evaluate((el) => {
      el.scrollLeft = 80;
      return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft };
    });
    expect(changesMetrics.scrollWidth).toBeGreaterThanOrEqual(changesMetrics.clientWidth);
    if (changesMetrics.scrollWidth > changesMetrics.clientWidth) {
      expect(changesMetrics.scrollLeft).toBeGreaterThan(0);
    }
  });

  test('popover keyboard Tab-out, More draft reset on CSV export, and CreateItemDialog whitespace validation', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${projectUrl}?scope=${activeIterId}`);

    // 1. Tabbing out, Escape, and outside click dismiss 筛选 and discard unapplied draft;
    //    open popover stays within [0, 1280] x [0, 800] even when scrolled
    const filterBtn = page.getByRole('button', { name: /^筛选/ });
    const groupBtn = page.getByRole('button', { name: /^分组/ });
    await filterBtn.click();
    const filterDialog = page.getByRole('dialog');
    await expect(filterDialog).toBeVisible();
    const desktopFilterBox = await filterDialog.boundingBox();
    expect(desktopFilterBox).not.toBeNull();
    expect(desktopFilterBox!.x).toBeGreaterThanOrEqual(0);
    expect(desktopFilterBox!.x + desktopFilterBox!.width).toBeLessThanOrEqual(1280);
    expect(desktopFilterBox!.y).toBeGreaterThanOrEqual(0);
    expect(desktopFilterBox!.y + desktopFilterBox!.height).toBeLessThanOrEqual(800);

    await filterDialog.getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await filterDialog.getByRole('button', { name: '应用', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(groupBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(groupBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Reopen after Tab-out: draft discarded; toggle again and dismiss via Escape
    await filterBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await page.keyboard.press('Escape');
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen after Escape: draft discarded; toggle again and dismiss via outside click
    await filterBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true }).check();
    await page.locator('.ws-header').click({ position: { x: 10, y: 10 } });
    await expect(filterBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen after outside click (and scrolled): draft discarded and bounding box stays in viewport
    await page.evaluate(() => window.scrollTo(0, 120));
    await filterBtn.click();
    const scrolledDesktopBox = await page.getByRole('dialog').boundingBox();
    expect(scrolledDesktopBox).not.toBeNull();
    expect(scrolledDesktopBox!.x).toBeGreaterThanOrEqual(0);
    expect(scrolledDesktopBox!.x + scrolledDesktopBox!.width).toBeLessThanOrEqual(1280);
    expect(scrolledDesktopBox!.y).toBeGreaterThanOrEqual(0);
    expect(scrolledDesktopBox!.y + scrolledDesktopBox!.height).toBeLessThanOrEqual(800);
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '缺陷', exact: true })).not.toBeChecked();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.scrollTo(0, 0));

    // 2. Clicking 导出 CSV inside 更多 closes popover and discards unapplied columnsDraft
    const moreBtn = page.getByRole('button', { name: '更多', exact: true });
    await moreBtn.click();
    const moreDialog = page.getByRole('dialog');
    const pinCheckbox = moreDialog.getByRole('checkbox', { name: '冻结标题列', exact: true });
    const wasChecked = await pinCheckbox.isChecked();
    await pinCheckbox.setChecked(!wasChecked);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      moreDialog.getByRole('link', { name: '导出 CSV', exact: true }).click(),
    ]);
    await download.cancel().catch(() => undefined);
    await expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    await moreBtn.click();
    await expect(page.getByRole('dialog').getByRole('checkbox', { name: '冻结标题列', exact: true })).toBeChecked({
      checked: wasChecked,
    });
    await page.keyboard.press('Escape');

    // 3. CreateItemDialog rejects whitespace-only title with custom validity and succeeds on valid title
    await page.getByRole('button', { name: '新建工作项', exact: true }).click();
    const createDialog = page.getByRole('dialog');
    await expect(createDialog).toBeVisible();
    const titleInput = createDialog.getByLabel('新建标题');
    await titleInput.fill('   ');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(createDialog).toBeVisible();
    await expect(page).not.toHaveURL(/error=invalid/);
    const validationMessage = await titleInput.evaluate((el: HTMLInputElement) => el.validationMessage);
    expect(validationMessage).toBe('标题不能为空');

    await titleInput.fill('弹窗新建验证任务');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(createDialog).not.toBeVisible();
    await expect(page).toHaveURL(new RegExp(`scope=${activeIterId}`));
    const createdToast = page.getByRole('status');
    await expect(createdToast).toContainText('已创建');
    await expect(page.getByRole('link', { name: '弹窗新建验证任务' })).toBeVisible();
    await createdToast.getByRole('link', { name: '查看详情' }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+\/items\//);
    await expect(page.getByLabel('标题', { exact: true })).toHaveValue('弹窗新建验证任务');
  });

  test('scope and permission matrix: backlog, active iteration, archived iteration, admin vs member', async ({
    page,
    context,
    browser,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // 1. Admin on backlog
    await page.goto(`${projectUrl}?scope=backlog`);
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('待办池');
    await expect(page.locator('.ws-header-dates')).toHaveCount(0);
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '项目设置', exact: true })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
    ).toHaveCount(0);

    // 2. Admin switches to active iteration
    await page.getByRole('button', { name: '切换范围', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /当前迭代/ })
      .click();
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('当前迭代');
    await expect(page.locator('.ws-header-dates')).toHaveText('2026-11-01 ~ 2026-11-14');
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '项目设置', exact: true })).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
    ).toBeVisible();

    // Admin can save team views
    await page.getByRole('button', { name: '视图', exact: true }).click();
    const visibilitySelect = page.getByRole('combobox', { name: '视图可见性', exact: true });
    await expect(visibilitySelect).toBeVisible();
    await visibilitySelect.click();
    await expect(page.getByRole('option', { name: '团队视图', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // 3. Admin switches to archived iteration
    await page.getByRole('button', { name: '切换范围', exact: true }).click();
    const scopeDialog = page.getByRole('dialog');
    await scopeDialog.locator('summary', { hasText: '历史迭代（1）' }).click();
    await scopeDialog.getByRole('button', { name: /归档迭代/ }).click();
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('归档迭代');
    await expect(page.locator('.ws-header .ws-badge-archived')).toHaveText('已归档');
    await expect(page.locator('.ws-header-dates')).toHaveText('2026-10-01 ~ 2026-10-14');
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);

    // Board tab on archived iteration also hides 新建工作项
    await page.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '看板', exact: true }).click();
    await expect(page.getByRole('button', { name: '新建工作项', exact: true })).toHaveCount(0);

    // 4. Normal project member permissions
    const memberContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await memberContext.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      const memberPage = await memberContext.newPage();

      // Active iteration: no 项目设置, has 成员统计, cannot save team views
      await memberPage.goto(`${projectUrl}?scope=${activeIterId}`);
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);
      await expect(
        memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
      ).toBeVisible();
      await memberPage.getByRole('button', { name: '视图', exact: true }).click();
      await expect(memberPage.getByLabel('视图可见性')).toHaveCount(0);
      await expect(memberPage.getByRole('button', { name: '保存新视图', exact: true })).toBeVisible();
      await memberPage.keyboard.press('Escape');

      // Member can open 成员统计 tab and still has no 项目设置
      await memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }).click();
      await expect(memberPage.locator('.ws-header')).toBeVisible();
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);

      // Backlog: no 成员统计, no 项目设置, has 新建工作项
      await memberPage.goto(`${projectUrl}?scope=backlog`);
      await expect(
        memberPage.getByRole('navigation', { name: '项目视图' }).getByRole('link', { name: '成员统计' }),
      ).toHaveCount(0);
      await expect(memberPage.getByRole('link', { name: '项目设置', exact: true })).toHaveCount(0);
      await expect(memberPage.getByRole('button', { name: '新建工作项', exact: true })).toBeVisible();
    } finally {
      await memberContext.close();
    }
  });
});

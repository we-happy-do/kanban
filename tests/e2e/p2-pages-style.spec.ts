import { desktopViewports, wideDesktop } from './evidence-routes';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, disableAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem, editItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration, saveStatus, setStatusEnabled } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';

const password = 'P2 pages style password 2026!';

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
}

test.describe.serial('P2 app pages style unification (Task 1: auth & projects)', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let memberSecret = '';
  let emptyMemberSecret = '';
  let tempLogin = '';
  let tempCredential = '';
  let devProjectId = '';
  let opsProjectId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p2_root', displayName: '工作区管理员', password })),
      };
      const member = await createAccount(root, { login: 'p2_member', displayName: '普通成员' });
      const emptyMember = await createAccount(root, { login: 'p2_empty', displayName: '无项目成员' });
      const tempAccount = await createAccount(root, { login: 'p2_temp', displayName: '临时凭据成员' });
      tempLogin = 'p2_temp';
      tempCredential = tempAccount.credential;

      const signInWithNewPassword = async (loginName: string, credential: string) =>
        changePassword((await login(loginName, credential)).secret, password);

      adminSecret = (await login('p2_root', password)).secret;
      memberSecret = (await signInWithNewPassword('p2_member', member.credential)).secret;
      emptyMemberSecret = (await signInWithNewPassword('p2_empty', emptyMember.credential)).secret;

      const dev = await createProject(root, { code: 'DEV', name: '产品研发', adminUserId: root.userId });
      const ops = await createProject(root, { code: 'OPS', name: '运维与基础设施', adminUserId: root.userId });
      devProjectId = dev.id;
      opsProjectId = ops.id;
      await setProjectMembership(root, dev.id, member.userId, 'member');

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

  test('根路径按登录状态进入登录页或工作台', async ({ page }) => {
    await page.goto(web!.url);
    await expect(page).toHaveURL(`${web!.url}/login`);
    await page.context().addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
    await page.goto(web!.url);
    await expect(page).toHaveURL(new URL('/my-tasks', page.url()).href);
    await expect(page.getByRole('heading', { name: '我的工作台' })).toBeVisible();
  });

  test('/login renders styled auth card, toggles password visibility, shows alert on error, and fits 1920px viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web!.url}/login`);

    await expect(page.getByRole('navigation', { name: '工作区导航' })).toHaveCount(0);
    await expect(page.locator('.ws-page')).toBeVisible();
    const authCard = page.locator('.app-auth-card');
    await expect(authCard).toBeVisible();

    const cardBox = await authCard.boundingBox();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.width).toBeLessThanOrEqual(440);

    const passwordInput = page.locator('input[name="password"]');
    await expect(passwordInput).toHaveAttribute('type', 'password');
    const toggleBtn = page.getByRole('button', { name: '切换密码可见性', exact: true });
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();
    await expect(passwordInput).toHaveAttribute('type', 'text');
    await toggleBtn.click();
    await expect(passwordInput).toHaveAttribute('type', 'password');

    await page.getByLabel('登录名').fill('p2_root');
    await page.getByLabel('密码或临时凭据').fill('wrong-password-123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const alert = authCard.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('登录失败');
    await expect(alert).toHaveClass(/ws-alert/);

    await page.setViewportSize(wideDesktop);
    await expect(authCard).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test('temporary credential login redirects to /change-password with auth card and no 1920px overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web!.url}/login`);
    await page.getByLabel('登录名').fill(tempLogin);
    await page.getByLabel('密码或临时凭据').fill(tempCredential);
    await page.getByRole('button', { name: '登录', exact: true }).click();

    await expect(page).toHaveURL(`${web!.url}/change-password`);
    await expect(page.getByRole('navigation', { name: '工作区导航' })).toHaveCount(0);
    await expect(page.locator('.ws-page')).toBeVisible();
    await expect(page.locator('.app-auth-card')).toBeVisible();
    await expect(page.getByLabel('新密码')).toBeVisible();
    await expect(page.getByRole('button', { name: '保存密码', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();

    await page.setViewportSize(wideDesktop);
    await expectNoPageOverflow(page);
  });

  test('/projects renders shared topbar, project list, role-based admin link, empty state, and fits 1920px viewport', async ({
    browser,
  }) => {
    // 1. Workspace admin sees topbar, 工作区管理 link, and project list
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await adminCtx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const adminPage = await adminCtx.newPage();
      await adminPage.goto(`${web!.url}/projects`);

      await expect(adminPage.locator('.ws-page')).toBeVisible();
      await expect(adminPage.locator('.app-topbar')).toBeVisible();
      await expect(adminPage.getByRole('link', { name: '工作区管理', exact: true })).toBeVisible();
      await adminPage.getByRole('button', { name: '账户菜单' }).click();
      await expect(adminPage.getByRole('button', { name: '退出登录', exact: true })).toBeVisible();
      await adminPage.keyboard.press('Escape');

      const grid = adminPage.locator('.projects-grid');
      await expect(grid).toBeVisible();
      await expect(grid.locator(`a[href="/projects/${devProjectId}"]`)).toContainText('DEV');
      await expect(grid.locator(`a[href="/projects/${devProjectId}"]`)).toContainText('产品研发');
      await expect(grid.locator(`a[href="/projects/${opsProjectId}"]`)).toContainText('OPS');
      await expect(grid.locator(`a[href="/projects/${opsProjectId}"]`)).toContainText('运维与基础设施');

      await adminPage.setViewportSize(wideDesktop);
      await expectNoPageOverflow(adminPage);
    } finally {
      await adminCtx.close();
    }

    // 2. Regular member does not see 工作区管理 link
    const memberCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await memberCtx.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      const memberPage = await memberCtx.newPage();
      await memberPage.goto(`${web!.url}/projects`);

      await expect(memberPage.locator('.app-topbar')).toBeVisible();
      await expect(memberPage.getByRole('link', { name: '工作区管理', exact: true })).toHaveCount(0);
      await expect(memberPage.locator(`.projects-grid a[href="/projects/${devProjectId}"]`)).toContainText('产品研发');

      await memberPage.setViewportSize(wideDesktop);
      await expectNoPageOverflow(memberPage);
    } finally {
      await memberCtx.close();
    }

    // 3. Member with no projects sees empty state message
    const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await emptyCtx.addCookies([{ name: SESSION_COOKIE, value: emptyMemberSecret, url: web!.url }]);
      const emptyPage = await emptyCtx.newPage();
      await emptyPage.goto(`${web!.url}/projects`);

      await expect(emptyPage.locator('.app-topbar')).toBeVisible();
      await expect(emptyPage.getByText('暂无项目。请联系管理员。')).toBeVisible();

      await emptyPage.setViewportSize(wideDesktop);
      await expectNoPageOverflow(emptyPage);
    } finally {
      await emptyCtx.close();
    }
  });
});

test.describe.serial('P2 app pages style unification (Task 2: work item detail)', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminActor: { kind: 'user'; userId: string };
  let adminSecret = '';
  let projectId = '';
  let itemId = '';
  let conflictItemId = '';
  let inProgressId = '';
  let extraStartedId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p2_item_root', displayName: '详情页管理员', password })),
      };
      adminActor = root;
      adminSecret = (await login('p2_item_root', password)).secret;

      const project = await createProject(root, { code: 'DET', name: '详情页验收项目', adminUserId: root.userId });
      projectId = project.id;
      const iteration = await saveIteration(root, projectId, {
        name: '迭代 01',
        startsOn: '2026-12-01',
        endsOn: '2026-12-15',
      });
      const statuses = await listStatuses(root, projectId);
      const started = statuses.find((s) => s.category === 'started')!;
      inProgressId = started.id;
      const extraStarted = await saveStatus(root, projectId, { name: '待评审', category: 'started' });
      extraStartedId = extraStarted.id;

      const item = await createItem(root, projectId, {
        title: '初始工作项标题',
        description: '初始详情说明',
        scope: { kind: 'iteration', iterationId: iteration.id },
        statusId: inProgressId,
        priority: 'normal',
      });
      itemId = item.id;

      const conflictItem = await createItem(root, projectId, {
        title: '并发冲突工作项',
        description: '初始冲突说明',
        scope: { kind: 'backlog' },
        statusId: inProgressId,
      });
      conflictItemId = conflictItem.id;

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

  test('active item detail renders two-column layout without nested forms, persists 5 edited fields, and fits 1920px viewport', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();
      await page.goto(`${web!.url}/projects/${projectId}/items/${itemId}`);

      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.app-subbar')).toBeVisible();
      await expect(page.locator('.item-detail-grid')).toBeVisible();
      const rail = page.getByRole('navigation', { name: '工作区导航' });
      await expect(rail).toBeInViewport();
      const railBox = await rail.boundingBox();
      const gridBox = await page.locator('.item-detail-grid').boundingBox();
      expect(railBox).not.toBeNull();
      expect(gridBox).not.toBeNull();
      expect(railBox!.x + railBox!.width).toBeLessThanOrEqual(gridBox!.x);
      await expect(page.locator('.ws-status-pill')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toContainText('DET-1 · 初始工作项标题');
      await expect(page.locator('form form')).toHaveCount(0);

      const mainBox = await page.locator('.item-detail-main').boundingBox();
      const propsBox = await page.locator('.item-detail-props').boundingBox();
      const archiveBox = await page.locator('.item-detail-archive').boundingBox();
      expect(mainBox).not.toBeNull();
      expect(propsBox).not.toBeNull();
      expect(archiveBox).not.toBeNull();
      expect(mainBox!.x).toBeLessThan(propsBox!.x);
      expect(propsBox!.y).toBeLessThan(archiveBox!.y);

      await page.getByLabel('标题', { exact: true }).fill('已更新工作项标题');
      await page.getByRole('textbox', { name: '详情描述' }).fill('第一行详情\n第二行验收标准');
      await pickOption(page, '状态', '待评审', true);
      await pickOption(page, '优先级', '紧急', true);
      await page.getByLabel('截止日期').fill('2026-12-12');
      await page.getByRole('button', { name: '保存工作项', exact: true }).click();

      await expect(page.getByText(/已保存工作项/)).toBeVisible();
      await page.reload();

      await expect(page.getByRole('heading', { level: 1 })).toContainText('DET-1 · 已更新工作项标题');
      await expect(page.getByLabel('标题', { exact: true })).toHaveValue('已更新工作项标题');
      await expect(page.getByRole('textbox', { name: '详情描述' })).toHaveValue('第一行详情\n第二行验收标准');
      await expect(page.getByRole('combobox', { name: '状态', exact: true })).toContainText('待评审');
      await expect(page.getByRole('combobox', { name: '优先级', exact: true })).toContainText('紧急');
      await expect(page.getByLabel('截止日期')).toHaveValue('2026-12-12');

      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      const mainWide = await page.locator('.item-detail-main').boundingBox();
      const propsWide = await page.locator('.item-detail-props').boundingBox();
      const archiveWide = await page.locator('.item-detail-archive').boundingBox();
      expect(mainWide!.x).toBeLessThan(propsWide!.x);
      expect(propsWide!.y).toBeLessThan(archiveWide!.y);
    } finally {
      await ctx.close();
    }
  });

  test('shows conflict alert banner when item version changes concurrently before save', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();
      await page.goto(`${web!.url}/projects/${projectId}/items/${conflictItemId}`);

      await expect(page.getByRole('heading', { level: 1 })).toContainText('DET-2 · 并发冲突工作项');
      await editItem(adminActor, projectId, conflictItemId, 1, { title: '服务端并发更新标题' });

      await page.getByLabel('标题', { exact: true }).fill('本地过时版本提交');
      await page.getByRole('button', { name: '保存工作项', exact: true }).click();

      const alert = page.locator('main').getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toHaveClass(/ws-alert/);
      await expect(alert).toContainText('工作项已更改，请检查当前版本后重试。');
    } finally {
      await ctx.close();
    }
  });

  test('archive view renders banner and readonly description, requires enabled status on restore if disabled, and fits 1920px viewport', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();
      await page.goto(`${web!.url}/projects/${projectId}/items/${itemId}`);

      await page.getByRole('button', { name: '归档工作项', exact: true }).click();

      await expect(page.locator('.item-archived-banner')).toBeVisible();
      await expect(page.locator('.item-archived-banner')).toContainText('工作项已归档');
      await expect(page.locator('.item-readonly-desc')).toContainText('第一行详情');

      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      const mainWide = await page.locator('.item-detail-main').boundingBox();
      const propsWide = await page.locator('.item-detail-props').boundingBox();
      const archiveWide = await page.locator('.item-detail-archive').boundingBox();
      expect(mainWide!.x).toBeLessThan(propsWide!.x);
      expect(propsWide!.y).toBeLessThan(archiveWide!.y);
      await page.setViewportSize({ width: 1280, height: 800 });

      await setStatusEnabled(adminActor, projectId, extraStartedId, false);
      await page.reload();

      const restoreStatusSelect = page.getByRole('combobox', { name: '恢复后状态', exact: true });
      await expect(restoreStatusSelect).toBeVisible();
      await expect(restoreStatusSelect).toHaveAttribute('aria-required', 'true');
      await pickOption(page, '恢复后状态', '已完成', true);
      await page.getByRole('button', { name: '恢复工作项', exact: true }).click();

      await expect(page.getByRole('button', { name: '保存工作项', exact: true })).toBeVisible();
      await expect(page.getByRole('combobox', { name: '状态', exact: true })).toContainText('已完成');
    } finally {
      await ctx.close();
    }
  });
});

test.describe.serial('P2 app pages style unification (Task 3: stats & changes reporting)', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let projectId = '';
  let activeIterId = '';
  let emptyIterId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p2_rep_root', displayName: '统计负责人', password })),
      };
      adminSecret = (await login('p2_rep_root', password)).secret;
      const former = await createAccount(root, { login: 'p2_rep_former', displayName: '历史成员' });

      const project = await createProject(root, { code: 'REP', name: '报表样式验收项目', adminUserId: root.userId });
      projectId = project.id;
      await setProjectMembership(root, projectId, former.userId, 'member');

      const activeIter = await saveIteration(root, projectId, {
        name: '当前报表迭代',
        startsOn: '2026-12-01',
        endsOn: '2026-12-15',
      });
      const emptyIter = await saveIteration(root, projectId, {
        name: '空报表迭代',
        startsOn: '2026-12-16',
        endsOn: '2026-12-30',
      });
      activeIterId = activeIter.id;
      emptyIterId = emptyIter.id;

      const statuses = await listStatuses(root, projectId);
      const unstarted = statuses.find((s) => s.category === 'unstarted')!;
      const started = statuses.find((s) => s.category === 'started')!;
      const completed = statuses.find((s) => s.category === 'completed')!;

      // 1. Active lead: 1 transitioned to completed, 1 in started
      const leadDone = await createItem(root, projectId, {
        title: '负责人流转完成任务',
        scope: { kind: 'iteration', iterationId: activeIterId },
        assigneeId: root.userId,
        statusId: started.id,
      });
      await editItem(root, projectId, leadDone.id, 1, { statusId: completed.id });
      await createItem(root, projectId, {
        title: '负责人进行中任务',
        scope: { kind: 'iteration', iterationId: activeIterId },
        assigneeId: root.userId,
        statusId: started.id,
      });

      // 2. Former member: 1 created_completed task, then exited
      await createItem(root, projectId, {
        title: '历史成员新建即完成任务',
        scope: { kind: 'iteration', iterationId: activeIterId },
        assigneeId: former.userId,
        statusId: completed.id,
      });
      await setProjectMembership(root, projectId, former.userId, null);

      // 3. Unassigned: 1 unstarted task
      await createItem(root, projectId, {
        title: '未分配待办任务',
        scope: { kind: 'iteration', iterationId: activeIterId },
        assigneeId: null,
        statusId: unstarted.id,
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

  test('/stats renders KPI summary cards, preserves exact rowheader locators, shows detail status pills, handles empty iteration & backlog, and fits 1920px', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      // 1. Active iteration stats
      await page.goto(`${web!.url}/projects/${projectId}/stats?scope=${activeIterId}`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.report-filter-bar')).toBeVisible();

      const kpiCards = page.locator('.report-kpi-card');
      await expect(kpiCards).toHaveCount(4);
      await expect(kpiCards.nth(0)).toContainText('当期计划总量');
      await expect(kpiCards.nth(0)).toContainText('4');
      await expect(kpiCards.nth(1)).toContainText('已完成');
      await expect(kpiCards.nth(1)).toContainText('2');
      await expect(kpiCards.nth(1)).toContainText('50%');
      await expect(kpiCards.nth(2)).toContainText('未完成（含已逾期）');
      await expect(kpiCards.nth(2)).toContainText('2');
      await expect(kpiCards.nth(3)).toContainText('当期实际交付');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      // Exact rowheader locators are intact despite decorative avatars
      await expect(page.getByRole('rowheader', { name: '统计负责人', exact: true })).toBeVisible();
      await expect(page.getByRole('rowheader', { name: '历史成员（已退出）', exact: true })).toBeVisible();
      await expect(page.getByRole('rowheader', { name: '未分配', exact: true })).toBeVisible();
      await expect(page.locator('.report-avatar').first()).toHaveAttribute('aria-hidden', 'true');

      // Click member total link -> right detail card opens with segment links & semantic status pills
      const leadRow = page.getByRole('row').filter({
        has: page.getByRole('rowheader', { name: '统计负责人', exact: true }),
      });
      await leadRow.getByRole('link', { name: '2', exact: true }).click();
      await expect(leadRow).toHaveAttribute('data-selected', 'true');

      const detailCard = page.locator('.report-detail-card');
      await expect(detailCard).toBeVisible();
      await expect(detailCard.getByRole('link', { name: '全部', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(detailCard.getByRole('link', { name: '已完成', exact: true })).toBeVisible();
      await expect(detailCard.locator('.ws-status-pill[data-category="completed"]')).toBeVisible();
      await expect(detailCard.locator('.ws-status-pill[data-category="started"]')).toBeVisible();

      await detailCard.getByRole('link', { name: '已完成', exact: true }).click();
      await expect(detailCard.getByRole('link', { name: '已完成', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(detailCard.getByRole('link', { name: /负责人流转完成任务/ })).toBeVisible();
      await expect(detailCard.getByRole('link', { name: /负责人进行中任务/ })).toHaveCount(0);

      // 1920x1080 desktop viewport check on active /stats
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      await expect(page.locator('.ws-scroll-x table')).toBeVisible();

      // 2. Empty iteration shows 0 / — (no NaN)
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${web!.url}/projects/${projectId}/stats?scope=${emptyIterId}`);
      await expect(kpiCards).toHaveCount(4);
      await expect(kpiCards.nth(0)).toContainText('0');
      await expect(kpiCards.nth(1)).toContainText('0');
      await expect(kpiCards.nth(1)).toContainText('—');
      await expect(kpiCards.nth(2)).toContainText('0');
      await expect(kpiCards.nth(3)).toContainText('0');
      await expect(page.locator('.report-kpi-grid')).not.toContainText('NaN');

      // 3. Backlog scope notice card in .ws-page and fits 1920px
      await page.goto(`${web!.url}/projects/${projectId}/stats?scope=backlog`);
      await expect(page.locator('.ws-page.app-auth-shell')).toBeVisible();
      await expect(page.locator('.app-card')).toBeVisible();
      await expect(page.getByRole('heading', { name: '待办池不提供成员统计，请选择一个迭代。' })).toBeVisible();
      await expect(page.getByRole('link', { name: '返回待办池', exact: true })).toBeVisible();
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });

  test('/changes renders filter card, subset summary row, semantic event chips, invalid range alert, and fits 1920px', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}/changes?scope=${activeIterId}`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.report-filter-bar')).toBeVisible();

      const subsetRow = page.locator('tr[data-subset="true"]');
      await expect(subsetRow).toBeVisible();
      await expect(subsetRow.getByRole('link', { name: '新建即完成', exact: true })).toBeVisible();

      const eventChips = page.locator('.report-events-table .app-chip');
      await expect(eventChips.first()).toBeVisible();
      await expect(page.locator('.report-events-table .app-chip-success').first()).toBeVisible();

      // Wide 1920x1080 check: no page overflow, tables inside .ws-scroll-x
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      await expect(page.locator('.ws-scroll-x table')).toHaveCount(2);

      // Invalid range via date picker inputs shows role="alert"
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByLabel('开始日期').fill('2026-12-10');
      await page.getByLabel('结束日期').fill('2026-12-01');
      await page.getByRole('button', { name: '查询变更', exact: true }).click();
      const alert = page.locator('main').getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toHaveClass(/ws-alert/);

      // Direct invalid ISO URL query also shows role="alert"
      await page.goto(
        `${web!.url}/projects/${projectId}/changes?scope=${activeIterId}&from=not-an-iso&to=2026-12-01T00:00:00%2B08:00`,
      );
      await expect(alert).toBeVisible();
      await expect(alert).toHaveClass(/ws-alert/);
    } finally {
      await ctx.close();
    }
  });
});

test.describe.serial('P2 app pages style unification (Task 4: settings, tokens & admin)', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let memberSecret = '';
  let projectId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p2_mgmt_root', displayName: '工作区超管', password })),
      };
      adminSecret = (await login('p2_mgmt_root', password)).secret;
      const member = await createAccount(root, { login: 'p2_mgmt_member', displayName: '项目成员甲' });
      memberSecret = (await changePassword((await login('p2_mgmt_member', member.credential)).secret, password)).secret;
      const disabledMember = await createAccount(root, { login: 'p2_mgmt_disabled', displayName: '已停用成员' });
      await disableAccount(root, disabledMember.userId);

      const project = await createProject(root, { code: 'CFG', name: '设置与管理项目', adminUserId: root.userId });
      projectId = project.id;
      await setProjectMembership(root, projectId, member.userId, 'member');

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

  test('设置分区与全局导航互不遮挡', async ({ browser }) => {
    for (const viewport of desktopViewports) {
      const ctx = await browser.newContext({ viewport });
      try {
        await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
        const page = await ctx.newPage();

        await page.goto(`${web!.url}/projects/${projectId}/settings`);
        const rail = page.getByRole('navigation', { name: '工作区导航' });
        const settings = page.getByRole('navigation', { name: '项目设置分组导航' });
        await expect(settings.getByText('自定义字段')).toBeInViewport();
        await expect(rail).toBeInViewport();
        await expect(page.locator('form form')).toHaveCount(0);
        await expectNoPageOverflow(page);

        const railBox = await rail.boundingBox();
        const settingsBox = await settings.boundingBox();
        const contentPane = page.locator('[data-settings-scroll-container="true"]');
        const contentBox = await contentPane.boundingBox();
        expect(railBox).not.toBeNull();
        expect(settingsBox).not.toBeNull();
        expect(contentBox).not.toBeNull();
        expect(railBox!.x + railBox!.width).toBeLessThanOrEqual(settingsBox!.x);
        expect(settingsBox!.x + settingsBox!.width).toBeLessThanOrEqual(contentBox!.x);

        await settings.getByRole('button', { name: '自定义字段' }).click();
        await expect(page.locator('#project-custom-fields')).toBeInViewport();
        await expect(settings.getByText('自定义字段')).toBeInViewport();
        await expect(rail).toBeInViewport();
        const scrollState = await contentPane.evaluate((el) => ({
          contentScrollTop: el.scrollTop,
          windowScrollY: window.scrollY,
        }));
        expect(scrollState.contentScrollTop).toBeGreaterThan(0);
        expect(scrollState.windowScrollY).toBe(0);

        await settings.getByRole('link', { name: '只读 API 令牌' }).click();
        await expect(page).toHaveURL(`${web!.url}/projects/${projectId}/settings/tokens`);
        await expect(rail).toBeInViewport();
        await expect(page.locator('form form')).toHaveCount(0);
        await expectNoPageOverflow(page);

        await page
          .locator('.app-subbar')
          .getByRole('link', { name: /返回项目设置/ })
          .click();
        await expect(page).toHaveURL(`${web!.url}/projects/${projectId}/settings`);
        await expect(settings.getByText('自定义字段')).toBeInViewport();
        await expect(rail).toBeInViewport();
      } finally {
        await ctx.close();
      }
    }

    const memberCtx = await browser.newContext({ viewport: desktopViewports[0] });
    try {
      await memberCtx.addCookies([{ name: SESSION_COOKIE, value: memberSecret, url: web!.url }]);
      const memberPage = await memberCtx.newPage();
      const settingsRes = await memberPage.goto(`${web!.url}/projects/${projectId}/settings`);
      expect(settingsRes?.status()).toBe(404);
      const tokensRes = await memberPage.goto(`${web!.url}/projects/${projectId}/settings/tokens`);
      expect(tokensRes?.status()).toBe(404);
    } finally {
      await memberCtx.close();
    }
  });

  test('/settings renders subbar, tokens link, settings cards, executes iteration/status mutations, and fits 1920px', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}/settings`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.app-subbar')).toBeVisible();
      await expect(page.locator('.app-subbar').getByRole('link', { name: /返回项目/ })).toBeVisible();
      await expect(
        page.locator('.app-subbar').getByRole('link', { name: '管理 AI 只读令牌', exact: true }),
      ).toBeVisible();

      const iterCard = page.locator('.app-card', { has: page.getByRole('heading', { name: '迭代', exact: true }) });
      const statusCard = page.locator('.app-card', { has: page.getByRole('heading', { name: '状态', exact: true }) });
      const memberCard = page.locator('.app-card', { has: page.getByRole('heading', { name: '成员', exact: true }) });
      await expect(iterCard).toBeVisible();
      await expect(statusCard).toBeVisible();
      await expect(memberCard).toBeVisible();
      await expect(memberCard.getByRole('listitem').filter({ hasText: '项目成员甲 · 成员' })).toBeVisible();

      // Iteration forms use unified DatePicker instead of native <input type="date">
      await expect(iterCard.locator('input[type="date"]')).toHaveCount(0);

      // Create new iteration
      const createIterForm = iterCard.locator('form').first();
      await createIterForm.getByLabel('迭代名称').fill('Q4 新迭代');
      await createIterForm.getByLabel('开始日期').locator('..').getByRole('button', { name: '打开日历' }).click();
      const iterCalPopover = page.locator('[data-slot="popover-content"]').last();
      await expect(iterCalPopover).toBeVisible();
      await iterCalPopover.getByRole('button', { name: '今天', exact: true }).click();
      await expect(iterCalPopover).toBeHidden();
      await expect(createIterForm.getByLabel('开始日期')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
      await createIterForm.getByLabel('开始日期').fill('2026-12-01');
      await createIterForm.getByLabel('结束日期').fill('2026-12-14');
      await createIterForm.getByRole('button', { name: '新建迭代', exact: true }).click();

      const iterItem = iterCard.getByRole('listitem').filter({ has: page.locator('input[value="Q4 新迭代"]') });
      await expect(iterItem).toBeVisible();

      // Archive iteration
      await iterItem.getByRole('button', { name: '归档迭代', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: /确认/ }).click();
      await expect(iterItem).toContainText('已归档');
      await expect(iterItem.getByRole('button', { name: '取消归档迭代', exact: true })).toBeVisible();

      // Rename first status
      const firstStatusItem = statusCard.getByRole('listitem').first();
      await firstStatusItem.getByLabel('状态名').fill('待规划');
      await firstStatusItem.getByRole('button', { name: '保存', exact: true }).click();
      await expect(statusCard.locator('input[value="待规划"]')).toBeVisible();

      // Wide 1920x1080 check
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
    } finally {
      await ctx.close();
    }
  });

  test('/settings reorders statuses up/down, handles missing/disabled member login without 404, and syncs status color select after template apply', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}/settings`);
      const scrollContainer = page.locator('[data-settings-scroll-container="true"]');
      const getScrollTop = () => scrollContainer.evaluate((el) => el.scrollTop);
      const statusCard = page.locator('#settings-statuses');
      await statusCard.scrollIntoViewIfNeeded();
      const statusScrollBefore = await getScrollTop();
      expect(statusScrollBefore).toBeGreaterThan(200);

      const statusRows = statusCard.locator('ol > li');
      const firstNameBefore = await statusRows.nth(0).getByLabel('状态名').inputValue();
      const secondNameBefore = await statusRows.nth(1).getByLabel('状态名').inputValue();

      // Move second status up -> swaps first and second without jumping scroll or focus to top
      const moveUpBtn = statusRows.nth(1).getByRole('button', { name: '上移', exact: true });
      await moveUpBtn.scrollIntoViewIfNeeded();
      const scrollBeforeMoveUp = await getScrollTop();
      expect(scrollBeforeMoveUp).toBeGreaterThan(200);
      await moveUpBtn.click();
      await expect(statusRows.nth(0).getByLabel('状态名')).toHaveValue(secondNameBefore);
      await expect(statusRows.nth(1).getByLabel('状态名')).toHaveValue(firstNameBefore);
      expect(Math.abs((await getScrollTop()) - scrollBeforeMoveUp)).toBeLessThanOrEqual(24);
      await expect(statusRows.nth(0).getByRole('button', { name: '下移', exact: true })).toBeFocused();

      // Move it back down -> restores original order without jumping scroll or focus to top
      const moveDownBtn = statusRows.nth(0).getByRole('button', { name: '下移', exact: true });
      await moveDownBtn.scrollIntoViewIfNeeded();
      const scrollBeforeMoveDown = await getScrollTop();
      await moveDownBtn.click();
      await expect(statusRows.nth(0).getByLabel('状态名')).toHaveValue(firstNameBefore);
      await expect(statusRows.nth(1).getByLabel('状态名')).toHaveValue(secondNameBefore);
      expect(Math.abs((await getScrollTop()) - scrollBeforeMoveDown)).toBeLessThanOrEqual(24);
      await expect(statusRows.nth(1).getByRole('button', { name: '下移', exact: true })).toBeFocused();

      // Adding a non-existent login stays in place inside #settings-members with inline alert (no 404 or scroll jump)
      const memberCard = page.locator('#settings-members');
      await memberCard.scrollIntoViewIfNeeded();
      await memberCard.getByLabel('成员登录名').fill('p2_mgmt_no_such_user');
      const addMemberBtn = memberCard.getByRole('button', { name: '添加成员', exact: true });
      await addMemberBtn.scrollIntoViewIfNeeded();
      const scrollBeforeInvalidMember = await getScrollTop();
      expect(scrollBeforeInvalidMember).toBeGreaterThan(200);
      await addMemberBtn.click();
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/settings$`));
      await expect(memberCard.locator('.ws-alert[role="alert"]')).toContainText('无法保存，请检查输入和权限。');
      expect(Math.abs((await getScrollTop()) - scrollBeforeInvalidMember)).toBeLessThanOrEqual(80);
      await expect(memberCard).toBeVisible();

      // Testing disabled login also stays in place inside #settings-members with inline alert
      await memberCard.getByLabel('成员登录名').fill('p2_mgmt_disabled');
      await addMemberBtn.scrollIntoViewIfNeeded();
      const scrollBeforeDisabledMember = await getScrollTop();
      const disabledMemberDone = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/settings'),
      );
      await addMemberBtn.click();
      await disabledMemberDone;
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/settings$`));
      await expect(memberCard.locator('.ws-alert[role="alert"]')).toContainText('无法保存，请检查输入和权限。');
      expect(Math.abs((await getScrollTop()) - scrollBeforeDisabledMember)).toBeLessThanOrEqual(80);
      await expect(memberCard).toBeVisible();

      // Applying a workflow template that updates an existing status's color refreshes its <select> value
      await statusCard.scrollIntoViewIfNeeded();
      const doneRow = page.locator('#settings-statuses ol > li').filter({ has: page.locator('input[value="已完成"]') });
      await doneRow.getByLabel('颜色').selectOption('rose');
      const saveColorBtn = doneRow.getByRole('button', { name: '保存', exact: true });
      await saveColorBtn.scrollIntoViewIfNeeded();
      const scrollBeforeSaveColor = await getScrollTop();
      const saveColorDone = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().includes('/settings'),
      );
      await saveColorBtn.click();
      await saveColorDone;
      await expect(doneRow.locator('.ws-status-pill')).toHaveAttribute('data-status-color', 'rose');
      expect(Math.abs((await getScrollTop()) - scrollBeforeSaveColor)).toBeLessThanOrEqual(24);

      const stdTemplateRow = page.locator('#settings-workflow li').filter({ hasText: '标准产研流' });
      await stdTemplateRow.getByRole('button', { name: '应用模板', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: '确认应用', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.locator('#settings-statuses input[value="待开发"]')).toBeVisible();
      await expect(doneRow.locator('.ws-status-pill')).toHaveAttribute('data-status-color', 'emerald');
      await expect(doneRow.getByLabel('颜色')).toHaveValue('emerald');
    } finally {
      await ctx.close();
    }
  });

  test('/settings/tokens renders subbar, issues token into .app-secret-box without 1920px overflow, hides secret, and revokes token', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/projects/${projectId}/settings/tokens`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.app-subbar')).toBeVisible();
      await expect(page.locator('.app-subbar').getByRole('link', { name: /返回项目设置/ })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'CFG · 项目令牌' })).toBeVisible();

      await page.getByLabel('令牌名称').fill('周报只读脚本');
      const expiresInput = page.getByLabel('到期时间（含时区）', { exact: true });
      await expiresInput.fill('2027-06-01T00:00:00Z');
      await page.getByRole('button', { name: '打开日期时间日历' }).click();
      const tokenCalPopover = page.locator('[data-slot="popover-content"]').last();
      await expect(tokenCalPopover).toBeVisible();
      await expect(tokenCalPopover).toContainText('Z');

      await tokenCalPopover.getByLabel('分钟').selectOption('30');
      await expect(expiresInput).toHaveValue('2027-06-01T00:30:00Z');

      await tokenCalPopover.locator('td[data-day="2027-06-01"] button').click();
      await expect(tokenCalPopover).toBeHidden();
      await expect(expiresInput).toHaveValue('2027-06-01T00:30:00Z');

      await page.getByRole('button', { name: '打开日期时间日历' }).click();
      await expect(tokenCalPopover).toBeVisible();
      await tokenCalPopover.getByRole('button', { name: '30 天后', exact: true }).click();
      await expect(tokenCalPopover).toBeHidden();
      await expect(expiresInput).toHaveValue(/^\d{4}-\d{2}-\d{2}T00:30:00[+-]\d{2}:\d{2}$/);
      await page.getByRole('button', { name: '签发令牌', exact: true }).click();

      const secretBox = page.locator('.app-secret-box');
      await expect(secretBox).toBeVisible();
      await expect(secretBox).toContainText('请立即保存');
      await expect(expiresInput).toHaveValue('');

      // Wide 1920x1080 check with secret box & token table visible
      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      await expect(page.locator('.ws-scroll-x table')).toBeVisible();

      await page.setViewportSize({ width: 1280, height: 800 });
      await secretBox.getByRole('button', { name: '隐藏', exact: true }).click();
      await expect(secretBox).toHaveCount(0);

      const tokenRow = page
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: '周报只读脚本', exact: true }) });
      await expect(tokenRow).toBeVisible();
      await tokenRow.getByRole('button', { name: '撤销令牌', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: /确认/ }).click();
      await expect(tokenRow).toContainText('已撤销');
    } finally {
      await ctx.close();
    }
  });

  test('/admin separates accounts and projects tabs, filters rows, isolates credential display, restores focus, and fits 1920px', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await ctx.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
      const page = await ctx.newPage();

      await page.goto(`${web!.url}/admin`);
      await expect(page.locator('.ws-page')).toBeVisible();
      await expect(page.locator('.app-topbar')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: '工作区管理' })).toBeVisible();

      const accountsTab = page.getByRole('tab', { name: /^账户/ });
      const projectsTab = page.getByRole('tab', { name: /^项目/ });
      await expect(accountsTab).toHaveAttribute('aria-selected', 'true');
      await expect(projectsTab).toHaveAttribute('aria-selected', 'false');

      // Open create-account modal and issue temporary credential in .app-secret-box
      const createAccountBtn = page.getByRole('button', { name: '新建账户' });
      await createAccountBtn.click();
      const createAccountDialog = page.getByRole('dialog', { name: '新建账户' });
      await expect(createAccountDialog).toBeVisible();
      await createAccountDialog.getByLabel('新账户登录名').fill('p2_mgmt_new');
      await createAccountDialog.getByLabel('展示名', { exact: true }).fill('新加入成员');
      await createAccountDialog.getByRole('button', { name: '发放临时凭据', exact: true }).click();

      const credBox = createAccountDialog.locator('.app-secret-box');
      await expect(credBox).toBeVisible();
      const credCode = credBox.getByTestId('temporary-credential');
      await expect(credCode).toBeVisible();
      await expect(credCode).not.toBeEmpty();

      await createAccountDialog.getByRole('button', { name: '关闭弹窗' }).click();
      await expect(createAccountDialog).toBeHidden();
      await expect(createAccountBtn).toBeFocused();

      // Search account by login, open management drawer, reset credential, and confirm closing destroys stale credential
      const accountSearch = page.getByRole('searchbox', { name: '搜索账户' });
      await accountSearch.fill('p2_mgmt_new');
      const newMemberTrigger = page.getByRole('button', { name: '管理 新加入成员' });
      await expect(newMemberTrigger).toBeVisible();
      await newMemberTrigger.click();

      const memberDrawer = page.getByRole('dialog', { name: /新加入成员/ });
      await expect(memberDrawer).toBeVisible();
      await expect(memberDrawer.getByTestId('temporary-credential')).toHaveCount(0);
      await memberDrawer.getByRole('button', { name: '重置临时凭据' }).click();
      await page.getByRole('dialog', { name: '确认重置临时凭据' }).getByRole('button', { name: '确认重置' }).click();
      await expect(memberDrawer.getByTestId('temporary-credential')).toBeVisible();
      await memberDrawer.getByRole('button', { name: '关闭抽屉' }).click();
      await expect(memberDrawer).toBeHidden();
      await expect(newMemberTrigger).toBeFocused();

      // Switch to another account and reopen original account -> stale credential display is gone
      await accountSearch.fill('p2_mgmt_member');
      await page.getByRole('button', { name: '管理 项目成员甲' }).click();
      const secondDrawer = page.getByRole('dialog', { name: /项目成员甲/ });
      await expect(secondDrawer).toBeVisible();
      await expect(secondDrawer.getByTestId('temporary-credential')).toHaveCount(0);
      await secondDrawer.getByRole('button', { name: '关闭抽屉' }).click();

      await accountSearch.fill('p2_mgmt_new');
      await newMemberTrigger.click();
      await expect(memberDrawer.getByTestId('temporary-credential')).toHaveCount(0);
      await memberDrawer.getByRole('button', { name: '关闭抽屉' }).click();

      // Switch to projects tab and verify search by project name/code/state and project drawer
      await projectsTab.click();
      await expect(projectsTab).toHaveAttribute('aria-selected', 'true');
      const projectSearch = page.getByRole('searchbox', { name: '搜索项目' });
      await projectSearch.fill('活跃');
      const cfgTrigger = page.getByRole('button', { name: '管理 设置与管理项目' });
      await expect(cfgTrigger).toBeVisible();
      await cfgTrigger.click();
      const cfgDrawer = page.getByRole('dialog', { name: /设置与管理项目/ });
      await expect(cfgDrawer).toBeVisible();
      await cfgDrawer.getByRole('button', { name: '关闭抽屉' }).click();
      await expect(cfgDrawer).toBeHidden();
      await expect(cfgTrigger).toBeFocused();

      await page.setViewportSize(wideDesktop);
      await expectNoPageOverflow(page);
      const rail = page.getByRole('navigation', { name: '工作区导航' });
      await expect(rail.getByRole('link', { name: '工作区管理' })).toHaveAttribute('aria-current', 'page');
      await rail.getByRole('link', { name: '项目库' }).click();
      await expect(page).toHaveURL(`${web!.url}/projects`);
    } finally {
      await ctx.close();
    }
  });
});

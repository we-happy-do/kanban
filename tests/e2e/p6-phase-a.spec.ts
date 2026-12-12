import { wideDesktop } from './evidence-routes';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  bootstrapAdmin,
  createAccount,
  setProjectMembership,
  setWorkspaceAdmin,
} from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject, getProject, listProjectMembers } from '../../src/server/projects/access';
import { setProjectArchived, updateProjectProfile } from '../../src/server/projects/lifecycle';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'P6 Phase A e2e password 2026!';

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectNoSeriousA11yViolations(page: Page, label: string) {
  const scan = async () => {
    await expect(page).toHaveTitle(/\S+/);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.chart-canvas').analyze();
    return results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  };
  let bad = await scan();
  if (bad.length === 1 && bad[0]?.id === 'document-title') {
    bad = await scan();
  }
  expect(bad, `${label} a11y violations: ${JSON.stringify(bad.map((v) => ({ id: v.id, help: v.help })))}`).toEqual([]);
}

test.describe.serial('P6 Phase A: 项目全生命周期与工作区管理员控制 E2E', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;

  let root: { kind: 'user'; userId: string };
  let wsAdminSecret = '';
  let projAdminSecret = '';

  let alphaId = '';
  let betaId = '';
  let alphaActiveIterId = '';
  let alphaHistIterId = '';
  let alphaItemId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p6_ws_admin', displayName: '工作区总管', password })),
      };
      wsAdminSecret = (await login('p6_ws_admin', password)).secret;

      const projAdminAcc = await createAccount(root, { login: 'p6_proj_admin', displayName: '项目负责人' });
      await changePassword((await login('p6_proj_admin', projAdminAcc.credential)).secret, password);
      projAdminSecret = (await login('p6_proj_admin', password)).secret;

      const helperAcc = await createAccount(root, { login: 'p6_helper', displayName: '协作成员甲' });
      await changePassword((await login('p6_helper', helperAcc.credential)).secret, password);

      await createAccount(root, { login: 'p6_unready', displayName: '待激活成员' });

      const alpha = await createProject(root, { code: 'ALP', name: '阿尔法核心平台', adminUserId: root.userId });
      alphaId = alpha.id;
      await setProjectMembership(root, alpha.id, projAdminAcc.userId, 'admin');
      await updateProjectProfile(root, alpha.id, {
        name: '阿尔法核心平台',
        description: '核心交易网关与稳定性建设',
        color: 'emerald',
      });

      const beta = await createProject(root, { code: 'BET', name: '贝塔数据分析', adminUserId: root.userId });
      betaId = beta.id;
      await setProjectMembership(root, beta.id, projAdminAcc.userId, 'member');
      await updateProjectProfile(root, beta.id, {
        name: '贝塔数据分析',
        description: '实时指标与报表引擎',
        color: 'violet',
      });

      const gamma = await createProject(root, { code: 'GAM', name: '伽马临时演练', adminUserId: root.userId });

      const histIter = await saveIteration(root, alpha.id, {
        name: '历史迭代 S0',
        startsOn: '2026-01-01',
        endsOn: '2026-01-14',
      });
      alphaHistIterId = histIter.id;

      const activeIter = await saveIteration(root, alpha.id, {
        name: '当前迭代 S1',
        startsOn: '2026-02-01',
        endsOn: '2026-02-14',
      });
      alphaActiveIterId = activeIter.id;

      const statuses = await listStatuses(root, alpha.id);
      const todo = statuses.find((s) => s.category === 'unstarted')!;

      const item = await createItem(root, alpha.id, {
        title: '阿尔法网关压测任务',
        type: 'task',
        scope: { kind: 'iteration', iterationId: activeIter.id },
        statusId: todo.id,
        priority: 'high',
        assigneeId: projAdminAcc.userId,
      });
      alphaItemId = item.id;

      await createItem(root, alpha.id, {
        title: '历史迭代归档复盘项',
        type: 'task',
        scope: { kind: 'iteration', iterationId: histIter.id },
        statusId: todo.id,
        priority: 'normal',
        assigneeId: root.userId,
      });
      await setIterationArchived(root, alpha.id, histIter.id, true);

      const gammaStatuses = await listStatuses(root, gamma.id);
      await createItem(root, gamma.id, {
        title: '伽马待删工作项',
        type: 'task',
        scope: { kind: 'backlog' },
        statusId: gammaStatuses[0]!.id,
        priority: 'normal',
        assigneeId: root.userId,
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

  test('1. /projects 收藏置顶、搜索、筛选与摘要信息', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: wsAdminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects`);

    await expect(page.locator('.projects-grid')).toBeVisible();
    await expect(page.getByText('核心交易网关与稳定性建设')).toBeVisible();
    await expect(page.getByText('当前迭代 S1')).toBeVisible();

    // Star the second project (BET) and verify persistence + pinning to first position
    const starActionResponse = page.waitForResponse(
      (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/projects' && res.status() === 200,
    );
    await page.getByRole('button', { name: '收藏项目 贝塔数据分析' }).click();
    await starActionResponse;
    const unstarButton = page.getByRole('button', { name: '取消收藏项目 贝塔数据分析' });
    await expect(unstarButton).toBeVisible();
    await expect(unstarButton).toBeEnabled();
    await page.reload();
    const firstCardLink = page.locator('.projects-grid li a').first();
    await expect(firstCardLink).toContainText('贝塔数据分析');

    // Favorites filter
    await page.getByRole('button', { name: /^仅收藏/ }).click();
    await expect(page.locator('.projects-grid li')).toHaveCount(1);
    await expect(page.locator('.projects-grid')).toContainText('贝塔数据分析');

    // Search filter + empty state + reset
    await page.getByRole('button', { name: /^全部活跃/ }).click();
    const searchInput = page.getByRole('searchbox', { name: '搜索项目' });
    await searchInput.fill('交易网关');
    await expect(page.locator('.projects-grid li')).toHaveCount(1);
    await expect(page.locator('.projects-grid')).toContainText('阿尔法核心平台');

    await searchInput.fill('不存在的关键词XYZ');
    await expect(page.getByText('未找到匹配「不存在的关键词XYZ」的项目。')).toBeVisible();
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(page.locator('.projects-grid li')).toHaveCount(3);

    // Search BET and switch between list view and card view while preserving filter, favorite, and quick tab links
    await searchInput.fill('BET');
    await expect(page.locator('.projects-grid li')).toHaveCount(1);
    await expect(page.locator('.projects-grid')).toContainText('贝塔数据分析');
    await expect(page.locator('.projects-grid')).toContainText('暂无任务');
    await expect(page.locator(`.projects-grid a[href="/projects/${betaId}?tab=table"]`)).toBeVisible();
    await expect(page.locator(`.projects-grid a[href="/projects/${betaId}?tab=board"]`)).toBeVisible();
    await expect(page.locator(`.projects-grid a[href="/projects/${betaId}?tab=timeline"]`)).toBeVisible();

    await page.getByRole('button', { name: '列表视图' }).click();
    await expect(page.getByLabel('搜索项目')).toHaveValue('BET');
    await expect(page.locator('.projects-grid li')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '取消收藏项目 贝塔数据分析' })).toBeVisible();
    await expect(page.locator(`.projects-grid a[href="/projects/${betaId}?tab=table"]`)).toBeVisible();
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, '/projects list view 1280px');

    await page.getByRole('button', { name: '卡片视图' }).click();
    await expect(page.getByLabel('搜索项目')).toHaveValue('BET');
    await expect(page.locator('.projects-grid li')).toHaveCount(1);
    await page.getByRole('button', { name: '清除搜索关键词' }).click();
    await expect(page.locator('.projects-grid li')).toHaveCount(3);
    await expect(page.locator('.projects-grid')).toContainText('项目进度 0/2');

    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, '/projects 1280px');
    await page.setViewportSize(wideDesktop);
    await expectNoOverflow(page);
  });

  test('2. /projects/[id]/settings 基本信息编辑与普通项目管理员权限隔离', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: projAdminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects/${alphaId}/settings`);

    // Regular project admin sees archive but NOT permanent delete
    await expect(page.getByRole('button', { name: '归档项目' })).toBeVisible();
    await expect(page.getByRole('button', { name: '永久删除项目' })).toHaveCount(0);

    // Update name, description, and color
    await page.getByLabel('项目名称').fill('阿尔法核心平台 v2');
    await page.getByLabel('项目简介（可选）').fill('更新后的交易网关与可观测性平台');
    await page.getByRole('button', { name: '活力橙' }).click();
    await page.getByRole('button', { name: '保存基本信息' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText('阿尔法核心平台 v2');

    // Verify sync across workspace, /projects, and /my-tasks
    await page.goto(`${web!.url}/projects/${alphaId}?scope=${alphaActiveIterId}`);
    await expect(page.locator('.ws-project-name')).toHaveText('阿尔法核心平台 v2');

    await page.goto(`${web!.url}/projects`);
    await expect(page.getByRole('main').locator(`a[href="/projects/${alphaId}"]`)).toContainText('阿尔法核心平台 v2');
    await expect(page.getByText('更新后的交易网关与可观测性平台')).toBeVisible();

    await page.goto(`${web!.url}/my-tasks`);
    await expect(page.getByText('阿尔法核心平台 v2')).toBeVisible();
  });

  test('3. /admin 补位管理员删改（A5）与最后一位有效管理员保护', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: wsAdminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/admin`);

    await expect(page.getByRole('tab', { name: /^账户/ })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: /^项目/ }).click();
    await expect(page.getByRole('tab', { name: /^项目/ })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('searchbox', { name: '搜索项目' }).fill('BET');
    const manageBetaBtn = page.getByRole('button', { name: '管理 贝塔数据分析' });
    await manageBetaBtn.click();

    const betaDrawer = page.getByRole('dialog', { name: /贝塔数据分析/ });
    await expect(betaDrawer).toBeVisible();

    // BET initially has only 1 ready admin (工作区总管) -> demote & remove disabled
    await expect(betaDrawer.getByRole('button', { name: '将 工作区总管 改为普通成员' })).toBeDisabled();
    await expect(betaDrawer.getByRole('button', { name: '将 工作区总管 移出项目' })).toBeDisabled();

    // Supplement unready account -> shows 待设置密码 and can be removed directly
    await betaDrawer.getByLabel('补位账户').selectOption({ label: '待激活成员（p6_unready） · 待设置密码' });
    await betaDrawer.getByRole('button', { name: '补位项目管理员' }).click();
    await expect(betaDrawer.getByText('待激活成员')).toBeVisible();
    await expect(betaDrawer.getByText('待设置密码')).toBeVisible();
    await betaDrawer.getByRole('button', { name: '将 待激活成员 移出项目' }).click();
    await page.getByRole('dialog', { name: '确认移出项目' }).getByRole('button', { name: /确认/ }).click();
    await expect(betaDrawer.getByRole('button', { name: '将 待激活成员 移出项目' })).toHaveCount(0);

    // Supplement ready account (协作成员甲), then demote to member
    await betaDrawer.getByLabel('补位账户').selectOption({ label: '协作成员甲（p6_helper）' });
    await betaDrawer.getByRole('button', { name: '补位项目管理员' }).click();
    await expect(betaDrawer.getByRole('button', { name: '将 协作成员甲 改为普通成员' })).toBeEnabled();
    await betaDrawer.getByRole('button', { name: '将 协作成员甲 改为普通成员' }).click();
    await page.getByRole('dialog', { name: '确认调整管理员角色' }).getByRole('button', { name: /确认/ }).click();
    await expect(betaDrawer.getByRole('button', { name: '将 协作成员甲 改为普通成员' })).toHaveCount(0);

    // Ensure startTransition (pending) has settled so disabled state reflects protectLastAdmin
    await expect(betaDrawer.getByRole('button', { name: '归档项目' })).toBeEnabled();
    // Last ready admin protection is back
    await expect(betaDrawer.getByRole('button', { name: '将 工作区总管 改为普通成员' })).toBeDisabled();

    await betaDrawer.getByRole('button', { name: '关闭抽屉' }).click();
    await expect(betaDrawer).toBeHidden();
    await expect(manageBetaBtn).toBeFocused();

    await page.getByRole('button', { name: '清除搜索关键词' }).click();
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, '/admin 1280px');
    await page.setViewportSize(wideDesktop);
    await expectNoOverflow(page);
  });

  test('4. 失权后旧抽屉不能修改项目，且另一会话归档后旧编辑表单被服务端拒绝', async ({ browser }) => {
    const delegateAcc = await createAccount(root, { login: 'p6_delegate', displayName: '受托工作区管理员' });
    await changePassword((await login('p6_delegate', delegateAcc.credential)).secret, password);
    await setWorkspaceAdmin(root, delegateAcc.userId, true);
    const delegateSecret = (await login('p6_delegate', password)).secret;

    const delegateCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await delegateCtx.addCookies([{ name: SESSION_COOKIE, value: delegateSecret, url: web!.url }]);
      const page = await delegateCtx.newPage();
      await page.goto(`${web!.url}/admin`);

      await page.getByRole('tab', { name: /^项目/ }).click();
      await expect(page.getByRole('tab', { name: /^项目/ })).toHaveAttribute('aria-selected', 'true');
      await page.getByRole('searchbox', { name: '搜索项目' }).fill('BET');
      await page.getByRole('button', { name: '管理 贝塔数据分析' }).click();
      const drawer = page.getByRole('dialog', { name: /贝塔数据分析/ });
      await expect(drawer).toBeVisible();

      const beforeMembers = await listProjectMembers(root, betaId);
      await drawer.getByLabel('补位账户').selectOption({ label: '协作成员甲（p6_helper）' });

      // 另一授权会话撤销当前管理员的工作区管理员权限
      await setWorkspaceAdmin(root, delegateAcc.userId, false);
      await drawer.getByRole('button', { name: '补位项目管理员' }).click();

      await expect(drawer.getByRole('alert')).toContainText('无权操作');
      // 另一会话撤权并尝试提交之后，root 重新读取的成员与提交前快照一致。
      expect(await listProjectMembers(root, betaId)).toEqual(beforeMembers);
    } finally {
      await delegateCtx.close();
    }

    // 扩展用例：另一会话归档项目后，旧抽屉打开的编辑表单提交也被服务端拒绝且名称不变
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      await adminCtx.addCookies([{ name: SESSION_COOKIE, value: wsAdminSecret, url: web!.url }]);
      const adminPage = await adminCtx.newPage();
      await adminPage.goto(`${web!.url}/admin`);

      await adminPage.getByRole('tab', { name: /^项目/ }).click();
      await expect(adminPage.getByRole('tab', { name: /^项目/ })).toHaveAttribute('aria-selected', 'true');
      await adminPage.getByRole('searchbox', { name: '搜索项目' }).fill('BET');
      await adminPage.getByRole('button', { name: '管理 贝塔数据分析' }).click();
      const drawer = adminPage.getByRole('dialog', { name: /贝塔数据分析/ });
      await expect(drawer).toBeVisible();

      const beforeName = (await getProject(root, betaId)).name;
      await drawer.getByRole('button', { name: '编辑' }).click();
      const editDialog = adminPage.getByRole('dialog', { name: '编辑项目信息' });
      await expect(editDialog).toBeVisible();

      await setProjectArchived(root, betaId, true);
      await editDialog.getByLabel('项目名称').fill('归档后不应生效名称');
      await editDialog.getByRole('button', { name: '保存修改' }).click();

      await expect(editDialog.getByRole('alert')).toContainText('项目已归档');
      expect((await getProject(root, betaId)).name).toBe(beforeName);
    } finally {
      await setProjectArchived(root, betaId, false);
      await adminCtx.close();
    }
  });

  test('5. 归档项目全链路只读态、历史迭代切换与恢复（A3）', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: wsAdminSecret, url: web!.url }]);

    // Archive Alpha from settings page
    await page.goto(`${web!.url}/projects/${alphaId}/settings`);
    await expectNoSeriousA11yViolations(page, '/projects/[id]/settings 1280px');
    await page.getByRole('button', { name: '归档项目' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /确认/ }).click();
    await expect(page.getByRole('button', { name: '恢复项目' })).toBeVisible();

    // /projects hides Alpha in active tab, shows in archived tab
    await page.goto(`${web!.url}/projects`);
    await expect(
      page.getByRole('navigation', { name: '工作区导航' }).getByRole('link', { name: '当前项目' }),
    ).toHaveAttribute('href', `/projects/${alphaId}`);
    await expect(page.getByRole('main').locator(`a[href="/projects/${alphaId}"]`)).toHaveCount(0);
    await page.getByRole('button', { name: /^已归档/ }).click();
    await expect(page.getByRole('main').locator(`a[href="/projects/${alphaId}"]`)).toBeVisible();

    // Workspace is read-only and supports switching to historical iteration without error
    await page.goto(`${web!.url}/projects/${alphaId}?scope=${alphaActiveIterId}`);
    await expect(page.getByText('该项目已归档，当前仅支持查看、筛选与导出，无法新增或编辑内容。')).toBeVisible();
    await expect(page.getByRole('button', { name: '新建工作项' })).toHaveCount(0);
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, 'archived workspace 1280px');

    // Switch to historical iteration scope
    await page.getByRole('button', { name: '切换范围' }).click();
    await page.locator('summary.ws-scope-historic-summary').click();
    await page.getByRole('button', { name: /历史迭代 S0/ }).click();
    await expect(page).toHaveURL(new RegExp(`scope=${alphaHistIterId}`));
    await expect(page.getByText('历史迭代归档复盘项')).toBeVisible();

    // Board & detail pane are read-only
    await page.goto(`${web!.url}/projects/${alphaId}?scope=${alphaActiveIterId}&tab=board`);
    await expect(page.locator('.board-drag')).toHaveCount(0);
    await page.goto(`${web!.url}/projects/${alphaId}?scope=${alphaActiveIterId}&item=${alphaItemId}`);
    await expect(
      page.getByRole('region', { name: '工作项详情' }).getByText('项目已归档', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: '恢复工作项' })).toHaveCount(0);

    // /my-tasks for projAdmin no longer shows Alpha's task
    await context.clearCookies();
    await context.addCookies([{ name: SESSION_COOKIE, value: projAdminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/my-tasks`);
    await expect(page.getByText('阿尔法网关压测任务')).toHaveCount(0);

    // Restore Alpha and verify writable again
    await page.goto(`${web!.url}/projects/${alphaId}/settings`);
    await page.getByRole('button', { name: '恢复项目' }).click();
    await expect(page.getByRole('button', { name: '归档项目' })).toBeVisible();
    await page.goto(`${web!.url}/projects/${alphaId}?scope=${alphaActiveIterId}`);
    await expect(page.getByRole('button', { name: '新建工作项' })).toBeVisible();

    await page.setViewportSize(wideDesktop);
    await expectNoOverflow(page);
  });

  test('6. 物理彻底删除项目（/admin 与 /settings 跳转）与代号复用（A2）', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: wsAdminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/admin`);

    await page.getByRole('tab', { name: /^项目/ }).click();
    await page.getByRole('button', { name: '管理 伽马临时演练' }).click();
    const gammaDrawer = page.getByRole('dialog', { name: /伽马临时演练/ });
    await gammaDrawer.getByRole('button', { name: '删除项目' }).click();

    const dialog = page.getByRole('dialog', { name: '永久删除项目' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('活跃工作项')).toBeVisible();

    const confirmBtn = dialog.getByRole('button', { name: '永久删除项目' });
    const confirmInput = dialog.getByPlaceholder('GAM');
    await confirmInput.fill('gam');
    await expect(confirmBtn).toBeDisabled();
    await confirmInput.fill('GAM');
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    await expect(dialog).toBeHidden();
    await expect(gammaDrawer).toBeHidden();
    await expect(page.getByRole('button', { name: '管理 伽马临时演练' })).toHaveCount(0);

    // Recreate project with reused code GAM
    await page.getByRole('button', { name: '创建项目' }).click();
    const createDialog = page.getByRole('dialog', { name: '创建项目' });
    await expect(createDialog).toBeVisible();
    await createDialog.getByLabel('代号').fill('GAM');
    await createDialog.getByLabel('项目名称').fill('伽马重建项目');
    await createDialog.getByLabel('首位管理员').selectOption({ label: '工作区总管（p6_ws_admin）' });
    await createDialog.getByRole('button', { name: '创建项目' }).click();
    await expect(createDialog).toBeHidden();
    await expect(page.getByRole('button', { name: '管理 伽马重建项目' })).toBeVisible();

    // Delete Beta from /projects/[id]/settings and verify redirect to /projects
    await page.goto(`${web!.url}/projects/${betaId}/settings`);
    await page.getByRole('button', { name: '永久删除项目' }).click();
    const settingsDialog = page.getByRole('dialog');
    await settingsDialog.getByPlaceholder('BET').fill('BET');
    await settingsDialog.getByRole('button', { name: '永久删除项目' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.locator(`a[href="/projects/${betaId}"]`)).toHaveCount(0);
  });
});

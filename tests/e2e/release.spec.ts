import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, test } from '@playwright/test';
import {
  bootstrapAdmin,
  createAccount,
  disableAccount,
  setProjectMembership,
  supplementProjectAdmin,
} from '../../src/server/accounts/admin';
import { authenticate, changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { issueToken, revokeToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { addUtcDays, DEFAULT_APP_TIMEZONE, todayInTimezone } from '../../src/server/reporting/timezone';
import { createItem, editItem, moveItems } from '../../src/server/work-items/commands';
import { listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';
import { desktopViewports } from './evidence-routes';

const password = 'Release browser password 2026!';
const backlog = { kind: 'backlog' } as const;

test('release: scheduling, filtering, board, member stats and attributable read-only AI', async ({ page, context }) => {
  const clean = await withTestDatabase();
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  try {
    const root = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'root', displayName: '工作区管理员', password })),
    };
    const lead = await createAccount(root, { login: 'lead', displayName: '项目负责人' });
    const former = await createAccount(root, { login: 'former', displayName: '历史成员' });
    const successor = await createAccount(root, { login: 'successor', displayName: '补位管理员' });
    const signIn = async (loginName: string, credential: string) =>
      changePassword((await login(loginName, credential)).secret, password);
    const leadSession = await signIn('lead', lead.credential);
    await signIn('successor', successor.credential);
    const actor = { kind: 'user' as const, userId: lead.userId };
    const p = await createProject(root, { code: 'REL', name: '首批验收', adminUserId: lead.userId });
    const other = await createProject(root, { code: 'OTHER', name: '隔离项目', adminUserId: root.userId });
    const dates = { startsOn: '2026-11-01', endsOn: '2026-11-10' };
    const i = await saveIteration(actor, p.id, { name: '本次迭代', ...dates });
    const old = await saveIteration(actor, p.id, { name: '历史迭代', ...dates });
    const foreign = await saveIteration(root, other.id, { name: '隔离迭代', ...dates });
    const scope = { kind: 'iteration' as const, iterationId: i.id };
    await setProjectMembership(actor, p.id, former.userId, 'member');
    const [open, , done] = await listStatuses(actor, p.id);
    const task = await createItem(actor, p.id, {
      title: '首批拖动验收',
      scope: backlog,
      priority: 'high',
      assigneeId: former.userId,
    });
    await createItem(actor, p.id, { title: '等待分配', scope: backlog });
    await createItem(actor, p.id, { title: '业务需求', scope, type: 'requirement' });
    await createItem(actor, p.id, { title: '现场缺陷', scope, type: 'defect', statusId: done.id });
    await createItem(root, other.id, {
      title: '不得出现在首批项目',
      scope: { kind: 'iteration', iterationId: foreign.id },
    });
    await editItem(actor, p.id, task.id, task.version, { title: '首批拖动验收（已编辑）' });
    await setProjectMembership(actor, p.id, former.userId, null);
    await setIterationArchived(actor, p.id, old.id, true);
    await expect(
      moveItems(actor, p.id, { ids: [task.id], source: backlog, target: { kind: 'iteration', iterationId: old.id } }),
    ).rejects.toMatchObject({ code: 'conflict' });
    await expect(disableAccount(root, lead.userId)).rejects.toMatchObject({ code: 'conflict' });
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const token = await issueToken(actor, p.id, { name: '每周验收', expiresAt });
    const foreignToken = await issueToken(root, other.id, { name: '隔离验收', expiresAt });
    web = await startTestWeb();
    const link = `${web.url}/projects/${p.id}`;
    await context.addCookies([{ name: SESSION_COOKIE, value: leadSession.secret, url: web.url }]);
    await page.goto(`${link}?scope=backlog`);
    for (const n of [1, 2]) {
      const checkbox = page.getByRole('checkbox', { name: `选中 REL-${n}`, exact: true });
      await expect(checkbox).toBeVisible();
      await checkbox.check();
    }
    await page.getByRole('button', { name: '迁移…' }).click();
    await page.getByLabel('迁移目标范围').selectOption(i.id);
    await page.getByRole('button', { name: '确认迁移' }).click();
    await expect(page.getByRole('status').filter({ hasText: '已迁移 2 项' })).toBeVisible();
    await page.getByRole('button', { name: '切换范围', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /本次迭代/ })
      .click();
    await expect(page).toHaveURL(new RegExp(i.id));
    await page.goto(link);
    await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('本次迭代');
    await page.getByRole('button', { name: /^分组/ }).click();
    await page.getByLabel('第 1 级分组').selectOption('status');
    await page.getByLabel('第 2 级分组').selectOption('assignee');
    await page.getByLabel('第 3 级分组').selectOption('priority');
    await page.getByRole('dialog').getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.locator('[data-group-level="3"]').first()).toBeVisible();
    await page.getByRole('button', { name: /^筛选/ }).click();
    const filterDialog = page.getByRole('dialog');
    await filterDialog.getByRole('checkbox', { name: open.name, exact: true }).check();
    await filterDialog.getByRole('checkbox', { name: '任务', exact: true }).check();
    await filterDialog.getByRole('button', { name: '应用', exact: true }).click();
    await expect(page.getByRole('button', { name: /^筛选/ }).locator('.ws-popover-badge')).toHaveText('2');
    await expect(page.locator('[data-group-level="3"]').first()).toBeVisible();
    await page.getByRole('button', { name: '更多', exact: true }).click();
    const csvHref = await page.getByRole('link', { name: '导出 CSV' }).getAttribute('href');
    await page.keyboard.press('Escape');
    const csv = await (await context.request.get(new URL(csvHref!, web.url).href)).text();
    expect(csv).toContain('REL-1');
    expect(csv).not.toMatch(/OTHER|业务需求|现场缺陷/);
    await page.getByRole('link', { name: '看板', exact: true }).click();
    await expect(page.getByText('表格的状态筛选不作用于看板')).toBeVisible();
    const handle = page.getByTestId(`drag-${task.id}`);
    const destination = page.getByRole('region', { name: '已完成', exact: true });
    await expect(destination).toBeVisible();
    const a = await handle.boundingBox(),
      b = await destination.boundingBox();
    if (!a || !b) throw new Error('Missing browser drag target');
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2, { steps: 2 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
    await page.mouse.up();
    await expect(destination.getByRole('link', { name: /REL-1/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '状态已更新' })).toBeVisible();
    await destination.getByRole('link', { name: /REL-1/ }).click();
    const drawer = page.getByRole('dialog', { name: /REL-1/ });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel('标题', { exact: true })).toHaveValue('首批拖动验收（已编辑）');
    await expect(drawer.getByRole('combobox', { name: '状态', exact: true })).toContainText(done.name);
    await page.goBack();
    await page.getByRole('link', { name: '表格', exact: true }).click();
    await expect(page.getByRole('region', { name: '工作项表格' })).toBeVisible();
    await expect(page.getByRole('link', { name: /首批拖动验收/ })).toHaveCount(0);
    await page.getByRole('link', { name: '成员统计' }).click();
    await expect(
      page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /历史成员（已退出）/ }) }),
    ).toContainText('100%');
    await expect(page.getByRole('rowheader', { name: '未分配' })).toBeVisible();
    await page.getByRole('link', { name: '变更记录' }).click();
    await expect(page.getByRole('link', { name: /REL-1/ }).first()).toBeVisible();
    const transport = (secret: string) =>
      new StreamableHTTPClientTransport(new URL('/api/mcp', web!.url), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      });
    const client = new Client({ name: 'release-acceptance', version: '1' });
    await client.connect(transport(token.secret));
    try {
      const now = Date.now();
      const range = {
        from: new Date(now - 7 * 86400_000).toISOString(),
        to: new Date(now + 1000).toISOString(),
        type: 'task',
      };
      const result = await client.callTool({
        name: 'get_iteration_change_summary',
        arguments: { projectId: p.id, iterationId: i.id, ...range },
      });
      expect(result.structuredContent).toMatchObject({
        counts: { completed: { eventCount: 1, distinctItemCount: 1 }, moved_in: { eventCount: 2 } },
      });
      const sources = await client.callTool({
        name: 'list_changes',
        arguments: { projectId: p.id, scope, ...range, category: 'completed' },
      });
      expect(sources.structuredContent).toMatchObject({
        items: [{ item: { shortNumber: 'REL-1', url: `${link}/items/${task.id}` } }],
      });
      const outside = await fetch(
        `${web.url}/api/v1/projects/${p.id}/changes?scope=${i.id}&${new URLSearchParams(range)}`,
        { headers: { Authorization: `Bearer ${foreignToken.secret}` } },
      );
      expect(outside.status).toBe(404);
      await supplementProjectAdmin(root, p.id, successor.userId);
      await disableAccount(root, lead.userId);
      expect(await authenticate(leadSession.secret)).toBeNull();
      await revokeToken({ kind: 'user', userId: successor.userId }, p.id, token.id);
      expect(
        (await fetch(`${web.url}/api/v1/projects`, { headers: { Authorization: `Bearer ${token.secret}` } })).status,
      ).toBe(401);
    } finally {
      await client.close();
    }
  } finally {
    try {
      await web?.close();
    } finally {
      await clean();
    }
  }
});

for (const viewport of desktopViewports) {
  test(`工作台到项目再返回（${viewport.width}×${viewport.height}）`, async ({ page, context }) => {
    const clean = await withTestDatabase();
    let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
    try {
      await page.setViewportSize(viewport);

      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'loop_root', displayName: '工作区管理员', password })),
      };
      const lead = await createAccount(root, { login: 'loop_lead', displayName: '跨页验收成员' });
      const leadSession = await changePassword((await login('loop_lead', lead.credential)).secret, password);
      const actor = { kind: 'user' as const, userId: lead.userId };

      const project = await createProject(root, {
        code: 'LOOP',
        name: '跨页闭环项目',
        adminUserId: lead.userId,
      });
      const today = todayInTimezone(DEFAULT_APP_TIMEZONE);
      const iteration = await saveIteration(actor, project.id, {
        name: '闭环验收迭代',
        startsOn: addUtcDays(today, -3),
        endsOn: addUtcDays(today, 10),
      });
      const scope = { kind: 'iteration' as const, iterationId: iteration.id };

      await createItem(actor, project.id, {
        title: '闭环验收原任务',
        type: 'task',
        scope,
        assigneeId: lead.userId,
        priority: 'high',
        startDate: today,
        dueDate: addUtcDays(today, 3),
        estimateDays: 2,
      });
      await createItem(actor, project.id, {
        title: '迭代对照任务',
        type: 'task',
        scope,
        assigneeId: null,
        priority: 'normal',
        startDate: today,
        dueDate: addUtcDays(today, 4),
        estimateDays: 1,
      });

      web = await startTestWeb();
      await context.addCookies([{ name: SESSION_COOKIE, value: leadSession.secret, url: web.url }]);

      // 1. 从个人工作台开始，核对工作区导航与本人负责的已排期任务
      await page.goto(`${web.url}/my-tasks`);
      const rail = page.getByRole('navigation', { name: '工作区导航' });
      await expect(rail).toBeVisible();
      await expect(page.getByRole('button', { name: '闭环验收原任务', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      // 2. 从经常用项目进入项目并切换到对应迭代
      const frequentProjects = page.getByRole('region', { name: '常用项目' });
      await expect(frequentProjects).toBeVisible();
      await frequentProjects.getByRole('link', { name: /跨页闭环项目/ }).click();
      await expect(page).toHaveURL(`${web.url}/projects/${project.id}`);

      await page.getByRole('button', { name: '切换范围', exact: true }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /闭环验收迭代/ })
        .click();
      await expect(page).toHaveURL(new RegExp(`scope=${iteration.id}`));
      await expect(page.getByRole('button', { name: '切换范围', exact: true })).toContainText('闭环验收迭代');
      await expect(page.getByRole('link', { name: '闭环验收原任务', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: '迭代对照任务', exact: true })).toBeVisible();

      // 3. 带搜索词在表格、看板、时间线三视图间切换
      const searchTerm = '闭环验收';
      await page.getByRole('searchbox', { name: '搜索标题或编号' }).fill(searchTerm);
      await page.getByRole('button', { name: '搜索', exact: true }).click();
      await expect(page).toHaveURL((url) => url.searchParams.get('q') === searchTerm);
      await expect(page.getByRole('link', { name: '闭环验收原任务', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: '迭代对照任务', exact: true })).toHaveCount(0);

      const viewNav = page.getByRole('navigation', { name: '项目视图' });
      await viewNav.getByRole('link', { name: '看板', exact: true }).click();
      await expect(viewNav.getByRole('link', { name: '看板', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('scope') === iteration.id &&
          url.searchParams.get('tab') === 'board' &&
          url.searchParams.get('q') === searchTerm,
      );
      await expect(page.getByRole('link', { name: /闭环验收原任务/ })).toBeVisible();
      await expect(page.getByRole('link', { name: /迭代对照任务/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      await viewNav.getByRole('link', { name: '时间线', exact: true }).click();
      await expect(viewNav.getByRole('link', { name: '时间线', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('scope') === iteration.id &&
          url.searchParams.get('tab') === 'timeline' &&
          url.searchParams.get('q') === searchTerm,
      );
      await expect(page.getByRole('region', { name: '时间线排期' })).toBeVisible();
      await expect(page.getByText('闭环验收原任务')).toBeVisible();
      await expect(page.getByText('迭代对照任务')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

      // 4. 切回表格打开并排详情，保存新标题「验收后标题」后清除旧搜索
      await viewNav.getByRole('link', { name: '表格', exact: true }).click();
      await expect(viewNav.getByRole('link', { name: '表格', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('scope') === iteration.id &&
          !url.searchParams.has('tab') &&
          url.searchParams.get('q') === searchTerm,
      );

      await page.getByRole('link', { name: '闭环验收原任务', exact: true }).click();
      const drawer = page.getByRole('region', { name: '工作项详情' });
      await expect(drawer).toBeVisible();
      await drawer.getByLabel('标题', { exact: true }).fill('验收后标题');
      await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
      await expect(drawer.getByRole('status')).toContainText('已保存工作项');
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toHaveCount(0);

      await expect(page.getByRole('link', { name: '验收后标题', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: '清空搜索', exact: true }).click();
      await expect(page).toHaveURL((url) => !url.searchParams.has('q'));
      await expect(page.getByRole('link', { name: '验收后标题', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: '迭代对照任务', exact: true })).toBeVisible();

      // 5. 从工作区导航返回个人页并刷新验证持久化
      await rail.getByRole('link', { name: '工作台' }).click();
      await expect(page).toHaveURL(`${web.url}/my-tasks`);
      await page.reload();

      await expect(page.getByRole('button', { name: '验收后标题', exact: true })).toBeVisible();
      await expect(page.getByRole('navigation', { name: '工作区导航' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    } finally {
      try {
        await web?.close();
      } finally {
        await clean();
      }
    }
  });
}

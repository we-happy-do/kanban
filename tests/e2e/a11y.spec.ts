import { wideDesktop } from './evidence-routes';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { upsertMemberMonthCapacity } from '../../src/server/reporting/capacity';
import { monthBounds, todayInTimezone } from '../../src/server/reporting/timezone';
import { createItem, editItem } from '../../src/server/work-items/commands';
import { addChecklistItem, createComment, updateChecklistItem } from '../../src/server/work-items/comments';
import { listStatuses, saveIteration, saveStatus } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'A11y gate password 2026!';

function formatA11yViolations(
  label: string,
  violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations'],
): string {
  if (violations.length === 0) return '';
  const details = violations
    .map((v) => {
      const nodes = v.nodes
        .map((n) => `    - target: ${n.target.join(' ')}\n      summary: ${n.failureSummary ?? '(none)'}`)
        .join('\n');
      return `[${v.impact}] ${v.id}: ${v.help} (${v.helpUrl})\n${nodes}`;
    })
    .join('\n\n');
  return `WCAG 2 A/AA violations on ${label}:\n\n${details}`;
}

async function expectNoSeriousA11yViolations(page: Page, label: string) {
  const scan = async () => {
    await expect(page).toHaveTitle(/\S+/);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.chart-canvas').analyze();
    return results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  };
  let seriousOrCritical = await scan();
  if (seriousOrCritical.length === 1 && seriousOrCritical[0]?.id === 'document-title') {
    seriousOrCritical = await scan();
  }
  expect(seriousOrCritical, formatA11yViolations(label, seriousOrCritical)).toEqual([]);
}

test.describe.serial('WCAG 2 A/AA automated accessibility gate across core routes', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
  let adminSecret = '';
  let projectId = '';
  let activeIterId = '';
  let parentItemId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'a11y_admin', displayName: '无障碍巡检管理员', password })),
      };
      adminSecret = (await login('a11y_admin', password)).secret;

      const member = await createAccount(root, { login: 'a11y_member', displayName: '协作研发成员' });
      await changePassword((await login('a11y_member', member.credential)).secret, password);

      const project = await createProject(root, {
        code: 'A11Y',
        name: '无障碍巡检项目',
        adminUserId: root.userId,
      });
      projectId = project.id;
      await setProjectMembership(root, project.id, member.userId, 'member');

      const currentMonth = todayInTimezone('Asia/Shanghai').slice(0, 7);
      const { monthStart, monthEnd } = monthBounds(currentMonth);

      const activeIter = await saveIteration(root, project.id, {
        name: '当前巡检迭代',
        startsOn: monthStart,
        endsOn: monthEnd,
      });
      activeIterId = activeIter.id;

      // Configure 4 custom-colored statuses
      const initialStatuses = await listStatuses(root, project.id);
      const unstarted = initialStatuses.find((s) => s.category === 'unstarted')!;
      const started = initialStatuses.find((s) => s.category === 'started')!;
      const completed = initialStatuses.find((s) => s.category === 'completed')!;

      await saveStatus(root, project.id, { id: unstarted.id, name: unstarted.name, color: 'slate' });
      await saveStatus(root, project.id, { id: started.id, name: started.name, color: 'blue' });
      await saveStatus(root, project.id, { id: completed.id, name: completed.name, color: 'emerald' });
      const reviewStatus = await saveStatus(root, project.id, {
        name: '待验收',
        category: 'started',
        color: 'violet',
      });

      // Seed parent/child items with schedule & estimates
      const parent = await createItem(root, project.id, {
        title: '核心视觉与无障碍升级主需求',
        type: 'requirement',
        description: [
          '- [x] 父级任务',
          '  - 子步骤一',
          '  - 子步骤二',
          '- [ ] 待验收任务',
          '',
          '| 维度 | 桌面端 | 移动端 |',
          '| --- | --- | --- |',
          '| 溢出 | 0px | 0px |',
          '',
          '```ts',
          'export const gate = "wcag-2-aa";',
          '```',
        ].join('\n'),
        scope: { kind: 'iteration', iterationId: activeIter.id },
        statusId: started.id,
        priority: 'high',
        assigneeId: root.userId,
        startDate: monthStart,
        dueDate: monthEnd,
        estimateDays: 6,
      });
      parentItemId = parent.id;

      await createItem(root, project.id, {
        title: '子任务：完成看板状态色条与对比度核验',
        type: 'task',
        parentId: parent.id,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        statusId: reviewStatus.id,
        priority: 'normal',
        assigneeId: member.userId,
        startDate: monthStart,
        dueDate: monthEnd,
        estimateDays: 3,
      });

      const childDone = await createItem(root, project.id, {
        title: '子任务：补充离线字体与焦点样式回归',
        type: 'task',
        parentId: parent.id,
        scope: { kind: 'iteration', iterationId: activeIter.id },
        statusId: unstarted.id,
        priority: 'low',
        assigneeId: member.userId,
        startDate: monthStart,
        dueDate: monthEnd,
        estimateDays: 2,
      });
      await editItem(root, project.id, childDone.id, childDone.version, { statusId: completed.id });

      await createItem(root, project.id, {
        title: '待办池排期调研项',
        type: 'defect',
        scope: { kind: 'backlog' },
        statusId: unstarted.id,
        priority: 'urgent',
        assigneeId: root.userId,
      });

      // Seed comments and checklist on parent item
      await createComment(root, project.id, parent.id, {
        body: '已启动全站 WCAG 2 AA 对比度与键盘可访问性检查。',
        mentionedUserIds: [member.userId],
      });
      const check1 = await addChecklistItem(root, project.id, parent.id, { title: '核验主按钮与徽章对比度' });
      await updateChecklistItem(root, project.id, parent.id, check1.id, { completed: true });
      await addChecklistItem(root, project.id, parent.id, { title: '核验浮层与抽屉 ARIA 语义' });

      // Seed workload capacity override
      await upsertMemberMonthCapacity(root, {
        userId: member.userId,
        month: currentMonth,
        availableDays: 18,
        note: '休假 3 天',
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

  test('1. /login has zero critical/serious WCAG 2 AA violations', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${web!.url}/login`);
    await expect(page.locator('.app-auth-card')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/login');
  });

  test('2. /projects has zero critical/serious WCAG 2 AA violations', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects`);
    await expect(page.locator('.projects-grid')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects');
  });

  test('3. /my-tasks has zero critical/serious WCAG 2 AA violations', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/my-tasks`);
    await expect(page.locator('.ws-page')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/my-tasks');
  });

  test('4. /projects/<id> table, filter popover, and item detail drawer have zero critical/serious WCAG 2 AA violations', async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // Default table state
    await page.goto(`${web!.url}/projects/${projectId}?scope=${activeIterId}`);
    await expect(page.locator('.work-table-scroll')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id> (table default)');

    // Open 筛选 popover state
    await page.getByRole('button', { name: /^筛选/ }).click();
    const filterDialog = page.getByRole('dialog');
    await expect(filterDialog).toBeVisible();
    await expect(filterDialog).toHaveCSS('opacity', '1');
    await expectNoSeriousA11yViolations(page, '/projects/<id> (filter popover open)');
    await page.keyboard.press('Escape');
    await expect(filterDialog).toHaveCount(0);

    // Open right detail drawer ?item=<id> state
    await page.goto(`${web!.url}/projects/${projectId}?scope=${activeIterId}&item=${parentItemId}`);
    await expect(page.locator('section.item-drawer-panel[role="dialog"]')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id>?item=<id> (detail drawer open)');

    // Switch description to preview mode and verify nested list inside GFM task-list-item stacks vertically
    await page.getByRole('button', { name: '预览', exact: true }).click();
    const taskItem = page.locator('.item-markdown li.task-list-item').first();
    const taskCheckbox = taskItem.locator("input[type='checkbox']").first();
    const nestedList = taskItem.locator('ul').first();
    await expect(nestedList).toBeVisible();
    const [checkboxBox, nestedListBox] = await Promise.all([taskCheckbox.boundingBox(), nestedList.boundingBox()]);
    expect(checkboxBox).not.toBeNull();
    expect(nestedListBox).not.toBeNull();
    expect(nestedListBox!.y).toBeGreaterThanOrEqual(checkboxBox!.y + checkboxBox!.height);
    await expectNoSeriousA11yViolations(page, '/projects/<id>?item=<id> (detail drawer preview)');

    // Verify no horizontal overflow at 1920x1080 wide viewport with nested task list
    await page.setViewportSize(wideDesktop);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test('5. /projects/<id>?tab=board has zero critical/serious WCAG 2 AA violations', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects/${projectId}?scope=${activeIterId}&tab=board`);
    await expect(page.locator('.board-card').first()).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id>?tab=board');
  });

  test('6. /projects/<id>/stats has zero critical/serious WCAG 2 AA violations', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects/${projectId}/stats?scope=${activeIterId}`);
    await expect(page.locator('.ws-header')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id>/stats');
  });

  test('7. /projects/<id>/changes has zero critical/serious WCAG 2 AA violations', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/projects/${projectId}/changes?scope=${activeIterId}`);
    await expect(page.locator('.ws-header')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id>/changes');

    // Open DateRangePicker popover with active multi-day range and verify range_middle contrast
    await page.getByRole('button', { name: '打开日期范围日历' }).click();
    const rangeDialog = page.getByRole('dialog', { name: '选择日期范围' });
    await expect(rangeDialog).toBeVisible();
    await expect(rangeDialog).toHaveCSS('opacity', '1');
    const selectedButtons = rangeDialog.locator('td[data-selected="true"] button');
    expect(await selectedButtons.count()).toBeGreaterThanOrEqual(3);
    const middleButton = selectedButtons.nth(1);
    const middleColor = await middleButton.evaluate((el) => getComputedStyle(el).color);
    expect(middleColor).not.toBe('rgb(255, 255, 255)');
    await expectNoSeriousA11yViolations(page, '/projects/<id>/changes (date range picker open)');
  });

  test('8. /workload overview and capacity modal have zero critical/serious WCAG 2 AA violations', async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);
    await page.goto(`${web!.url}/workload`);
    await expect(page.getByRole('heading', { level: 1, name: '团队人力总览' })).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/workload (overview)');

    await page.getByRole('button', { name: '容量设置', exact: true }).click();
    const capacityModal = page.getByRole('dialog', { name: '容量与工作日设置' });
    await expect(capacityModal).toBeVisible();
    await expect(capacityModal).toHaveCSS('opacity', '1');
    await expectNoSeriousA11yViolations(page, '/workload (capacity modal open)');
  });

  test('9. /projects/<id>/settings and /admin have zero critical/serious WCAG 2 AA violations', async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    await page.goto(`${web!.url}/projects/${projectId}/settings`);
    await expect(page.locator('.ws-page')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/projects/<id>/settings');

    await page.goto(`${web!.url}/admin`);
    await expect(page.locator('.ws-page')).toBeVisible();
    await expectNoSeriousA11yViolations(page, '/admin');
  });
});

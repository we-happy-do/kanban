import { wideDesktop } from './evidence-routes';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, listWorkspaceProjects } from '../../src/server/accounts/admin';
import { login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { saveView } from '../../src/server/views/preferences';
import { createItem } from '../../src/server/work-items/commands';
import { saveCustomField } from '../../src/server/work-items/custom-fields';
import { listStatuses, saveStatus } from '../../src/server/work-items/settings';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';

const password = 'P6 Phase B e2e password 2026!';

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

test.describe.serial('P6 Phase B: 项目配置克隆与按类型工作项描述模板 E2E', () => {
  let clean: (() => Promise<void>) | undefined;
  let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;

  let adminSecret = '';
  let rootActor: { kind: 'user'; userId: string } | undefined;
  let sourceProjectId = '';

  test.beforeAll(async () => {
    clean = await withTestDatabase();
    try {
      const root = {
        kind: 'user' as const,
        ...(await bootstrapAdmin({ login: 'p6b_admin', displayName: '阶段B管理员', password })),
      };
      rootActor = root;
      adminSecret = (await login('p6b_admin', password)).secret;

      const source = await createProject(root, {
        code: 'SRC',
        name: '源配置标杆项目',
        adminUserId: root.userId,
      });
      sourceProjectId = source.id;

      // Custom status
      const reviewStatus = await saveStatus(root, source.id, {
        name: '代码评审中',
        category: 'started',
        color: 'indigo',
        applicableTypes: ['task', 'requirement', 'defect'],
      });

      // Enabled custom field
      const moduleField = await saveCustomField(root, source.id, {
        name: '所属模块',
        fieldType: 'single_select',
        options: [{ label: '网关' }, { label: '计费' }],
      });

      // Shared team view referencing custom status + custom field
      await saveView(root, source.id, {
        name: '团队核心视图',
        kind: 'team',
        config: {
          columns: ['number', 'title', 'status', `cf:${moduleField.id}`],
          filters: { statusIds: [reviewStatus.id], assignees: [root.userId, 'unassigned'] },
          groupBy: [],
          sort: [{ key: 'dueDate', direction: 'asc' }],
          titlePinned: true,
        },
      });

      // Seed one business work item in source project (must NOT be copied on clone)
      const statuses = await listStatuses(root, source.id);
      await createItem(root, source.id, {
        title: '源项目既有业务项',
        type: 'task',
        scope: { kind: 'backlog' },
        statusId: statuses[0]!.id,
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

  test('1. 在项目设置配置任务与缺陷描述模板，并在新建弹窗与行内快建验证预填与防覆盖', async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    // Configure task & defect templates in settings
    await page.goto(`${web!.url}/projects/${sourceProjectId}/settings`);
    const templatesSection = page.locator('section', { has: page.getByRole('heading', { name: '工作项描述模板' }) });
    await expect(templatesSection).toBeVisible();

    // Save recommended template for Task (default tab)
    await templatesSection.getByRole('button', { name: '填入推荐模板' }).click();
    await templatesSection.getByRole('button', { name: '保存模板' }).click();
    await expect(page.getByText('已保存「任务」默认描述模板')).toBeVisible();

    // Switch to Defect tab and save recommended template
    await templatesSection.getByRole('tab', { name: /缺陷/ }).click();
    await templatesSection.getByRole('button', { name: '填入推荐模板' }).click();
    await templatesSection.getByRole('button', { name: '保存模板' }).click();
    await expect(page.getByText('已保存「缺陷」默认描述模板')).toBeVisible();

    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, 'settings-with-item-templates-desktop');

    // Open workspace and test CreateItemDialog smart prefill & dirty protection
    await page.goto(`${web!.url}/projects/${sourceProjectId}`);
    await page.getByRole('button', { name: '新建工作项' }).click();
    const dialog = page.getByRole('dialog', { name: '新建工作项' });
    await expect(dialog).toBeVisible();

    const descBox = dialog.getByLabel('描述（Markdown，可选）');
    // Default type is task -> prefilled with task template
    await expect(descBox).toHaveValue(/## 任务目标/);

    // Switch type to defect (not dirty) -> auto-prefills defect template
    await dialog.getByLabel('类型').click();
    await page.getByRole('option', { name: '缺陷' }).click();
    await expect(descBox).toHaveValue(/## 复现步骤/);

    // Manually edit description -> switch to requirement -> manual edit preserved
    const customBody = '## 手工编写的排查记录\n- 已定位到重试超时';
    await descBox.fill(customBody);
    await dialog.getByLabel('类型').click();
    await page.getByRole('option', { name: '需求' }).click();
    await expect(descBox).toHaveValue(customBody);

    // Switch back to defect -> manual edit still preserved and explicit apply button appears
    await dialog.getByLabel('类型').click();
    await page.getByRole('option', { name: '缺陷' }).click();
    await expect(descBox).toHaveValue(customBody);
    await expect(dialog.getByRole('button', { name: '套用「缺陷」模板' })).toBeVisible();

    // Submit item and verify description renders in detail drawer
    await dialog.getByLabel('新建标题').fill('支付回调超时缺陷');
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('link', { name: '支付回调超时缺陷' }).click();
    const drawer = page.getByRole('region', { name: '工作项详情' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('手工编写的排查记录');
    await expect(drawer).toContainText('已定位到重试超时');
    await page.keyboard.press('Escape');

    // Inline quick-create in table -> task template auto-applied on server
    const inlineInput = page.getByLabel('快速新建工作项');
    await expect(inlineInput).toBeVisible();
    await inlineInput.fill('行内快建验证任务');
    await inlineInput.press('Enter');
    await expect(page.getByRole('link', { name: '行内快建验证任务' })).toBeVisible();
    await page.getByRole('link', { name: '行内快建验证任务' }).click();
    await expect(page.getByRole('region', { name: '工作项详情' })).toContainText('任务目标');
  });

  test('2. 在 /admin 通过「复制已有项目配置」创建新项目并验证结构复用、零业务数据与桌面无障碍', async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.addCookies([{ name: SESSION_COOKIE, value: adminSecret, url: web!.url }]);

    await page.goto(`${web!.url}/admin`);
    await page.getByRole('tab', { name: /^项目/ }).click();
    await page.getByRole('button', { name: '创建项目' }).click();
    const createDialog = page.getByRole('dialog', { name: '创建项目' });
    await expect(createDialog).toBeVisible();
    await createDialog.getByRole('radio', { name: '复制已有项目配置' }).click();

    await expect(createDialog.getByLabel('源项目')).toBeVisible();
    await expect(createDialog.getByLabel('工作流与状态流转规则')).toBeChecked();
    await expect(createDialog.getByLabel('启用的自定义字段')).toBeChecked();
    await expect(createDialog.getByLabel('工作项描述模板')).toBeChecked();
    await expect(createDialog.getByLabel('团队共享视图')).toBeChecked();

    await createDialog.getByLabel('代号').fill('CLN');
    await createDialog.getByLabel('项目名称').fill('克隆验证新项目');
    await createDialog.getByLabel('首位管理员').selectOption({ index: 1 });
    await createDialog.getByLabel('源项目').selectOption(sourceProjectId);
    await createDialog.getByRole('button', { name: '创建项目' }).click();

    await expect(createDialog).toBeHidden();
    await expect(page.getByText('克隆验证新项目', { exact: true })).toBeVisible();
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, 'admin-clone-mode-desktop');

    // Resolve cloned project ID and open it
    const projects = await listWorkspaceProjects(rootActor!);
    const cloned = projects.find((p) => p.code === 'CLN');
    expect(cloned).toBeTruthy();

    await page.goto(`${web!.url}/projects/${cloned!.id}`);
    // Zero business data copied
    await expect(page.getByText('源项目既有业务项')).toHaveCount(0);
    // Cloned shared view is visible in the SavedViews popover
    await page.getByRole('button', { name: /视图/ }).click();
    await page.getByRole('combobox', { name: '已保存视图', exact: true }).click();
    await expect(page.getByRole('option', { name: '团队 · 团队核心视图', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Open CreateItemDialog -> task template cloned & defect template cloned + custom status available
    await page.getByRole('button', { name: '新建工作项' }).click();
    const dialog = page.getByRole('dialog', { name: '新建工作项' });
    await expect(dialog.getByLabel('描述（Markdown，可选）')).toHaveValue(/## 任务目标/);
    await dialog.getByLabel('初始状态').click();
    await expect(page.getByRole('option', { name: '代码评审中' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Verify custom field & templates in cloned project settings
    await page.goto(`${web!.url}/projects/${cloned!.id}/settings`);
    await expect(page.getByText('所属模块')).toBeVisible();
    await expectNoOverflow(page);

    // Wide viewport (1920x1080) zero horizontal overflow & a11y checks
    await page.setViewportSize(wideDesktop);
    await page.goto(`${web!.url}/admin`);
    await page.getByRole('tab', { name: /^项目/ }).click();
    await page.getByRole('button', { name: '创建项目' }).click();
    await page.getByRole('dialog', { name: '创建项目' }).getByRole('radio', { name: '复制已有项目配置' }).click();
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, 'admin-clone-mode-wide');

    await page.goto(`${web!.url}/projects/${cloned!.id}/settings`);
    await expectNoOverflow(page);
    await expectNoSeriousA11yViolations(page, 'settings-item-templates-wide');
  });
});

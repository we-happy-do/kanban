import { desktopViewports, wideDesktop } from './evidence-routes';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import type { Actor } from '@/shared/contracts';
import { db } from '../../src/server/db';
import { listChanges } from '../../src/server/reporting/changes';
import { createProject, type ProjectRef } from '../../src/server/projects/access';
import { archiveItem, createItem, getItem } from '../../src/server/work-items/commands';
import { createComment, deleteComment, listItemComments } from '../../src/server/work-items/comments';
import { listItemEvents } from '../../src/server/work-items/events';
import { listStatuses, saveStatus } from '../../src/server/work-items/settings';
import { applyWorkflowTemplate, listWorkflowTemplates } from '../../src/server/work-items/templates';
import { seedPagedComments, startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { pickOption } from '../support/ui-helpers';

const scope = { kind: 'backlog' } as const;
const password = 'Phase B browser fixture 2026!';
let releaseDatabase: Awaited<ReturnType<typeof withTestDatabase>> | undefined;
let web: Awaited<ReturnType<typeof startTestWeb>> | undefined;
let actor: Extract<Actor, { kind: 'user' }>;
let project: ProjectRef;
let splitTemplate: string;
let standardTemplate: string;
let session: string;

const itemUrl = (id: string) => `/projects/${project.id}/items/${id}`;

test.beforeAll(async () => {
  releaseDatabase = await withTestDatabase();
  try {
    actor = { kind: 'user', ...(await bootstrapAdmin({ login: 'phaseb_root', displayName: '阶段B管理员', password })) };
    session = (await login('phaseb_root', password)).secret;
    project = await createProject(actor, { code: 'PHB', name: '阶段 B 验收项目', adminUserId: actor.userId });
    const templates = await listWorkflowTemplates(actor);
    splitTemplate = templates.find((template) => template.name === '产研分类型流')!.id;
    standardTemplate = templates.find((template) => template.name === '标准产研流')!.id;
    web = await startTestWeb();
  } catch (error) {
    await releaseDatabase();
    releaseDatabase = undefined;
    throw error;
  }
});

test.afterAll(async () => {
  try {
    await web?.close();
  } finally {
    await releaseDatabase?.();
  }
});

test.beforeEach(async ({ context, page }) => {
  await context.addCookies([{ name: SESSION_COOKIE, value: session, url: web!.url }]);
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function assertNoOverflow(page: Page) {
  await expect
    .poll(() =>
      page
        .locator('.ws-page')
        .first()
        .evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    )
    .toBeLessThanOrEqual(0);
}

test('详情支持安全预览、清单、评论提及与归档只读', async ({ page }) => {
  const item = await createItem(actor, project.id, { title: '协作验收', scope });
  const description =
    '# 验收标题\n- 验收条目\n\n```\n示例代码\n```\n<script>无效标签</script>\n[参考文档](https://example.com/spec)\n[坏链接](javascript:alert(1))';
  await page.goto(`${web!.url}/projects/${project.id}?item=${item.id}`);
  const drawer = page.getByRole('region', { name: '工作项详情' });
  await drawer.getByLabel('详情描述', { exact: true }).fill(description);
  await drawer.getByRole('button', { name: '预览', exact: true }).click();
  await expect(drawer.getByRole('heading', { name: '验收标题' })).toBeVisible();
  await expect(drawer.locator('li').filter({ hasText: '验收条目' })).toBeVisible();
  await expect(drawer.locator('pre')).toHaveText('示例代码');
  await expect(drawer.getByText('<script>无效标签</script>')).toBeVisible();
  await expect(drawer.locator('.item-description-preview script')).toHaveCount(0);
  const safeLink = drawer.locator('.item-description-preview a');
  await expect(safeLink).toHaveCount(1);
  await expect(safeLink).toHaveText('参考文档');
  await expect(safeLink).toHaveAttribute('href', 'https://example.com/spec');
  await expect(safeLink).toHaveCSS('text-decoration-line', 'underline');

  await drawer.getByRole('tab', { name: /^详情描述/ }).click();
  const addCheck = async (title: string) => {
    await drawer.getByLabel('新检查项').fill(title);
    await drawer.getByRole('button', { name: '+ 添加检查项', exact: true }).click();
    await expect(drawer.getByRole('checkbox', { name: title, exact: true })).toBeVisible();
  };
  await addCheck('清单甲');
  await drawer.getByRole('checkbox', { name: '清单甲', exact: true }).check();
  await expect(drawer.getByRole('heading', { name: '验收清单（1/1）' })).toBeVisible();
  await expect(drawer.getByRole('progressbar')).toBeVisible();
  await addCheck('清单乙');
  const checklistRow = (title: string) => drawer.locator('.item-checklist-row').filter({ hasText: title });
  await checklistRow('清单乙').getByRole('button', { name: '清单乙', exact: true }).click();
  await drawer.getByLabel('检查项名称').fill('修改后的清单乙');
  await drawer.getByLabel('检查项名称').press('Enter');
  const reorderHandle = checklistRow('修改后的清单乙').getByRole('button', { name: '拖动排序 修改后的清单乙' });
  await expect(reorderHandle).toBeEnabled();
  await reorderHandle.focus();
  await page.keyboard.press('Space');
  await expect(reorderHandle).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
  await page.keyboard.press('ArrowUp');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
  await page.keyboard.press('Space');
  await expect(drawer.locator('.item-checklist-row').first()).toContainText('修改后的清单乙');

  // Verify reordered checklist persists on a freshly loaded page
  const reloadPage = await page.context().newPage();
  try {
    await reloadPage.goto(`${web!.url}/projects/${project.id}?item=${item.id}`);
    await reloadPage
      .getByRole('region', { name: '工作项详情' })
      .getByRole('tab', { name: /^详情描述/ })
      .click();
    await expect(
      reloadPage.getByRole('region', { name: '工作项详情' }).locator('.item-checklist-row').first(),
    ).toContainText('修改后的清单乙');
  } finally {
    await reloadPage.close();
  }

  await checklistRow('修改后的清单乙').getByRole('button', { name: '删除' }).click();
  await expect(drawer.locator('.item-checklist-row')).toHaveCount(1);
  await drawer.getByRole('tab', { name: /^详情描述/ }).click();
  await expect(drawer.getByRole('heading', { name: '验收标题' })).toBeVisible();
  expect(await drawer.locator('form form').count()).toBe(0);

  await drawer.getByRole('tab', { name: /^评论与动态/ }).click();
  const composer = drawer.getByLabel('发表评论', { exact: true });
  await composer.fill('@阶段');
  await drawer.getByRole('listbox').getByRole('option', { name: '阶段B管理员' }).click();
  await drawer.getByRole('button', { name: '发表评论', exact: true }).click();
  const comment = drawer.locator('.item-comment-body').filter({ hasText: '@阶段B管理员' });
  await expect(comment).toBeVisible();
  expect((await listItemComments(actor, project.id, item.id)).items[0].mentionedUserIds).toEqual([actor.userId]);
  expect((await getItem(actor, project.id, item.id)).version).toBe(item.version);
  expect(await listItemEvents(actor, project.id, item.id)).toHaveLength(1);

  await drawer.getByRole('button', { name: /^评论 \(/ }).click();
  await drawer.getByRole('button', { name: '编辑', exact: true }).last().click();
  await drawer.getByLabel('编辑评论', { exact: true }).fill('评论修改草稿');
  await drawer.getByRole('button', { name: /^操作记录 \(/ }).click();
  await expect(drawer.getByText(/创建了工作项/)).toBeVisible();
  await drawer.getByRole('button', { name: '全部', exact: true }).click();
  await expect(drawer.getByLabel('编辑评论', { exact: true })).toHaveValue('评论修改草稿');
  await drawer.getByRole('button', { name: '保存评论' }).click();
  await expect(drawer.getByText('评论修改草稿', { exact: true })).toBeVisible();
  await drawer
    .locator('.item-timeline-comment')
    .filter({ hasText: '评论修改草稿' })
    .getByRole('button', { name: '删除', exact: true })
    .click();
  await expect(drawer.getByText('评论修改草稿', { exact: true })).toHaveCount(0);
  await composer.fill('归档后仍可查看');
  await drawer.getByRole('button', { name: '发表评论', exact: true }).click();
  await expect(drawer.getByText('归档后仍可查看', { exact: true })).toBeVisible();
  await drawer.getByRole('button', { name: '保存工作项', exact: true }).click();
  await expect(drawer.getByText(/已保存工作项/)).toBeVisible();
  await drawer.getByRole('button', { name: '归档工作项', exact: true }).click();
  await expect(drawer.getByText('工作项已归档', { exact: true })).toBeVisible();
  await expect(drawer.getByText('归档后仍可查看', { exact: true })).toBeVisible();
  await expect(composer).toHaveCount(0);
  await drawer.getByRole('tab', { name: /^详情描述/ }).click();
  await expect(drawer.getByRole('checkbox', { name: '清单甲' })).toBeDisabled();
  await expect(drawer.getByLabel('新检查项')).toHaveCount(0);
  await drawer.getByRole('tab', { name: /^详情描述/ }).click();
  await expect(drawer.getByRole('heading', { name: '验收标题' })).toBeVisible();
});

test('详情 Markdown 预览支持 GFM 表格、任务清单与代码块复制且桌面端无横向溢出', async ({ page }) => {
  const gfmDescription = [
    '## 回调字段与验收标准',
    '',
    '| 字段名 | 类型 | 必填 | 校验规则 | 业务说明 |',
    '| --- | --- | --- | --- | --- |',
    '| `out_trade_no` | string | 是 | 全局唯一幂等主键 | 商户订单号，用于支付回调去重与对账补偿 |',
    '| `notify_signature` | string | 是 | RSA2 验签通过 | 渠道异步通知签名，验签失败直接拒收 |',
    '',
    '- [x] 完成回调幂等表唯一索引 DDL 变更',
    '- [ ] 补充并发重入压测单元测试用例',
    '',
    '```ts',
    'const ok = true;',
    '```',
  ].join('\n');
  const item = await createItem(actor, project.id, { title: 'GFM 预览验收', description: gfmDescription, scope });
  await page.goto(`${web!.url}/projects/${project.id}?item=${item.id}`);
  const drawer = page.getByRole('region', { name: '工作项详情' });
  await drawer.getByRole('button', { name: '预览', exact: true }).click();

  const preview = drawer.locator('.item-description-preview');
  await expect(preview.locator('.item-md-table-scroll table')).toBeVisible();
  await expect(preview.locator('th', { hasText: '字段名' })).toBeVisible();
  await expect(preview.locator('td code', { hasText: 'out_trade_no' })).toBeVisible();
  const checkboxes = preview.locator('input[type="checkbox"]');
  await expect(checkboxes).toHaveCount(2);
  await expect(checkboxes.nth(0)).toBeChecked();
  await expect(checkboxes.nth(0)).toBeDisabled();
  await expect(checkboxes.nth(1)).not.toBeChecked();
  await expect(preview.locator('.item-md-code-bar .item-md-code-copy')).toBeVisible();
  await expect(preview.locator('pre')).toHaveText('const ok = true;');
  await expect(preview.locator('pre button')).toHaveCount(0);

  await page.setViewportSize(wideDesktop);
  await assertNoOverflow(page);
});

test('令牌显式授权后 API 与 MCP 可分页读取未删除评论', async ({ page, request }) => {
  const item = await createItem(actor, project.id, { title: '令牌评论验收', description: '仅项目内可见', scope });
  await seedPagedComments(project.id, item.id, actor.userId);
  const removed = await createComment(actor, project.id, item.id, { body: '删除后不可见' });
  await deleteComment(actor, project.id, item.id, removed.id);
  await archiveItem(actor, project.id, item.id, item.version);
  await page.goto(`${web!.url}/projects/${project.id}/settings/tokens`);
  async function issue(name: string, scopeEnabled: boolean) {
    await page.getByLabel('令牌名称').fill(name);
    await page.getByLabel('到期时间（含时区）').fill(new Date(Date.now() + 86_400_000).toISOString());
    await page.getByRole('checkbox', { name: '允许读取评论' }).setChecked(scopeEnabled);
    await page.getByRole('button', { name: '签发只读令牌' }).click();
    const secret = page.locator('.app-secret-value');
    await expect(secret).toBeVisible();
    const token = (await secret.innerText()).trim();
    await page.getByRole('button', { name: '隐藏', exact: true }).click();
    return { Authorization: `Bearer ${token}` };
  }
  const old = await issue('仅元数据验收', false);
  const optedIn = await issue('含评论验收', true);
  const path = (id: string) => `${web!.url}/api/v1/projects/${project.id}/items/${id}/comments`;
  const forbidden = await request.get(path(item.id), { headers: old });
  expect(forbidden.status()).toBe(403);
  expect(await forbidden.json()).toEqual({ error: 'forbidden' });
  expect((await request.get(path(randomUUID()), { headers: optedIn })).status()).toBe(404);

  const first = await request.get(path(item.id), { headers: optedIn });
  expect(first.status()).toBe(200);
  const body = await first.json();
  expect(body.items).toHaveLength(50);
  expect(Object.keys(body.items[0]).sort()).toEqual([
    'author',
    'body',
    'createdAt',
    'id',
    'mentionedUserIds',
    'updatedAt',
  ]);
  expect(Object.keys(body.items[0].author).sort()).toEqual(['displayName', 'id']);
  expect(JSON.stringify(body)).not.toMatch(/删除后不可见|仅项目内可见|phaseb_root|email/);
  const second = await request.get(path(item.id), { headers: optedIn, params: { cursor: body.nextCursor } });
  expect((await second.json()).items).toHaveLength(1);

  async function call(headers: Record<string, string>) {
    const response = await request.post(`${web!.url}/api/mcp`, {
      headers: { ...headers, Accept: 'application/json, text/event-stream' },
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_item_comments', arguments: { projectId: project.id, itemId: item.id } },
      },
    });
    expect(response.status()).toBe(200);
    return (await response.json()).result;
  }
  expect(await call(old)).toMatchObject({ isError: true, content: [{ type: 'text', text: 'forbidden' }] });
  expect((await call(optedIn)).structuredContent).toEqual(body);
  await page.goto(`${web!.url}${itemUrl(item.id)}`);
  await page.getByRole('tab', { name: /^评论与动态/ }).click();
  await page.getByRole('button', { name: '加载更多评论' }).click();
  await expect(page.getByText('评论 52', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '加载更多评论' })).toHaveCount(0);
});

test('刷新会同步后续评论页，保留仍可编辑的草稿', async ({ page }) => {
  const p = await createProject(actor, { code: 'PAGED', name: '评论分页刷新', adminUserId: actor.userId });
  const person = await createAccount(actor, { login: 'phaseb_member', displayName: '协作成员' });
  await changePassword((await login('phaseb_member', person.credential)).secret, password);
  await setProjectMembership(actor, p.id, person.userId, 'member');
  const member = { kind: 'user', userId: person.userId } as const;
  const item = await createItem(actor, p.id, { title: '分页刷新验收', scope });
  await db.query(
    `insert into work_item_comments(id, project_id, item_id, author_id, body, created_at)
     select gen_random_uuid(), $1, $2, $3, '前页评论 ' || n, timestamptz '2000-01-01T00:00:00Z' + n * interval '1 second'
     from generate_series(1, 50) n`,
    [p.id, item.id, actor.userId],
  );
  await createComment(actor, p.id, item.id, { body: '保留可编辑评论' });
  const removed = await createComment(member, p.id, item.id, { body: '其他成员即将删除' });
  await page.goto(`${web!.url}/projects/${p.id}/items/${item.id}`);
  await page.getByRole('tab', { name: /^评论与动态/ }).click();
  await page.getByRole('button', { name: '加载更多评论' }).click();
  const comment = (body: string) => page.locator('.item-timeline-comment').filter({ hasText: body });
  await expect(comment('其他成员即将删除')).toBeVisible();
  await comment('保留可编辑评论').getByRole('button', { name: '编辑' }).click();
  const draft = page.getByLabel('编辑评论', { exact: true });
  await draft.fill('正在编辑的草稿');
  await deleteComment(member, p.id, item.id, removed.id);
  const added = await createComment(member, p.id, item.id, { body: '其他成员新发评论' });
  async function refreshByAddingCheck(title: string) {
    await page.getByRole('tab', { name: /^详情描述/ }).click();
    await page.getByLabel('新检查项').fill(title);
    await page.getByRole('button', { name: '+ 添加检查项' }).click();
    await expect(page.getByRole('checkbox', { name: title, exact: true })).toBeVisible();
    await page.getByRole('tab', { name: /^评论与动态/ }).click();
  }
  await refreshByAddingCheck('触发刷新甲');
  await expect(comment('其他成员即将删除')).toHaveCount(0);
  await expect(comment('其他成员新发评论')).toBeVisible();
  await expect(draft).toHaveValue('正在编辑的草稿');

  await page.getByRole('region', { name: '工作项动态' }).getByRole('button', { name: '取消', exact: true }).click();
  await comment('其他成员新发评论').getByRole('button', { name: '编辑' }).click();
  await deleteComment(member, p.id, item.id, added.id);
  await refreshByAddingCheck('触发刷新乙');
  await expect(draft).toHaveCount(0);
  await expect(comment('保留可编辑评论').getByRole('button', { name: '编辑' })).toBeEnabled();
});

test('模板预览保留活跃占用，套用后可迁出并写入审计', async ({ page }) => {
  const p = await createProject(actor, { code: 'TPL', name: '模板验收', adminUserId: actor.userId });
  const [open, doing] = await listStatuses(actor, p.id);
  await createItem(actor, p.id, { title: '现有任务', scope });
  const requirement = await createItem(actor, p.id, { title: '旧状态需求', scope, type: 'requirement' });
  await createItem(actor, p.id, { title: '旧状态缺陷', scope, type: 'defect', statusId: doing.id });
  const settings = `${web!.url}/projects/${p.id}/settings`;
  await page.goto(settings);
  const split = page.getByRole('listitem').filter({ has: page.getByText('产研分类型流', { exact: true }) });
  await split.getByRole('button', { name: '应用模板' }).click();
  const preview = page.getByRole('dialog');
  await expect(preview.getByText('未开始（需求）', { exact: true })).toBeVisible();
  await expect(preview.getByText('进行中（缺陷）', { exact: true })).toBeVisible();
  await expect(preview.getByText('自动补充 9 条迁出规则')).toBeVisible();
  await preview.getByRole('button', { name: '确认应用' }).click();
  await expect(page.getByText('阶段B管理员 应用了「产研分类型流」', { exact: true })).toBeVisible();
  expect((await getItem(actor, p.id, requirement.id)).statusId).toBe(open.id);
  expect(await listItemEvents(actor, p.id, requirement.id)).toHaveLength(1);

  await page.getByLabel('模板名称', { exact: true }).fill('阶段 B 自定义流程');
  await page.getByRole('button', { name: '保存当前流程为模板' }).click();
  await expect(page.getByText('阶段 B 自定义流程', { exact: true })).toBeVisible();
  await page.goto(`${web!.url}/projects/${p.id}/items/${requirement.id}`);
  await pickOption(page, '状态', '待评估', true);
  await page.getByRole('button', { name: '保存工作项' }).click();
  await expect(page.getByText(/已保存工作项/)).toBeVisible();

  const conflict = await createProject(actor, { code: 'CF', name: '分类冲突验收', adminUserId: actor.userId });
  const [conflicting] = await listStatuses(actor, conflict.id);
  await saveStatus(actor, conflict.id, { id: conflicting.id, name: '开发中' });
  await page.goto(`${web!.url}/projects/${conflict.id}/settings`);
  await page
    .getByRole('listitem')
    .filter({ has: page.getByText('标准产研流', { exact: true }) })
    .getByRole('button', { name: '应用模板' })
    .click();
  await expect(page.getByRole('dialog').getByText('开发中（未开始 → 进行中）')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: '确认应用' })).toBeDisabled();

  await page.goto(`${web!.url}/admin`);
  await page.getByRole('tab', { name: /^项目/ }).click();
  await page.getByRole('button', { name: '创建项目' }).click();
  const createDialog = page.getByRole('dialog', { name: '创建项目' });
  await createDialog.getByLabel('代号', { exact: true }).fill('NEWFLOW');
  await createDialog.getByLabel('项目名称', { exact: true }).fill('标准流程新项目');
  await createDialog.getByLabel('首位管理员').selectOption(actor.userId);
  await createDialog.getByLabel('初始流程模板').selectOption(standardTemplate);
  await createDialog.getByRole('button', { name: '创建项目' }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByText('标准流程新项目', { exact: true })).toBeVisible();
  const {
    rows: [created],
  } = await db.query<{ id: string }>("select id from projects where code='NEWFLOW'");
  expect((await listStatuses(actor, created.id)).map((s) => s.name)).toEqual([
    '待评估',
    '待开发',
    '开发中',
    '提测中',
    '已完成',
  ]);
});

test('看板拦截非法流转，表格原子切换类型与状态', async ({ page }) => {
  const p = await createProject(actor, {
    code: 'SPLIT',
    name: '分类型流程',
    adminUserId: actor.userId,
    templateId: splitTemplate,
  });
  const statuses = await listStatuses(actor, p.id);
  const status = (name: string) => statuses.find((s) => s.name === name)!.id;
  const requirement = await createItem(actor, p.id, { title: '待评估需求', scope, type: 'requirement' });
  const defect = await createItem(actor, p.id, {
    title: '已解决缺陷',
    scope,
    type: 'defect',
    statusId: status('已解决'),
  });
  const workspace = `${web!.url}/projects/${p.id}`;
  await page.goto(`${workspace}?tab=board`);
  await page.getByRole('button', { name: /^筛选/ }).click();
  await page.getByRole('checkbox', { name: '需求', exact: true }).check();
  await page.getByRole('button', { name: '应用', exact: true }).click();
  await expect(page.getByRole('region', { name: '修复中', exact: true })).toHaveCount(0);
  const source = page.getByRole('region', { name: '待评估', exact: true });
  const handle = page.getByTestId(`drag-${requirement.id}`);
  const target = page.getByRole('region', { name: '开发中', exact: true });
  await expect(handle).toBeVisible();
  await expect(target).toBeVisible();
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2, { steps: 2 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 18 });
  await page.mouse.up();
  await expect(page.getByRole('region', { name: '工作项看板' }).getByRole('alert')).toContainText(
    '当前流转规则不允许流转至此状态',
  );
  await expect(source.getByRole('link', { name: /待评估需求/ })).toBeVisible();

  await target.getByRole('button', { name: '+ 快速新建' }).click();
  const quick = target.getByRole('textbox', { name: '在开发中列快速新建' });
  await quick.fill('专属状态快建');
  await quick.press('Enter');
  await expect(target.getByRole('link', { name: /专属状态快建/ })).toBeVisible();
  const {
    rows: [quickItem],
  } = await db.query<{ type: string }>('select type from work_items where project_id=$1 and title=$2', [
    p.id,
    '专属状态快建',
  ]);
  expect(quickItem.type).toBe('requirement');

  await page.goto(workspace);
  const row = (title: string) =>
    page.getByRole('row').filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const defectRow = row('已解决缺陷');
  await pickOption(defectRow, '类型', '任务', true);
  const confirm = page.getByRole('dialog', { name: '切换工作项类型' });
  await expect(confirm.getByRole('combobox', { name: '任务的目标状态', exact: true })).toContainText('已完成');
  await page.keyboard.press('Escape');
  await expect(confirm).not.toBeVisible();
  await expect(defectRow.getByRole('combobox', { name: '类型', exact: true })).toContainText('缺陷');
  await pickOption(defectRow, '类型', '任务', true);
  await confirm.getByRole('button', { name: '确认切换' }).click();
  await expect(defectRow.getByRole('combobox', { name: '状态', exact: true })).toContainText('已完成');
  await expect(defectRow.getByRole('combobox', { name: '类型', exact: true })).toContainText('任务');
  const changes = await listChanges(actor, p.id, scope, {
    category: 'reopened',
    from: new Date(Date.now() - 3_600_000).toISOString(),
    to: new Date(Date.now() + 3_600_000).toISOString(),
  });
  expect(changes.items).toEqual([]);

  const ids = [requirement.id, defect.id];
  const snapshots = await Promise.all(ids.map((id) => getItem(actor, p.id, id)));
  const events = await Promise.all(ids.map((id) => listItemEvents(actor, p.id, id)));
  await defectRow.getByRole('checkbox').check();
  await row('待评估需求').getByRole('checkbox').check();
  await pickOption(page, '批量改状态', '进行中', true);
  await expect(page.getByRole('region', { name: '工作项表格' }).getByRole('alert')).toContainText(
    '适用于全部所选工作项类型',
  );
  expect(await Promise.all(ids.map((id) => getItem(actor, p.id, id)))).toEqual(snapshots);
  expect(await Promise.all(ids.map((id) => listItemEvents(actor, p.id, id)))).toEqual(events);
});

test('设置可独立保存默认状态与流转规则，历史归档项可选适用状态恢复', async ({ page }) => {
  const p = await createProject(actor, { code: 'RULE', name: '独立规则验收', adminUserId: actor.userId });
  const legacy = await createItem(actor, p.id, { title: '旧归档需求', scope, type: 'requirement' });
  await archiveItem(actor, p.id, legacy.id, legacy.version);
  await applyWorkflowTemplate(actor, p.id, splitTemplate);
  const statuses = await listStatuses(actor, p.id);
  const status = (name: string) => statuses.find((s) => s.name === name)!.id;
  const workspace = `${web!.url}/projects/${p.id}`;
  await page.goto(`${workspace}/settings`);
  await page.getByRole('group', { name: '配置工作项类型' }).getByRole('button', { name: '需求', exact: true }).click();
  await page.getByLabel('需求默认状态').selectOption(status('待开发'));
  await page.getByRole('button', { name: '保存默认状态' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已保存默认状态' })).toBeVisible();
  await expect(page.getByText('需求默认', { exact: true })).toBeVisible();
  await expect(page.getByLabel('限制状态流转')).toBeChecked();
  await page.getByRole('checkbox', { name: '待开发到提测中' }).check();
  await page.getByRole('button', { name: '保存流转规则' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已保存流转规则' })).toBeVisible();

  await page.goto(workspace);
  await page.getByRole('button', { name: '新建工作项', exact: true }).click();
  const create = page.getByRole('dialog', { name: '新建工作项' });
  await create.getByLabel('新建标题').fill('使用需求默认状态');
  await pickOption(create, '类型', '需求', true);
  await expect(create.getByRole('combobox', { name: '初始状态', exact: true })).toContainText('默认（待开发）');
  await create.getByRole('button', { name: '创建', exact: true }).click();
  const newRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: '使用需求默认状态' }) });
  await expect(newRow.getByRole('combobox', { name: '状态', exact: true })).toContainText('待开发');
  await pickOption(newRow, '状态', '提测中', true);
  await expect(newRow.getByRole('combobox', { name: '状态', exact: true })).toContainText('提测中');

  await page.goto(`${workspace}?archived=1`);
  await page.getByRole('link', { name: '选择恢复状态' }).click();
  const drawer = page.getByRole('region', { name: '工作项详情' });
  const restoreStatus = drawer.getByRole('combobox', { name: '恢复后状态', exact: true });
  await restoreStatus.click();
  await expect(page.getByRole('option', { name: '未开始', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: '已发布', exact: true }).click();
  await drawer.getByRole('button', { name: '恢复工作项' }).click();
  await expect(drawer.getByText(/已恢复工作项/)).toBeVisible();
  expect(await getItem(actor, p.id, legacy.id)).toMatchObject({ archivedAt: null, statusId: status('已发布') });
});

test('阶段 B 设置、令牌、管理页、抽屉与独立详情在两种尺寸下无横向溢出', async ({ page }) => {
  const item = await createItem(actor, project.id, { title: '尺寸验收', scope });
  for (const viewport of desktopViewports) {
    await page.setViewportSize(viewport);
    for (const path of [
      `/projects/${project.id}/settings`,
      `/projects/${project.id}/settings/tokens`,
      '/admin',
      `/projects/${project.id}?item=${item.id}`,
      itemUrl(item.id),
    ]) {
      const response = await page.goto(`${web!.url}${path}`);
      expect(response?.ok()).toBe(true);
      if (path.includes('?item=')) await expect(page.getByRole('region', { name: '工作项详情' })).toBeVisible();
      await assertNoOverflow(page);
    }
  }
});

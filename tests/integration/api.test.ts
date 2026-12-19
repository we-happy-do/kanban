import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { authenticateToken, issueToken } from '../../src/server/integrations/tokens';
import {
  addChecklistItem,
  createComment,
  listItemComments,
  updateChecklistItem,
} from '../../src/server/work-items/comments';
import { archiveItem, createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { listStatuses } from '../../src/server/work-items/settings';
import { seedPagedComments, seedReadProjects, startTestWeb } from '../support/fixtures';
import { assertDatabaseInvariants, assertReadModelRedaction } from '../support/db-invariants';
import { assertMatchesOpenApi, buildOpenApiRequest } from '../support/openapi-validator';
import { withTestDatabase } from '../support/setup-db';

let clean: () => Promise<void>;
let web: Awaited<ReturnType<typeof startTestWeb>>;
let fixture: Awaited<ReturnType<typeof seedReadProjects>>;
beforeAll(async () => {
  clean = await withTestDatabase();
  fixture = await seedReadProjects();
  web = await startTestWeb();
});
afterAll(async () => {
  try {
    await web?.close();
  } finally {
    await clean?.();
  }
});
const get = (path: string) =>
  fetch(`${web.url}/api/v1${path}`, { headers: { Authorization: `Bearer ${fixture.one.token.secret}` } });
const baseSensitiveValues = ['private-email@example.test', 'private-login-name', 'PRIVATE DESCRIPTION'] as const;

test('rejects_cross_project_ids_without_existence_leak', async () => {
  const { one, two } = fixture;
  for (const [known, absent] of [
    [`/projects/${two.project.id}/iterations`, `/projects/${randomUUID()}/iterations`],
    [
      `/projects/${one.project.id}/items?scope=${two.iteration.id}`,
      `/projects/${one.project.id}/items?scope=${randomUUID()}`,
    ],
    [
      `/projects/${one.project.id}/items?scope=${one.iteration.id}&itemId=${two.task.id}`,
      `/projects/${one.project.id}/items?scope=${one.iteration.id}&itemId=${randomUUID()}`,
    ],
    [
      `/projects/${one.project.id}/iterations/${two.iteration.id}/member-stats`,
      `/projects/${one.project.id}/iterations/${randomUUID()}/member-stats`,
    ],
  ]) {
    const [a, b] = await Promise.all([get(known), get(absent)]);
    expect([a.status, b.status]).toEqual([404, 404]);
    expect(await a.json()).toEqual(await b.json());
  }
  expect((await get(`/projects/${one.project.id}/items?scope=${one.iteration.id}`)).status).toBe(200);
  const write = await fetch(`${web.url}/api/v1/projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${one.token.secret}` },
  });
  expect(write.status).toBe(405);
});

test('enforces_allow_comments_on_item_comments_endpoint', async () => {
  const { actor, one, two } = fixture;
  const projectId = one.project.id;
  const itemId = one.task.id;
  const path = `/projects/${projectId}/items/${itemId}/comments`;
  const defaultResponse = await get(path);
  expect(defaultResponse.status).toBe(403);
  expect(await defaultResponse.json()).toEqual({ error: 'forbidden' });
  const defaultActor = await authenticateToken(one.token.secret);
  await expect(listItemComments(defaultActor!, projectId, itemId)).rejects.toMatchObject({ code: 'forbidden' });

  const optIn = await issueToken(actor, projectId, {
    name: '含评论',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    allowComments: true,
  });
  await seedPagedComments(projectId, itemId, actor.userId);
  const item = await getItem(actor, projectId, itemId);
  await archiveItem(actor, projectId, itemId, item.version);

  const read = (path: string) =>
    fetch(`${web.url}/api/v1${path}`, { headers: { Authorization: `Bearer ${optIn.secret}` } });
  const first = await read(path);
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('no-store');
  const page = await first.json();
  expect(page).toEqual({
    projectId,
    itemId,
    items: expect.any(Array),
    nextCursor: expect.any(String),
  });
  expect(page.items).toHaveLength(50);

  const next = await read(`${path}?${new URLSearchParams({ cursor: page.nextCursor })}`);
  expect(next.status).toBe(200);
  const lastPage = await next.json();
  expect(lastPage).toEqual({ projectId, itemId, items: [expect.any(Object)], nextCursor: null });

  const comments = [...page.items, ...lastPage.items];
  const numbers = Array.from({ length: 52 }, (_, index) => index + 1).filter((n) => n !== 2);
  expect(comments).toEqual(
    numbers.map((n) => {
      const time = `2026-12-05T00:00:${String(n).padStart(2, '0')}.000Z`;
      return {
        id: expect.any(String),
        author: { id: actor.userId, displayName: '可见操作者' },
        body: `评论 ${n}`,
        mentionedUserIds: [actor.userId],
        createdAt: time,
        updatedAt: time,
      };
    }),
  );
  expect(JSON.stringify(comments)).not.toMatch(/email|login|description|PRIVATE DESCRIPTION/);
  expect(JSON.stringify(comments)).not.toContain(optIn.secret);
  expect(JSON.stringify(comments)).not.toContain(one.token.secret);
  assertReadModelRedaction([page, lastPage], [...baseSensitiveValues, optIn.secret, one.token.secret]);

  for (const foreignId of [two.task.id, randomUUID()]) {
    const missing = await read(`/projects/${projectId}/items/${foreignId}/comments`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'not_found' });
  }
});

test('list_items_returns_hierarchy_and_checklist_progress_with_flat_cursor_compat', async () => {
  const { actor, one } = fixture;
  const projectId = one.project.id;
  const scope = { kind: 'backlog' as const };
  const [openStatus, , doneStatus] = await listStatuses(actor, projectId);

  const parent = await createItem(actor, projectId, {
    title: 'API Parent',
    type: 'requirement',
    statusId: openStatus.id,
    scope,
  });
  const childDone = await createItem(actor, projectId, {
    title: 'API Child Done',
    type: 'task',
    statusId: doneStatus.id,
    scope,
    parentId: parent.id,
  });
  const childOpen = await createItem(actor, projectId, {
    title: 'API Child Open',
    type: 'task',
    statusId: openStatus.id,
    scope,
    parentId: parent.id,
  });

  const c1 = await addChecklistItem(actor, projectId, parent.id, { title: 'Step 1' });
  await addChecklistItem(actor, projectId, parent.id, { title: 'Step 2' });
  await updateChecklistItem(actor, projectId, parent.id, c1.id, { completed: true });

  // Single-item lookup via itemId
  const parentSingleRes = await get(`/projects/${projectId}/items?scope=backlog&itemId=${parent.id}`);
  expect(parentSingleRes.status).toBe(200);
  const parentSingle = await parentSingleRes.json();
  expect(parentSingle.items).toHaveLength(1);
  expect(parentSingle.items[0]).toMatchObject({
    id: parent.id,
    parentId: null,
    childProgress: { completed: 1, total: 2 },
    checklistProgress: { completed: 1, total: 2 },
  });

  const childSingleRes = await get(`/projects/${projectId}/items?scope=backlog&itemId=${childDone.id}`);
  expect(childSingleRes.status).toBe(200);
  const childSingle = await childSingleRes.json();
  expect(childSingle.items).toHaveLength(1);
  expect(childSingle.items[0]).toMatchObject({
    id: childDone.id,
    parentId: parent.id,
    childProgress: null,
    checklistProgress: { completed: 0, total: 0 },
  });

  // Paginated list lookup (default 50/page flat cursor)
  const listRes = await get(`/projects/${projectId}/items?scope=backlog`);
  expect(listRes.status).toBe(200);
  const listBody = await listRes.json();
  const byId = new Map<string, Record<string, unknown>>(
    listBody.items.map((item: Record<string, unknown>) => [String(item.id), item]),
  );
  expect(byId.get(parent.id)).toMatchObject({
    parentId: null,
    childProgress: { completed: 1, total: 2 },
    checklistProgress: { completed: 1, total: 2 },
  });
  expect(byId.get(childDone.id)).toMatchObject({
    parentId: parent.id,
    childProgress: null,
    checklistProgress: { completed: 0, total: 0 },
  });
  expect(byId.get(childOpen.id)).toMatchObject({
    parentId: parent.id,
    childProgress: null,
    checklistProgress: { completed: 0, total: 0 },
  });
  expect(JSON.stringify(listBody)).not.toMatch(/email|login|description|PRIVATE DESCRIPTION/);
  assertReadModelRedaction([parentSingle, childSingle, listBody], [...baseSensitiveValues, one.token.secret]);
});

test('api_and_mcp_list_items_project_custom_fields_with_historical_labels', async () => {
  const { saveCustomField } = await import('../../src/server/work-items/custom-fields');
  const { editItem } = await import('../../src/server/work-items/commands');
  const { actor, one } = fixture;
  const projectId = one.project.id;
  const scope = { kind: 'backlog' as const };

  const singleField = await saveCustomField(actor, projectId, {
    name: '客户来源',
    fieldType: 'single_select',
    options: [{ label: '历史渠道' }, { label: '官网' }],
  });
  const [oldOpt, webOpt] = singleField.options;

  const multiField = await saveCustomField(actor, projectId, {
    name: '影响端',
    fieldType: 'multi_select',
    options: [{ label: 'Web' }, { label: '移动端' }],
  });
  const [webEnd, mobileEnd] = multiField.options;

  const numField = await saveCustomField(actor, projectId, {
    name: '预估工时',
    fieldType: 'number',
  });

  const item = await createItem(actor, projectId, { title: '带自定义字段项', scope });
  await editItem(actor, projectId, item.id, item.version, {
    customFields: {
      [singleField.id]: oldOpt.id,
      [multiField.id]: [webEnd.id, mobileEnd.id],
      [numField.id]: 5.5,
    },
  });

  // Soft-disable oldOpt and numField (both still referenced by item)
  await saveCustomField(actor, projectId, {
    id: singleField.id,
    name: '客户来源',
    options: [{ id: webOpt.id, label: webOpt.label, enabled: true }],
  });
  await saveCustomField(actor, projectId, { id: numField.id, name: '预估工时', enabled: false });

  const expectedCustomFields = [
    {
      fieldId: singleField.id,
      name: '客户来源',
      type: 'single_select',
      value: oldOpt.id,
      displayValue: '历史渠道',
    },
    {
      fieldId: multiField.id,
      name: '影响端',
      type: 'multi_select',
      value: [webEnd.id, mobileEnd.id],
      displayValue: 'Web、移动端',
    },
    {
      fieldId: numField.id,
      name: '预估工时',
      type: 'number',
      value: 5.5,
      displayValue: '5.5',
    },
  ];

  // Single-item mode
  const singleRes = await get(`/projects/${projectId}/items?scope=backlog&itemId=${item.id}`);
  expect(singleRes.status).toBe(200);
  const singleBody = await singleRes.json();
  expect(singleBody.items[0].customFields).toEqual(expectedCustomFields);
  expect(JSON.stringify(singleBody)).not.toMatch(/email|login|description|PRIVATE DESCRIPTION/);

  // List mode
  const listRes = await get(`/projects/${projectId}/items?scope=backlog`);
  expect(listRes.status).toBe(200);
  const listBody = await listRes.json();
  const found = listBody.items.find((x: Record<string, unknown>) => x.id === item.id);
  expect(found?.customFields).toEqual(expectedCustomFields);
  expect(JSON.stringify(listBody)).not.toMatch(/email|login|description|PRIVATE DESCRIPTION/);
  assertReadModelRedaction([singleBody, listBody], [...baseSensitiveValues, one.token.secret]);
});

test('get_iteration_analytics_endpoint_enforces_token_scope_validation_and_whitelist', async () => {
  const { createAccount, setProjectMembership } = await import('../../src/server/accounts/admin');
  const { saveIteration } = await import('../../src/server/work-items/settings');
  const { actor, one, two } = fixture;
  const projectId = one.project.id;

  const iteration = await saveIteration(actor, projectId, {
    name: '分析迭代 2026-04',
    startsOn: '2026-04-01',
    endsOn: '2026-04-30',
  });
  const scope = { kind: 'iteration' as const, iterationId: iteration.id };
  const [openStatus, , doneStatus] = await listStatuses(actor, projectId);

  const exitedMember = await createAccount(actor, {
    login: 'analytics-exited-login',
    displayName: '已退出分析成员',
    email: 'analytics-exited@example.test',
  });
  await setProjectMembership(actor, projectId, exitedMember.userId, 'member');

  await createItem(actor, projectId, {
    title: '活跃成员任务',
    scope,
    statusId: doneStatus.id,
    assigneeId: actor.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-10',
    estimateDays: 4,
    description: 'PRIVATE DESCRIPTION ACTIVE',
  });
  await createItem(actor, projectId, {
    title: '已退出成员任务',
    scope,
    statusId: openStatus.id,
    assigneeId: exitedMember.userId,
    startDate: '2026-04-06',
    dueDate: '2026-04-08',
    estimateDays: 2,
    description: 'PRIVATE DESCRIPTION EXITED',
  });
  await createItem(actor, projectId, {
    title: '未分配任务',
    scope,
    statusId: openStatus.id,
    assigneeId: null,
    startDate: '2026-04-13',
    dueDate: '2026-04-15',
    estimateDays: 3,
    description: 'PRIVATE DESCRIPTION UNASSIGNED',
  });
  await setProjectMembership(actor, projectId, exitedMember.userId, null);

  // 1. period=iteration: previousDeliveredDays is null
  const iterRes = await get(`/projects/${projectId}/iterations/${iteration.id}/analytics?period=iteration`);
  expect(iterRes.status).toBe(200);
  expect(iterRes.headers.get('cache-control')).toBe('no-store');
  const iterBody = await iterRes.json();
  expect(iterBody).toMatchObject({
    projectId,
    iterationId: iteration.id,
    period: 'iteration',
    type: 'task',
    timezone: 'Asia/Shanghai',
    range: {
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      label: '分析迭代 2026-04',
      month: null,
      weekStart: null,
      previousRange: null,
    },
    url: expect.stringContaining(`/projects/${projectId}/stats?scope=${iteration.id}`),
    kpis: {
      plannedDays: 9,
      completedDays: 4,
      openDays: 5,
      overdueDays: expect.any(Number),
      deliveredDays: expect.any(Number),
      previousDeliveredDays: null,
      unscheduledCount: 0,
      unestimatedCount: 0,
    },
  });
  expect(Array.isArray(iterBody.statusBreakdown)).toBe(true);
  expect(iterBody.typeBreakdown).toMatchObject({ mode: 'priority', slices: expect.any(Array) });
  expect(Array.isArray(iterBody.burndown)).toBe(true);
  expect(iterBody.burndown[0]).toEqual({
    date: '2026-04-01',
    idealDays: expect.any(Number),
    remainingDays: expect.any(Number),
    totalDays: expect.any(Number),
    completedDays: expect.any(Number),
    remainingCount: expect.any(Number),
    totalCount: expect.any(Number),
    completedCount: expect.any(Number),
  });

  // Verify unassigned & active: false member rows have null capacity/loadRate/status
  const exitedRow = iterBody.members.find((m: Record<string, unknown>) => m.assigneeId === exitedMember.userId);
  expect(exitedRow).toEqual({
    assigneeId: exitedMember.userId,
    displayName: '已退出分析成员',
    active: false,
    assignedDays: 2,
    capacityDays: null,
    loadRate: null,
    status: null,
    completedCount: 0,
    openCount: 1,
    totalCount: 1,
  });
  const unassignedRow = iterBody.members.find((m: Record<string, unknown>) => m.assigneeId === null);
  expect(unassignedRow).toEqual({
    assigneeId: null,
    displayName: '未分配',
    active: true,
    assignedDays: 3,
    capacityDays: null,
    loadRate: null,
    status: null,
    completedCount: 0,
    openCount: 1,
    totalCount: 1,
  });
  const activeRow = iterBody.members.find((m: Record<string, unknown>) => m.assigneeId === actor.userId);
  expect(activeRow).toMatchObject({
    assigneeId: actor.userId,
    displayName: '可见操作者',
    active: true,
    assignedDays: 4,
    completedCount: 1,
    openCount: 0,
    totalCount: 1,
  });
  expect(typeof activeRow.capacityDays).toBe('number');
  expect(typeof activeRow.loadRate).toBe('number');
  expect(['available', 'healthy', 'overloaded']).toContain(activeRow.status);

  // 2. period=month&month=2026-04&tz=Asia/Shanghai: numeric previousDeliveredDays
  const monthRes = await get(
    `/projects/${projectId}/iterations/${iteration.id}/analytics?period=month&month=2026-04&tz=Asia/Shanghai`,
  );
  expect(monthRes.status).toBe(200);
  const monthBody = await monthRes.json();
  expect(monthBody).toMatchObject({
    projectId,
    iterationId: iteration.id,
    period: 'month',
    timezone: 'Asia/Shanghai',
    range: {
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      month: '2026-04',
    },
  });
  expect(typeof monthBody.kpis.previousDeliveredDays).toBe('number');

  // 3. Token scope isolation: another project's token or foreign iteration gets 404
  const foreignTokenRes = await fetch(`${web.url}/api/v1/projects/${projectId}/iterations/${iteration.id}/analytics`, {
    headers: { Authorization: `Bearer ${two.token.secret}` },
  });
  expect(foreignTokenRes.status).toBe(404);
  expect(await foreignTokenRes.json()).toEqual({ error: 'not_found' });

  const foreignIterRes = await get(`/projects/${projectId}/iterations/${two.iteration.id}/analytics`);
  expect(foreignIterRes.status).toBe(404);
  expect(await foreignIterRes.json()).toEqual({ error: 'not_found' });

  // 4. Invalid tz, month, or week returns 400
  for (const query of ['tz=Mars/Olympus', 'period=month&month=2026-13', 'period=week&week=2026-02-30']) {
    const badRes = await get(`/projects/${projectId}/iterations/${iteration.id}/analytics?${query}`);
    expect(badRes.status).toBe(400);
    expect(await badRes.json()).toEqual({ error: 'invalid' });
  }

  // 5. Whitelist check: zero email, login, description, or token secrets
  const serialized = JSON.stringify([iterBody, monthBody]);
  expect(serialized).not.toMatch(/email|login|description|PRIVATE DESCRIPTION|analytics-exited/i);
  expect(serialized).not.toContain(one.token.secret);
  expect(serialized).not.toContain(two.token.secret);
  assertReadModelRedaction(
    [iterBody, monthBody],
    [
      ...baseSensitiveValues,
      'analytics-exited-login',
      'analytics-exited@example.test',
      'PRIVATE DESCRIPTION ACTIVE',
      'PRIVATE DESCRIPTION EXITED',
      'PRIVATE DESCRIPTION UNASSIGNED',
      one.token.secret,
      two.token.secret,
    ],
  );
});

test('validates_all_9_v1_endpoints_against_openapi_schema', async () => {
  const { createWorkItemLink } = await import('../../src/server/work-items/links');
  const { actor, one } = fixture;
  const projectId = one.project.id;
  const iterationId = one.iteration.id;
  const [openStatus, , doneStatus] = await listStatuses(actor, projectId);

  const contractBlocker = await createItem(actor, projectId, {
    title: 'OpenAPI 契约前置工作项',
    type: 'task',
    statusId: openStatus.id,
    scope: one.scope,
    assigneeId: actor.userId,
    description: 'PRIVATE CONTRACT BLOCKER DESCRIPTION',
  });
  const contractItem = await createItem(actor, projectId, {
    title: 'OpenAPI 契约校验工作项',
    type: 'task',
    statusId: openStatus.id,
    scope: one.scope,
    assigneeId: actor.userId,
    description: 'PRIVATE CONTRACT DESCRIPTION',
  });
  await createWorkItemLink(actor, projectId, {
    itemId: contractItem.id,
    targetItemId: contractBlocker.id,
    direction: 'blocked_by',
  });
  await editItem(actor, projectId, contractItem.id, contractItem.version, { statusId: doneStatus.id });
  await createComment(actor, projectId, contractItem.id, { body: 'OpenAPI 契约测试评论' });

  const commentToken = await issueToken(actor, projectId, {
    name: 'OpenAPI 契约含评论令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    allowComments: true,
  });

  const from = new Date(Date.now() - 86_400_000).toISOString();
  const to = new Date(Date.now() + 86_400_000).toISOString();
  const rangeQuery = new URLSearchParams({ from, to });
  const changesQuery = new URLSearchParams({ scope: iterationId, from, to });

  const endpoints: Array<{
    operationId: string;
    params?: Record<string, string>;
    query?: Record<string, string> | URLSearchParams;
    token?: string;
    expectNonEmptyItems?: boolean;
  }> = [
    { operationId: 'list_projects', expectNonEmptyItems: true },
    { operationId: 'list_iterations', params: { projectId }, expectNonEmptyItems: true },
    {
      operationId: 'list_items',
      params: { projectId },
      query: { scope: iterationId },
      expectNonEmptyItems: true,
    },
    {
      operationId: 'list_item_comments',
      params: { projectId, itemId: contractItem.id },
      token: commentToken.secret,
      expectNonEmptyItems: true,
    },
    {
      operationId: 'list_item_links',
      params: { projectId, itemId: contractItem.id },
      expectNonEmptyItems: true,
    },
    {
      operationId: 'get_iteration_member_stats',
      params: { projectId, iterationId },
    },
    {
      operationId: 'get_iteration_analytics',
      params: { projectId, iterationId },
      query: { period: 'iteration' },
    },
    {
      operationId: 'list_changes',
      params: { projectId },
      query: changesQuery,
      expectNonEmptyItems: true,
    },
    {
      operationId: 'get_iteration_change_summary',
      params: { projectId, iterationId },
      query: rangeQuery,
    },
  ];

  for (const endpoint of endpoints) {
    const req = buildOpenApiRequest(endpoint.operationId, endpoint.params, endpoint.query);
    const res = await fetch(`${web.url}/api/v1${req.path}`, {
      method: req.method,
      headers: { Authorization: `Bearer ${endpoint.token ?? one.token.secret}` },
    });
    expect(res.status, `${endpoint.operationId} (${req.method} ${req.path}) 应返回 200`).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    assertMatchesOpenApi(endpoint.operationId, body);
    assertReadModelRedaction(body, [
      ...baseSensitiveValues,
      'PRIVATE CONTRACT DESCRIPTION',
      'PRIVATE CONTRACT BLOCKER DESCRIPTION',
      one.token.secret,
      commentToken.secret,
    ]);
    if (endpoint.expectNonEmptyItems) {
      expect(Array.isArray(body.items) && body.items.length > 0, `${endpoint.operationId} 应返回非空 items`).toBe(true);
    }
  }
  await assertDatabaseInvariants();
});

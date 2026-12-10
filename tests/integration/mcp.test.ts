import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { db } from '../../src/server/db';
import { issueToken } from '../../src/server/integrations/tokens';
import { seedPagedComments, seedReadProjects, startTestWeb } from '../support/fixtures';
import { assertDatabaseInvariants, assertReadModelRedaction } from '../support/db-invariants';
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
async function connect(secret: string) {
  const client = new Client({ name: 'read-only-acceptance', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/api/mcp', web.url), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  );
  return client;
}
const tools = [
  'list_projects',
  'list_iterations',
  'list_items',
  'list_item_comments',
  'list_item_links',
  'get_iteration_member_stats',
  'get_iteration_analytics',
  'list_changes',
  'get_iteration_change_summary',
].sort();
const range = { from: '2026-01-01T00:00:00Z', to: '2090-01-01T00:00:00Z', type: 'task' };
const baseSensitiveValues = ['private-email@example.test', 'private-login-name', 'PRIVATE DESCRIPTION'] as const;

test('api_and_mcp_have_same_redacted_report_and_history', async () => {
  const { project, iteration, scope, token } = fixture.one;
  const projectId = project.id,
    iterationId = iteration.id;
  const client = await connect(token.secret);
  try {
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(tools);
    const call = async (name: string, args: Record<string, unknown>) => {
      const value = await client.callTool({ name, arguments: args });
      expect(value.isError).not.toBe(true);
      return value.structuredContent as Record<string, unknown>;
    };
    const read = async (path: string) => {
      const response = await fetch(`${web.url}/api/v1/projects/${projectId}${path}`, {
        headers: { Authorization: `Bearer ${token.secret}` },
      });
      expect(response.status).toBe(200);
      return await response.json();
    };
    const stats = await call('get_iteration_member_stats', { projectId, iterationId });
    expect(stats).toEqual(await read(`/iterations/${iterationId}/member-stats`));
    expect(stats).toMatchObject({
      members: expect.arrayContaining([
        expect.objectContaining({ displayName: '历史负责人展示名', active: false, total: 1, completed: 1 }),
      ]),
    });
    const items = await call('list_items', { projectId, scope });
    expect(items).toEqual(await read(`/items?scope=${iterationId}`));
    expect(items).toMatchObject({
      items: [
        {
          shortNumber: 'ONE-1',
          assignee: { displayName: '历史负责人展示名' },
          url: `${web.url}/projects/${projectId}/items/${fixture.one.task.id}`,
        },
      ],
    });
    await db.query(
      `insert into work_item_events(id,project_id,item_id,actor_id,change_id,kind,occurred_at,before_snapshot,after_snapshot)
      select gen_random_uuid(),project_id,item_id,actor_id,gen_random_uuid(),kind,occurred_at,before_snapshot,after_snapshot
      from work_item_events cross join generate_series(1,50) where project_id=$1 and kind='status'`,
      [projectId],
    );
    const args = { projectId, iterationId, ...range };
    const summary = await call('get_iteration_change_summary', args);
    expect(summary).toEqual(await read(`/iterations/${iterationId}/change-summary?${new URLSearchParams(range)}`));
    expect(summary).not.toHaveProperty('nextCursor');
    expect(summary).toMatchObject({ counts: { completed: { eventCount: 51, distinctItemCount: 1 } } });
    const changeArgs = { projectId, scope, ...range, category: 'completed' };
    const events = await call('list_changes', changeArgs);
    expect(events).toEqual(
      await read(`/changes?${new URLSearchParams({ ...range, scope: iterationId, category: 'completed' })}`),
    );
    expect(events.items).toHaveLength(50);
    const nextEvents = await call('list_changes', { ...changeArgs, cursor: events.nextCursor });
    expect(nextEvents.items).toHaveLength(1);
    expect(JSON.stringify([stats, items, summary, events])).not.toMatch(
      /PRIVATE DESCRIPTION|private-email|private-login-name|description|temp_digest|"secret"/,
    );
    assertReadModelRedaction([stats, items, summary, events, nextEvents], [...baseSensitiveValues, token.secret]);
  } finally {
    await client.close();
  }
});

test('concurrent_mcp_requests_keep_authenticated_projects_isolated', async () => {
  const { one, two } = fixture;
  const [a, b] = await Promise.all([connect(one.token.secret), connect(two.token.secret)]);
  try {
    const projects = (client: Client) => client.callTool({ name: 'list_projects', arguments: {} });
    const items = (client: Client, projectId: string, iterationId: string) =>
      client.callTool({ name: 'list_items', arguments: { projectId, scope: { kind: 'iteration', iterationId } } });
    for (let n = 0; n < 3; n++) {
      const [ap, bp, crossA, crossB, absent, ownProjectForeignIteration] = await Promise.all([
        projects(a),
        projects(b),
        items(a, two.project.id, two.iteration.id),
        items(b, one.project.id, one.iteration.id),
        items(a, randomUUID(), randomUUID()),
        items(a, one.project.id, two.iteration.id),
      ]);
      expect(ap.structuredContent).toMatchObject({ items: [{ id: one.project.id }] });
      expect(bp.structuredContent).toMatchObject({ items: [{ id: two.project.id }] });
      expect(crossA).toEqual(absent);
      expect(crossB).toEqual(absent);
      expect(ownProjectForeignIteration).toEqual(absent);
      expect(crossA.isError).toBe(true);
      assertReadModelRedaction(
        [ap.structuredContent, bp.structuredContent],
        [...baseSensitiveValues, one.token.secret, two.token.secret],
      );
    }
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test('mcp_accepts_absent_origin_but_rejects_untrusted_origin', async () => {
  const path = `${web.url}/api/mcp`;
  const post = (headers: Record<string, string>) =>
    fetch(path, {
      method: 'POST',
      headers: { ...headers, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      }),
    });
  const auth = { Authorization: `Bearer ${fixture.one.token.secret}` };
  const response = await post(auth);
  expect(response.status).toBe(200);
  expect(response.headers.get('mcp-session-id')).toBeNull();
  expect((await post({ ...auth, Origin: web.url })).status).toBe(200);
  expect((await post({})).status).toBe(401);
  for (const Origin of ['null', 'https://other.example.test']) {
    const rejected = await post({ ...auth, Origin });
    expect(rejected.status).toBe(403);
    expect(rejected.headers.has('access-control-allow-origin')).toBe(false);
  }
  expect((await fetch(path, { headers: auth })).status).toBe(405);
});

test('mcp_list_item_comments_respects_token_scope_and_pagination', async () => {
  const { actor, one, two } = fixture;
  const args = { projectId: one.project.id, itemId: one.task.id };
  const optIn = await issueToken(actor, args.projectId, {
    name: '含评论',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    allowComments: true,
  });
  await seedPagedComments(args.projectId, args.itemId, actor.userId);
  const [metadataOnly, withComments] = await Promise.all([connect(one.token.secret), connect(optIn.secret)]);
  try {
    const call = (client: Client, cursor?: string) =>
      client.callTool({ name: 'list_item_comments', arguments: { ...args, cursor } });
    expect(await call(metadataOnly)).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'forbidden' }],
    });

    const api = async (cursor?: string) => {
      const url = new URL(`/api/v1/projects/${args.projectId}/items/${args.itemId}/comments`, web.url);
      if (cursor) url.searchParams.set('cursor', cursor);
      const response = await fetch(url, { headers: { Authorization: `Bearer ${optIn.secret}` } });
      expect(response.status).toBe(200);
      return response.json();
    };
    const first = await call(withComments);
    expect(first.isError).not.toBe(true);
    const page = await api();
    expect(first.structuredContent).toEqual(page);
    expect(first.structuredContent).toMatchObject({ ...args, nextCursor: expect.any(String) });
    expect(page.items).toHaveLength(50);
    const next = await call(withComments, page.nextCursor);
    expect(next.isError).not.toBe(true);
    expect(next.structuredContent).toEqual(await api(page.nextCursor));
    expect(next.structuredContent).toMatchObject({ ...args, nextCursor: null, items: [{ body: '评论 52' }] });
    assertReadModelRedaction(
      [first.structuredContent, next.structuredContent],
      [...baseSensitiveValues, one.token.secret, optIn.secret],
    );

    for (const itemId of [two.task.id, randomUUID()]) {
      const missing = await withComments.callTool({ name: 'list_item_comments', arguments: { ...args, itemId } });
      expect(missing).toMatchObject({ isError: true, content: [{ type: 'text', text: 'not_found' }] });
    }
  } finally {
    await Promise.all([metadataOnly.close(), withComments.close()]);
  }
});

test('api_and_mcp_list_items_project_custom_fields_with_historical_labels', async () => {
  const { saveCustomField } = await import('../../src/server/work-items/custom-fields');
  const { createItem, editItem } = await import('../../src/server/work-items/commands');
  const { actor, one } = fixture;
  const projectId = one.project.id;
  const scope = { kind: 'backlog' as const };

  const multiField = await saveCustomField(actor, projectId, {
    name: '影响模块',
    fieldType: 'multi_select',
    options: [{ label: '旧网关' }, { label: '新网关' }],
  });
  const [oldGw, newGw] = multiField.options;

  const item = await createItem(actor, projectId, { title: 'MCP自定义字段测试', scope });
  await editItem(actor, projectId, item.id, item.version, {
    customFields: { [multiField.id]: [oldGw.id, newGw.id] },
  });

  // Soft-disable oldGw
  await saveCustomField(actor, projectId, {
    id: multiField.id,
    name: '影响模块',
    options: [{ id: newGw.id, label: newGw.label, enabled: true }],
  });

  const client = await connect(one.token.secret);
  try {
    const res = await client.callTool({
      name: 'list_items',
      arguments: { projectId, scope, itemId: item.id },
    });
    expect(res.isError).not.toBe(true);
    const structured = res.structuredContent as { items: Array<Record<string, unknown>> };
    expect(structured.items[0].customFields).toEqual([
      {
        fieldId: multiField.id,
        name: '影响模块',
        type: 'multi_select',
        value: [oldGw.id, newGw.id],
        displayValue: '旧网关、新网关',
      },
    ]);
    expect(JSON.stringify(structured)).not.toMatch(
      /PRIVATE DESCRIPTION|private-email|private-login-name|description|"secret"/,
    );
    assertReadModelRedaction(structured, [...baseSensitiveValues, one.token.secret]);
  } finally {
    await client.close();
  }
});

test('mcp_exposes_read_only_get_iteration_analytics_matching_api', async () => {
  const { project, iteration, token } = fixture.one;
  const projectId = project.id;
  const iterationId = iteration.id;
  const client = await connect(token.secret);
  try {
    const listed = await client.listTools();
    const analyticsTool = listed.tools.find((t) => t.name === 'get_iteration_analytics');
    expect(analyticsTool).toBeDefined();
    expect(analyticsTool?.annotations?.readOnlyHint).toBe(true);

    const callResult = await client.callTool({
      name: 'get_iteration_analytics',
      arguments: { projectId, iterationId, period: 'iteration', tz: 'Asia/Shanghai' },
    });
    expect(callResult.isError).not.toBe(true);

    const apiRes = await fetch(
      `${web.url}/api/v1/projects/${projectId}/iterations/${iterationId}/analytics?period=iteration&tz=Asia/Shanghai`,
      { headers: { Authorization: `Bearer ${token.secret}` } },
    );
    expect(apiRes.status).toBe(200);
    const apiBody = await apiRes.json();
    expect(callResult.structuredContent).toEqual(apiBody);
    expect(callResult.structuredContent).toMatchObject({
      projectId,
      iterationId,
      period: 'iteration',
      timezone: 'Asia/Shanghai',
      kpis: { previousDeliveredDays: null },
    });

    const invalidTz = await client.callTool({
      name: 'get_iteration_analytics',
      arguments: { projectId, iterationId, tz: 'Mars/Olympus' },
    });
    expect(invalidTz).toMatchObject({ isError: true, content: [{ type: 'text', text: 'invalid' }] });

    const crossProject = await client.callTool({
      name: 'get_iteration_analytics',
      arguments: { projectId, iterationId: fixture.two.iteration.id },
    });
    expect(crossProject).toMatchObject({ isError: true, content: [{ type: 'text', text: 'not_found' }] });

    expect(JSON.stringify(callResult.structuredContent)).not.toMatch(
      /PRIVATE DESCRIPTION|private-email|private-login-name|description|"secret"/,
    );
    assertReadModelRedaction([callResult.structuredContent, apiBody], [...baseSensitiveValues, token.secret]);
  } finally {
    await client.close();
  }
  await assertDatabaseInvariants();
});

import { afterAll, beforeAll, expect, test } from 'vitest';
import { DomainError, type Actor, type Scope } from '@/shared/contracts';
import { bootstrapAdmin } from '@/server/accounts/admin';
import { authenticateToken, issueToken } from '@/server/integrations/tokens';
import { read } from '@/server/integrations/read-model';
import { createProject } from '@/server/projects/access';
import { defaultView, queryTable } from '@/server/views/queries';
import { archiveItem, createItem, editItem, getItem } from '@/server/work-items/commands';
import { loadItemDetailDynamic } from '@/server/work-items/detail';
import { assertDatabaseInvariants } from '../support/db-invariants';
import { validateOpenApiResponse } from '../support/openapi-validator';
import { withTestDatabase } from '../support/setup-db';
import { tableRowSchema, workItemSchema } from '../support/sql-row-schemas';

let cleanup: (() => Promise<void>) | undefined;
let actor: Extract<Actor, { kind: 'user' }>;

const backlog: Scope = { kind: 'backlog' };

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'ext-key-admin',
    displayName: '外部编号管理员',
    password: 'ExternalKeyTest2026!',
  });
  actor = { kind: 'user', userId };
});

afterAll(async () => {
  await cleanup?.();
});

test('supports_external_key_and_url_on_create_edit_detail_and_enforces_project_uniqueness', async () => {
  const projectA = await createProject(actor, { code: 'EXTA', name: '外部编号项目A', adminUserId: actor.userId });
  const projectB = await createProject(actor, { code: 'EXTB', name: '外部编号项目B', adminUserId: actor.userId });

  const plain = await createItem(actor, projectA.id, {
    title: '普通工作项',
    scope: backlog,
  });
  expect(plain.externalKey).toBeNull();
  expect(plain.externalUrl).toBeNull();

  // 1. createItem with externalKey + externalUrl -> returned WorkItem, getItem, loadItemDetailDynamic
  const created = await createItem(actor, projectA.id, {
    title: '同步需求单',
    scope: backlog,
    externalKey: 'REQ-1024',
    externalUrl: 'https://pm.lan/req/1024',
  });
  expect(created.externalKey).toBe('REQ-1024');
  expect(created.externalUrl).toBe('https://pm.lan/req/1024');
  expect(workItemSchema.parse(created)).toEqual(created);

  const fetched = await getItem(actor, projectA.id, created.id);
  expect(fetched.externalKey).toBe('REQ-1024');
  expect(fetched.externalUrl).toBe('https://pm.lan/req/1024');

  const detail = await loadItemDetailDynamic(actor, projectA.id, created.id);
  expect(detail.item.externalKey).toBe('REQ-1024');
  expect(detail.item.externalUrl).toBe('https://pm.lan/req/1024');

  const tablePage = await queryTable(actor, projectA.id, backlog, { config: defaultView, layout: 'flat' });
  expect(tablePage.kind).toBe('flat');
  if (tablePage.kind !== 'flat') throw new Error('预期返回 flat 表格结果');
  const tableRow = tablePage.items.find((row) => row.id === created.id);
  expect(tableRow).toBeDefined();
  expect(tableRowSchema.parse(tableRow)).toEqual(tableRow);
  expect(tableRow?.externalKey).toBe('REQ-1024');
  expect(tableRow?.externalUrl).toBe('https://pm.lan/req/1024');

  // 2. Duplicate externalKey in the same project -> DomainError('conflict')
  await expect(
    createItem(actor, projectA.id, {
      title: '重复需求单',
      scope: backlog,
      externalKey: 'REQ-1024',
    }),
  ).rejects.toMatchObject({
    code: 'conflict',
    message: '该外部编号在当前项目中已存在',
  });

  // 3. Same externalKey in another project succeeds
  const otherProjectItem = await createItem(actor, projectB.id, {
    title: '跨项目同编号需求单',
    scope: backlog,
    externalKey: 'REQ-1024',
    externalUrl: 'https://pm.lan/req/1024',
  });
  expect(otherProjectItem.externalKey).toBe('REQ-1024');
  expect(otherProjectItem.externalUrl).toBe('https://pm.lan/req/1024');

  // 4. Invalid externalUrl / externalKey rejected with DomainError('invalid')
  await expect(
    createItem(actor, projectA.id, {
      title: '非法URL工作项',
      scope: backlog,
      externalKey: 'REQ-BAD-URL',
      externalUrl: 'javascript:alert(1)',
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  await expect(
    createItem(actor, projectA.id, {
      title: '非HTTP协议工作项',
      scope: backlog,
      externalKey: 'REQ-FTP',
      externalUrl: 'ftp://pm.lan/req/1',
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  await expect(
    createItem(actor, projectA.id, {
      title: '空白外部编号',
      scope: backlog,
      externalKey: '   ',
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  await expect(
    createItem(actor, projectA.id, {
      title: '超长外部编号',
      scope: backlog,
      externalKey: 'K'.repeat(129),
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  await expect(
    createItem(actor, projectA.id, {
      title: '超长外部链接',
      scope: backlog,
      externalUrl: `https://pm.lan/${'a'.repeat(990)}`,
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  for (const badUrl of ['https://', 'https://pm.lan/a b', 'https://pm.lan\\a', 'https:///path']) {
    await expect(
      createItem(actor, projectA.id, {
        title: `畸形链接:${badUrl}`,
        scope: backlog,
        externalUrl: badUrl,
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
  }

  // Uppercase URL scheme is valid, normalized to lowercase, and accepted by DB check
  const upperSchemeItem = await createItem(actor, projectA.id, {
    title: '大写协议链接',
    scope: backlog,
    externalKey: 'REQ-UPPER-URL',
    externalUrl: 'HTTPS://tracker.example/Issue/123',
  });
  expect(upperSchemeItem.externalUrl).toBe('https://tracker.example/Issue/123');

  // 5. editItem can update, preserve on unrelated edit, detect conflict, and clear (null) externalKey / externalUrl
  const updated = await editItem(actor, projectA.id, created.id, created.version, {
    externalKey: '  REQ-1024-V2  ',
    externalUrl: 'http://pm.lan/req/1024-v2',
  });
  expect(updated.externalKey).toBe('REQ-1024-V2');
  expect(updated.externalUrl).toBe('http://pm.lan/req/1024-v2');
  expect((await loadItemDetailDynamic(actor, projectA.id, created.id)).item).toMatchObject({
    externalKey: 'REQ-1024-V2',
    externalUrl: 'http://pm.lan/req/1024-v2',
  });

  const titleOnly = await editItem(actor, projectA.id, updated.id, updated.version, {
    title: '同步需求单-仅改标题',
  });
  expect(titleOnly.externalKey).toBe('REQ-1024-V2');
  expect(titleOnly.externalUrl).toBe('http://pm.lan/req/1024-v2');

  await expect(
    editItem(actor, projectA.id, plain.id, plain.version, {
      externalKey: 'REQ-1024-V2',
    }),
  ).rejects.toMatchObject({
    code: 'conflict',
    message: '该外部编号在当前项目中已存在',
  });

  const cleared = await editItem(actor, projectA.id, titleOnly.id, titleOnly.version, {
    externalKey: null,
    externalUrl: null,
  });
  expect(cleared.externalKey).toBeNull();
  expect(cleared.externalUrl).toBeNull();
  expect((await loadItemDetailDynamic(actor, projectA.id, updated.id)).item).toMatchObject({
    externalKey: null,
    externalUrl: null,
  });

  // 6. Archived work item still reserves its externalKey within the project
  const toArchive = await createItem(actor, projectA.id, {
    title: '将被归档的外部单',
    scope: backlog,
    externalKey: 'REQ-ARCHIVED-1',
    externalUrl: 'https://pm.lan/req/archived-1',
  });
  await archiveItem(actor, projectA.id, toArchive.id, toArchive.version);
  await expect(
    createItem(actor, projectA.id, {
      title: '尝试复用已归档外部编号',
      scope: backlog,
      externalKey: 'REQ-ARCHIVED-1',
    }),
  ).rejects.toMatchObject({
    code: 'conflict',
    message: '该外部编号在当前项目中已存在',
  });

  // 7. /api/v1/* read('list_items', ...) must NOT expose externalKey / externalUrl
  const activeWithExt = await createItem(actor, projectA.id, {
    title: '只读契约隔离检查项',
    scope: backlog,
    externalKey: 'REQ-V1-HIDDEN',
    externalUrl: 'https://pm.lan/req/v1-hidden',
  });
  const issued = await issueToken(actor, projectA.id, {
    name: 'v1只读令牌',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const tokenActor = await authenticateToken(issued.secret);
  if (!tokenActor) throw new DomainError('unauthenticated');

  const listPayload = await read('list_items', tokenActor, { projectId: projectA.id, scope: backlog });
  expect(validateOpenApiResponse('list_items', listPayload).valid).toBe(true);
  const listItems = listPayload.items as Array<Record<string, unknown>>;
  const listedMatch = listItems.find((entry) => entry.id === activeWithExt.id);
  expect(listedMatch).toBeDefined();
  expect('externalKey' in listedMatch!).toBe(false);
  expect('externalUrl' in listedMatch!).toBe(false);

  const singlePayload = await read('list_items', tokenActor, {
    projectId: projectA.id,
    scope: backlog,
    itemId: activeWithExt.id,
  });
  expect(validateOpenApiResponse('list_items', singlePayload).valid).toBe(true);
  const singleMatch = (singlePayload.items as Array<Record<string, unknown>>)[0];
  expect('externalKey' in singleMatch).toBe(false);
  expect('externalUrl' in singleMatch).toBe(false);

  await assertDatabaseInvariants();
});

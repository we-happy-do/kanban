import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login, requireBusinessActor } from '../../src/server/accounts/auth';
import { db } from '../../src/server/db';
import { authenticateToken, issueToken } from '../../src/server/integrations/tokens';
import { createProject } from '../../src/server/projects/access';
import { deleteProject, setProjectArchived } from '../../src/server/projects/lifecycle';
import {
  createItemAttachment,
  deleteItemAttachment,
  getAttachmentBlob,
  listItemAttachments,
} from '../../src/server/work-items/attachments';
import { archiveItem, createItem, getItem } from '../../src/server/work-items/commands';
import { loadItemDetailPayload } from '../../src/server/work-items/detail';
import { listItemEvents } from '../../src/server/work-items/events';
import { ATTACHMENT_MAX_COUNT_PER_ITEM, buildAttachmentUrl } from '@/shared/attachments';
import { DomainError, type Actor, type Id } from '@/shared/contracts';
import { withTestDatabase } from '../support/setup-db';

const PASSWORD = 'Attachments-integration-password-2026!';
const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BYTES = Buffer.concat([PNG_HEADER, Buffer.from('tiny-png-payload-1', 'utf8')]);
const TXT_BYTES = Buffer.from('复现日志第一行\nerror: ECONNREFUSED\n', 'utf8');

let release: (() => Promise<void>) | undefined;
let sequence = 0;

beforeEach(async () => {
  release = await withTestDatabase();
  sequence = 0;
});

afterEach(async () => {
  await release?.();
  release = undefined;
});

async function seedWorkspaceAdmin() {
  const { userId } = await bootstrapAdmin({ login: 'att_ws_root', displayName: '工作区管理员', password: PASSWORD });
  return { kind: 'user' as const, userId };
}

async function seedReadyUser(admin: Actor, loginName: string, displayName: string) {
  const { userId, credential } = await createAccount(admin, { login: loginName, displayName });
  const temp = await login(loginName, credential);
  const ready = await changePassword(temp.secret, PASSWORD);
  const actor = await requireBusinessActor(ready.secret);
  return { userId, actor };
}

async function expectDomainError(run: () => Promise<unknown>, expectedCode: DomainError['code']): Promise<void> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(DomainError);
  expect((caught as DomainError).code).toBe(expectedCode);
}

function makeTinyPng(index: number): Buffer {
  return Buffer.concat([PNG_HEADER, Buffer.from(`png-${index}`, 'utf8')]);
}

describe('P7A attachment CRUD, isolation, limits, and delete cascade', () => {
  test('attachments_crud_and_uploader_or_admin_delete_authorization', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'att_admin', '项目管理员');
    const uploader = await seedReadyUser(wsAdmin, 'att_uploader', '上传成员');
    const otherMember = await seedReadyUser(wsAdmin, 'att_other', '其他成员');

    const project = await createProject(wsAdmin, {
      code: `ATT${++sequence}`,
      name: '附件测试项目',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, uploader.userId, 'member');
    await setProjectMembership(projAdmin.actor, project.id, otherMember.userId, 'member');

    const item = await createItem(uploader.actor, project.id, {
      title: '带附件缺陷单',
      type: 'defect',
      scope: { kind: 'backlog' },
    });
    const eventsBefore = await listItemEvents(uploader.actor, project.id, item.id);

    const pngAttachment = await createItemAttachment(uploader.actor, project.id, item.id, {
      filename: 'screenshot.png',
      buffer: PNG_BYTES,
    });
    const txtAttachment = await createItemAttachment(otherMember.actor, project.id, item.id, {
      filename: 'debug.log',
      buffer: TXT_BYTES,
    });

    const expectedPngSha = createHash('sha256').update(PNG_BYTES).digest('hex');
    const expectedTxtSha = createHash('sha256').update(TXT_BYTES).digest('hex');

    expect(pngAttachment).toMatchObject({
      projectId: project.id,
      itemId: item.id,
      uploadedBy: { id: uploader.userId, displayName: '上传成员' },
      filename: 'screenshot.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.length,
      sha256: expectedPngSha,
      url: buildAttachmentUrl(project.id, pngAttachment.id),
      isImage: true,
    });
    expect(txtAttachment).toMatchObject({
      projectId: project.id,
      itemId: item.id,
      uploadedBy: { id: otherMember.userId, displayName: '其他成员' },
      filename: 'debug.log',
      mimeType: 'text/plain',
      sizeBytes: TXT_BYTES.length,
      sha256: expectedTxtSha,
      url: buildAttachmentUrl(project.id, txtAttachment.id),
      isImage: false,
    });

    const listed = await listItemAttachments(otherMember.actor, project.id, item.id);
    expect(listed.map((a) => a.id)).toEqual([pngAttachment.id, txtAttachment.id]);

    const pngBlob = await getAttachmentBlob(otherMember.actor, project.id, pngAttachment.id);
    expect(pngBlob.attachment).toEqual(pngAttachment);
    expect(Buffer.isBuffer(pngBlob.content)).toBe(true);
    expect(pngBlob.content.equals(PNG_BYTES)).toBe(true);

    const txtBlob = await getAttachmentBlob(uploader.actor, project.id, txtAttachment.id);
    expect(txtBlob.attachment.sha256).toBe(expectedTxtSha);
    expect(txtBlob.content.equals(TXT_BYTES)).toBe(true);

    const detail = await loadItemDetailPayload(uploader.actor, project.id, item.id);
    expect(detail.attachments).toEqual(listed);

    expect((await getItem(uploader.actor, project.id, item.id)).version).toBe(item.version);
    expect(await listItemEvents(uploader.actor, project.id, item.id)).toEqual(eventsBefore);

    await expectDomainError(
      () => deleteItemAttachment(otherMember.actor, project.id, item.id, pngAttachment.id),
      'forbidden',
    );

    await deleteItemAttachment(uploader.actor, project.id, item.id, pngAttachment.id);
    expect((await db.query('select 1 from attachment_blobs where attachment_id=$1', [pngAttachment.id])).rowCount).toBe(
      0,
    );
    await expectDomainError(() => getAttachmentBlob(uploader.actor, project.id, pngAttachment.id), 'not_found');

    await deleteItemAttachment(projAdmin.actor, project.id, item.id, txtAttachment.id);
    expect((await db.query('select 1 from attachment_blobs where attachment_id=$1', [txtAttachment.id])).rowCount).toBe(
      0,
    );
    expect(await listItemAttachments(projAdmin.actor, project.id, item.id)).toEqual([]);

    expect((await getItem(uploader.actor, project.id, item.id)).version).toBe(item.version);
    expect(await listItemEvents(uploader.actor, project.id, item.id)).toEqual(eventsBefore);
  });

  test('attachments_enforce_project_isolation_and_block_tokens', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const adminA = await seedReadyUser(wsAdmin, 'iso_admin_a', '项目A管理员');
    const adminB = await seedReadyUser(wsAdmin, 'iso_admin_b', '项目B管理员');
    const outsider = await seedReadyUser(wsAdmin, 'iso_outsider', '外部成员');

    const projectA = await createProject(wsAdmin, {
      code: 'ISOA',
      name: '隔离项目 A',
      adminUserId: adminA.userId,
    });
    const projectB = await createProject(wsAdmin, {
      code: 'ISOB',
      name: '隔离项目 B',
      adminUserId: adminB.userId,
    });
    await setProjectMembership(adminB.actor, projectB.id, adminA.userId, 'member');

    const itemA = await createItem(adminA.actor, projectA.id, {
      title: '项目 A 工作项',
      scope: { kind: 'backlog' },
    });
    const otherItemA = await createItem(adminA.actor, projectA.id, {
      title: '项目 A 另一工作项',
      scope: { kind: 'backlog' },
    });
    const attA = await createItemAttachment(adminA.actor, projectA.id, itemA.id, {
      filename: 'secret.png',
      buffer: PNG_BYTES,
    });

    const issued = await issueToken(adminA.actor, projectA.id, {
      name: '项目 A 只读令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      allowComments: false,
    });
    const tokenActor = (await authenticateToken(issued.secret))!;
    expect(tokenActor.kind).toBe('token');

    for (const nonMember of [outsider.actor, adminB.actor, wsAdmin]) {
      await expectDomainError(() => listItemAttachments(nonMember, projectA.id, itemA.id), 'not_found');
      await expectDomainError(() => getAttachmentBlob(nonMember, projectA.id, attA.id), 'not_found');
      await expectDomainError(
        () => createItemAttachment(nonMember, projectA.id, itemA.id, { filename: 'x.png', buffer: PNG_BYTES }),
        'not_found',
      );
      await expectDomainError(() => deleteItemAttachment(nonMember, projectA.id, itemA.id, attA.id), 'not_found');
    }

    await expectDomainError(() => getAttachmentBlob(adminB.actor, projectB.id, attA.id), 'not_found');
    await expectDomainError(() => getAttachmentBlob(adminA.actor, projectB.id, attA.id), 'not_found');
    await expectDomainError(() => deleteItemAttachment(adminA.actor, projectA.id, otherItemA.id, attA.id), 'not_found');
    await expectDomainError(() => getAttachmentBlob(adminA.actor, projectA.id, 'not-a-uuid'), 'not_found');
    await expectDomainError(() => getAttachmentBlob(adminA.actor, projectA.id, randomUUID()), 'not_found');

    await expectDomainError(() => listItemAttachments(tokenActor, projectA.id, itemA.id), 'forbidden');
    await expectDomainError(() => getAttachmentBlob(tokenActor, projectA.id, attA.id), 'forbidden');
    await expectDomainError(
      () => createItemAttachment(tokenActor, projectA.id, itemA.id, { filename: 'tok.png', buffer: PNG_BYTES }),
      'forbidden',
    );
    await expectDomainError(() => deleteItemAttachment(tokenActor, projectA.id, itemA.id, attA.id), 'forbidden');
  });

  test('attachments_readonly_on_archived_item_and_archived_project', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'arch_admin', '归档管理员');
    const member = await seedReadyUser(wsAdmin, 'arch_member', '归档成员');

    const project = await createProject(wsAdmin, {
      code: 'ARCHA',
      name: '归档附件项目',
      adminUserId: projAdmin.userId,
    });
    await setProjectMembership(projAdmin.actor, project.id, member.userId, 'member');

    const archivedItem = await createItem(member.actor, project.id, {
      title: '将被归档工作项',
      scope: { kind: 'backlog' },
    });
    const activeItem = await createItem(member.actor, project.id, {
      title: '随项目归档工作项',
      scope: { kind: 'backlog' },
    });

    const attOnArchivedItem = await createItemAttachment(member.actor, project.id, archivedItem.id, {
      filename: 'before-item-archive.png',
      buffer: PNG_BYTES,
    });
    const attOnActiveItem = await createItemAttachment(member.actor, project.id, activeItem.id, {
      filename: 'before-project-archive.txt',
      buffer: TXT_BYTES,
    });

    await archiveItem(projAdmin.actor, project.id, archivedItem.id, archivedItem.version);

    expect((await listItemAttachments(member.actor, project.id, archivedItem.id)).map((a) => a.id)).toEqual([
      attOnArchivedItem.id,
    ]);
    expect((await getAttachmentBlob(member.actor, project.id, attOnArchivedItem.id)).content.equals(PNG_BYTES)).toBe(
      true,
    );
    await expectDomainError(
      () =>
        createItemAttachment(member.actor, project.id, archivedItem.id, { filename: 'nope.png', buffer: PNG_BYTES }),
      'conflict',
    );
    await expectDomainError(
      () => deleteItemAttachment(projAdmin.actor, project.id, archivedItem.id, attOnArchivedItem.id),
      'conflict',
    );

    await setProjectArchived(projAdmin.actor, project.id, true);

    expect((await listItemAttachments(member.actor, project.id, activeItem.id)).map((a) => a.id)).toEqual([
      attOnActiveItem.id,
    ]);
    expect((await getAttachmentBlob(member.actor, project.id, attOnActiveItem.id)).content.equals(TXT_BYTES)).toBe(
      true,
    );
    await expectDomainError(
      () => createItemAttachment(member.actor, project.id, activeItem.id, { filename: 'nope2.png', buffer: PNG_BYTES }),
      'conflict',
    );
    await expectDomainError(
      () => deleteItemAttachment(projAdmin.actor, project.id, activeItem.id, attOnActiveItem.id),
      'conflict',
    );
  });

  test('attachments_enforce_30_per_item_limit', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const member = await seedReadyUser(wsAdmin, 'lim_member', '上限测试成员');

    const project = await createProject(wsAdmin, {
      code: 'LIM',
      name: '附件上限项目',
      adminUserId: member.userId,
    });
    const item = await createItem(member.actor, project.id, {
      title: '30 附件上限工作项',
      scope: { kind: 'backlog' },
    });

    for (let i = 1; i <= ATTACHMENT_MAX_COUNT_PER_ITEM; i += 1) {
      await createItemAttachment(member.actor, project.id, item.id, {
        filename: `shot-${i}.png`,
        buffer: makeTinyPng(i),
      });
    }

    expect(await listItemAttachments(member.actor, project.id, item.id)).toHaveLength(ATTACHMENT_MAX_COUNT_PER_ITEM);

    await expectDomainError(
      () =>
        createItemAttachment(member.actor, project.id, item.id, {
          filename: 'shot-31.png',
          buffer: makeTinyPng(31),
        }),
      'conflict',
    );

    const {
      rows: [{ count }],
    } = await db.query<{ count: number }>('select count(*)::int as count from attachment_blobs');
    expect(count).toBe(ATTACHMENT_MAX_COUNT_PER_ITEM);
  });

  test('delete_project_cascades_attachments_and_blobs', async () => {
    const wsAdmin = await seedWorkspaceAdmin();
    const projAdmin = await seedReadyUser(wsAdmin, 'del_att_admin', '删项管理员');

    const target = await createProject(wsAdmin, {
      code: 'DELATT',
      name: '待删含附件项目',
      adminUserId: projAdmin.userId,
    });
    const control = await createProject(wsAdmin, {
      code: 'KEEPATT',
      name: '保留含附件项目',
      adminUserId: projAdmin.userId,
    });

    const targetItem = await createItem(projAdmin.actor, target.id, {
      title: '待删项目工作项',
      scope: { kind: 'backlog' },
    });
    const controlItem = await createItem(projAdmin.actor, control.id, {
      title: '保留项目工作项',
      scope: { kind: 'backlog' },
    });

    const targetAtt1 = await createItemAttachment(projAdmin.actor, target.id, targetItem.id, {
      filename: 't1.png',
      buffer: makeTinyPng(1),
    });
    const targetAtt2 = await createItemAttachment(projAdmin.actor, target.id, targetItem.id, {
      filename: 't2.txt',
      buffer: TXT_BYTES,
    });
    const controlAtt = await createItemAttachment(projAdmin.actor, control.id, controlItem.id, {
      filename: 'keep.png',
      buffer: makeTinyPng(2),
    });

    const deletedIds: Id[] = [targetAtt1.id, targetAtt2.id];
    await deleteProject(wsAdmin, target.id, target.code);

    const remainingMeta = await db.query<{ count: number }>(
      'select count(*)::int as count from work_item_attachments where project_id=$1',
      [target.id],
    );
    expect(remainingMeta.rows[0].count).toBe(0);

    const remainingBlobs = await db.query<{ count: number }>(
      'select count(*)::int as count from attachment_blobs where attachment_id = any($1::uuid[])',
      [deletedIds],
    );
    expect(remainingBlobs.rows[0].count).toBe(0);

    const controlBlob = await getAttachmentBlob(projAdmin.actor, control.id, controlAtt.id);
    expect(controlBlob.content.equals(makeTinyPng(2))).toBe(true);
  });
});

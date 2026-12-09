import { randomUUID } from 'node:crypto';
import {
  ATTACHMENT_MAX_COUNT_PER_ITEM,
  buildAttachmentUrl,
  isInlineImageMime,
  type WorkItemAttachment,
} from '@/shared/attachments';
import { DomainError, idSchema, type Actor, type Id } from '@/shared/contracts';
import { db } from '../db';
import { requireProject, withProjectWriteTx } from '../projects/access';
import { validateAttachmentUpload } from './attachment-validation';

type AttachmentRow = Omit<WorkItemAttachment, 'url' | 'isImage' | 'createdAt'> & {
  createdAt: Date;
};

type Queryer = Pick<typeof db, 'query'>;

const attachmentColumns = (alias: string, userAlias: string) =>
  `${alias}.id,${alias}.project_id as "projectId",${alias}.item_id as "itemId",` +
  `json_build_object('id',${userAlias}.id,'displayName',${userAlias}.display_name) as "uploadedBy",` +
  `${alias}.filename,${alias}.mime_type as "mimeType",${alias}.size_bytes as "sizeBytes",` +
  `${alias}.sha256,${alias}.created_at as "createdAt"`;

function toAttachment(row: AttachmentRow): WorkItemAttachment {
  return {
    id: row.id,
    projectId: row.projectId,
    itemId: row.itemId,
    uploadedBy: row.uploadedBy,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    url: buildAttachmentUrl(row.projectId, row.id),
    isImage: isInlineImageMime(row.mimeType),
    createdAt: row.createdAt.toISOString(),
  };
}

function requireUserActor(actor: Actor): asserts actor is Extract<Actor, { kind: 'user' }> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
}

async function requireItem(sql: Queryer, projectId: Id, itemId: Id, writable = false): Promise<void> {
  if (!idSchema.safeParse(itemId).success) throw new DomainError('not_found');
  const {
    rows: [item],
  } = await sql.query<{ archived_at: Date | null }>(
    'select archived_at from work_items where project_id=$1 and id=$2',
    [projectId, itemId],
  );
  if (!item) throw new DomainError('not_found');
  if (writable && item.archived_at) {
    throw new DomainError('conflict', '工作项已归档，当前为只读状态');
  }
}

export async function listItemAttachments(actor: Actor, projectId: Id, itemId: Id): Promise<WorkItemAttachment[]> {
  requireUserActor(actor);
  await requireProject(actor, projectId, 'read');
  await requireItem(db, projectId, itemId);
  const { rows } = await db.query<AttachmentRow>(
    `select ${attachmentColumns('a', 'u')}
     from work_item_attachments a
     join accounts u on u.id = a.uploaded_by
     where a.project_id = $1 and a.item_id = $2
     order by a.created_at asc, a.id asc`,
    [projectId, itemId],
  );
  return rows.map(toAttachment);
}

export async function createItemAttachment(
  actor: Actor,
  projectId: Id,
  itemId: Id,
  input: { filename: string; buffer: Buffer },
): Promise<WorkItemAttachment> {
  requireUserActor(actor);
  const validated = validateAttachmentUpload(input);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    await requireItem(client, projectId, itemId, true);
    const {
      rows: [{ count }],
    } = await client.query<{ count: number }>(
      'select count(*)::int as count from work_item_attachments where project_id=$1 and item_id=$2',
      [projectId, itemId],
    );
    if (count >= ATTACHMENT_MAX_COUNT_PER_ITEM) {
      throw new DomainError('conflict', `单个工作项最多上传 ${ATTACHMENT_MAX_COUNT_PER_ITEM} 个附件`);
    }
    const id = randomUUID();
    const {
      rows: [row],
    } = await client.query<AttachmentRow>(
      `with inserted as (
         insert into work_item_attachments(id, project_id, item_id, uploaded_by, filename, mime_type, size_bytes, sha256)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning *
       )
       select ${attachmentColumns('inserted', 'u')}
       from inserted
       join accounts u on u.id = inserted.uploaded_by`,
      [
        id,
        projectId,
        itemId,
        actor.userId,
        validated.filename,
        validated.mimeType,
        validated.sizeBytes,
        validated.sha256,
      ],
    );
    await client.query('insert into attachment_blobs(attachment_id, content) values ($1, $2)', [id, input.buffer]);
    return toAttachment(row);
  });
}

export async function getAttachmentBlob(
  actor: Actor,
  projectId: Id,
  attachmentId: Id,
): Promise<{ attachment: WorkItemAttachment; content: Buffer }> {
  requireUserActor(actor);
  await requireProject(actor, projectId, 'read');
  if (!idSchema.safeParse(attachmentId).success) throw new DomainError('not_found');
  const {
    rows: [row],
  } = await db.query<AttachmentRow & { content: Buffer }>(
    `select ${attachmentColumns('a', 'u')}, b.content
     from work_item_attachments a
     join attachment_blobs b on b.attachment_id = a.id
     join accounts u on u.id = a.uploaded_by
     where a.project_id = $1 and a.id = $2`,
    [projectId, attachmentId],
  );
  if (!row) throw new DomainError('not_found');
  const { content, ...metadata } = row;
  return { attachment: toAttachment(metadata), content };
}

export async function deleteItemAttachment(actor: Actor, projectId: Id, itemId: Id, attachmentId: Id): Promise<void> {
  requireUserActor(actor);
  return withProjectWriteTx(actor, projectId, 'write', async (client) => {
    await requireItem(client, projectId, itemId, true);
    if (!idSchema.safeParse(attachmentId).success) throw new DomainError('not_found');
    const {
      rows: [existing],
    } = await client.query<{ uploaded_by: Id }>(
      'select uploaded_by from work_item_attachments where project_id=$1 and item_id=$2 and id=$3',
      [projectId, itemId, attachmentId],
    );
    if (!existing) throw new DomainError('not_found');
    if (existing.uploaded_by !== actor.userId) {
      await requireProject(actor, projectId, 'admin', client);
    }
    await client.query('delete from work_item_attachments where project_id=$1 and item_id=$2 and id=$3', [
      projectId,
      itemId,
      attachmentId,
    ]);
  });
}

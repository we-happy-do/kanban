import { listItemComments } from '@/server/work-items/comments';
import { archiveItem, createItem, editItem, restoreItem } from '@/server/work-items/commands';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import type { WorkItemEditPatch } from '@/server/work-items/types';
import { runItemsBatchCommand } from './cmd-items-batch';
import { runItemsListQuery } from './items-query';
import {
  buildItemWebUrl,
  loadLoginsByUserIds,
  parseItemTypeValue,
  parsePriorityValue,
  resolveAssigneeRef,
  resolveCustomFieldPatch,
  resolveItemRef,
  resolveProjectForContext,
  resolveScopeRef,
  resolveStatusRef,
} from './resolve';
import {
  assertAllowedFlags,
  getIntFlag,
  getStringFlag,
  readJsonInput,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

function parseEstimateDays(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new TbError('INVALID_INPUT', '预估人天必须是数字、字符串或 null');
  }
  const s = String(raw).trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new TbError('INVALID_INPUT', `预估人天必须是非负数字：${raw}`);
  return n;
}

function parseNullableDate(raw: unknown, label = '日期'): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') {
    throw new TbError('INVALID_INPUT', `${label}必须是字符串或 null`);
  }
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return null;
  return raw.trim();
}

function assertPlainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TbError('INVALID_INPUT', `${label} 必须是 JSON 对象`);
  }
  return value as Record<string, unknown>;
}

async function readJsonObjectInput(
  raw: string,
  ctx: TbCommandContext,
  label: string,
): Promise<Record<string, unknown>> {
  return assertPlainObject(await readJsonInput<unknown>(raw, ctx), label);
}

function parseExternalInputValue(
  flagRaw: string | undefined,
  body: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
  label: string,
): string | null | undefined {
  if (flagRaw !== undefined) {
    const trimmed = flagRaw.trim();
    const lowered = trimmed.toLowerCase();
    return !trimmed || lowered === 'none' || lowered === 'null' ? null : trimmed;
  }
  const hasCamel = Object.hasOwn(body, camelKey);
  const hasSnake = Object.hasOwn(body, snakeKey);
  if (!hasCamel && !hasSnake) return undefined;
  const raw = hasCamel ? body[camelKey] : body[snakeKey];
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') {
    throw new TbError('INVALID_INPUT', `${label}必须是字符串或 null`);
  }
  const trimmed = raw.trim();
  const lowered = trimmed.toLowerCase();
  return !trimmed || lowered === 'none' || lowered === 'null' ? null : trimmed;
}

export async function runItemsCommand(
  action: string | undefined,
  ctx: TbCommandContext,
  rest: readonly string[] = [],
): Promise<TbCommandResult> {
  switch (action) {
    case 'list':
      return runItemsListQuery(ctx);

    case 'comments': {
      const subAction = rest[0];
      if (subAction !== 'list') {
        throw new TbError('INVALID_INPUT', `不支持的 items comments 子命令：${subAction ?? '(空)'}（仅支持 list）`);
      }
      assertAllowedFlags(ctx.flags, ['project', 'item', 'cursor', 'limit']);
      if (ctx.remote && !ctx.remote.allowComments) {
        throw new TbError('FORBIDDEN', '当前远程令牌未开启评论读取权限（allowComments）');
      }
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const cursor = getStringFlag(ctx.flags, 'cursor');
      const limit = getIntFlag(ctx.flags, 'limit');
      if (limit !== undefined && (limit < 1 || limit > 50)) {
        throw new TbError('INVALID_INPUT', '参数 --limit 必须是 1~50 的整数');
      }
      const page = await listItemComments(ctx.actor, project.id, ref.id, { cursor, limit });
      const authorLogins = await loadLoginsByUserIds([...new Set(page.items.map((c) => c.author.id))]);
      const items = page.items.map((c) => ({
        ...c,
        author: { ...c.author, login: authorLogins.get(c.author.id) ?? '' },
      }));
      return {
        command: 'items comments list',
        data: {
          project,
          itemId: ref.id,
          shortNumber: `${project.code}-${ref.number}`,
          items,
          nextCursor: page.nextCursor,
        },
        summary: `${project.code}-${ref.number} 共返回 ${items.length} 条评论`,
      };
    }

    case 'get': {
      assertAllowedFlags(ctx.flags, ['project', 'item']);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const includeComments = ctx.remote ? ctx.remote.allowComments : true;
      const detail = await loadItemDetailPayload(ctx.actor, project.id, ref.id, undefined, { includeComments });
      const shortNumber = `${project.code}-${detail.item.number}`;
      const assigneeLogin = detail.item.assigneeId
        ? ((await loadLoginsByUserIds([detail.item.assigneeId])).get(detail.item.assigneeId) ?? null)
        : null;
      const statusName = detail.statuses.find((s) => s.id === detail.item.statusId)?.name ?? null;
      const assigneeName = detail.item.assigneeId
        ? (detail.members.find((m) => m.id === detail.item.assigneeId)?.displayName ?? null)
        : null;
      const detailScope = detail.item.scope;
      const iterationName =
        detailScope.kind === 'iteration'
          ? (detail.iterations.find((it) => it.id === detailScope.iterationId)?.name ?? null)
          : null;
      const url = buildItemWebUrl(ctx, project.id, detail.item.id);
      const item = {
        ...detail.item,
        projectCode: project.code,
        projectName: project.name,
        shortNumber,
        statusName,
        assigneeName,
        assigneeLogin,
        iterationName,
        url,
      };
      return {
        command: 'items get',
        data: {
          ...detail,
          item,
          shortNumber,
          assigneeLogin,
          url,
        },
        summary: `${shortNumber} ${detail.item.title}`,
      };
    }

    case 'create': {
      assertAllowedFlags(ctx.flags, [
        'project',
        'scope',
        'title',
        'type',
        'status',
        'assignee',
        'priority',
        'start-date',
        'due-date',
        'estimate-days',
        'parent',
        'description',
        'external-key',
        'external-url',
        'fields',
        'input',
      ]);
      const project = await resolveProjectForContext(ctx);
      const inputFlag = getStringFlag(ctx.flags, 'input');
      const body = inputFlag ? await readJsonObjectInput(inputFlag, ctx, '--input') : {};

      const title = getStringFlag(ctx.flags, 'title') ?? (typeof body.title === 'string' ? body.title : undefined);
      if (!title?.trim()) throw new TbError('INVALID_INPUT', '缺少工作项标题 --title');

      const scopeRef =
        getStringFlag(ctx.flags, 'scope') ??
        (typeof body.scope === 'string' ? body.scope : typeof body.iteration === 'string' ? body.iteration : undefined);
      const scope = await resolveScopeRef(ctx.actor, project.id, scopeRef);

      const typeRaw = getStringFlag(ctx.flags, 'type') ?? (typeof body.type === 'string' ? body.type : undefined);
      const type = typeRaw ? parseItemTypeValue(typeRaw) : undefined;

      const statusRaw =
        getStringFlag(ctx.flags, 'status') ?? (typeof body.status === 'string' ? body.status : undefined);
      const statusId = statusRaw
        ? (await resolveStatusRef(ctx.actor, project.id, statusRaw, { itemType: type })).id
        : undefined;

      const assigneeRaw =
        getStringFlag(ctx.flags, 'assignee') ?? (typeof body.assignee === 'string' ? body.assignee : undefined);
      const assigneeId =
        assigneeRaw !== undefined ? await resolveAssigneeRef(ctx.actor, project.id, assigneeRaw) : undefined;

      const priorityRaw =
        getStringFlag(ctx.flags, 'priority') ?? (typeof body.priority === 'string' ? body.priority : undefined);
      const priority = priorityRaw ? parsePriorityValue(priorityRaw) : undefined;

      const startDate = parseNullableDate(getStringFlag(ctx.flags, 'start-date') ?? body.startDate, '开始日期');
      const dueDate = parseNullableDate(getStringFlag(ctx.flags, 'due-date') ?? body.dueDate, '截止日期');
      const estimateDays = parseEstimateDays(getStringFlag(ctx.flags, 'estimate-days') ?? body.estimateDays);
      const parentRaw =
        getStringFlag(ctx.flags, 'parent') ?? (typeof body.parent === 'string' ? body.parent : undefined);
      const parentId = parentRaw ? (await resolveItemRef(project.id, project.code, parentRaw)).id : undefined;
      const description =
        getStringFlag(ctx.flags, 'description') ??
        (typeof body.description === 'string' ? body.description : undefined);
      const externalKey = parseExternalInputValue(
        getStringFlag(ctx.flags, 'external-key'),
        body,
        'externalKey',
        'external_key',
        '外部编号',
      );
      const externalUrl = parseExternalInputValue(
        getStringFlag(ctx.flags, 'external-url'),
        body,
        'externalUrl',
        'external_url',
        '外部链接',
      );

      const fieldsFlag = getStringFlag(ctx.flags, 'fields');
      const rawFields = fieldsFlag
        ? await readJsonObjectInput(fieldsFlag, ctx, '--fields')
        : body.customFields !== undefined
          ? assertPlainObject(body.customFields, 'customFields')
          : body.fields !== undefined
            ? assertPlainObject(body.fields, 'fields')
            : undefined;
      const customFields = rawFields ? await resolveCustomFieldPatch(ctx.actor, project.id, rawFields) : undefined;

      const item = await createItem(ctx.actor, project.id, {
        scope,
        title,
        ...(type ? { type } : {}),
        ...(statusId ? { statusId } : {}),
        ...(assigneeId !== undefined ? { assigneeId } : {}),
        ...(priority ? { priority } : {}),
        ...(startDate !== undefined ? { startDate } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(estimateDays !== undefined ? { estimateDays } : {}),
        ...(parentId ? { parentId } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(externalKey !== undefined ? { externalKey } : {}),
        ...(externalUrl !== undefined ? { externalUrl } : {}),
        ...(customFields ? { customFields } : {}),
      });
      return {
        command: 'items create',
        data: { item, key: `${project.code}-${item.number}` },
        summary: `已创建 ${project.code}-${item.number} ${item.title}`,
      };
    }

    case 'update': {
      assertAllowedFlags(ctx.flags, [
        'project',
        'item',
        'version',
        'title',
        'type',
        'status',
        'assignee',
        'priority',
        'start-date',
        'due-date',
        'estimate-days',
        'parent',
        'description',
        'external-key',
        'external-url',
        'fields',
        'input',
      ]);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const version = getIntFlag(ctx.flags, 'version') ?? ref.version;
      const inputFlag = getStringFlag(ctx.flags, 'input');
      const body = inputFlag ? await readJsonObjectInput(inputFlag, ctx, '--input') : {};

      const patch: WorkItemEditPatch = {};
      const title = getStringFlag(ctx.flags, 'title') ?? (typeof body.title === 'string' ? body.title : undefined);
      if (title !== undefined) patch.title = title;
      const typeRaw = getStringFlag(ctx.flags, 'type') ?? (typeof body.type === 'string' ? body.type : undefined);
      if (typeRaw !== undefined) patch.type = parseItemTypeValue(typeRaw);
      const statusRaw =
        getStringFlag(ctx.flags, 'status') ?? (typeof body.status === 'string' ? body.status : undefined);
      if (statusRaw !== undefined) {
        patch.statusId = (await resolveStatusRef(ctx.actor, project.id, statusRaw, { itemType: patch.type })).id;
      }
      const assigneeRaw =
        getStringFlag(ctx.flags, 'assignee') ?? (body.assignee !== undefined ? String(body.assignee ?? '') : undefined);
      if (assigneeRaw !== undefined) patch.assigneeId = await resolveAssigneeRef(ctx.actor, project.id, assigneeRaw);
      const priorityRaw =
        getStringFlag(ctx.flags, 'priority') ?? (typeof body.priority === 'string' ? body.priority : undefined);
      if (priorityRaw !== undefined) patch.priority = parsePriorityValue(priorityRaw);

      const startDate = parseNullableDate(
        getStringFlag(ctx.flags, 'start-date') ?? (body.startDate as string | null | undefined),
      );
      if (startDate !== undefined) patch.startDate = startDate;
      const dueDate = parseNullableDate(
        getStringFlag(ctx.flags, 'due-date') ?? (body.dueDate as string | null | undefined),
      );
      if (dueDate !== undefined) patch.dueDate = dueDate;
      const estimateDays = parseEstimateDays(
        getStringFlag(ctx.flags, 'estimate-days') ?? (body.estimateDays as string | number | null | undefined),
      );
      if (estimateDays !== undefined) patch.estimateDays = estimateDays;
      const description =
        getStringFlag(ctx.flags, 'description') ??
        (typeof body.description === 'string' ? body.description : undefined);
      if (description !== undefined) patch.description = description;
      const externalKey = parseExternalInputValue(
        getStringFlag(ctx.flags, 'external-key'),
        body,
        'externalKey',
        'external_key',
        '外部编号',
      );
      if (externalKey !== undefined) patch.externalKey = externalKey;
      const externalUrl = parseExternalInputValue(
        getStringFlag(ctx.flags, 'external-url'),
        body,
        'externalUrl',
        'external_url',
        '外部链接',
      );
      if (externalUrl !== undefined) patch.externalUrl = externalUrl;

      const parentFlag = getStringFlag(ctx.flags, 'parent');
      if (parentFlag !== undefined) {
        const lowered = parentFlag.trim().toLowerCase();
        patch.parentId =
          !lowered || lowered === 'none' || lowered === 'null'
            ? null
            : (await resolveItemRef(project.id, project.code, parentFlag)).id;
      } else if ('parent' in body) {
        patch.parentId =
          body.parent === null || body.parent === '' || body.parent === 'none'
            ? null
            : (await resolveItemRef(project.id, project.code, String(body.parent))).id;
      }

      const fieldsFlag = getStringFlag(ctx.flags, 'fields');
      const rawFields = fieldsFlag
        ? await readJsonObjectInput(fieldsFlag, ctx, '--fields')
        : body.customFields !== undefined
          ? assertPlainObject(body.customFields, 'customFields')
          : body.fields !== undefined
            ? assertPlainObject(body.fields, 'fields')
            : undefined;
      if (rawFields) {
        patch.customFields = await resolveCustomFieldPatch(ctx.actor, project.id, rawFields);
      }

      const item = await editItem(ctx.actor, project.id, ref.id, version, patch);
      return {
        command: 'items update',
        data: { item, key: `${project.code}-${item.number}` },
        summary: `已更新 ${project.code}-${item.number} ${item.title}`,
      };
    }

    case 'archive':
    case 'restore': {
      assertAllowedFlags(ctx.flags, ['project', 'item', 'version']);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const version = getIntFlag(ctx.flags, 'version') ?? ref.version;
      const item =
        action === 'archive'
          ? await archiveItem(ctx.actor, project.id, ref.id, version)
          : await restoreItem(ctx.actor, project.id, ref.id, version);
      return {
        command: `items ${action}`,
        data: { item, key: `${project.code}-${item.number}` },
        summary: `${action === 'archive' ? '已归档' : '已恢复'} ${project.code}-${item.number}`,
      };
    }

    case 'bulk-update':
    case 'move':
    case 'reparent':
    case 'import':
    case 'export':
      return runItemsBatchCommand(action, ctx);

    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 items 子命令：${action ?? '(空)'}（支持 list | get | comments list | create | update | bulk-update | move | reparent | archive | restore | import | export）`,
      );
  }
}

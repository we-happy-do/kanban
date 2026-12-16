import type { Scope } from '@/shared/contracts';
import { defaultView } from '@/shared/view-config';
import { allMatchingRows, type BuiltinColumnKey, type ViewConfig } from '@/server/views/queries';
import { archiveItem, createItem, editItem, restoreItem } from '@/server/work-items/commands';
import { loadItemDetailPayload } from '@/server/work-items/detail';
import { listIterations } from '@/server/work-items/settings';
import type { WorkItemEditPatch } from '@/server/work-items/types';
import { runItemsBatchCommand } from './cmd-items-batch';
import {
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
  getBoolFlag,
  getIntFlag,
  getStringFlag,
  readJsonInput,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

function parseEstimateDays(raw: string | number | null | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new TbError('INVALID_INPUT', `预估人天必须是非负数字：${raw}`);
  return n;
}

function parseNullableDate(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'none' || s === 'null') return null;
  return raw.trim();
}

export async function runItemsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, [
        'project',
        'scope',
        'search',
        'type',
        'status',
        'assignee',
        'priority',
        'archived',
        'sort',
        'limit',
      ]);
      const project = await resolveProjectForContext(ctx);
      const scopeRaw = getStringFlag(ctx.flags, 'scope') ?? 'backlog';
      const search = getStringFlag(ctx.flags, 'search');
      const archived = getBoolFlag(ctx.flags, 'archived');
      const limit = getIntFlag(ctx.flags, 'limit');

      const filters: ViewConfig['filters'] = {};
      const typeFlag = getStringFlag(ctx.flags, 'type');
      if (typeFlag) filters.types = [parseItemTypeValue(typeFlag)];
      const statusFlag = getStringFlag(ctx.flags, 'status');
      if (statusFlag) filters.statusIds = [(await resolveStatusRef(ctx.actor, project.id, statusFlag)).id];
      const assigneeFlag = getStringFlag(ctx.flags, 'assignee');
      if (assigneeFlag) {
        const assigneeId = await resolveAssigneeRef(ctx.actor, project.id, assigneeFlag);
        filters.assignees = [assigneeId ?? 'unassigned'];
      }
      const priorityFlag = getStringFlag(ctx.flags, 'priority');
      if (priorityFlag) filters.priorities = [parsePriorityValue(priorityFlag)];

      const sortFlag = getStringFlag(ctx.flags, 'sort');
      const sort: ViewConfig['sort'] = [];
      if (sortFlag) {
        const [col, dir] = sortFlag.split(':');
        if (!col || (dir !== 'asc' && dir !== 'desc')) {
          throw new TbError('INVALID_INPUT', '参数 --sort 格式应为 <column:asc|desc>');
        }
        sort.push({ key: col as BuiltinColumnKey, direction: dir });
      }

      const config: ViewConfig = { ...defaultView, filters, ...(sort.length > 0 ? { sort } : {}) };

      let scopes: Scope[];
      if (scopeRaw.trim().toLowerCase() === 'all') {
        const iters = await listIterations(ctx.actor, project.id);
        scopes = [{ kind: 'backlog' }, ...iters.map((i): Scope => ({ kind: 'iteration', iterationId: i.id }))];
      } else {
        scopes = [await resolveScopeRef(ctx.actor, project.id, scopeRaw)];
      }

      const rows = [];
      for (const scope of scopes) {
        const part = await allMatchingRows(ctx.actor, project.id, scope, { config, search, archived });
        rows.push(...part);
      }
      const sliced = limit !== undefined && limit >= 0 ? rows.slice(0, limit) : rows;
      return {
        command: 'items list',
        data: { project, total: rows.length, items: sliced },
        summary: `共 ${rows.length} 条工作项（返回 ${sliced.length} 条）`,
      };
    }

    case 'get': {
      assertAllowedFlags(ctx.flags, ['project', 'item']);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const includeComments = ctx.remote ? ctx.remote.allowComments : true;
      const detail = await loadItemDetailPayload(ctx.actor, project.id, ref.id, undefined, { includeComments });
      return {
        command: 'items get',
        data: detail,
        summary: `${project.code}-${detail.item.number} ${detail.item.title}`,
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
        'fields',
        'input',
      ]);
      const project = await resolveProjectForContext(ctx);
      const inputFlag = getStringFlag(ctx.flags, 'input');
      const body = inputFlag ? await readJsonInput<Record<string, unknown>>(inputFlag, ctx) : {};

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

      const startDate = parseNullableDate(
        getStringFlag(ctx.flags, 'start-date') ?? (body.startDate as string | null | undefined),
      );
      const dueDate = parseNullableDate(
        getStringFlag(ctx.flags, 'due-date') ?? (body.dueDate as string | null | undefined),
      );
      const estimateDays = parseEstimateDays(
        getStringFlag(ctx.flags, 'estimate-days') ?? (body.estimateDays as string | number | null | undefined),
      );
      const parentRaw =
        getStringFlag(ctx.flags, 'parent') ?? (typeof body.parent === 'string' ? body.parent : undefined);
      const parentId = parentRaw ? (await resolveItemRef(project.id, project.code, parentRaw)).id : undefined;
      const description =
        getStringFlag(ctx.flags, 'description') ??
        (typeof body.description === 'string' ? body.description : undefined);

      const fieldsFlag = getStringFlag(ctx.flags, 'fields');
      const rawFields = fieldsFlag
        ? await readJsonInput<Record<string, unknown>>(fieldsFlag, ctx)
        : ((body.customFields as Record<string, unknown> | undefined) ??
          (body.fields as Record<string, unknown> | undefined));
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
        'fields',
        'input',
      ]);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const version = getIntFlag(ctx.flags, 'version') ?? ref.version;
      const inputFlag = getStringFlag(ctx.flags, 'input');
      const body = inputFlag ? await readJsonInput<Record<string, unknown>>(inputFlag, ctx) : {};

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
        ? await readJsonInput<Record<string, unknown>>(fieldsFlag, ctx)
        : ((body.customFields as Record<string, unknown> | undefined) ??
          (body.fields as Record<string, unknown> | undefined));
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
        `不支持的 items 子命令：${action ?? '(空)'}（支持 list | get | create | update | bulk-update | move | reparent | archive | restore | import | export）`,
      );
  }
}

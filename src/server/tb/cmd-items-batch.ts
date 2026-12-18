import type { Id, Scope } from '@/shared/contracts';
import { defaultView } from '@/shared/view-config';
import { exportTableCsv } from '@/server/views/csv';
import { allMatchingRows } from '@/server/views/queries';
import { withProjectWriteTx } from '@/server/projects/access';
import { bulkReparentItems, bulkUpdateItems } from '@/server/work-items/bulk-commands';
import { getItem, moveItemsInTx } from '@/server/work-items/commands';
import { requireScope } from '@/server/work-items/settings';
import type { BulkUpdateOperation } from '@/server/work-items/types';
import { runItemsImport, type ImportFormat, type ImportMode } from './import-items';
import {
  parseItemTypeValue,
  parsePriorityValue,
  resolveAssigneeRef,
  resolveCustomFieldRef,
  resolveCustomFieldValue,
  resolveItemRef,
  resolveProjectForContext,
  resolveScopeRef,
  resolveStatusRef,
} from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  readJsonInput,
  readTextInput,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

function splitRefs(raw: string): string[] {
  const list = raw
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (list.length === 0) throw new TbError('INVALID_INPUT', '工作项列表不能为空');
  return list;
}

async function resolveBulkOperation(
  ctx: TbCommandContext,
  projectId: Id,
  rawOp: Record<string, unknown>,
): Promise<BulkUpdateOperation> {
  const kind = String(rawOp.kind ?? '');
  if (kind === 'status' && typeof rawOp.status === 'string' && !rawOp.statusId) {
    const status = await resolveStatusRef(ctx.actor, projectId, rawOp.status);
    return { kind: 'status', statusId: status.id };
  }
  if (kind === 'assignee' && 'assignee' in rawOp && !('assigneeId' in rawOp)) {
    const assigneeId =
      rawOp.assignee === null ? null : await resolveAssigneeRef(ctx.actor, projectId, String(rawOp.assignee));
    return { kind: 'assignee', assigneeId };
  }
  if (kind === 'priority' && typeof rawOp.priority === 'string') {
    return { kind: 'priority', priority: parsePriorityValue(rawOp.priority) };
  }
  if (kind === 'type' && typeof rawOp.type === 'string') {
    const type = parseItemTypeValue(rawOp.type);
    const statusId =
      typeof rawOp.status === 'string'
        ? (await resolveStatusRef(ctx.actor, projectId, rawOp.status, { itemType: type })).id
        : typeof rawOp.statusId === 'string'
          ? rawOp.statusId
          : undefined;
    return { kind: 'type', type, ...(statusId ? { statusId } : {}) };
  }
  if (kind === 'customField' && typeof rawOp.field === 'string' && !rawOp.fieldId) {
    const def = await resolveCustomFieldRef(ctx.actor, projectId, rawOp.field);
    const value = resolveCustomFieldValue(def, rawOp.value);
    return { kind: 'customField', fieldId: def.id, value };
  }
  return rawOp as unknown as BulkUpdateOperation;
}

export async function runItemsBatchCommand(action: string, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'bulk-update': {
      assertAllowedFlags(ctx.flags, ['project', 'items', 'op', 'dry-run']);
      const project = await resolveProjectForContext(ctx);
      const refs = splitRefs(requireStringFlag(ctx.flags, 'items'));
      const resolved = await Promise.all(refs.map((r) => resolveItemRef(project.id, project.code, r)));
      const rawOp = await readJsonInput<Record<string, unknown>>(requireStringFlag(ctx.flags, 'op'), ctx);
      const operation = await resolveBulkOperation(ctx, project.id, rawOp);
      if (ctx.dryRun) {
        return {
          command: 'items bulk-update',
          dryRun: true,
          data: { count: resolved.length, ids: resolved.map((r) => r.id), operation },
          summary: `[dry-run] 将批量更新 ${resolved.length} 条工作项`,
        };
      }
      const versions = Object.fromEntries(resolved.map((r) => [r.id, r.version]));
      const result = await bulkUpdateItems(ctx.actor, project.id, {
        ids: resolved.map((r) => r.id),
        versions,
        operation,
      });
      return {
        command: 'items bulk-update',
        data: result,
        summary: `已批量更新 ${result.updated} 条工作项`,
      };
    }

    case 'move': {
      assertAllowedFlags(ctx.flags, ['project', 'items', 'to']);
      const project = await resolveProjectForContext(ctx);
      const refs = splitRefs(requireStringFlag(ctx.flags, 'items'));
      const target = await resolveScopeRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'to'));
      const resolved = await Promise.all(refs.map((r) => resolveItemRef(project.id, project.code, r)));
      const items = await Promise.all(resolved.map((r) => getItem(ctx.actor, project.id, r.id)));
      const groups = new Map<string, { source: Scope; ids: Id[] }>();
      for (const item of items) {
        const key = item.scope.kind === 'backlog' ? 'backlog' : item.scope.iterationId;
        const entry = groups.get(key) ?? { source: item.scope, ids: [] };
        entry.ids.push(item.id);
        groups.set(key, entry);
      }
      const moved = await withProjectWriteTx(ctx.actor, project.id, 'write', async (client) => {
        await requireScope(project.id, target, { sql: client, writable: true });
        let total = 0;
        for (const group of groups.values()) {
          await requireScope(project.id, group.source, { sql: client });
          const res = await moveItemsInTx(client, ctx.actor, project.id, {
            ids: group.ids,
            source: group.source,
            target,
          });
          total += res.moved;
        }
        return total;
      });
      return {
        command: 'items move',
        data: { moved, target },
        summary: `已移动 ${moved} 条工作项`,
      };
    }

    case 'reparent': {
      assertAllowedFlags(ctx.flags, ['project', 'items', 'parent']);
      const project = await resolveProjectForContext(ctx);
      const refs = splitRefs(requireStringFlag(ctx.flags, 'items'));
      const parentRaw = requireStringFlag(ctx.flags, 'parent');
      const lowered = parentRaw.trim().toLowerCase();
      const parentId =
        lowered === 'none' || lowered === 'null'
          ? null
          : (await resolveItemRef(project.id, project.code, parentRaw)).id;
      const resolved = await Promise.all(refs.map((r) => resolveItemRef(project.id, project.code, r)));
      const versions = Object.fromEntries(resolved.map((r) => [r.id, r.version]));
      const result = await bulkReparentItems(ctx.actor, project.id, {
        ids: resolved.map((r) => r.id),
        versions,
        parentId,
      });
      return {
        command: 'items reparent',
        data: result,
        summary: `已更新 ${result.updated} 条工作项的父任务`,
      };
    }

    case 'import': {
      assertAllowedFlags(ctx.flags, ['project', 'scope', 'file', 'format', 'mode', 'continue-on-error', 'dry-run']);
      const project = await resolveProjectForContext(ctx);
      const defaultScope = await resolveScopeRef(ctx.actor, project.id, getStringFlag(ctx.flags, 'scope'));
      const sourcePath = requireStringFlag(ctx.flags, 'file');
      const rawText = await readTextInput(sourcePath, ctx);
      const rawFormat = (getStringFlag(ctx.flags, 'format') ?? 'auto').toLowerCase();
      if (rawFormat !== 'auto' && rawFormat !== 'json' && rawFormat !== 'csv') {
        throw new TbError('INVALID_INPUT', `不支持的导入格式：${rawFormat}（支持 auto | json | csv）`);
      }
      const rawMode = (getStringFlag(ctx.flags, 'mode') ?? 'upsert').toLowerCase();
      if (rawMode !== 'upsert' && rawMode !== 'create-only' && rawMode !== 'update-only') {
        throw new TbError('INVALID_INPUT', `不支持的导入模式：${rawMode}（支持 upsert | create-only | update-only）`);
      }
      const data = await runItemsImport(ctx.actor, project, {
        rawText,
        sourcePath,
        format: rawFormat as ImportFormat,
        mode: rawMode as ImportMode,
        defaultScope,
        dryRun: ctx.dryRun,
        continueOnError: getBoolFlag(ctx.flags, 'continue-on-error'),
      });
      return {
        command: 'items import',
        dryRun: ctx.dryRun,
        data,
        summary: ctx.dryRun
          ? `[dry-run] 预检通过：共 ${data.total} 行（新建 ${'toCreate' in data ? data.toCreate : 0}，更新 ${'toUpdate' in data ? data.toUpdate : 0}）`
          : `导入完成：新建 ${'created' in data ? data.created : 0}，更新 ${'updated' in data ? data.updated : 0}，失败 ${'failed' in data && data.failed ? data.failed.length : 0}`,
      };
    }

    case 'export': {
      assertAllowedFlags(ctx.flags, ['project', 'scope', 'format', 'archived', 'search', 'out']);
      const project = await resolveProjectForContext(ctx);
      const scope = await resolveScopeRef(ctx.actor, project.id, getStringFlag(ctx.flags, 'scope'));
      const format = (getStringFlag(ctx.flags, 'format') ?? 'csv').toLowerCase();
      const archived = getBoolFlag(ctx.flags, 'archived');
      const search = getStringFlag(ctx.flags, 'search');
      const outPath = getStringFlag(ctx.flags, 'out');
      if (outPath !== undefined && !outPath.trim()) {
        throw new TbError('INVALID_INPUT', '参数 --out 需要提供有效的文件路径');
      }
      const config = defaultView;

      if (outPath && !ctx.writeFile) {
        throw new TbError('INVALID_INPUT', '远程服务端不支持直接写入 --out 文件路径');
      }

      if (format === 'csv') {
        const res = await exportTableCsv(ctx.actor, project.id, scope, {
          config,
          archived,
          search,
          isDefaultView: true,
        });
        const csv = await res.text();
        if (outPath && ctx.writeFile) ctx.writeFile(outPath, csv);
        return {
          command: 'items export',
          data: { format: 'csv', ...(outPath ? { outPath } : {}), csv },
          summary: outPath ? `已导出 CSV 到 ${outPath}` : csv,
        };
      }
      if (format === 'json') {
        const items = await allMatchingRows(ctx.actor, project.id, scope, { config, archived, search });
        if (outPath && ctx.writeFile) ctx.writeFile(outPath, JSON.stringify(items, null, 2));
        return {
          command: 'items export',
          data: { format: 'json', ...(outPath ? { outPath } : {}), items },
          summary: outPath ? `已导出 ${items.length} 条 JSON 到 ${outPath}` : `共导出 ${items.length} 条工作项`,
        };
      }
      throw new TbError('INVALID_INPUT', `不支持的导出格式：${format}（仅支持 csv | json）`);
    }

    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 items 子命令：${action}（支持 list | get | create | update | bulk-update | move | reparent | archive | restore | import | export）`,
      );
  }
}

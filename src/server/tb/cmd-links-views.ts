import type { Id } from '@/shared/contracts';
import { workItemLinkDirectionSchema } from '@/shared/work-item-links';
import { defaultView } from '@/shared/view-config';
import { deleteView, listViews, saveView } from '@/server/views/preferences';
import type { ViewConfig } from '@/server/views/queries';
import { createWorkItemLink, deleteWorkItemLink, listItemLinks } from '@/server/work-items/links';
import { resolveItemRef, resolveProjectForContext } from './resolve';
import {
  assertAllowedFlags,
  readJsonInput,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

export async function runLinksCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project', 'item']);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const links = await listItemLinks(ctx.actor, project.id, ref.id);
      return { command: 'links list', data: { links }, summary: `共 ${links.length} 条关联关系` };
    }
    case 'create': {
      assertAllowedFlags(ctx.flags, ['project', 'from', 'to', 'type']);
      const project = await resolveProjectForContext(ctx);
      const fromRef = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'from'));
      const toRef = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'to'));
      const rawType = requireStringFlag(ctx.flags, 'type');
      const parsed = workItemLinkDirectionSchema.safeParse(rawType);
      if (!parsed.success) {
        throw new TbError('INVALID_INPUT', `不支持的关联类型：${rawType}（支持 blocks | blocked_by | relates_to）`);
      }
      const link = await createWorkItemLink(ctx.actor, project.id, {
        itemId: fromRef.id,
        targetItemId: toRef.id,
        direction: parsed.data,
      });
      return { command: 'links create', data: { link }, summary: `已创建关联 ${link.id}` };
    }
    case 'delete': {
      assertAllowedFlags(ctx.flags, ['project', 'item', 'link-id']);
      const project = await resolveProjectForContext(ctx);
      const ref = await resolveItemRef(project.id, project.code, requireStringFlag(ctx.flags, 'item'));
      const linkId = requireStringFlag(ctx.flags, 'link-id');
      await deleteWorkItemLink(ctx.actor, project.id, { itemId: ref.id, linkId });
      return { command: 'links delete', data: { deleted: linkId }, summary: `已删除关联 ${linkId}` };
    }
    default:
      throw new TbError('INVALID_INPUT', `不支持的 links 子命令：${action ?? '(空)'}（支持 list | create | delete）`);
  }
}

export async function runViewsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const views = await listViews(ctx.actor, project.id);
      return { command: 'views list', data: { views }, summary: `共 ${views.length} 个已保存视图` };
    }
    case 'save': {
      assertAllowedFlags(ctx.flags, ['project', 'input']);
      const project = await resolveProjectForContext(ctx);
      const payload = await readJsonInput<{
        id?: Id;
        name: string;
        kind: 'personal' | 'team';
        config: Partial<ViewConfig>;
      }>(requireStringFlag(ctx.flags, 'input'), ctx);
      const view = await saveView(ctx.actor, project.id, {
        ...payload,
        config: { ...defaultView, ...payload.config },
      });
      return { command: 'views save', data: { view }, summary: `已保存视图 ${view.name}` };
    }
    case 'delete': {
      assertAllowedFlags(ctx.flags, ['project', 'view-id']);
      const project = await resolveProjectForContext(ctx);
      const viewId = requireStringFlag(ctx.flags, 'view-id');
      await deleteView(ctx.actor, project.id, viewId);
      return { command: 'views delete', data: { deleted: viewId }, summary: `已删除视图 ${viewId}` };
    }
    default:
      throw new TbError('INVALID_INPUT', `不支持的 views 子命令：${action ?? '(空)'}（支持 list | save | delete）`);
  }
}

import {
  DomainError,
  statusCategorySchema,
  statusColorSchema,
  type Id,
  type ItemType,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import { db } from '@/server/db';
import { addProjectMember, setProjectMembership, supplementProjectAdmin } from '@/server/accounts/admin';
import { issueToken, listTokens, revokeToken } from '@/server/integrations/tokens';
import { listProjectMembers, type ProjectMember } from '@/server/projects/access';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import { getRolloverPreview, rolloverIteration, type RolloverTarget } from '@/server/work-items/rollover';
import {
  listIterations,
  listStatuses,
  reorderStatuses,
  saveIteration,
  saveStatus,
  setDefaultStatus,
  setIterationArchived,
  setStatusEnabled,
} from '@/server/work-items/settings';
import { listWorkflowTemplates } from '@/server/work-items/templates';
import { splitCommaValues } from './items-query-filters';
import {
  parseItemTypeValue,
  parseTokenScope,
  resolveAccountRef,
  resolveItemRef,
  resolveIterationRef,
  resolveProjectForContext,
  resolveProjectMemberRef,
  resolveStatusRef,
  resolveTokenExpiresAt,
} from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

function parseStatusCategory(raw: string): StatusCategory {
  const parsed = statusCategorySchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new TbError('INVALID_INPUT', `不支持的状态分类：${raw}（仅支持 unstarted | started | completed）`);
  }
  return parsed.data;
}

function parseStatusColor(raw: string | undefined): StatusColor | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'none' || trimmed === 'null') return null;
  const parsed = statusColorSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new TbError(
      'INVALID_INPUT',
      `不支持的状态颜色：${raw}（支持 ${statusColorSchema.options.join('/')} 或 none）`,
    );
  }
  return parsed.data;
}

async function enrichProjectMembersWithAccounts(
  members: ProjectMember[],
): Promise<Array<ProjectMember & { login: string; email: string | null }>> {
  if (members.length === 0) return [];
  const { rows } = await db.query<{ id: Id; login: string; email: string | null }>(
    'select id, login, email from accounts where id = any($1::uuid[])',
    [members.map((m) => m.id)],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return members.map((member) => {
    const account = byId.get(member.id);
    return {
      ...member,
      login: account?.login ?? '',
      email: account?.email ?? null,
    };
  });
}

export async function runSettingsShow(ctx: TbCommandContext): Promise<TbCommandResult> {
  assertAllowedFlags(ctx.flags, ['project']);
  const project = await resolveProjectForContext(ctx);
  const [meta, workflowTemplates, tokens] = await Promise.all([
    loadProjectWorkspaceMeta(ctx.actor, project.id, { includeItemTemplates: true }),
    listWorkflowTemplates(ctx.actor, project.id),
    listTokens(ctx.actor, project.id),
  ]);
  return {
    command: 'settings show',
    data: { ...meta, workflowTemplates, tokens },
    summary: `项目 ${meta.project.code} 设置快照（${meta.iterations.length} 迭代 / ${meta.statuses.length} 状态 / ${meta.members.length} 成员）`,
  };
}

export async function runSettingsIterations(
  action: string | undefined,
  ctx: TbCommandContext,
): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const iterations = await listIterations(ctx.actor, project.id);
      return { command: 'settings iterations list', data: { iterations }, summary: `共 ${iterations.length} 个迭代` };
    }
    case 'save': {
      assertAllowedFlags(ctx.flags, ['project', 'id', 'name', 'start-date', 'end-date']);
      const project = await resolveProjectForContext(ctx);
      const idFlag = getStringFlag(ctx.flags, 'id');
      const existing = idFlag ? await resolveIterationRef(ctx.actor, project.id, idFlag) : undefined;
      const name = getStringFlag(ctx.flags, 'name') ?? existing?.name;
      const startsOn = getStringFlag(ctx.flags, 'start-date') ?? existing?.startsOn;
      const endsOn = getStringFlag(ctx.flags, 'end-date') ?? existing?.endsOn;
      if (!name || !startsOn || !endsOn) {
        throw new TbError('INVALID_INPUT', '保存迭代需要 --name、--start-date 与 --end-date');
      }
      const iteration = await saveIteration(ctx.actor, project.id, {
        ...(existing ? { id: existing.id } : {}),
        name,
        startsOn,
        endsOn,
      });
      return {
        command: 'settings iterations save',
        data: { iteration },
        summary: `已保存迭代 ${iteration.name} (${iteration.startsOn} ~ ${iteration.endsOn})`,
      };
    }
    case 'archive':
    case 'unarchive': {
      assertAllowedFlags(ctx.flags, ['project', 'id']);
      const project = await resolveProjectForContext(ctx);
      const iter = await resolveIterationRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'id'));
      const iteration = await setIterationArchived(ctx.actor, project.id, iter.id, action === 'archive');
      return {
        command: `settings iterations ${action}`,
        data: { iteration },
        summary: `${action === 'archive' ? '已归档' : '已恢复'}迭代 ${iter.name}`,
      };
    }
    case 'rollover': {
      assertAllowedFlags(ctx.flags, [
        'project',
        'from',
        'to',
        'to-new-name',
        'to-new-start-date',
        'to-new-end-date',
        'item-ids',
        'archive-source',
        'dry-run',
      ]);
      const project = await resolveProjectForContext(ctx);
      const sourceIter = await resolveIterationRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'from'));
      const preview = await getRolloverPreview(ctx.actor, project.id, sourceIter.id);

      const toNewName = getStringFlag(ctx.flags, 'to-new-name');
      const toFlag = getStringFlag(ctx.flags, 'to');
      if (toNewName && toFlag) {
        throw new TbError('INVALID_INPUT', '参数 --to 与 --to-new-name 不能同时指定');
      }

      let target: RolloverTarget;
      let targetLabel: string;
      if (toNewName) {
        const startsOn = requireStringFlag(ctx.flags, 'to-new-start-date');
        const endsOn = requireStringFlag(ctx.flags, 'to-new-end-date');
        if (endsOn < startsOn) {
          throw new TbError('INVALID_INPUT', '结束日期不能早于开始日期');
        }
        target = { kind: 'new_iteration', name: toNewName, startsOn, endsOn };
        targetLabel = `新迭代 ${toNewName} (${startsOn} ~ ${endsOn})`;
      } else if (toFlag) {
        const lowered = toFlag.trim().toLowerCase();
        if (lowered === 'backlog' || toFlag.trim() === '需求池') {
          target = { kind: 'backlog' };
          targetLabel = '需求池';
        } else {
          const targetIter = await resolveIterationRef(ctx.actor, project.id, toFlag);
          if (targetIter.id === sourceIter.id) {
            throw new TbError('INVALID_INPUT', '目标迭代不能与当前迭代相同');
          }
          if (targetIter.archivedAt) {
            throw new TbError('CONFLICT', '目标迭代已归档，请选择其他未归档迭代');
          }
          target = { kind: 'iteration', iterationId: targetIter.id };
          targetLabel = targetIter.name;
        }
      } else if (ctx.dryRun) {
        const suggested = preview.suggestedTarget;
        target = suggested;
        targetLabel =
          suggested.kind === 'backlog'
            ? '需求池'
            : (preview.targetIterations.find((i) => i.id === suggested.iterationId)?.name ?? suggested.iterationId);
      } else {
        throw new TbError('INVALID_INPUT', '结转目标必须指定 --to <backlog|iter> 或 --to-new-name');
      }

      const candidateById = new Map(preview.candidates.map((item) => [item.id, item]));
      const itemIdsFlag = getStringFlag(ctx.flags, 'item-ids');
      let selectedItems: typeof preview.candidates;
      if (itemIdsFlag !== undefined) {
        const refs = itemIdsFlag
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
        const seen = new Set<string>();
        selectedItems = [];
        for (const ref of refs) {
          const resolved = await resolveItemRef(project.id, project.code, ref);
          if (seen.has(resolved.id)) continue;
          const candidate = candidateById.get(resolved.id);
          if (!candidate) {
            throw new TbError('CONFLICT', `工作项 ${project.code}-${resolved.number} 不在源迭代的未完成可结转列表中`);
          }
          seen.add(resolved.id);
          selectedItems.push(candidate);
        }
      } else {
        selectedItems = preview.candidates;
      }

      const selected = selectedItems.map((item) => ({ id: item.id, version: item.version }));
      const archiveSource = getBoolFlag(ctx.flags, 'archive-source');

      if (ctx.dryRun) {
        if (selected.length === 0 && !archiveSource) {
          throw new TbError('INVALID_INPUT', '请至少选择一个待结转工作项或勾选归档当前迭代');
        }
        return {
          command: 'settings iterations rollover',
          dryRun: true,
          data: {
            ...preview,
            selectedItems,
            selectedCount: selectedItems.length,
            target,
            archiveSource,
          },
          summary: `[dry-run] 拟将迭代 ${sourceIter.name} 的 ${selectedItems.length}/${preview.candidates.length} 条未完成工作项结转至 ${targetLabel}${archiveSource ? '并归档源迭代' : ''}`,
        };
      }

      const result = await rolloverIteration(ctx.actor, project.id, {
        sourceIterationId: sourceIter.id,
        selected,
        target,
        archiveSource,
      });
      return {
        command: 'settings iterations rollover',
        data: result,
        summary: `已结转 ${result.moved} 条工作项${result.sourceArchived ? '并归档源迭代' : ''}`,
      };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings iterations 子命令：${action ?? '(空)'}（支持 list | save | archive | unarchive | rollover）`,
      );
  }
}

export async function runSettingsStatuses(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const statuses = await listStatuses(ctx.actor, project.id);
      return { command: 'settings statuses list', data: { statuses }, summary: `共 ${statuses.length} 个状态` };
    }
    case 'save': {
      assertAllowedFlags(ctx.flags, ['project', 'id', 'name', 'category', 'color', 'types']);
      const project = await resolveProjectForContext(ctx);
      const idFlag = getStringFlag(ctx.flags, 'id');
      const existing = idFlag ? await resolveStatusRef(ctx.actor, project.id, idFlag) : undefined;
      const name = getStringFlag(ctx.flags, 'name') ?? existing?.name;
      if (!name) throw new TbError('INVALID_INPUT', '保存状态需要 --name');
      const categoryFlag = getStringFlag(ctx.flags, 'category');
      const category = categoryFlag ? parseStatusCategory(categoryFlag) : existing?.category;
      const color = parseStatusColor(getStringFlag(ctx.flags, 'color'));
      const typesFlag = getStringFlag(ctx.flags, 'types');
      const applicableTypes: ItemType[] | undefined =
        typesFlag !== undefined
          ? [...new Set(splitCommaValues(typesFlag, 'types').map(parseItemTypeValue))]
          : undefined;
      const status = await saveStatus(ctx.actor, project.id, {
        ...(existing ? { id: existing.id } : {}),
        name,
        ...(category ? { category } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(applicableTypes ? { applicableTypes } : {}),
      });
      return { command: 'settings statuses save', data: { status }, summary: `已保存状态 ${status.name}` };
    }
    case 'enable':
    case 'disable': {
      assertAllowedFlags(ctx.flags, ['project', 'id']);
      const project = await resolveProjectForContext(ctx);
      const status = await resolveStatusRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'id'));
      await setStatusEnabled(ctx.actor, project.id, status.id, action === 'enable');
      return {
        command: `settings statuses ${action}`,
        data: { statusId: status.id, enabled: action === 'enable' },
        summary: `${action === 'enable' ? '已启用' : '已停用'}状态 ${status.name}`,
      };
    }
    case 'set-default': {
      assertAllowedFlags(ctx.flags, ['project', 'id']);
      const project = await resolveProjectForContext(ctx);
      const status = await resolveStatusRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'id'));
      await setDefaultStatus(ctx.actor, project.id, status.id);
      return {
        command: 'settings statuses set-default',
        data: { statusId: status.id },
        summary: `已将 ${status.name} 设为默认状态`,
      };
    }
    case 'reorder': {
      assertAllowedFlags(ctx.flags, ['project', 'order']);
      const project = await resolveProjectForContext(ctx);
      const orderRefs = requireStringFlag(ctx.flags, 'order')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      const orderedIds = await Promise.all(
        orderRefs.map(async (ref) => (await resolveStatusRef(ctx.actor, project.id, ref)).id),
      );
      const statuses = await reorderStatuses(ctx.actor, project.id, orderedIds);
      return {
        command: 'settings statuses reorder',
        data: { statuses },
        summary: `已重新排序 ${statuses.length} 个状态`,
      };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings statuses 子命令：${action ?? '(空)'}（支持 list | save | enable | disable | set-default | reorder）`,
      );
  }
}

export async function runSettingsMembers(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const members = await enrichProjectMembersWithAccounts(await listProjectMembers(ctx.actor, project.id));
      return { command: 'settings members list', data: { members }, summary: `共 ${members.length} 位项目成员` };
    }
    case 'add': {
      assertAllowedFlags(ctx.flags, ['project', 'user']);
      const project = await resolveProjectForContext(ctx);
      const userFlag = requireStringFlag(ctx.flags, 'user');
      let login = userFlag;
      if (ctx.remote?.kind !== 'project') {
        try {
          login = (await resolveAccountRef(ctx.actor, userFlag)).login;
        } catch (error) {
          if (!(error instanceof DomainError && error.code === 'forbidden')) throw error;
        }
      }
      await addProjectMember(ctx.actor, project.id, login);
      return {
        command: 'settings members add',
        data: { projectId: project.id, login },
        summary: `已添加成员 ${login}`,
      };
    }
    case 'set-role': {
      assertAllowedFlags(ctx.flags, ['project', 'user', 'role']);
      const project = await resolveProjectForContext(ctx);
      const member = await resolveProjectMemberRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'user'));
      const role = requireStringFlag(ctx.flags, 'role');
      if (role !== 'admin' && role !== 'member') {
        throw new TbError('INVALID_INPUT', `不支持的角色：${role}（仅支持 admin | member）`);
      }
      await setProjectMembership(ctx.actor, project.id, member.userId, role);
      return {
        command: 'settings members set-role',
        data: { userId: member.userId, role },
        summary: `已将 ${member.displayName} 角色设为 ${role}`,
      };
    }
    case 'remove': {
      assertAllowedFlags(ctx.flags, ['project', 'user']);
      const project = await resolveProjectForContext(ctx);
      const member = await resolveProjectMemberRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'user'));
      await setProjectMembership(ctx.actor, project.id, member.userId, null);
      return {
        command: 'settings members remove',
        data: { removedUserId: member.userId },
        summary: `已移出成员 ${member.displayName}`,
      };
    }
    case 'supplement-admin': {
      assertAllowedFlags(ctx.flags, ['project', 'user']);
      const project = await resolveProjectForContext(ctx);
      const account = await resolveAccountRef(ctx.actor, requireStringFlag(ctx.flags, 'user'));
      await supplementProjectAdmin(ctx.actor, project.id, account.id);
      return {
        command: 'settings members supplement-admin',
        data: { projectId: project.id, userId: account.id, login: account.login },
        summary: `已将 ${account.login} 补位为项目 ${project.code} 管理员`,
      };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings members 子命令：${action ?? '(空)'}（支持 list | add | set-role | remove | supplement-admin）`,
      );
  }
}

export async function runSettingsTokens(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const tokens = await listTokens(ctx.actor, project.id);
      return { command: 'settings tokens list', data: { tokens }, summary: `共 ${tokens.length} 个项目令牌` };
    }
    case 'create': {
      assertAllowedFlags(ctx.flags, ['project', 'name', 'scope', 'allow-comments', 'expires-in-days', 'expires-at']);
      const project = await resolveProjectForContext(ctx);
      const name = requireStringFlag(ctx.flags, 'name');
      const scope = parseTokenScope(getStringFlag(ctx.flags, 'scope'));
      const allowComments = getBoolFlag(ctx.flags, 'allow-comments');
      const expiresAt = resolveTokenExpiresAt(ctx.flags);
      const token = await issueToken(ctx.actor, project.id, { name, expiresAt, allowComments, scope });
      const scopeLabel = scope === 'read_write' ? '读写令牌' : '仅读令牌';
      return {
        command: 'settings tokens create',
        data: { token },
        summary: `已签发${scopeLabel} ${name} (${token.id})，一次性令牌（仅显示一次）：${token.secret}`,
      };
    }
    case 'revoke': {
      assertAllowedFlags(ctx.flags, ['project', 'id']);
      const project = await resolveProjectForContext(ctx);
      const tokenId = requireStringFlag(ctx.flags, 'id');
      await revokeToken(ctx.actor, project.id, tokenId);
      return { command: 'settings tokens revoke', data: { revokedId: tokenId }, summary: `已吊销令牌 ${tokenId}` };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings tokens 子命令：${action ?? '(空)'}（支持 list | create | revoke）`,
      );
  }
}

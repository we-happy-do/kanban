import { DomainError, projectColorSchema, type ProjectColor } from '@/shared/contracts';
import { listWorkspaceProjects, supplementProjectAdmin } from '@/server/accounts/admin';
import { createProject, getProject, listVisibleProjects } from '@/server/projects/access';
import {
  deleteProject,
  getProjectDeletionSummary,
  setProjectArchived,
  updateProjectProfile,
} from '@/server/projects/lifecycle';
import { loadProjectWorkspaceMeta } from '@/server/projects/workspace-meta';
import type { ProjectCloneOptions } from '@/server/projects/clone';
import { resolveAccountRef, resolveProjectForContext, resolveProjectRef } from './resolve';
import {
  assertAllowedFlags,
  getBoolFlag,
  getStringFlag,
  readJsonInput,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

function parseColorFlag(raw: string | undefined): ProjectColor | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'none' || trimmed === 'null') return null;
  const parsed = projectColorSchema.safeParse(trimmed);
  if (!parsed.success) {
    throw new TbError(
      'INVALID_INPUT',
      `不支持的项目颜色：${raw}（支持 ${projectColorSchema.options.join('/')} 或 none）`,
    );
  }
  return parsed.data;
}

export async function runProjectsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['include-archived']);
      const includeArchived = getBoolFlag(ctx.flags, 'include-archived');
      if (ctx.remote?.kind === 'project') {
        const bound = await getProject(ctx.actor, ctx.remote.projectId);
        const projects = includeArchived || !bound.archivedAt ? [bound] : [];
        return {
          command: 'projects list',
          data: { projects },
          summary: `共 ${projects.length} 个项目`,
        };
      }
      let projects;
      try {
        const all = await listWorkspaceProjects(ctx.actor);
        projects = includeArchived ? all : all.filter((p) => !p.archivedAt);
      } catch (error) {
        if (!(error instanceof DomainError && error.code === 'forbidden')) throw error;
        projects = await listVisibleProjects(ctx.actor, { includeArchived });
      }
      return {
        command: 'projects list',
        data: { projects },
        summary: `共 ${projects.length} 个项目`,
      };
    }
    case 'get': {
      assertAllowedFlags(ctx.flags, ['project']);
      const projectRef = await resolveProjectForContext(ctx);
      const meta = await loadProjectWorkspaceMeta(ctx.actor, projectRef.id, { includeItemTemplates: true });
      return {
        command: 'projects get',
        data: meta,
        summary: `${meta.project.code} · ${meta.project.name}`,
      };
    }
    case 'create': {
      assertAllowedFlags(ctx.flags, [
        'code',
        'name',
        'description',
        'color',
        'admin',
        'template',
        'clone-from',
        'clone-options',
      ]);
      const code = requireStringFlag(ctx.flags, 'code');
      const name = requireStringFlag(ctx.flags, 'name');
      const description = getStringFlag(ctx.flags, 'description');
      const color = parseColorFlag(getStringFlag(ctx.flags, 'color'));
      const adminFlag = getStringFlag(ctx.flags, 'admin');
      const adminUserId = adminFlag ? (await resolveAccountRef(ctx.actor, adminFlag)).id : ctx.actor.userId;
      const templateId = getStringFlag(ctx.flags, 'template');
      const cloneFromFlag = getStringFlag(ctx.flags, 'clone-from');
      const cloneFromProjectId = cloneFromFlag ? (await resolveProjectRef(ctx.actor, cloneFromFlag)).id : undefined;
      const cloneOptionsRaw = getStringFlag(ctx.flags, 'clone-options');
      const cloneOptions = cloneOptionsRaw ? await readJsonInput<ProjectCloneOptions>(cloneOptionsRaw, ctx) : undefined;

      const project = await createProject(ctx.actor, {
        code,
        name,
        description,
        color,
        adminUserId,
        templateId,
        cloneFromProjectId,
        cloneOptions,
      });
      return {
        command: 'projects create',
        data: { project },
        summary: `已创建项目 ${project.code} (${project.name})`,
      };
    }
    case 'update': {
      assertAllowedFlags(ctx.flags, ['project', 'name', 'description', 'color']);
      const projectRef = await resolveProjectForContext(ctx);
      const name = getStringFlag(ctx.flags, 'name') ?? projectRef.name;
      const description = getStringFlag(ctx.flags, 'description');
      const color = parseColorFlag(getStringFlag(ctx.flags, 'color'));
      const project = await updateProjectProfile(ctx.actor, projectRef.id, {
        name,
        ...(description !== undefined ? { description } : {}),
        ...(color !== undefined ? { color } : {}),
      });
      return {
        command: 'projects update',
        data: { project },
        summary: `已更新项目 ${project.code} (${project.name})`,
      };
    }
    case 'set-admin': {
      assertAllowedFlags(ctx.flags, ['project', 'user']);
      const projectRef = await resolveProjectForContext(ctx);
      const targetUser = await resolveAccountRef(ctx.actor, requireStringFlag(ctx.flags, 'user'));
      await supplementProjectAdmin(ctx.actor, projectRef.id, targetUser.id);
      return {
        command: 'projects set-admin',
        data: { projectId: projectRef.id, projectCode: projectRef.code, admin: targetUser },
        summary: `已将项目 ${projectRef.code} 管理员设置为 ${targetUser.login}`,
      };
    }
    case 'archive': {
      assertAllowedFlags(ctx.flags, ['project']);
      const projectRef = await resolveProjectForContext(ctx);
      const project = await setProjectArchived(ctx.actor, projectRef.id, true);
      return {
        command: 'projects archive',
        data: { project },
        summary: `已归档项目 ${project.code}`,
      };
    }
    case 'unarchive': {
      assertAllowedFlags(ctx.flags, ['project']);
      const projectRef = await resolveProjectForContext(ctx);
      const project = await setProjectArchived(ctx.actor, projectRef.id, false);
      return {
        command: 'projects unarchive',
        data: { project },
        summary: `已恢复项目 ${project.code}`,
      };
    }
    case 'delete': {
      assertAllowedFlags(ctx.flags, ['project', 'confirm-code', 'dry-run']);
      const projectRef = await resolveProjectForContext(ctx);
      if (ctx.dryRun) {
        const summary = await getProjectDeletionSummary(ctx.actor, projectRef.id);
        return {
          command: 'projects delete',
          dryRun: true,
          data: summary,
          summary: `[dry-run] 即将删除项目 ${summary.project.code}（工作项 ${summary.counts.activeItems + summary.counts.archivedItems}）`,
        };
      }
      const confirmCode = requireStringFlag(ctx.flags, 'confirm-code');
      const deleted = await deleteProject(ctx.actor, projectRef.id, confirmCode);
      return {
        command: 'projects delete',
        data: { deleted },
        summary: `已永久删除项目 ${deleted.code}`,
      };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 projects 子命令：${action ?? '(空)'}（支持 list | get | create | update | set-admin | archive | unarchive | delete）`,
      );
  }
}

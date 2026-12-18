import { builtinRequiredFieldSchema, type BuiltinRequiredFieldKey } from '@/shared/work-item-types';
import { listProjectItemTemplates, saveProjectItemTemplate } from '@/server/projects/item-templates';
import {
  listCustomFields,
  reorderCustomFields,
  saveCustomField,
  saveRequiredBuiltinFields,
} from '@/server/work-items/custom-fields';
import {
  applyWorkflowTemplate,
  deleteWorkflowTemplate,
  listWorkflowTemplates,
  previewApplyWorkflowTemplate,
  saveWorkflowTemplate,
  updateWorkflowTemplate,
} from '@/server/work-items/templates';
import { getProjectWorkflowConfig, saveWorkflowRules, setTypeDefaultStatus } from '@/server/work-items/workflows';
import {
  parseItemTypeValue,
  resolveCustomFieldRef,
  resolveProjectForContext,
  resolveProjectRef,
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

export async function runSettingsWorkflow(args: readonly string[], ctx: TbCommandContext): Promise<TbCommandResult> {
  const [action, subAction] = args;
  switch (action) {
    case 'show': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const workflow = await getProjectWorkflowConfig(ctx.actor, project.id);
      return {
        command: 'settings workflow show',
        data: { workflow },
        summary: `已获取项目 ${project.code} 工作流配置`,
      };
    }
    case 'set-default': {
      assertAllowedFlags(ctx.flags, ['project', 'type', 'status']);
      const project = await resolveProjectForContext(ctx);
      const itemType = parseItemTypeValue(requireStringFlag(ctx.flags, 'type'));
      const status = await resolveStatusRef(ctx.actor, project.id, requireStringFlag(ctx.flags, 'status'), {
        itemType,
      });
      await setTypeDefaultStatus(ctx.actor, project.id, itemType, status.id);
      return {
        command: 'settings workflow set-default',
        data: { itemType, statusId: status.id, statusName: status.name },
        summary: `已将 ${itemType} 默认状态设为 ${status.name}`,
      };
    }
    case 'save-rules': {
      assertAllowedFlags(ctx.flags, ['project', 'input']);
      const project = await resolveProjectForContext(ctx);
      const rawPayload = await readJsonInput<unknown>(requireStringFlag(ctx.flags, 'input'), ctx);
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new TbError('INVALID_INPUT', '流转规则输入必须是 JSON 对象');
      }
      const payload = rawPayload as Record<string, unknown>;
      if (typeof payload.itemType !== 'string' || !payload.itemType.trim()) {
        throw new TbError('INVALID_INPUT', '流转规则缺少必填字段 itemType');
      }
      if (typeof payload.enforceTransitions !== 'boolean') {
        throw new TbError('INVALID_INPUT', '流转规则缺少或非法字段 enforceTransitions（必须为布尔值）');
      }
      if (!Array.isArray(payload.transitions)) {
        throw new TbError('INVALID_INPUT', '流转规则缺少或非法字段 transitions（必须为数组）');
      }
      const itemType = parseItemTypeValue(payload.itemType);
      const enforceTransitions = payload.enforceTransitions;
      const transitions = await Promise.all(
        payload.transitions.map(async (rawEdge, index) => {
          if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) {
            throw new TbError('INVALID_INPUT', `第 ${index + 1} 条流转边必须是对象`);
          }
          const edge = rawEdge as Record<string, unknown>;
          const resolveEndpoint = async (idField: 'fromStatusId' | 'toStatusId', nameField: 'from' | 'to') => {
            if (edge[idField] !== undefined) {
              if (typeof edge[idField] !== 'string' || !edge[idField].trim()) {
                throw new TbError('INVALID_INPUT', `第 ${index + 1} 条流转边的 ${idField} 必须是非空字符串`);
              }
              return edge[idField].trim();
            }
            if (typeof edge[nameField] !== 'string' || !edge[nameField].trim()) {
              throw new TbError('INVALID_INPUT', `第 ${index + 1} 条流转边缺少有效的 ${nameField} 或 ${idField}`);
            }
            return (await resolveStatusRef(ctx.actor, project.id, edge[nameField], { itemType })).id;
          };
          const fromStatusId = await resolveEndpoint('fromStatusId', 'from');
          const toStatusId = await resolveEndpoint('toStatusId', 'to');
          return { fromStatusId, toStatusId };
        }),
      );
      await saveWorkflowRules(ctx.actor, project.id, itemType, {
        enforceTransitions,
        transitions,
      });
      return {
        command: 'settings workflow save-rules',
        data: {
          itemType,
          enforceTransitions,
          transitionCount: transitions.length,
        },
        summary: `已保存 ${itemType} 流转规则（${transitions.length} 条流转边）`,
      };
    }
    case 'templates': {
      switch (subAction) {
        case 'list': {
          assertAllowedFlags(ctx.flags, ['project']);
          const projectId =
            ctx.remote?.kind === 'project'
              ? (await resolveProjectForContext(ctx)).id
              : getStringFlag(ctx.flags, 'project')
                ? (await resolveProjectRef(ctx.actor, requireStringFlag(ctx.flags, 'project'))).id
                : undefined;
          const templates = await listWorkflowTemplates(ctx.actor, projectId);
          return {
            command: 'settings workflow templates list',
            data: { templates },
            summary: `共 ${templates.length} 个工作流模板`,
          };
        }
        case 'create': {
          assertAllowedFlags(ctx.flags, ['project', 'name', 'description', 'shared']);
          const project = await resolveProjectForContext(ctx);
          const name = requireStringFlag(ctx.flags, 'name');
          const description = getStringFlag(ctx.flags, 'description');
          const shared = getBoolFlag(ctx.flags, 'shared');
          if (ctx.remote?.kind === 'project' && shared) {
            throw new TbError('FORBIDDEN', '单项目远程令牌不支持创建工作区共享工作流模板');
          }
          const template = await saveWorkflowTemplate(ctx.actor, project.id, {
            name,
            ...(description !== undefined ? { description } : {}),
            ...(shared ? { shared: true } : {}),
          });
          return {
            command: 'settings workflow templates create',
            data: { template },
            summary: `已创建工作流模板 ${template.name}`,
          };
        }
        case 'update': {
          assertAllowedFlags(ctx.flags, ['project', 'template-id', 'name', 'description']);
          const projectId =
            ctx.remote?.kind === 'project'
              ? (await resolveProjectForContext(ctx)).id
              : getStringFlag(ctx.flags, 'project')
                ? (await resolveProjectRef(ctx.actor, requireStringFlag(ctx.flags, 'project'))).id
                : undefined;
          const templateId = requireStringFlag(ctx.flags, 'template-id');
          if (ctx.remote?.kind === 'project') {
            const visible = await listWorkflowTemplates(ctx.actor, projectId);
            const target = visible.find((t) => t.id === templateId);
            if (!target || target.projectId !== projectId) {
              throw new TbError('FORBIDDEN', '单项目远程令牌仅允许修改本项目私有的工作流模板');
            }
          }
          const name = requireStringFlag(ctx.flags, 'name');
          const description = getStringFlag(ctx.flags, 'description');
          const template = await updateWorkflowTemplate(
            ctx.actor,
            templateId,
            { name, ...(description !== undefined ? { description } : {}) },
            projectId,
          );
          return {
            command: 'settings workflow templates update',
            data: { template },
            summary: `已更新工作流模板 ${template.name}`,
          };
        }
        case 'delete': {
          assertAllowedFlags(ctx.flags, ['project', 'template-id']);
          const projectId =
            ctx.remote?.kind === 'project'
              ? (await resolveProjectForContext(ctx)).id
              : getStringFlag(ctx.flags, 'project')
                ? (await resolveProjectRef(ctx.actor, requireStringFlag(ctx.flags, 'project'))).id
                : undefined;
          const templateId = requireStringFlag(ctx.flags, 'template-id');
          if (ctx.remote?.kind === 'project') {
            const visible = await listWorkflowTemplates(ctx.actor, projectId);
            const target = visible.find((t) => t.id === templateId);
            if (!target || target.projectId !== projectId) {
              throw new TbError('FORBIDDEN', '单项目远程令牌仅允许删除本项目私有的工作流模板');
            }
          }
          await deleteWorkflowTemplate(ctx.actor, templateId, projectId);
          return {
            command: 'settings workflow templates delete',
            data: { deletedId: templateId },
            summary: `已删除工作流模板 ${templateId}`,
          };
        }
        case 'apply': {
          assertAllowedFlags(ctx.flags, ['project', 'template-id', 'dry-run']);
          const project = await resolveProjectForContext(ctx);
          const templateId = requireStringFlag(ctx.flags, 'template-id');
          if (ctx.dryRun) {
            const preview = await previewApplyWorkflowTemplate(ctx.actor, project.id, templateId);
            return {
              command: 'settings workflow templates apply',
              dryRun: true,
              data: preview,
              summary: `[dry-run] 应用模板预览完成`,
            };
          }
          const applied = await applyWorkflowTemplate(ctx.actor, project.id, templateId);
          return {
            command: 'settings workflow templates apply',
            data: applied,
            summary: `已应用工作流模板 ${templateId}`,
          };
        }
        default:
          throw new TbError(
            'INVALID_INPUT',
            `不支持的 settings workflow templates 子命令：${subAction ?? '(空)'}（支持 list | create | update | delete | apply）`,
          );
      }
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings workflow 子命令：${action ?? '(空)'}（支持 show | set-default | save-rules | templates）`,
      );
  }
}

export async function runSettingsFields(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const fields = await listCustomFields(ctx.actor, project.id);
      return { command: 'settings fields list', data: { fields }, summary: `共 ${fields.length} 个自定义字段` };
    }
    case 'save': {
      assertAllowedFlags(ctx.flags, ['project', 'input']);
      const project = await resolveProjectForContext(ctx);
      const payload = await readJsonInput<Parameters<typeof saveCustomField>[2]>(
        requireStringFlag(ctx.flags, 'input'),
        ctx,
      );
      const field = await saveCustomField(ctx.actor, project.id, payload);
      return { command: 'settings fields save', data: { field }, summary: `已保存自定义字段 ${field.name}` };
    }
    case 'reorder': {
      assertAllowedFlags(ctx.flags, ['project', 'order']);
      const project = await resolveProjectForContext(ctx);
      const refs = requireStringFlag(ctx.flags, 'order')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      const orderedIds = await Promise.all(
        refs.map(async (ref) => (await resolveCustomFieldRef(ctx.actor, project.id, ref)).id),
      );
      const fields = await reorderCustomFields(ctx.actor, project.id, orderedIds);
      return {
        command: 'settings fields reorder',
        data: { fields },
        summary: `已重新排序 ${fields.length} 个自定义字段`,
      };
    }
    case 'set-required-builtins': {
      assertAllowedFlags(ctx.flags, ['project', 'fields']);
      const project = await resolveProjectForContext(ctx);
      const rawFields = getStringFlag(ctx.flags, 'fields') ?? '';
      const keys = rawFields
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((k): BuiltinRequiredFieldKey => {
          const parsed = builtinRequiredFieldSchema.safeParse(k);
          if (!parsed.success) {
            throw new TbError(
              'INVALID_INPUT',
              `不支持的内置必填字段：${k}（支持 assignee | startDate | dueDate | estimateDays | description）`,
            );
          }
          return parsed.data;
        });
      const requiredBuiltinFields = await saveRequiredBuiltinFields(ctx.actor, project.id, keys);
      return {
        command: 'settings fields set-required-builtins',
        data: { requiredBuiltinFields },
        summary: `已更新内置必填字段（${requiredBuiltinFields.join(', ') || '无'}）`,
      };
    }
    default:
      throw new TbError(
        'INVALID_INPUT',
        `不支持的 settings fields 子命令：${action ?? '(空)'}（支持 list | save | reorder | set-required-builtins）`,
      );
  }
}

export async function runSettingsTemplates(
  action: string | undefined,
  ctx: TbCommandContext,
): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, ['project']);
      const project = await resolveProjectForContext(ctx);
      const templates = await listProjectItemTemplates(ctx.actor, project.id);
      return {
        command: 'settings templates list',
        data: { templates },
        summary: `已获取项目 ${project.code} 内容模板`,
      };
    }
    case 'set': {
      assertAllowedFlags(ctx.flags, ['project', 'type', 'body', 'file']);
      const project = await resolveProjectForContext(ctx);
      const itemType = parseItemTypeValue(requireStringFlag(ctx.flags, 'type'));
      const bodyFlag = getStringFlag(ctx.flags, 'body');
      const fileFlag = getStringFlag(ctx.flags, 'file');
      if (bodyFlag === undefined && fileFlag === undefined) {
        throw new TbError('INVALID_INPUT', '请通过 --body <markdown> 或 --file <path|-> 提供模板内容');
      }
      const markdown = fileFlag !== undefined ? await readTextInput(fileFlag, ctx) : (bodyFlag ?? '');
      const templates = await saveProjectItemTemplate(ctx.actor, project.id, itemType, markdown);
      return {
        command: 'settings templates set',
        data: { templates },
        summary: `已更新 ${itemType} 内容模板`,
      };
    }
    default:
      throw new TbError('INVALID_INPUT', `不支持的 settings templates 子命令：${action ?? '(空)'}（支持 list | set）`);
  }
}

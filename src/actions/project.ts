'use server';

import { revalidatePath } from 'next/cache';
import {
  DomainError,
  idSchema,
  itemTypeSchema,
  parse,
  statusCategorySchema,
  statusColorSchema,
  type ErrorCode,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type StatusCategory,
  type StatusColor,
} from '@/shared/contracts';
import { addProjectMember, setProjectMembership } from '@/server/accounts/admin';
import { requireProject } from '@/server/projects/access';
import { loadItemDetailPayload, type ItemDetailPayload } from '@/server/work-items/detail';
import { archiveItem, createItem, editItem, restoreItem } from '@/server/work-items/commands';
import {
  listItemChildren,
  listParentCandidates,
  type ChildItemSummary,
  type ParentCandidate,
} from '@/server/work-items/hierarchy';
import {
  reorderStatus,
  reorderStatuses,
  saveIteration,
  saveStatus,
  setDefaultStatus,
  setIterationArchived,
  setStatusEnabled,
} from '@/server/work-items/settings';
import { fieldsSchema, type CustomFieldPatch, type WorkItem, type WorkItemEditPatch } from '@/server/work-items/types';
import { isParentOnlyEditPatch } from '@/shared/work-item-types';
import { withProtectedAction, withProtectedForm } from './session';

const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const itemUrl = (projectId: Id, id: Id) => `/projects/${projectId}/items/${id}`;

export async function addItem(projectId: Id, scope: Scope, form: FormData) {
  const page = `/projects/${projectId}?scope=${scope.kind === 'backlog' ? 'backlog' : scope.iterationId}`;
  await withProtectedForm(
    async (actor) => {
      const selectedStatus = text(form, 'statusId') || undefined;
      const item = await createItem(actor, projectId, { title: text(form, 'title'), scope, statusId: selectedStatus });
      revalidatePath(`/projects/${projectId}`);
      return itemUrl(projectId, item.id);
    },
    { fallbackPath: page, notFoundOnMissing: true },
  );
}

export type CreateItemInlineInput = {
  title: string;
  description?: string;
  statusId?: Id;
  type?: ItemType;
  assigneeId?: Id | null;
  priority?: Priority;
  startDate?: string | null;
  dueDate?: string | null;
  estimateDays?: number | null;
  parentId?: Id | null;
  customFields?: CustomFieldPatch;
};

export type CreateItemInlineResult =
  { ok: true; item: { id: Id; number: number; title: string } } | { ok: false; error: string };

const createItemErrorText: Record<ErrorCode, string> = {
  invalid: '输入无效，请检查标题、状态、负责人、排期或预估人天。',
  not_found: '项目或迭代不可见。',
  conflict: '当前迭代已归档，无法新建工作项。',
  forbidden: '无权在此项目中新建工作项。',
  unauthenticated: '请先登录。',
};

function parseFormEstimateDays(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) throw new DomainError('invalid', '预估人天请输入有效数字');
  return num;
}

export async function createItemInline(
  projectId: Id,
  scope: Scope,
  raw: CreateItemInlineInput,
): Promise<CreateItemInlineResult> {
  return withProtectedAction(
    async (actor) => {
      if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string' || !raw.title.trim()) {
        return { ok: false, error: '标题不能为空。' };
      }
      let estimateDays: number | null | undefined = undefined;
      if (raw.estimateDays !== undefined) {
        if (raw.estimateDays === null || (raw.estimateDays as unknown) === '') {
          estimateDays = null;
        } else if (typeof raw.estimateDays === 'number') {
          estimateDays = raw.estimateDays;
        } else if (typeof raw.estimateDays === 'string') {
          estimateDays = parseFormEstimateDays(raw.estimateDays);
        } else {
          throw new DomainError('invalid', '预估人天请输入有效数字');
        }
      }
      const item = await createItem(actor, projectId, {
        title: raw.title,
        scope,
        ...(raw.description !== undefined ? { description: raw.description } : {}),
        ...(raw.statusId ? { statusId: raw.statusId } : {}),
        ...(raw.type !== undefined ? { type: raw.type } : {}),
        ...(raw.assigneeId !== undefined ? { assigneeId: raw.assigneeId || null } : {}),
        ...(raw.priority !== undefined ? { priority: raw.priority } : {}),
        ...(raw.startDate !== undefined ? { startDate: raw.startDate || null } : {}),
        ...(raw.dueDate !== undefined ? { dueDate: raw.dueDate || null } : {}),
        ...(estimateDays !== undefined ? { estimateDays } : {}),
        ...(raw.parentId !== undefined ? { parentId: raw.parentId || null } : {}),
        ...(raw.customFields !== undefined ? { customFields: raw.customFields } : {}),
      });
      revalidatePath(`/projects/${projectId}`);
      revalidatePath('/my-tasks');
      if (item.parentId) revalidatePath(itemUrl(projectId, item.parentId));
      return { ok: true, item: { id: item.id, number: item.number, title: item.title } };
    },
    (error) => {
      if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: createItemErrorText[error.code] };
    },
  );
}

export async function saveItem(projectId: Id, itemId: Id, version: number, form: FormData) {
  await withProtectedForm(
    async (actor) => {
      const fields = parse(fieldsSchema.omit({ externalKey: true, externalUrl: true }), {
        title: text(form, 'title'),
        description: text(form, 'description'),
        type: text(form, 'type'),
        statusId: text(form, 'statusId'),
        assigneeId: text(form, 'assigneeId') || null,
        priority: text(form, 'priority'),
        startDate: text(form, 'startDate') || null,
        dueDate: text(form, 'dueDate') || null,
        estimateDays: parseFormEstimateDays(text(form, 'estimateDays')),
      });
      await editItem(actor, projectId, itemId, version, fields);
      revalidatePath(`/projects/${projectId}`);
    },
    { fallbackPath: itemUrl(projectId, itemId), notFoundOnMissing: true },
  );
}

export async function changeArchive(projectId: Id, itemId: Id, version: number, restore: boolean, form: FormData) {
  await withProtectedForm(
    async (actor) => {
      if (restore) await restoreItem(actor, projectId, itemId, version, text(form, 'statusId') || undefined);
      else await archiveItem(actor, projectId, itemId, version);
      revalidatePath(`/projects/${projectId}`);
    },
    { fallbackPath: itemUrl(projectId, itemId), notFoundOnMissing: true },
  );
}

export type { ItemDetailPayload } from '@/server/work-items/detail';

const itemSaveErrorText: Record<ErrorCode, string> = {
  conflict: '工作项已更改，请检查当前版本后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权编辑此工作项。',
  unauthenticated: '请先登录。',
  invalid: '无法保存，请检查字段或选择有效状态与负责人。',
};

const itemArchiveErrorText: Record<ErrorCode, string> = {
  conflict: '工作项已更改，请刷新后重试。',
  not_found: '工作项不存在或已无权查看。',
  forbidden: '无权操作此工作项。',
  unauthenticated: '请先登录。',
  invalid: '请选择启用的恢复状态后再恢复。',
};

export async function getItemDetailAction(
  projectId: Id,
  itemId: Id,
): Promise<{ ok: true; data: ItemDetailPayload } | { ok: false; code: ErrorCode }> {
  return withProtectedAction(
    async (actor) => ({ ok: true, data: await loadItemDetailPayload(actor, projectId, itemId) }),
    (error) => ({ ok: false, code: error.code }),
  );
}

export async function saveItemInlineAction(
  projectId: Id,
  itemId: Id,
  version: number,
  raw: WorkItemEditPatch,
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new DomainError('invalid');
      const item = await editItem(actor, projectId, itemId, version, raw, {
        enforceRequired: !isParentOnlyEditPatch(raw),
      });
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(itemUrl(projectId, itemId));
      return { ok: true, item };
    },
    (error) => {
      if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: itemSaveErrorText[error.code] };
    },
  );
}

export async function searchParentCandidatesAction(
  projectId: Id,
  excludeItemId?: Id,
  search?: string,
): Promise<{ ok: true; items: ParentCandidate[]; nextCursor: string | null } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const page = await listParentCandidates(actor, projectId, {
        excludeItemId: excludeItemId || undefined,
        search: search ?? '',
      });
      return { ok: true, items: page.items, nextCursor: page.nextCursor };
    },
    (error) => ({ ok: false, error: error.code === 'not_found' ? '项目不可见。' : '无法加载父工作项候选列表。' }),
  );
}

export async function createChildItemAction(
  projectId: Id,
  parentId: Id,
  scope: Scope,
  title: string,
): Promise<{ ok: true; item: WorkItem; children: ChildItemSummary[] } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      if (typeof title !== 'string' || !title.trim()) {
        return { ok: false, error: '子任务标题不能为空。' };
      }
      const item = await createItem(actor, projectId, {
        title,
        scope,
        type: 'task',
        parentId: parse(idSchema, parentId),
      });
      const children = await listItemChildren(actor, projectId, parentId);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(itemUrl(projectId, parentId));
      return { ok: true, item, children };
    },
    (error) => {
      if ((error.code === 'invalid' || error.code === 'conflict') && error.message !== error.code) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: createItemErrorText[error.code] };
    },
  );
}

export async function changeArchiveInlineAction(
  projectId: Id,
  itemId: Id,
  version: number,
  restore: boolean,
  statusId?: Id,
): Promise<{ ok: true; item: WorkItem } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      const item = restore
        ? await restoreItem(actor, projectId, itemId, version, statusId || undefined)
        : await archiveItem(actor, projectId, itemId, version);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(itemUrl(projectId, itemId));
      return { ok: true, item };
    },
    (error) => {
      if (error.code === 'invalid' && error.message !== error.code) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: itemArchiveErrorText[error.code] };
    },
  );
}

export async function updateBoardStatus(
  projectId: Id,
  itemId: Id,
  version: number,
  statusId: Id,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      await editItem(actor, projectId, itemId, version, { statusId: parse(idSchema, statusId) });
      return { ok: true };
    },
    (error) => ({
      ok: false,
      error:
        error.code === 'conflict'
          ? '工作项已变化，未修改状态。请刷新后再试。'
          : error.code === 'invalid' && error.message !== error.code
            ? error.message
            : '无法修改状态。请检查状态和项目权限。',
    }),
  );
}

export type ManageProjectStatusInput =
  | {
      kind: 'save';
      id?: Id;
      name: string;
      category?: StatusCategory;
      color?: StatusColor | null;
      applicableTypes?: ItemType[];
    }
  | { kind: 'reorder'; id: Id; direction: 'up' | 'down' }
  | { kind: 'reorder-all'; orderedIds: Id[] }
  | { kind: 'toggle'; id: Id; enabled: boolean }
  | { kind: 'default'; id: Id };

export async function manageProjectStatus(
  projectId: Id,
  raw: ManageProjectStatusInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return withProtectedAction(
    async (actor) => {
      await requireProject(actor, projectId, 'admin');
      if (!raw || typeof raw !== 'object') throw new DomainError('invalid');

      switch (raw.kind) {
        case 'save': {
          if (typeof raw.name !== 'string' || !raw.name.trim()) {
            return { ok: false, error: '状态名称不能为空。' };
          }
          const id = raw.id ? parse(idSchema, raw.id) : undefined;
          await saveStatus(actor, projectId, {
            ...(id ? { id } : {}),
            name: raw.name,
            applicableTypes: raw.applicableTypes,
            ...(id ? {} : { category: parse(statusCategorySchema, raw.category) }),
            ...(raw.color !== undefined
              ? { color: raw.color === null ? null : parse(statusColorSchema, raw.color) }
              : {}),
          });
          break;
        }
        case 'reorder': {
          if (raw.direction !== 'up' && raw.direction !== 'down') throw new DomainError('invalid');
          await reorderStatus(actor, projectId, parse(idSchema, raw.id), raw.direction);
          break;
        }
        case 'reorder-all': {
          if (!Array.isArray(raw.orderedIds)) throw new DomainError('invalid');
          await reorderStatuses(actor, projectId, raw.orderedIds);
          break;
        }
        case 'toggle': {
          if (typeof raw.enabled !== 'boolean') throw new DomainError('invalid');
          await setStatusEnabled(actor, projectId, parse(idSchema, raw.id), raw.enabled);
          break;
        }
        case 'default': {
          await setDefaultStatus(actor, projectId, parse(idSchema, raw.id));
          break;
        }
        default:
          throw new DomainError('invalid');
      }

      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      return { ok: true };
    },
    (error) => {
      switch (error.code) {
        case 'forbidden':
          return { ok: false, error: '无项目管理员权限，无法管理状态。' };
        case 'conflict': {
          const message = error.message === error.code ? '请检查分类型默认状态和活跃工作项。' : error.message;
          const prefix = raw?.kind === 'toggle' && !raw.enabled ? '无法停用。' : '无法修改状态。';
          return { ok: false, error: prefix + message };
        }
        case 'not_found':
          return { ok: false, error: '项目或状态不存在或不可见。' };
        case 'unauthenticated':
          return { ok: false, error: '请先登录。' };
        case 'invalid':
        default:
          return {
            ok: false,
            error:
              raw?.kind === 'default'
                ? '仅已启用的“未开始”状态可设为默认状态。'
                : '状态参数无效，请检查名称、语义分类、颜色和适用类型。',
          };
      }
    },
  );
}

export type ChangeSettingsResult = { ok: true } | { ok: false; code: ErrorCode };

export async function changeSettings(
  projectId: Id,
  operation: string,
  id: Id | undefined,
  form: FormData,
): Promise<ChangeSettingsResult> {
  return withProtectedAction(
    async (actor) => {
      await requireProject(actor, projectId, 'admin');
      const entity = () => parse(idSchema, id);
      switch (operation) {
        case 'iteration':
          await saveIteration(actor, projectId, {
            id,
            name: text(form, 'name'),
            startsOn: text(form, 'startsOn'),
            endsOn: text(form, 'endsOn'),
          });
          break;
        case 'archive-iteration':
          await setIterationArchived(actor, projectId, entity(), true);
          break;
        case 'unarchive-iteration':
          await setIterationArchived(actor, projectId, entity(), false);
          break;
        case 'status': {
          const rawColor = text(form, 'color');
          await saveStatus(actor, projectId, {
            id,
            name: text(form, 'name'),
            applicableTypes: form.getAll('applicableTypes').map((value) => parse(itemTypeSchema, value)),
            category: id ? undefined : parse(statusCategorySchema, text(form, 'category')),
            color: form.has('color') ? (rawColor ? parse(statusColorSchema, rawColor) : null) : undefined,
          });
          break;
        }
        case 'status-up':
          await reorderStatus(actor, projectId, entity(), 'up');
          break;
        case 'status-down':
          await reorderStatus(actor, projectId, entity(), 'down');
          break;
        case 'status-enable':
          await setStatusEnabled(actor, projectId, entity(), true);
          break;
        case 'status-disable':
          await setStatusEnabled(actor, projectId, entity(), false);
          break;
        case 'status-default':
          await setDefaultStatus(actor, projectId, entity());
          break;
        case 'member-add':
          try {
            await addProjectMember(actor, projectId, text(form, 'login'));
          } catch (error) {
            if (error instanceof DomainError && error.code === 'not_found') throw new DomainError('invalid');
            throw error;
          }
          break;
        case 'member-normal':
          await setProjectMembership(actor, projectId, entity(), 'member');
          break;
        case 'member-admin':
          await setProjectMembership(actor, projectId, entity(), 'admin');
          break;
        case 'member-remove':
          await setProjectMembership(actor, projectId, entity(), null);
          break;
        default:
          throw new DomainError('invalid');
      }
      revalidatePath(`/projects/${projectId}`);
      revalidatePath(`/projects/${projectId}/settings`);
      return { ok: true as const };
    },
    (error) => ({ ok: false as const, code: error.code }),
  );
}

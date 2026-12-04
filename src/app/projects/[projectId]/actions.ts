'use server';

import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { DomainError, idSchema, parse, type Id, type Scope } from '@/server/contracts';
import { addProjectMember, setProjectMembership } from '@/server/accounts/admin';
import { requireProject } from '@/server/projects/access';
import { archiveItem, createItem, editItem, restoreItem } from '@/server/work-items/commands';
import {
  reorderStatus,
  saveIteration,
  saveStatus,
  setDefaultStatus,
  setIterationArchived,
  setStatusEnabled,
} from '@/server/work-items/settings';
import { fieldsSchema } from '@/server/work-items/types';
import { requirePageActor, requireSameOrigin } from '../../login/session';
import { statusCategorySchema } from '@/server/contracts';

const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const itemUrl = (projectId: Id, id: Id) => `/projects/${projectId}/items/${id}`;

async function mutate(path: string, run: () => Promise<string | void>) {
  let target: string | void;
  try {
    await requireSameOrigin();
    target = await run();
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    if (error.code === 'not_found') notFound();
    const separator = path.includes('?') ? '&' : '?';
    redirect(`${path}${separator}error=${error.code}`);
  }
  redirect(target ?? path);
}

export async function addItem(projectId: Id, scope: Scope, form: FormData) {
  const actor = await requirePageActor();
  const page = `/projects/${projectId}?scope=${scope.kind === 'backlog' ? 'backlog' : scope.iterationId}`;
  await mutate(page, async () => {
    const selectedStatus = text(form, 'statusId') || undefined;
    const item = await createItem(actor, projectId, { title: text(form, 'title'), scope, statusId: selectedStatus });
    revalidatePath(`/projects/${projectId}`);
    return itemUrl(projectId, item.id);
  });
}

export async function saveItem(projectId: Id, itemId: Id, version: number, form: FormData) {
  const actor = await requirePageActor();
  await mutate(itemUrl(projectId, itemId), async () => {
    const fields = parse(fieldsSchema, {
      title: text(form, 'title'),
      description: text(form, 'description'),
      type: text(form, 'type'),
      statusId: text(form, 'statusId'),
      assigneeId: text(form, 'assigneeId') || null,
      priority: text(form, 'priority'),
      dueDate: text(form, 'dueDate') || null,
    });
    await editItem(actor, projectId, itemId, version, fields);
    revalidatePath(`/projects/${projectId}`);
  });
}

export async function changeArchive(projectId: Id, itemId: Id, version: number, restore: boolean, form: FormData) {
  const actor = await requirePageActor();
  await mutate(itemUrl(projectId, itemId), async () => {
    if (restore) await restoreItem(actor, projectId, itemId, version, text(form, 'statusId') || undefined);
    else await archiveItem(actor, projectId, itemId, version);
    revalidatePath(`/projects/${projectId}`);
  });
}

export async function updateBoardStatus(
  projectId: Id,
  itemId: Id,
  version: number,
  statusId: Id,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const actor = await requirePageActor();
  try {
    await requireSameOrigin();
    await editItem(actor, projectId, itemId, version, { statusId: parse(idSchema, statusId) });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return {
      ok: false,
      error:
        error.code === 'conflict' ? '工作项已变化，未修改状态。请刷新后再试。' : '无法修改状态。请检查状态和项目权限。',
    };
  }
}

export async function changeSettings(projectId: Id, operation: string, id: Id | undefined, form: FormData) {
  const actor = await requirePageActor();
  await mutate(`/projects/${projectId}/settings`, async () => {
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
      case 'status':
        await saveStatus(actor, projectId, {
          id,
          name: text(form, 'name'),
          category: id ? undefined : parse(statusCategorySchema, text(form, 'category')),
        });
        break;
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
        await addProjectMember(actor, projectId, text(form, 'login'));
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
  });
}

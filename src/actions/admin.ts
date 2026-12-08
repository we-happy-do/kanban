'use server';

import { revalidatePath } from 'next/cache';
import {
  createAccount,
  disableAccount,
  resetAccount,
  setWorkspaceAdmin,
  supplementProjectAdmin,
} from '@/server/accounts/admin';
import { createProject } from '@/server/projects/access';
import { DomainError } from '@/shared/contracts';
import { withProtectedAction } from './session';

export type AdminState = { error?: string; credential?: string; success?: boolean };
const text = (form: FormData, name: string) => String(form.get(name) ?? '');

export async function administerWorkspace(_state: AdminState, form: FormData): Promise<AdminState> {
  return withProtectedAction(
    async (actor) => {
      const userId = text(form, 'userId');
      const projectId = text(form, 'projectId');
      let credential: string | undefined;
      switch (text(form, 'operation')) {
        case 'create-account':
          ({ credential } = await createAccount(actor, {
            login: text(form, 'login'),
            displayName: text(form, 'displayName'),
            email: text(form, 'email').trim() || undefined,
          }));
          break;
        case 'reset-account':
          ({ credential } = await resetAccount(actor, userId));
          break;
        case 'disable-account':
          await disableAccount(actor, userId);
          break;
        case 'grant-workspace':
          await setWorkspaceAdmin(actor, userId, true);
          break;
        case 'revoke-workspace':
          await setWorkspaceAdmin(actor, userId, false);
          break;
        case 'supplement-project':
          await supplementProjectAdmin(actor, projectId, userId);
          break;
        case 'create-project': {
          const initMode = text(form, 'initMode') || 'template';
          if (initMode === 'clone') {
            await createProject(actor, {
              code: text(form, 'code'),
              name: text(form, 'name'),
              adminUserId: userId,
              cloneFromProjectId: text(form, 'cloneFromProjectId'),
              cloneOptions: {
                workflow: form.get('cloneWorkflow') === '1',
                customFields: form.get('cloneCustomFields') === '1',
                itemTemplates: form.get('cloneItemTemplates') === '1',
                teamViews: form.get('cloneTeamViews') === '1',
              },
            });
          } else {
            await createProject(actor, {
              code: text(form, 'code'),
              name: text(form, 'name'),
              adminUserId: userId,
              templateId: text(form, 'templateId') || undefined,
            });
          }
          break;
        }
        default:
          throw new DomainError('invalid');
      }
      revalidatePath('/admin');
      return { credential, success: true };
    },
    (error) => ({
      error: {
        invalid: '请检查输入。',
        not_found: '无法找到可用的账户或项目。',
        forbidden: '无权操作。',
        unauthenticated: '请先登录。',
        conflict: '无法操作：名称冲突，或操作后没有已设置密码的有效管理员。',
      }[error.code],
    }),
  );
}

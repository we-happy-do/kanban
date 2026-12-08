import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapAdmin, createAccount, setProjectMembership } from '@/server/accounts/admin';
import { changePassword, login } from '@/server/accounts/auth';
import { createProject } from '@/server/projects/access';
import { listProjectItemTemplates, saveProjectItemTemplate } from '@/server/projects/item-templates';
import { deleteProject, setProjectArchived } from '@/server/projects/lifecycle';
import { createItem } from '@/server/work-items/commands';
import { recommendedItemTemplates } from '@/shared/item-templates';
import { withTestDatabase } from '../support/setup-db';

const password = 'Item templates test password 2026!';

describe('project item description templates (P6 Phase B Task 1)', () => {
  let clean: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    clean = await withTestDatabase();
  });

  afterAll(async () => {
    await clean?.();
  });

  it('supports CRUD, permission/archive checks, createItem auto-fill, explicit empty override, and deleteProject cleanup', async () => {
    const root = {
      kind: 'user' as const,
      ...(await bootstrapAdmin({ login: 'tpl_root', displayName: '模板管理员', password })),
    };
    const memberAcc = await createAccount(root, { login: 'tpl_member', displayName: '普通成员' });
    await changePassword((await login('tpl_member', memberAcc.credential)).secret, password);
    const member = { kind: 'user' as const, userId: memberAcc.userId };

    const project = await createProject(root, { code: 'TPL', name: '模板测试项目', adminUserId: root.userId });
    await setProjectMembership(root, project.id, member.userId, 'member');

    // Initial state is empty
    expect(await listProjectItemTemplates(root, project.id)).toEqual({ task: '', requirement: '', defect: '' });
    expect(await listProjectItemTemplates(member, project.id)).toEqual({ task: '', requirement: '', defect: '' });

    // Non-admin cannot save
    await expect(saveProjectItemTemplate(member, project.id, 'defect', 'x')).rejects.toMatchObject({
      code: 'forbidden',
    });

    // Save defect template
    const saved = await saveProjectItemTemplate(root, project.id, 'defect', recommendedItemTemplates.defect);
    expect(saved.defect).toBe(recommendedItemTemplates.defect);
    expect(saved.task).toBe('');

    // createItem without description auto-fills defect template
    const autoDefect = await createItem(member, project.id, {
      title: '省略描述的缺陷',
      type: 'defect',
      scope: { kind: 'backlog' },
    });
    expect(autoDefect.description).toBe(recommendedItemTemplates.defect);

    // Explicit empty string overrides template
    const explicitEmpty = await createItem(member, project.id, {
      title: '显式空描述缺陷',
      type: 'defect',
      description: '',
      scope: { kind: 'backlog' },
    });
    expect(explicitEmpty.description).toBe('');

    // Explicit custom description preserved
    const explicitCustom = await createItem(member, project.id, {
      title: '自定义描述缺陷',
      type: 'defect',
      description: '自定义正文',
      scope: { kind: 'backlog' },
    });
    expect(explicitCustom.description).toBe('自定义正文');

    // Unconfigured type stays empty
    const plainTask = await createItem(member, project.id, {
      title: '未配模板的任务',
      type: 'task',
      scope: { kind: 'backlog' },
    });
    expect(plainTask.description).toBe('');

    // Update existing defect template (ON CONFLICT DO UPDATE)
    const updated = await saveProjectItemTemplate(root, project.id, 'defect', '## 更新后的缺陷模板\n- [ ] 检查日志');
    expect(updated.defect).toBe('## 更新后的缺陷模板\n- [ ] 检查日志');

    // Archived project rejects template edits
    await setProjectArchived(root, project.id, true);
    await expect(saveProjectItemTemplate(root, project.id, 'task', 'blocked')).rejects.toMatchObject({
      code: 'conflict',
    });
    await setProjectArchived(root, project.id, false);

    // Clearing template with explicit empty string or whitespace deletes row
    const cleared = await saveProjectItemTemplate(root, project.id, 'defect', '');
    expect(cleared.defect).toBe('');
    const afterClear = await createItem(member, project.id, {
      title: '清空模板后的缺陷',
      type: 'defect',
      scope: { kind: 'backlog' },
    });
    expect(afterClear.description).toBe('');
    await saveProjectItemTemplate(root, project.id, 'task', '临时模板');
    expect((await saveProjectItemTemplate(root, project.id, 'task', '   ')).task).toBe('');

    // Re-save template and verify deleteProject cleans up project_item_templates cleanly
    await saveProjectItemTemplate(root, project.id, 'requirement', recommendedItemTemplates.requirement);
    const deleted = await deleteProject(root, project.id, 'TPL');
    expect(deleted.code).toBe('TPL');
  });
});

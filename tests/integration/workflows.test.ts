import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor, Id, ItemType } from '../../src/server/contracts';
import { db } from '../../src/server/db';
import { changePassword, login } from '../../src/server/accounts/auth';
import {
  applyWorkflowTemplate,
  deleteWorkflowTemplate,
  listProjectAuditEvents,
  listWorkflowTemplates,
  previewApplyWorkflowTemplate,
  saveWorkflowTemplate,
  updateWorkflowTemplate,
} from '../../src/server/work-items/templates';
import { createAccount, supplementProjectAdmin, bootstrapAdmin } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import {
  archiveItem,
  bulkUpdateItems,
  createItem,
  editItem,
  getItem,
  restoreItem,
} from '../../src/server/work-items/commands';
import { listItemEvents } from '../../src/server/work-items/events';
import { listStatuses, saveStatus, setStatusEnabled } from '../../src/server/work-items/settings';
import {
  getProjectWorkflowConfig,
  saveWorkflowRules,
  setTypeDefaultStatus,
} from '../../src/server/work-items/workflows';
import { withTestDatabase } from '../support/setup-db';
let cleanup: () => Promise<void>;
let actor: Extract<Actor, { kind: 'user' }>;
beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({ login: 'root', displayName: '管理员', password: 'Workflow tests 2026!' });
  actor = { kind: 'user', userId };
});
afterAll(async () => await cleanup?.());
async function fixture(code: string) {
  const { id: p } = await createProject(actor, { name: '类型规则', code, adminUserId: actor.userId });
  const statuses = await listStatuses(actor, p);
  return {
    p,
    open: statuses.find((s) => s.isDefault)!,
    doing: statuses.find((s) => s.category === 'started')!,
    done: statuses.find((s) => s.category === 'completed')!,
  };
}
function item(p: Id, type: ItemType, statusId?: Id) {
  return createItem(actor, p, { title: '待跟进', scope: { kind: 'backlog' }, type, statusId });
}
test('enforces_per_type_three_category_invariant_and_default_protection', async () => {
  const { p, open, doing } = await fixture('INV');
  const extra = await saveStatus(actor, p, { name: '任务池', category: 'unstarted', applicableTypes: ['task'] });
  expect(extra.applicableTypes).toEqual(['task']);
  await setTypeDefaultStatus(actor, p, 'task', extra.id);
  expect((await listStatuses(actor, p)).find((s) => s.isDefault)?.id).toBe(extra.id);
  expect((await getProjectWorkflowConfig(actor, p)).typeDefaults).toEqual({
    task: extra.id,
    requirement: open.id,
    defect: open.id,
  });
  expect((await item(p, 'task')).statusId).toBe(extra.id);
  expect((await item(p, 'defect')).statusId).toBe(open.id);
  await saveStatus(actor, p, { name: '另一个入口', category: 'unstarted' });
  await expect(saveStatus(actor, p, { ...open, applicableTypes: ['task', 'defect'] })).rejects.toMatchObject({
    code: 'conflict',
  });
  await saveStatus(actor, p, { name: '任务处理中', category: 'started', applicableTypes: ['task'] });
  await expect(saveStatus(actor, p, { ...doing, applicableTypes: ['task', 'defect'] })).rejects.toMatchObject({
    code: 'conflict',
  });
  await expect(setStatusEnabled(actor, p, doing.id, false)).rejects.toMatchObject({ code: 'conflict' });
  const review = await saveStatus(actor, p, { name: '评审', category: 'started' });
  await item(p, 'requirement', review.id);
  await expect(saveStatus(actor, p, { ...review, applicableTypes: ['task'] })).rejects.toMatchObject({
    code: 'conflict',
  });
  expect((await saveStatus(actor, p, { ...review, applicableTypes: ['requirement'] })).applicableTypes).toEqual([
    'requirement',
  ]);
});
test('enforces_transition_rules_on_edit_and_allows_cross_type_remap', async () => {
  const { p, open, doing, done } = await fixture('EDIT');
  const req = await saveStatus(actor, p, { name: '需求验证', category: 'started', applicableTypes: ['requirement'] });
  await saveWorkflowRules(actor, p, 'task', {
    enforceTransitions: true,
    transitions: [{ fromStatusId: open.id, toStatusId: doing.id }],
  });
  await saveWorkflowRules(actor, p, 'requirement', { enforceTransitions: true, transitions: [] });
  await expect(
    saveWorkflowRules(actor, p, 'task', {
      enforceTransitions: true,
      transitions: [{ fromStatusId: open.id, toStatusId: req.id }],
    }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(item(p, 'task', req.id)).rejects.toMatchObject({ code: 'invalid' });
  const task = await item(p, 'task');
  await expect(editItem(actor, p, task.id, task.version, { statusId: done.id })).rejects.toMatchObject({
    code: 'invalid',
    message: expect.stringContaining(doing.name),
  });
  const progressed = await editItem(actor, p, task.id, task.version, { statusId: doing.id });
  await expect(
    editItem(actor, p, task.id, progressed.version, { type: 'defect', statusId: req.id }),
  ).rejects.toMatchObject({ code: 'invalid' });
  const converted = await editItem(actor, p, task.id, progressed.version, { type: 'requirement', statusId: req.id });
  await expect(editItem(actor, p, task.id, converted.version, { type: 'task' })).rejects.toMatchObject({
    code: 'invalid',
  });
  const created = await item(p, 'task', done.id);
  const archived = await archiveItem(actor, p, created.id, created.version);
  await expect(restoreItem(actor, p, archived.id, archived.version, req.id)).rejects.toMatchObject({ code: 'invalid' });
  expect((await restoreItem(actor, p, archived.id, archived.version, open.id)).statusId).toBe(open.id);
});
test('rejects_mixed_type_bulk_status_update_atomically', async () => {
  const { p, doing } = await fixture('BULK');
  const taskOnly = await saveStatus(actor, p, { name: '任务处理', category: 'started', applicableTypes: ['task'] });
  const items = await Promise.all([item(p, 'task'), item(p, 'requirement')]);
  await saveWorkflowRules(actor, p, 'requirement', { enforceTransitions: true, transitions: [] });
  const events = () => Promise.all(items.map((i) => listItemEvents(actor, p, i.id)));
  const beforeEvents = await events();
  for (const statusId of [taskOnly.id, doing.id]) {
    await expect(
      bulkUpdateItems(actor, p, { ids: items.map((i) => i.id), operation: { kind: 'status', statusId } }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(await Promise.all(items.map((i) => getItem(actor, p, i.id)))).toEqual(items);
    expect(await events()).toEqual(beforeEvents);
  }
});

test('applies_per_type_builtin_template_to_active_p0_project_without_deadlock', async () => {
  const { p, open, doing } = await fixture('APPLY');
  const items = await Promise.all([item(p, 'task'), item(p, 'requirement', open.id), item(p, 'defect', doing.id)]);
  const before = await Promise.all(items.map((i) => listItemEvents(actor, p, i.id)));
  const t = (await listWorkflowTemplates(actor, p)).find((t) => t.name === '产研分类型流')!;
  const preview = await previewApplyWorkflowTemplate(actor, p, t.id);
  expect(preview.escapeEdgeCount).toBe(9);
  expect(await listProjectAuditEvents(actor, p)).toEqual([]);
  expect(await listStatuses(actor, p)).toHaveLength(3);
  expect(await applyWorkflowTemplate(actor, p, t.id)).toEqual(preview);
  const statuses = await listStatuses(actor, p);
  const config = await getProjectWorkflowConfig(actor, p);
  for (const [index, source, targets] of [
    [1, open, ['待评估', '待开发', '开发中', '提测中', '已发布']],
    [2, doing, ['待确认', '修复中', '待验证', '已解决']],
  ] as const) {
    const i = items[index];
    expect(statuses.find((s) => s.id === source.id)?.applicableTypes).toEqual(['task', i.type]);
    const edges = config.transitions.filter((e) => e.itemType === i.type && e.fromStatusId === source.id);
    expect(edges.map((e) => statuses.find((s) => s.id === e.toStatusId)?.name)).toEqual(targets);
    expect(await listItemEvents(actor, p, i.id)).toEqual(before[index]);
    await editItem(actor, p, i.id, i.version, { statusId: edges[0].toStatusId });
  }
  expect(await listItemEvents(actor, p, items[0].id)).toEqual(before[0]);
  expect(await listProjectAuditEvents(actor, p)).toMatchObject([
    { kind: 'workflow_template_applied', actorId: actor.userId, payload: { templateId: t.id } },
  ]);
});
test('rejects_template_apply_on_same_name_different_category_conflict', async () => {
  const { p, open } = await fixture('CLASH');
  await saveStatus(actor, p, { ...open, name: '开发中' });
  const t = (await listWorkflowTemplates(actor, p)).find((t) => t.name === '标准产研流')!;
  expect((await previewApplyWorkflowTemplate(actor, p, t.id)).conflicts).toEqual([
    { name: '开发中', existingCategory: 'unstarted', templateCategory: 'started' },
  ]);
  await expect(applyWorkflowTemplate(actor, p, t.id)).rejects.toMatchObject({ code: 'conflict' });
  expect(await listProjectAuditEvents(actor, p)).toEqual([]);
});
test('isolates_private_vs_shared_templates_and_creates_project_from_template', async () => {
  const { p } = await fixture('SRC');
  const { p: b } = await fixture('ALT');
  const a = await createAccount(actor, { login: 'manager', displayName: '项目管理员' });
  await changePassword((await login('manager', a.credential)).secret, 'Project manager 2026!');
  const manager = { kind: 'user', userId: a.userId } as const;
  await supplementProjectAdmin(actor, p, a.userId);
  const privacy = await saveWorkflowTemplate(manager, p, { name: '项目流程' });
  const shared = await saveWorkflowTemplate(actor, p, { name: '团队流程', shared: true });
  const builtin = (await listWorkflowTemplates(actor, b)).find((t) => t.name === '产研分类型流')!;
  expect(await listWorkflowTemplates(actor, b)).not.toContainEqual(privacy);
  await expect(applyWorkflowTemplate(actor, b, privacy.id)).rejects.toMatchObject({ code: 'not_found' });
  await expect(saveWorkflowTemplate(manager, p, { name: '越权流程', shared: true })).rejects.toMatchObject({
    code: 'forbidden',
  });
  for (const t of [shared, builtin]) {
    await expect(deleteWorkflowTemplate(manager, t.id, p)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(updateWorkflowTemplate(manager, t.id, { name: '改名' }, p)).rejects.toMatchObject({
      code: 'forbidden',
    });
  }
  await updateWorkflowTemplate(actor, shared.id, { name: '共享改名', description: '项目组共用' }, p);
  expect(await listWorkflowTemplates(actor, b)).toContainEqual({
    ...shared,
    name: '共享改名',
    description: '项目组共用',
  });
  const input = { name: '模板建项', code: 'NEW', adminUserId: manager.userId };
  await expect(createProject(actor, { ...input, templateId: privacy.id })).rejects.toMatchObject({ code: 'not_found' });
  const project = await createProject(actor, { ...input, templateId: builtin.id });
  const states = await listStatuses(manager, project.id);
  expect(states.map((s) => s.name)).toEqual(builtin.definition.statuses.map((s) => s.name));
  const config = await getProjectWorkflowConfig(manager, project.id);
  expect(config.rules).toEqual(builtin.definition.rules);
  expect(config.transitions.length).toEqual(builtin.definition.transitions.length);
  for (const type of ['task', 'requirement', 'defect'] as const)
    expect(states.find((s) => s.id === config.typeDefaults[type])?.name).toBe(builtin.definition.typeDefaults[type]);
  for (const projectId of [p, project.id])
    expect((await db.query('select 1 from project_type_defaults where project_id=$1', [projectId])).rowCount).toBe(3);
  await deleteWorkflowTemplate(manager, privacy.id, p);
  await deleteWorkflowTemplate(actor, shared.id, p);
  expect(await listWorkflowTemplates(manager, p)).not.toContainEqual(privacy);
});

test('recomputes_duplicate_legacy_status_occupancy_and_escape_edges_after_preview', async () => {
  const { p, doing } = await fixture('DUP');
  const duplicate = await saveStatus(actor, p, { name: doing.name, category: doing.category });
  const unused = await saveStatus(actor, p, { name: '待回访', category: 'started' });
  const archived = await item(p, 'defect', unused.id);
  await archiveItem(actor, p, archived.id, archived.version);
  await expect(saveWorkflowTemplate(actor, p, { name: '重名快照' })).rejects.toMatchObject({
    code: 'conflict',
    message: expect.stringContaining('重名'),
  });
  const t = (await listWorkflowTemplates(actor, p)).find((t) => t.name === '产研分类型流')!;
  const preview = await previewApplyWorkflowTemplate(actor, p, t.id);
  expect(preview.toDisable).toEqual([
    { id: duplicate.id, name: duplicate.name },
    { id: unused.id, name: unused.name },
  ]);
  await item(p, 'requirement', duplicate.id);
  const applied = await applyWorkflowTemplate(actor, p, t.id);
  expect(applied.retainedActive).toEqual([{ id: duplicate.id, name: duplicate.name, retainedTypes: ['requirement'] }]);
  expect(applied.toDisable).toEqual([{ id: unused.id, name: unused.name }]);
  const statuses = await listStatuses(actor, p);
  expect(statuses.slice(-2)).toMatchObject([
    { id: duplicate.id, enabled: true, applicableTypes: ['requirement'] },
    { id: unused.id, enabled: false },
  ]);
  expect(new Set(statuses.map((s) => s.position)).size).toBe(statuses.length);
  const config = await getProjectWorkflowConfig(actor, p);
  expect(config.transitions.filter((e) => e.fromStatusId === duplicate.id)).toHaveLength(5);
  expect(config.transitions.filter((e) => e.toStatusId === duplicate.id)).toEqual([]);
  expect((await getItem(actor, p, archived.id)).statusId).toBe(unused.id);
});

test('rejects_nul_in_template_metadata', async () => {
  const { p } = await fixture('NUL');
  await expect(saveWorkflowTemplate(actor, p, { name: '模板\0名' })).rejects.toMatchObject({ code: 'invalid' });
  await expect(saveWorkflowTemplate(actor, p, { name: '正常模板', description: '说明\0字符' })).rejects.toMatchObject({
    code: 'invalid',
  });
  const saved = await saveWorkflowTemplate(actor, p, { name: '正常模板', description: '说明' });
  await expect(updateWorkflowTemplate(actor, saved.id, { name: '改名\0' }, p)).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(
    updateWorkflowTemplate(actor, saved.id, { name: '正常改名', description: '改\0说明' }, p),
  ).rejects.toMatchObject({ code: 'invalid' });
});

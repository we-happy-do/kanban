import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor, Id, ItemType } from '../../src/server/contracts';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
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

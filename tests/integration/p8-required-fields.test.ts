import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mockCookieGet = vi.fn();
const mockHeaderGet = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: mockCookieGet })),
  headers: vi.fn(async () => ({ get: mockHeaderGet })),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn((): never => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

import { saveMyTaskDetailAction } from '@/actions/my-tasks';
import { createItemInline, saveItemInlineAction } from '@/actions/project';
import { tableMutation } from '@/actions/table';
import { saveWorkloadItemAction } from '@/actions/workload';
import type { Actor, Scope } from '@/shared/contracts';
import { CUSTOM_FIELD_EMPTY_FILTER, type Filters } from '@/shared/view-config';
import type { BuiltinRequiredFieldKey, WorkItemEditPatch } from '@/shared/work-item-types';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, configuredAppUrl, login, SESSION_COOKIE } from '../../src/server/accounts/auth';
import { db, withQueryCounter } from '../../src/server/db';
import { createProject, getProject } from '../../src/server/projects/access';
import { withProjectWriteTx } from '../../src/server/projects/access';
import { setProjectArchived } from '../../src/server/projects/lifecycle';
import { saveProjectItemTemplate } from '../../src/server/projects/item-templates';
import { bulkUpdateItems, createItem, editItem, getItem } from '../../src/server/work-items/commands';
import { applyBulkCustomFieldInTx } from '../../src/server/work-items/custom-field-mutations';
import {
  listCustomFields,
  loadItemFieldValues,
  saveCustomField,
  saveRequiredBuiltinFields,
} from '../../src/server/work-items/custom-fields';
import { listStatuses, saveIteration } from '../../src/server/work-items/settings';
import { withTestDatabase } from '../support/setup-db';

const backlog: Scope = { kind: 'backlog' };
let adminSessionSecret = '';

let cleanup: () => Promise<void>;
let actor: Actor;
let memberActor: Actor;
let adminUserId: string;
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const root = await bootstrapAdmin({
    login: 'p8-req-root',
    displayName: '管理员',
    password: 'P8 required fields 2026!',
  });
  adminUserId = root.userId;
  actor = { kind: 'user', userId: root.userId };
  adminSessionSecret = (await login('p8-req-root', 'P8 required fields 2026!')).secret;
  mockCookieGet.mockImplementation((name: string) =>
    name === SESSION_COOKIE ? { value: adminSessionSecret } : undefined,
  );
  mockHeaderGet.mockImplementation((name: string) => (name === 'origin' ? configuredAppUrl().origin : null));
  const member = await createAccount(actor, { login: 'p8-req-member', displayName: '普通成员' });
  await changePassword((await login('p8-req-member', member.credential)).secret, 'P8 required fields 2026!');
  memberActor = { kind: 'user', userId: member.userId };
});

afterAll(async () => {
  await cleanup?.();
});

async function createTestProject() {
  const project = await createProject(actor, {
    name: `必填字段测试项目-${++sequence}`,
    code: `P8R${sequence}`,
    adminUserId,
  });
  if (memberActor.kind === 'user') {
    await setProjectMembership(actor, project.id, memberActor.userId, 'member');
  }
  return project;
}

test('saveRequiredBuiltinFields enforces admin & active project, deduplicates and persists canonical order', async () => {
  const project = await createTestProject();

  await expect(saveRequiredBuiltinFields(memberActor, project.id, ['assignee'])).rejects.toMatchObject({
    code: 'forbidden',
  });

  await expect(
    saveRequiredBuiltinFields(actor, project.id, ['unknown' as BuiltinRequiredFieldKey]),
  ).rejects.toMatchObject({
    code: 'invalid',
  });

  const saved = await saveRequiredBuiltinFields(actor, project.id, [
    'description',
    'dueDate',
    'assignee',
    'description',
    'startDate',
  ]);
  expect(saved).toEqual(['assignee', 'startDate', 'dueDate', 'description']);

  const loaded = await getProject(memberActor, project.id);
  expect(loaded.requiredBuiltinFields).toEqual(['assignee', 'startDate', 'dueDate', 'description']);

  const cleared = await saveRequiredBuiltinFields(actor, project.id, []);
  expect(cleared).toEqual([]);
  expect((await getProject(actor, project.id)).requiredBuiltinFields).toEqual([]);

  await saveRequiredBuiltinFields(actor, project.id, ['estimateDays']);
  await setProjectArchived(actor, project.id, true);
  await expect(saveRequiredBuiltinFields(actor, project.id, ['assignee'])).rejects.toMatchObject({
    code: 'conflict',
  });
});

test('saveCustomField enforces anti-deadlock option rules and clears required when disabled', async () => {
  const project = await createTestProject();

  await expect(
    saveCustomField(actor, project.id, {
      name: '空单选必填',
      fieldType: 'single_select',
      options: [],
      required: true,
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: expect.stringContaining('至少需要保留 1 个启用选项'),
  });

  await expect(
    saveCustomField(actor, project.id, {
      name: '全停用多选必填',
      fieldType: 'multi_select',
      options: [{ label: '已停用', enabled: false }],
      required: true,
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: expect.stringContaining('至少需要保留 1 个启用选项'),
  });

  const requiredNumber = await saveCustomField(actor, project.id, {
    name: '故事点',
    fieldType: 'number',
    required: true,
  });
  expect(requiredNumber.required).toBe(true);
  expect(requiredNumber.options).toEqual([]);

  const requiredSelect = await saveCustomField(actor, project.id, {
    name: '来源渠道',
    fieldType: 'single_select',
    options: [{ label: '飞书' }, { label: '邮件' }],
    required: true,
  });
  expect(requiredSelect.required).toBe(true);
  const [opt1, opt2] = requiredSelect.options;

  // Disabling one option while another remains enabled is allowed, and required stays true when omitted
  const oneDisabled = await saveCustomField(actor, project.id, {
    id: requiredSelect.id,
    name: '来源渠道',
    options: [
      { id: opt1.id, label: opt1.label, enabled: true },
      { id: opt2.id, label: opt2.label, enabled: false },
    ],
  });
  expect(oneDisabled.required).toBe(true);

  // Disabling the last remaining enabled option on a required select field is rejected
  await expect(
    saveCustomField(actor, project.id, {
      id: requiredSelect.id,
      name: '来源渠道',
      options: [
        { id: opt1.id, label: opt1.label, enabled: false },
        { id: opt2.id, label: opt2.label, enabled: false },
      ],
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: expect.stringContaining('至少需要保留 1 个启用选项'),
  });

  // Disabling the field automatically resets required to false (even if required: true is passed)
  const disabledField = await saveCustomField(actor, project.id, {
    id: requiredSelect.id,
    name: '来源渠道',
    enabled: false,
    required: true,
  });
  expect(disabledField.enabled).toBe(false);
  expect(disabledField.required).toBe(false);
});

test('createProject clone parity copies required_builtin_fields and custom_fields.required', async () => {
  const src = await createTestProject();
  await saveRequiredBuiltinFields(actor, src.id, ['description', 'assignee']);

  await saveCustomField(actor, src.id, {
    name: '必填单选',
    fieldType: 'single_select',
    options: [{ label: '选项A' }],
    required: true,
  });
  await saveCustomField(actor, src.id, {
    name: '可选数值',
    fieldType: 'number',
    required: false,
  });
  await saveCustomField(actor, src.id, {
    name: '停用字段',
    fieldType: 'number',
    enabled: false,
    required: true,
  });

  // Defensive check: corrupted select field with required=true and 0 enabled options falls back to required=false on clone
  const corruptSelect = await saveCustomField(actor, src.id, {
    name: '异常必填单选',
    fieldType: 'single_select',
    options: [{ label: '唯一选项', enabled: false }],
    required: false,
  });
  await db.query('update custom_fields set required=true where id=$1', [corruptSelect.id]);

  const fullClone = await createProject(actor, {
    code: `P8CF${++sequence}`,
    name: '克隆必填项目',
    adminUserId,
    cloneFromProjectId: src.id,
    cloneOptions: { customFields: true },
  });
  expect((await getProject(actor, fullClone.id)).requiredBuiltinFields).toEqual(['assignee', 'description']);

  const clonedFields = await listCustomFields(actor, fullClone.id);
  expect(clonedFields.map((f) => ({ name: f.name, required: f.required }))).toEqual([
    { name: '必填单选', required: true },
    { name: '可选数值', required: false },
    { name: '异常必填单选', required: false },
  ]);

  const noCustomFieldsClone = await createProject(actor, {
    code: `P8CN${++sequence}`,
    name: '不克隆字段项目',
    adminUserId,
    cloneFromProjectId: src.id,
    cloneOptions: { customFields: false },
  });
  expect((await getProject(actor, noCustomFieldsClone.id)).requiredBuiltinFields).toEqual([]);
  expect(await listCustomFields(actor, noCustomFieldsClone.id)).toHaveLength(0);
});

test('createItem enforces required built-in & custom fields, accepts 0, and rolls back counter on failure', async () => {
  const project = await createTestProject();
  await saveRequiredBuiltinFields(actor, project.id, ['assignee', 'dueDate', 'estimateDays', 'description']);

  const singleField = await saveCustomField(actor, project.id, {
    name: '所属模块',
    fieldType: 'single_select',
    options: [{ label: '认证' }, { label: '报表' }],
    required: true,
  });
  const multiField = await saveCustomField(actor, project.id, {
    name: '影响端',
    fieldType: 'multi_select',
    options: [{ label: 'Web' }, { label: '移动端' }],
    required: true,
  });
  const numField = await saveCustomField(actor, project.id, {
    name: '故事点',
    fieldType: 'number',
    required: true,
  });

  // Missing required built-in + custom fields throws invalid listing missing field names and rolls back counter
  let rejected: unknown;
  try {
    await createItem(actor, project.id, { title: '缺必填创建', scope: backlog });
  } catch (err) {
    rejected = err;
  }
  expect(rejected).toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：负责人、截止日期、预估人天、描述、所属模块、影响端、故事点',
  });

  const counterAfterFail = (
    await db.query<{ last_number: number }>('select last_number from project_counters where project_id=$1', [
      project.id,
    ])
  ).rows[0].last_number;
  expect(counterAfterFail).toBe(0);
  const itemsAfterFail = (
    await db.query<{ count: number }>('select count(*)::int as count from work_items where project_id=$1', [project.id])
  ).rows[0].count;
  expect(itemsAfterFail).toBe(0);

  // Description template satisfies required description when raw.description is undefined,
  // while whitespace-only explicit description is rejected
  await saveProjectItemTemplate(actor, project.id, 'task', '默认模板内容');
  await expect(
    createItem(actor, project.id, {
      title: '空白描述应拒绝',
      scope: backlog,
      assigneeId: adminUserId,
      dueDate: '2026-12-20',
      estimateDays: 0,
      description: '   ',
      customFields: {
        [singleField.id]: singleField.options[0].id,
        [multiField.id]: [multiField.options[0].id],
        [numField.id]: 0,
      },
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：描述',
  });

  // Valid create with estimateDays = 0, custom number = 0, and template-backed description succeeds
  const created = await createItem(actor, project.id, {
    title: '零值必填通过',
    scope: backlog,
    assigneeId: adminUserId,
    dueDate: '2026-12-20',
    estimateDays: 0,
    customFields: {
      [singleField.id]: singleField.options[0].id,
      [multiField.id]: [multiField.options[0].id],
      [numField.id]: 0,
    },
  });
  expect(created.number).toBe(1);
  expect(created.estimateDays).toBe(0);
  expect(created.description).toBe('默认模板内容');
  const values = await loadItemFieldValues(actor, project.id, [created.id]);
  expect(values.get(created.id)).toEqual({
    [singleField.id]: singleField.options[0].id,
    [multiField.id]: [multiField.options[0].id],
    [numField.id]: 0,
  });
});

test('createItem with parentId inherits only valid enabled required custom fields and never copies built-in fields', async () => {
  const project = await createTestProject();
  await saveRequiredBuiltinFields(actor, project.id, ['assignee', 'dueDate', 'estimateDays', 'description']);

  const singleField = await saveCustomField(actor, project.id, {
    name: '来源',
    fieldType: 'single_select',
    options: [{ label: '内部' }, { label: '客户' }],
    required: true,
  });
  const [sOptA, sOptB] = singleField.options;

  const multiField = await saveCustomField(actor, project.id, {
    name: '端类型',
    fieldType: 'multi_select',
    options: [{ label: '桌面' }, { label: 'H5' }],
    required: true,
  });
  const [mOptA, mOptB] = multiField.options;

  const reqNumField = await saveCustomField(actor, project.id, {
    name: '权重',
    fieldType: 'number',
    required: true,
  });
  const optNumField = await saveCustomField(actor, project.id, {
    name: '可选分值',
    fieldType: 'number',
    required: false,
  });

  const parent = await createItem(actor, project.id, {
    title: '父需求',
    scope: backlog,
    type: 'requirement',
    assigneeId: adminUserId,
    dueDate: '2026-12-25',
    estimateDays: 8,
    description: '父工作项描述',
    customFields: {
      [singleField.id]: sOptA.id,
      [multiField.id]: [mOptA.id, mOptB.id],
      [reqNumField.id]: 0,
      [optNumField.id]: 77,
    },
  });

  // Omitting built-in fields on child fails (parent built-in fields are NOT copied),
  // while required custom fields ARE inherited so they are NOT reported missing
  await expect(
    createItem(actor, project.id, {
      title: '缺少内置字段的子任务',
      scope: backlog,
      parentId: parent.id,
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：负责人、截止日期、预估人天、描述',
  });

  // Providing built-in fields on child inherits parent's required custom fields (and not optional custom field)
  const childInherited = await createItem(actor, project.id, {
    title: '继承自定义必填子任务',
    scope: backlog,
    parentId: parent.id,
    assigneeId: memberActor.kind === 'user' ? memberActor.userId : null,
    dueDate: '2026-12-22',
    estimateDays: 2,
    description: '子任务描述',
  });
  expect(childInherited.assigneeId).toBe(memberActor.kind === 'user' ? memberActor.userId : null);
  expect(childInherited.estimateDays).toBe(2);
  const childValues = (await loadItemFieldValues(actor, project.id, [childInherited.id])).get(childInherited.id);
  expect(childValues).toEqual({
    [singleField.id]: sOptA.id,
    [multiField.id]: [mOptA.id, mOptB.id],
    [reqNumField.id]: 0,
  });
  expect(childValues?.[optNumField.id]).toBeUndefined();

  // Explicit caller customFields override inherited values
  const childOverridden = await createItem(actor, project.id, {
    title: '覆盖自定义子任务',
    scope: backlog,
    parentId: parent.id,
    assigneeId: adminUserId,
    dueDate: '2026-12-22',
    estimateDays: 1,
    description: '子任务覆盖描述',
    customFields: {
      [singleField.id]: sOptB.id,
    },
  });
  expect((await loadItemFieldValues(actor, project.id, [childOverridden.id])).get(childOverridden.id)).toEqual({
    [singleField.id]: sOptB.id,
    [multiField.id]: [mOptA.id, mOptB.id],
    [reqNumField.id]: 0,
  });

  // Soft-disable sOptA (singleField) and mOptA (multiField)
  await saveCustomField(actor, project.id, {
    id: singleField.id,
    name: singleField.name,
    options: [
      { id: sOptA.id, label: sOptA.label, enabled: false },
      { id: sOptB.id, label: sOptB.label, enabled: true },
    ],
  });
  await saveCustomField(actor, project.id, {
    id: multiField.id,
    name: multiField.name,
    options: [
      { id: mOptA.id, label: mOptA.label, enabled: false },
      { id: mOptB.id, label: mOptB.label, enabled: true },
    ],
  });

  // Creating subtask without explicit override for singleField fails because parent's sOptA is soft-disabled
  await expect(
    createItem(actor, project.id, {
      title: '父选项停用应拦截',
      scope: backlog,
      parentId: parent.id,
      assigneeId: adminUserId,
      dueDate: '2026-12-23',
      estimateDays: 1,
      description: '描述',
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：来源',
  });

  // Providing explicit enabled sOptB succeeds, and multiField inherits ONLY enabled [mOptB.id]
  const childFilteredMulti = await createItem(actor, project.id, {
    title: '过滤停用多选子任务',
    scope: backlog,
    parentId: parent.id,
    assigneeId: adminUserId,
    dueDate: '2026-12-23',
    estimateDays: 1,
    description: '描述',
    customFields: {
      [singleField.id]: sOptB.id,
    },
  });
  expect((await loadItemFieldValues(actor, project.id, [childFilteredMulti.id])).get(childFilteredMulti.id)).toEqual({
    [singleField.id]: sOptB.id,
    [multiField.id]: [mOptB.id],
    [reqNumField.id]: 0,
  });

  // Historical parent lacking a newly added required custom field fails subtask creation unless caller fills it
  const lateReq = await saveCustomField(actor, project.id, {
    name: '新增必填数',
    fieldType: 'number',
    required: true,
  });
  await expect(
    createItem(actor, project.id, {
      title: '父项缺必填字段',
      scope: backlog,
      parentId: parent.id,
      assigneeId: adminUserId,
      dueDate: '2026-12-23',
      estimateDays: 1,
      description: '描述',
      customFields: {
        [singleField.id]: sOptB.id,
      },
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：新增必填数',
  });

  // createItemInline passes parentId and customFields through cleanly
  const inlineRes = await createItemInline(project.id, backlog, {
    title: '动作创建子任务',
    parentId: parent.id,
    assigneeId: adminUserId,
    dueDate: '2026-12-24',
    estimateDays: 0,
    description: '动作子任务描述',
    customFields: {
      [singleField.id]: sOptB.id,
      [lateReq.id]: 5,
    },
  });
  expect(inlineRes).toMatchObject({ ok: true, item: { title: '动作创建子任务' } });
});

test('editItem allows unrelated edits on historical items while blocking explicit clears (anti-clear)', async () => {
  const project = await createTestProject();
  const statuses = await listStatuses(actor, project.id);
  const startedStatus = statuses.find((s) => s.category === 'started')!;

  const singleReq = await saveCustomField(actor, project.id, {
    name: '模块',
    fieldType: 'single_select',
    options: [{ label: '核心' }],
    required: false,
  });
  const multiReq = await saveCustomField(actor, project.id, {
    name: '标签',
    fieldType: 'multi_select',
    options: [{ label: '加急' }],
    required: false,
  });
  const numReq = await saveCustomField(actor, project.id, {
    name: '复杂度',
    fieldType: 'number',
    required: false,
  });

  let historical = await createItem(actor, project.id, { title: '存量未填项', scope: backlog });
  let filled = await createItem(actor, project.id, {
    title: '已填项',
    scope: backlog,
    assigneeId: adminUserId,
    startDate: '2026-12-01',
    dueDate: '2026-12-10',
    estimateDays: 3,
    description: '初始描述',
  });
  filled = await editItem(actor, project.id, filled.id, filled.version, {
    customFields: {
      [singleReq.id]: singleReq.options[0].id,
      [multiReq.id]: [multiReq.options[0].id],
      [numReq.id]: 2,
    },
  });

  // Enable required constraints AFTER items exist
  await saveRequiredBuiltinFields(actor, project.id, [
    'assignee',
    'startDate',
    'dueDate',
    'estimateDays',
    'description',
  ]);
  await saveCustomField(actor, project.id, { id: singleReq.id, name: singleReq.name, required: true });
  await saveCustomField(actor, project.id, { id: multiReq.id, name: multiReq.name, required: true });
  await saveCustomField(actor, project.id, { id: numReq.id, name: numReq.name, required: true });

  // Unrelated edits (title/priority/statusId) succeed on unfilled historical item
  historical = await editItem(actor, project.id, historical.id, historical.version, {
    title: '存量项流转改标题',
    priority: 'urgent',
    statusId: startedStatus.id,
  });
  expect(historical).toMatchObject({
    title: '存量项流转改标题',
    priority: 'urgent',
    statusId: startedStatus.id,
    assigneeId: null,
  });

  // Explicit clears of any required built-in field are rejected
  await expect(editItem(actor, project.id, filled.id, filled.version, { assigneeId: null })).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「负责人」不能为空',
  });
  await expect(editItem(actor, project.id, filled.id, filled.version, { startDate: null })).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「计划开始」不能为空',
  });
  await expect(editItem(actor, project.id, filled.id, filled.version, { dueDate: null })).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「截止日期」不能为空',
  });
  await expect(editItem(actor, project.id, filled.id, filled.version, { estimateDays: null })).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「预估人天」不能为空',
  });
  await expect(editItem(actor, project.id, filled.id, filled.version, { description: '  ' })).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「描述」不能为空',
  });

  // Explicit clears of any required custom field (null / []) are rejected atomically even with valid title change
  await expect(
    editItem(actor, project.id, filled.id, filled.version, {
      title: '不应生效的标题',
      customFields: { [singleReq.id]: null },
    }),
  ).rejects.toMatchObject({ code: 'invalid', message: '必填字段「模块」不能为空' });
  await expect(
    editItem(actor, project.id, filled.id, filled.version, { customFields: { [multiReq.id]: [] } }),
  ).rejects.toMatchObject({ code: 'invalid', message: '必填字段「标签」不能为空' });
  await expect(
    editItem(actor, project.id, filled.id, filled.version, { customFields: { [multiReq.id]: null } }),
  ).rejects.toMatchObject({ code: 'invalid', message: '必填字段「标签」不能为空' });
  await expect(
    editItem(actor, project.id, filled.id, filled.version, { customFields: { [numReq.id]: null } }),
  ).rejects.toMatchObject({ code: 'invalid', message: '必填字段「复杂度」不能为空' });
  expect((await getItem(actor, project.id, filled.id)).title).toBe('已填项');

  // Setting 0 on required estimateDays and required custom number field succeeds
  filled = await editItem(actor, project.id, filled.id, filled.version, {
    estimateDays: 0,
    customFields: { [numReq.id]: 0 },
  });
  expect(filled.estimateDays).toBe(0);
  expect((await loadItemFieldValues(actor, project.id, [filled.id])).get(filled.id)?.[numReq.id]).toBe(0);
});

test('editItem with enforceRequired rejects missing fields, preserves soft-disabled historical options, and saveItemInlineAction bypasses only parent-only patches', async () => {
  const project = await createTestProject();

  const singleReq = await saveCustomField(actor, project.id, {
    name: '旧来源',
    fieldType: 'single_select',
    options: [{ label: '历史选项' }, { label: '当前选项' }],
    required: true,
  });
  const [histOpt, activeOpt] = singleReq.options;

  const multiReq = await saveCustomField(actor, project.id, {
    name: '旧标签',
    fieldType: 'multi_select',
    options: [{ label: '停用标签' }, { label: '启用标签' }],
    required: true,
  });
  const [disabledMultiOpt, activeMultiOpt] = multiReq.options;

  const parent = await createItem(actor, project.id, {
    title: '父工作项',
    scope: backlog,
    customFields: { [singleReq.id]: activeOpt.id, [multiReq.id]: [activeMultiOpt.id] },
  });

  // Create historical item with soft-disabled option before disabling it, while built-in fields are still optional
  let legacyWithDisabled = await createItem(actor, project.id, {
    title: '含停用选项历史项',
    scope: backlog,
    customFields: {
      [singleReq.id]: histOpt.id,
      [multiReq.id]: [disabledMultiOpt.id],
    },
  });

  // Soft-disable histOpt and disabledMultiOpt
  await saveCustomField(actor, project.id, {
    id: singleReq.id,
    name: singleReq.name,
    options: [
      { id: histOpt.id, label: histOpt.label, enabled: false },
      { id: activeOpt.id, label: activeOpt.label, enabled: true },
    ],
  });
  await saveCustomField(actor, project.id, {
    id: multiReq.id,
    name: multiReq.name,
    options: [
      { id: disabledMultiOpt.id, label: disabledMultiOpt.label, enabled: false },
      { id: activeMultiOpt.id, label: activeMultiOpt.label, enabled: true },
    ],
  });

  await saveRequiredBuiltinFields(actor, project.id, ['assignee', 'description']);

  // enforceRequired: true rejects saving item that still lacks required built-in fields
  await expect(
    editItem(
      actor,
      project.id,
      legacyWithDisabled.id,
      legacyWithDisabled.version,
      { title: '尝试保存' },
      { enforceRequired: true },
    ),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '请填写必填字段：负责人、描述',
  });

  // saveItemInlineAction on parent-only patch bypasses enforceRequired; full save enforces it
  const linkedRes = await saveItemInlineAction(project.id, legacyWithDisabled.id, legacyWithDisabled.version, {
    parentId: parent.id,
  });
  expect(linkedRes.ok).toBe(true);
  if (!linkedRes.ok) throw new Error('expected ok');
  legacyWithDisabled = linkedRes.item;

  const unlinkedRes = await saveItemInlineAction(project.id, legacyWithDisabled.id, legacyWithDisabled.version, {
    parentId: null,
  });
  expect(unlinkedRes.ok).toBe(true);
  if (!unlinkedRes.ok) throw new Error('expected ok');
  legacyWithDisabled = unlinkedRes.item;

  const fullFailRes = await saveItemInlineAction(project.id, legacyWithDisabled.id, legacyWithDisabled.version, {
    title: '未填完整保存',
  });
  expect(fullFailRes).toEqual({
    ok: false,
    error: '请填写必填字段：负责人、描述',
  });

  // Filling built-in required fields while retaining soft-disabled select options PASSES enforceRequired: true
  const saved = await editItem(
    actor,
    project.id,
    legacyWithDisabled.id,
    legacyWithDisabled.version,
    {
      assigneeId: adminUserId,
      description: '补齐描述',
    },
    { enforceRequired: true },
  );
  expect(saved.assigneeId).toBe(adminUserId);
  expect(saved.description).toBe('补齐描述');

  // Even an unchanged full save on a completely filled item with soft-disabled option passes
  const noopRes = await saveItemInlineAction(project.id, saved.id, saved.version, {
    title: saved.title,
    assigneeId: saved.assigneeId,
    description: saved.description,
  });
  expect(noopRes.ok).toBe(true);
});

test('cross-page detail drawer actions (my-tasks and workload) enforce required fields except parent-only patches and reject arrays', async () => {
  const project = await createTestProject();
  const parent = await createItem(actor, project.id, { title: '跨页父工作项', scope: backlog });
  let item = await createItem(actor, project.id, { title: '跨页存量未填项', scope: backlog });

  await saveRequiredBuiltinFields(actor, project.id, ['assignee', 'description']);
  const reqField = await saveCustomField(actor, project.id, {
    name: '跨页必填数',
    fieldType: 'number',
    required: true,
  });

  // Malformed array payload is rejected cleanly across all three actions
  const arrayPayload = [] as unknown as WorkItemEditPatch;
  expect(await saveItemInlineAction(project.id, item.id, item.version, arrayPayload)).toEqual({
    ok: false,
    error: '无法保存，请检查字段或选择有效状态与负责人。',
  });
  expect(await saveMyTaskDetailAction(project.id, item.id, item.version, arrayPayload)).toEqual({
    ok: false,
    error: '无法保存，请检查字段或选择有效状态与负责人。',
  });
  expect(await saveWorkloadItemAction(project.id, item.id, item.version, arrayPayload)).toEqual({
    ok: false,
    error: '无法保存，请检查字段或选择有效状态与负责人。',
  });

  // My-tasks detail save: parent-only patch succeeds, non-parent-only save enforces required fields with unwrapped message
  const myLinkRes = await saveMyTaskDetailAction(project.id, item.id, item.version, { parentId: parent.id });
  expect(myLinkRes.ok).toBe(true);
  if (!myLinkRes.ok) throw new Error('expected ok');
  item = myLinkRes.item;

  expect(await saveMyTaskDetailAction(project.id, item.id, item.version, { title: '跨页改标题' })).toEqual({
    ok: false,
    error: '请填写必填字段：负责人、描述、跨页必填数',
  });
  expect(
    await saveMyTaskDetailAction(project.id, item.id, item.version, { parentId: null, title: '混改父项与标题' }),
  ).toEqual({
    ok: false,
    error: '请填写必填字段：负责人、描述、跨页必填数',
  });

  // Workload detail save: parent-only unlink succeeds, non-parent-only save enforces required fields with unwrapped message
  const wlUnlinkRes = await saveWorkloadItemAction(project.id, item.id, item.version, { parentId: null });
  expect(wlUnlinkRes.ok).toBe(true);
  if (!wlUnlinkRes.ok) throw new Error('expected ok');
  item = wlUnlinkRes.item;

  expect(await saveWorkloadItemAction(project.id, item.id, item.version, { title: '负载改标题' })).toEqual({
    ok: false,
    error: '请填写必填字段：负责人、描述、跨页必填数',
  });

  // Filling required fields passes via both actions
  const myFilledRes = await saveMyTaskDetailAction(project.id, item.id, item.version, {
    assigneeId: adminUserId,
    description: '补齐跨页描述',
    customFields: { [reqField.id]: 3 },
  });
  expect(myFilledRes.ok).toBe(true);
  if (!myFilledRes.ok) throw new Error('expected ok');

  const wlFilledRes = await saveWorkloadItemAction(project.id, myFilledRes.item.id, myFilledRes.item.version, {
    title: '负载补齐后保存',
  });
  expect(wlFilledRes).toMatchObject({ ok: true, item: { title: '负载补齐后保存' } });
});

test('applyBulkCustomFieldInTx deduplicates duplicate itemIds to avoid SQLSTATE 21000', async () => {
  const project = await createTestProject();
  const field = await saveCustomField(actor, project.id, {
    name: '去重标签',
    fieldType: 'single_select',
    options: [{ label: 'Alpha' }],
  });
  const optA = field.options[0];
  const item1 = await createItem(actor, project.id, { title: '去重项 1', scope: backlog });
  const item2 = await createItem(actor, project.id, { title: '去重项 2', scope: backlog });

  const changedIds = await withProjectWriteTx(actor, project.id, 'write', (client) =>
    applyBulkCustomFieldInTx(client, project.id, [item1.id, item1.id, item2.id, item2.id, item1.id], {
      kind: 'custom_field',
      fieldId: field.id,
      mode: 'set',
      value: optA.id,
    }),
  );
  expect(changedIds).toEqual([item1.id, item2.id]);
  const loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id]);
  expect(loaded.get(item1.id)?.[field.id]).toBe(optA.id);
  expect(loaded.get(item2.id)?.[field.id]).toBe(optA.id);
});

test('bulkUpdateItems rejects clearing assigneeId when assignee is required and rolls back atomically', async () => {
  const project = await createTestProject();
  const item1 = await createItem(actor, project.id, { title: '批量项 1', scope: backlog, assigneeId: adminUserId });
  const item2 = await createItem(actor, project.id, { title: '批量项 2', scope: backlog, assigneeId: adminUserId });

  await saveRequiredBuiltinFields(actor, project.id, ['assignee']);

  const eventsBefore = (
    await db.query<{ count: number }>('select count(*)::int as count from work_item_events where project_id=$1', [
      project.id,
    ])
  ).rows[0].count;

  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id],
      versions: { [item1.id]: item1.version, [item2.id]: item2.version },
      operation: { kind: 'assignee', assigneeId: null },
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「负责人」不能为空',
  });

  expect(await getItem(actor, project.id, item1.id)).toMatchObject({
    assigneeId: adminUserId,
    version: item1.version,
  });
  expect(await getItem(actor, project.id, item2.id)).toMatchObject({
    assigneeId: adminUserId,
    version: item2.version,
  });

  const eventsAfter = (
    await db.query<{ count: number }>('select count(*)::int as count from work_item_events where project_id=$1', [
      project.id,
    ])
  ).rows[0].count;
  expect(eventsAfter).toBe(eventsBefore);
});

test('customFields __empty__ filter works identically across queryTable, queryBoard, and exportTableCsv', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const { queryBoard } = await import('../../src/server/views/board');
  const { exportTableCsv } = await import('../../src/server/views/csv');

  const project = await createTestProject();

  const singleField = await saveCustomField(actor, project.id, {
    name: '单选模块',
    fieldType: 'single_select',
    options: [{ label: '选项1' }, { label: '选项2' }],
  });
  const [sOpt1, sOpt2] = singleField.options;

  const multiField = await saveCustomField(actor, project.id, {
    name: '多选标签',
    fieldType: 'multi_select',
    options: [{ label: '标签1' }, { label: '标签2' }],
  });
  const [mOpt1, mOpt2] = multiField.options;

  const crossField = await saveCustomField(actor, project.id, {
    name: '交叉维度',
    fieldType: 'single_select',
    options: [{ label: '维度X' }, { label: '维度Y' }],
  });
  const [optX, optY] = crossField.options;

  const itemA = await createItem(actor, project.id, {
    title: '项A',
    scope: backlog,
    customFields: {
      [singleField.id]: sOpt1.id,
      [multiField.id]: [mOpt1.id],
      [crossField.id]: optY.id,
    },
  });
  const itemB = await createItem(actor, project.id, {
    title: '项B',
    scope: backlog,
    customFields: {
      [singleField.id]: sOpt2.id,
      [multiField.id]: [mOpt2.id],
      [crossField.id]: optX.id,
    },
  });
  const itemC = await createItem(actor, project.id, {
    title: '项C',
    scope: backlog,
    customFields: {
      [crossField.id]: optX.id,
    },
  });

  const runAllThree = async (filters: Filters) => {
    const config = { ...defaultView, columns: ['title'] as typeof defaultView.columns, filters };
    const tableRes = await queryTable(actor, project.id, backlog, { config });
    if (tableRes.kind !== 'flat') throw new Error('expected flat table result');
    const tableIds = tableRes.items.map((row) => row.id);

    const boardRes = await queryBoard(actor, project.id, backlog, { filters, swimlanes: false });
    const boardIds = boardRes.lanes
      .flatMap((lane) => lane.columns.flatMap((column) => column.items))
      .sort((a, b) => a.number - b.number)
      .map((card) => card.id);

    const csvRes = await exportTableCsv(actor, project.id, backlog, { config, isDefaultView: false });
    const csvTitles = (await csvRes.text())
      .trimEnd()
      .split('\r\n')
      .slice(1)
      .map((line) => line.replace(/^"|"$/g, ''));

    return { tableIds, boardIds, csvTitles };
  };

  // __empty__ alone on single_select -> [C]
  expect(await runAllThree({ customFields: { [singleField.id]: [CUSTOM_FIELD_EMPTY_FILTER] } })).toEqual({
    tableIds: [itemC.id],
    boardIds: [itemC.id],
    csvTitles: [itemC.title],
  });

  // __empty__ alone on multi_select -> [C]
  expect(await runAllThree({ customFields: { [multiField.id]: [CUSTOM_FIELD_EMPTY_FILTER] } })).toEqual({
    tableIds: [itemC.id],
    boardIds: [itemC.id],
    csvTitles: [itemC.title],
  });

  // __empty__ OR option1 on single_select -> [A, C]
  expect(await runAllThree({ customFields: { [singleField.id]: [CUSTOM_FIELD_EMPTY_FILTER, sOpt1.id] } })).toEqual({
    tableIds: [itemA.id, itemC.id],
    boardIds: [itemA.id, itemC.id],
    csvTitles: [itemA.title, itemC.title],
  });

  // __empty__ OR option1 on multi_select -> [A, C]
  expect(await runAllThree({ customFields: { [multiField.id]: [CUSTOM_FIELD_EMPTY_FILTER, mOpt1.id] } })).toEqual({
    tableIds: [itemA.id, itemC.id],
    boardIds: [itemA.id, itemC.id],
    csvTitles: [itemA.title, itemC.title],
  });

  // Cross-field AND: [singleField: ['__empty__'], crossField: [optX]] -> [C]
  expect(
    await runAllThree({
      customFields: {
        [singleField.id]: [CUSTOM_FIELD_EMPTY_FILTER],
        [crossField.id]: [optX.id],
      },
    }),
  ).toEqual({
    tableIds: [itemC.id],
    boardIds: [itemC.id],
    csvTitles: [itemC.title],
  });

  // Cross-field AND: [multiField: ['__empty__'], crossField: [optX]] -> [C]
  expect(
    await runAllThree({
      customFields: {
        [multiField.id]: [CUSTOM_FIELD_EMPTY_FILTER],
        [crossField.id]: [optX.id],
      },
    }),
  ).toEqual({
    tableIds: [itemC.id],
    boardIds: [itemC.id],
    csvTitles: [itemC.title],
  });

  // Cross-field AND with same-field OR + empty: [singleField: ['__empty__', sOpt1], crossField: [optX]] -> [C]
  expect(
    await runAllThree({
      customFields: {
        [singleField.id]: [CUSTOM_FIELD_EMPTY_FILTER, sOpt1.id],
        [crossField.id]: [optX.id],
      },
    }),
  ).toEqual({
    tableIds: [itemC.id],
    boardIds: [itemC.id],
    csvTitles: [itemC.title],
  });

  // Cross-field AND where no item satisfies both -> []
  expect(
    await runAllThree({
      customFields: {
        [singleField.id]: [CUSTOM_FIELD_EMPTY_FILTER],
        [crossField.id]: [optY.id],
      },
    }),
  ).toEqual({
    tableIds: [],
    boardIds: [],
    csvTitles: [],
  });

  // Also ensure an item with an empty array [] in work_item_field_values is treated as __empty__
  await db.query(
    `insert into work_item_field_values(project_id,item_id,field_id,value_json)
     values ($1,$2,$3,'[]'::jsonb)
     on conflict (item_id,field_id) do update set value_json='[]'::jsonb`,
    [project.id, itemB.id, multiField.id],
  );
  expect(await runAllThree({ customFields: { [multiField.id]: [CUSTOM_FIELD_EMPTY_FILTER] } })).toEqual({
    tableIds: [itemB.id, itemC.id],
    boardIds: [itemB.id, itemC.id],
    csvTitles: [itemB.title, itemC.title],
  });
});

test('bulkUpdateItems supports atomic custom_field set/add/clear, preserves disabled history, and rolls back on version conflict or required clear with zero events', async () => {
  const project = await createTestProject();

  const singleField = await saveCustomField(actor, project.id, {
    name: '模块标签',
    fieldType: 'single_select',
    options: [
      { label: '前端', color: 'blue' },
      { label: '后端', color: 'emerald' },
    ],
    required: false,
  });
  const [sOptA, sOptB] = singleField.options;

  const multiField = await saveCustomField(actor, project.id, {
    name: '多选标签',
    fieldType: 'multi_select',
    options: [
      { label: '旧标签', color: 'slate' },
      { label: '核心', color: 'violet' },
      { label: '高优', color: 'rose' },
    ],
    required: false,
  });
  const [mDisabledOpt, mOptCore, mOptHot] = multiField.options;

  const numField = await saveCustomField(actor, project.id, {
    name: '工时数值',
    fieldType: 'number',
    required: false,
  });

  const item1 = await createItem(actor, project.id, {
    title: '批量标签项 1',
    scope: backlog,
    customFields: {
      [singleField.id]: sOptA.id,
      [multiField.id]: [mDisabledOpt.id, mOptCore.id],
    },
  });
  const item2 = await createItem(actor, project.id, {
    title: '批量标签项 2',
    scope: backlog,
  });
  const item3 = await createItem(actor, project.id, {
    title: '批量标签项 3',
    scope: backlog,
    customFields: {
      [multiField.id]: [mOptHot.id],
    },
  });

  // Soft-disable mDisabledOpt while item1 retains it
  await saveCustomField(actor, project.id, {
    id: multiField.id,
    name: multiField.name,
    options: [
      { id: mDisabledOpt.id, label: mDisabledOpt.label, color: 'slate', enabled: false },
      { id: mOptCore.id, label: mOptCore.label, color: 'violet', enabled: true },
      { id: mOptHot.id, label: mOptHot.label, color: 'rose', enabled: true },
    ],
  });

  const countEvents = async () =>
    (
      await db.query<{ count: number }>('select count(*)::int as count from work_item_events where project_id=$1', [
        project.id,
      ])
    ).rows[0].count;

  const eventsBefore = await countEvents();

  // 1. Single-select set: item1 already has sOptA (no-op), item2 gets sOptA -> { updated: 1 }
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id],
      versions: { [item1.id]: item1.version, [item2.id]: item2.version },
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'set', value: sOptA.id },
    }),
  ).toEqual({ updated: 1 });
  expect((await getItem(actor, project.id, item1.id)).version).toBe(item1.version);
  expect((await getItem(actor, project.id, item2.id)).version).toBe(item2.version + 1);
  let loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id, item3.id]);
  expect(loaded.get(item1.id)?.[singleField.id]).toBe(sOptA.id);
  expect(loaded.get(item2.id)?.[singleField.id]).toBe(sOptA.id);
  expect(await countEvents()).toBe(eventsBefore);

  // Re-applying same single_select option is a complete no-op -> { updated: 0 }
  const item2AfterSet = await getItem(actor, project.id, item2.id);
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id],
      versions: { [item1.id]: item1.version, [item2.id]: item2AfterSet.version },
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'set', value: sOptA.id },
    }),
  ).toEqual({ updated: 0 });
  expect((await getItem(actor, project.id, item2.id)).version).toBe(item2AfterSet.version);
  expect(await countEvents()).toBe(eventsBefore);

  // Clear optional single_select across [item1, item2]
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id],
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'clear' },
    }),
  ).toEqual({ updated: 2 });
  loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id]);
  expect(loaded.get(item1.id)?.[singleField.id]).toBeUndefined();
  expect(loaded.get(item2.id)?.[singleField.id]).toBeUndefined();
  expect(await countEvents()).toBe(eventsBefore);

  // 2. Multi-select add: preserves item1's soft-disabled mDisabledOpt, dedupes mOptCore, appends mOptHot
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id, item3.id],
      operation: {
        kind: 'custom_field',
        fieldId: multiField.id,
        mode: 'add',
        value: [mOptCore.id, mOptHot.id],
      },
    }),
  ).toEqual({ updated: 3 });
  loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id, item3.id]);
  expect(loaded.get(item1.id)?.[multiField.id]).toEqual([mDisabledOpt.id, mOptCore.id, mOptHot.id]);
  expect(loaded.get(item2.id)?.[multiField.id]).toEqual([mOptCore.id, mOptHot.id]);
  expect(loaded.get(item3.id)?.[multiField.id]).toEqual([mOptHot.id, mOptCore.id]);
  expect(await countEvents()).toBe(eventsBefore);

  // Re-adding already present tags -> { updated: 0 }
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id, item3.id],
      operation: { kind: 'custom_field', fieldId: multiField.id, mode: 'add', value: [mOptCore.id] },
    }),
  ).toEqual({ updated: 0 });
  expect(await countEvents()).toBe(eventsBefore);

  // Multi-select set overwrites all 3 with [mOptHot.id]
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id, item3.id],
      operation: { kind: 'custom_field', fieldId: multiField.id, mode: 'set', value: [mOptHot.id] },
    }),
  ).toEqual({ updated: 3 });
  loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id, item3.id]);
  expect(loaded.get(item1.id)?.[multiField.id]).toEqual([mOptHot.id]);
  expect(loaded.get(item2.id)?.[multiField.id]).toEqual([mOptHot.id]);
  expect(loaded.get(item3.id)?.[multiField.id]).toEqual([mOptHot.id]);

  // Multi-select clear removes all 3 rows
  expect(
    await bulkUpdateItems(actor, project.id, {
      ids: [item1.id, item2.id, item3.id],
      operation: { kind: 'custom_field', fieldId: multiField.id, mode: 'clear' },
    }),
  ).toEqual({ updated: 3 });
  loaded = await loadItemFieldValues(actor, project.id, [item1.id, item2.id, item3.id]);
  expect(loaded.get(item1.id)?.[multiField.id]).toBeUndefined();
  expect(loaded.get(item2.id)?.[multiField.id]).toBeUndefined();
  expect(loaded.get(item3.id)?.[multiField.id]).toBeUndefined();
  expect(await countEvents()).toBe(eventsBefore);

  // 3. Rejects number field, invalid modes/disabled options, foreign field & stale version atomically (Review Focus #4)
  let cur1 = await getItem(actor, project.id, item1.id);
  let cur2 = await getItem(actor, project.id, item2.id);
  expect(
    await tableMutation(project.id, {
      kind: 'bulk-update',
      ids: [cur1.id, cur2.id],
      versions: { [cur1.id]: cur1.version, [cur2.id]: cur2.version },
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'set', value: sOptB.id },
    }),
  ).toEqual({ ok: true, updated: 2 });

  cur1 = await getItem(actor, project.id, item1.id);
  cur2 = await getItem(actor, project.id, item2.id);
  const staleVersion = cur2.version;
  cur2 = await editItem(actor, project.id, cur2.id, cur2.version, { title: '并发更新版本' });

  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [cur1.id, cur2.id],
      versions: { [cur1.id]: cur1.version, [cur2.id]: staleVersion },
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'set', value: sOptA.id },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [cur1.id],
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'add', value: [sOptA.id] },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [cur1.id],
      operation: { kind: 'custom_field', fieldId: multiField.id, mode: 'set', value: [mDisabledOpt.id] },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  const otherProject = await createTestProject();
  const foreignField = await saveCustomField(actor, otherProject.id, {
    name: '外部标签',
    fieldType: 'single_select',
    options: [{ label: '外部A' }],
  });
  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [cur1.id],
      operation: { kind: 'custom_field', fieldId: foreignField.id, mode: 'set', value: foreignField.options[0].id },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  expect((await getItem(actor, project.id, cur1.id)).version).toBe(cur1.version);
  expect((await getItem(actor, project.id, cur2.id)).version).toBe(cur2.version);
  loaded = await loadItemFieldValues(actor, project.id, [cur1.id, cur2.id]);
  expect(loaded.get(cur1.id)?.[singleField.id]).toBe(sOptB.id);
  expect(loaded.get(cur2.id)?.[singleField.id]).toBe(sOptB.id);

  // 4. Required custom field blocks clear and rolls back atomically; tableMutation propagates messages
  await saveCustomField(actor, project.id, { id: singleField.id, name: singleField.name, required: true });
  await saveCustomField(actor, project.id, { id: multiField.id, name: multiField.name, required: true });

  await expect(
    bulkUpdateItems(actor, project.id, {
      ids: [cur1.id, cur2.id],
      versions: { [cur1.id]: cur1.version, [cur2.id]: cur2.version },
      operation: { kind: 'custom_field', fieldId: singleField.id, mode: 'clear' },
    }),
  ).rejects.toMatchObject({
    code: 'invalid',
    message: '必填字段「模块标签」不可清空',
  });
  expect((await getItem(actor, project.id, cur1.id)).version).toBe(cur1.version);
  expect((await loadItemFieldValues(actor, project.id, [cur1.id])).get(cur1.id)?.[singleField.id]).toBe(sOptB.id);

  expect(
    await tableMutation(project.id, {
      kind: 'bulk-update',
      ids: [cur1.id, cur2.id],
      versions: { [cur1.id]: cur1.version, [cur2.id]: cur2.version },
      operation: { kind: 'custom_field', fieldId: multiField.id, mode: 'clear' },
    }),
  ).toEqual({ ok: false, error: '必填字段「多选标签」不可清空' });

  expect(
    await tableMutation(project.id, {
      kind: 'bulk-update',
      ids: [cur1.id],
      operation: { kind: 'custom_field', fieldId: numField.id, mode: 'set', value: 12 },
    }),
  ).toEqual({ ok: false, error: '暂不支持批量修改数值类型自定义字段' });

  expect(await countEvents()).toBe(eventsBefore);
});

test('queryTable returns full-scope Leaf-First flat summary across pages (Review Focus #5)', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const project = await createTestProject();
  const [openStatus] = await listStatuses(actor, project.id);

  // Empty scope summary
  const emptyRes = await queryTable(actor, project.id, backlog, { config: defaultView });
  expect(emptyRes).toMatchObject({
    kind: 'flat',
    items: [],
    summary: { totalCount: 0, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
  });

  // Create 55 items: #1 is parent requirement (estimateDays: 10), #2..#50 have 1d each (49d),
  // #51..#53 have 1.25d each (3.75d), #54 has null, and #55 is child defect of #1 (estimateDays: 3).
  const parent = await createItem(actor, project.id, {
    title: '跨页父需求',
    type: 'requirement',
    scope: backlog,
    statusId: openStatus.id,
    estimateDays: 10,
  });

  await db.query(
    `insert into work_items(id, project_id, number, title, type, status_id, priority, estimate_days)
     select gen_random_uuid(), $1, n, '平铺项 ' || n, 'task', $2, 'normal',
            case
              when n <= 50 then 1
              when n <= 53 then 1.25
              else null
            end
     from generate_series(2, 54) n`,
    [project.id, openStatus.id],
  );
  await db.query('update project_counters set last_number = 54 where project_id = $1', [project.id]);

  const child = await createItem(actor, project.id, {
    title: '第2页子缺陷',
    type: 'defect',
    scope: backlog,
    statusId: openStatus.id,
    parentId: parent.id,
    estimateDays: 3,
  });
  expect(child.number).toBe(55);

  const expectedFullSummary = {
    totalCount: 55,
    estimateDaysSum: 55.75,
    estimateDaysCount: 53,
    dedupedParentCount: 1,
  };

  // Standard flat layout: parent #1 is on page 1, child #55 is on page 2
  const page1 = await queryTable(actor, project.id, backlog, { config: defaultView, layout: 'flat' });
  expect(page1.kind).toBe('flat');
  if (page1.kind !== 'flat' || !page1.nextCursor) throw new Error('expected flat page 1 with cursor');
  expect(page1.items).toHaveLength(50);
  expect(page1.items.some((r) => r.id === parent.id)).toBe(true);
  expect(page1.items.some((r) => r.id === child.id)).toBe(false);
  expect('summary' in page1 ? page1.summary : undefined).toEqual(expectedFullSummary);

  const page2 = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'flat',
    cursor: page1.nextCursor,
  });
  expect(page2.kind).toBe('flat');
  if (page2.kind !== 'flat') throw new Error('expected flat page 2');
  expect(page2.items).toHaveLength(5);
  expect(page2.items.some((r) => r.id === child.id)).toBe(true);
  expect(page2.nextCursor).toBeNull();
  expect('summary' in page2 ? page2.summary : undefined).toEqual(expectedFullSummary);

  // Hierarchy flat layout also keeps full-scope summary identical across pages
  const hierPage1 = await queryTable(actor, project.id, backlog, { config: defaultView, layout: 'hierarchy' });
  if (hierPage1.kind !== 'flat' || !hierPage1.nextCursor) throw new Error('expected hierarchy page 1 with cursor');
  const hierPage2 = await queryTable(actor, project.id, backlog, {
    config: defaultView,
    layout: 'hierarchy',
    cursor: hierPage1.nextCursor,
  });
  if (hierPage2.kind !== 'flat') throw new Error('expected hierarchy page 2');
  expect('summary' in hierPage1 ? hierPage1.summary : undefined).toEqual(expectedFullSummary);
  expect('summary' in hierPage2 ? hierPage2.summary : undefined).toEqual(expectedFullSummary);

  // Filtering out child #55 (defect) restores parent #1's 10d into estimateDaysSum
  const withoutChild = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, filters: { types: ['requirement', 'task'] } },
    layout: 'flat',
  });
  expect(withoutChild).toMatchObject({
    kind: 'flat',
    summary: {
      totalCount: 54,
      estimateDaysSum: 62.75,
      estimateDaysCount: 53,
      dedupedParentCount: 0,
    },
  });
});

test('queryTable computes per-group and cross-group Leaf-First summaries in grouped mode', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const project = await createTestProject();
  const [, startedStatus, completedStatus] = await listStatuses(actor, project.id);

  const parent = await createItem(actor, project.id, {
    title: '进行中父项',
    type: 'requirement',
    scope: backlog,
    statusId: startedStatus.id,
    priority: 'high',
    estimateDays: 10,
  });
  await createItem(actor, project.id, {
    title: '已完成子项',
    type: 'task',
    scope: backlog,
    statusId: completedStatus.id,
    priority: 'normal',
    parentId: parent.id,
    estimateDays: 3,
  });

  const splitRes = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, groupBy: ['status'] },
    layout: 'hierarchy',
  });
  expect(splitRes.kind).toBe('grouped');
  if (splitRes.kind !== 'grouped') throw new Error('expected grouped');

  const startedGroup = splitRes.groups.find((g) => g.key === startedStatus.id);
  const completedGroup = splitRes.groups.find((g) => g.key === completedStatus.id);
  expect(startedGroup).toMatchObject({
    key: startedStatus.id,
    count: 1,
    summary: { totalCount: 1, estimateDaysSum: 3, estimateDaysCount: 1, dedupedParentCount: 0 },
  });
  expect(completedGroup).toMatchObject({
    key: completedStatus.id,
    count: 1,
    summary: { totalCount: 1, estimateDaysSum: 3, estimateDaysCount: 1, dedupedParentCount: 0 },
  });
  expect('summary' in splitRes ? splitRes.summary : undefined).toEqual({
    totalCount: 2,
    estimateDaysSum: 3,
    estimateDaysCount: 1,
    dedupedParentCount: 1,
  });

  // Add another child in 进行中 (different priority) and test nested 2-level group summaries
  await createItem(actor, project.id, {
    title: '同组普通优先级子项',
    type: 'task',
    scope: backlog,
    statusId: startedStatus.id,
    priority: 'normal',
    parentId: parent.id,
    estimateDays: 2.5,
  });

  const nestedRes = await queryTable(actor, project.id, backlog, {
    config: { ...defaultView, groupBy: ['status', 'priority'] },
    layout: 'hierarchy',
  });
  expect(nestedRes.kind).toBe('grouped');
  if (nestedRes.kind !== 'grouped') throw new Error('expected nested grouped');

  const nestedStarted = nestedRes.groups.find((g) => g.key === startedStatus.id);
  expect(nestedStarted).toMatchObject({
    count: 2,
    summary: { totalCount: 2, estimateDaysSum: 2.5, estimateDaysCount: 1, dedupedParentCount: 1 },
  });
  expect(nestedStarted?.children.find((c) => c.key === 'high')).toMatchObject({
    count: 1,
    summary: { totalCount: 1, estimateDaysSum: 5.5, estimateDaysCount: 1, dedupedParentCount: 0 },
  });
  expect(nestedStarted?.children.find((c) => c.key === 'normal')).toMatchObject({
    count: 1,
    summary: { totalCount: 1, estimateDaysSum: 2.5, estimateDaysCount: 1, dedupedParentCount: 0 },
  });
  expect('summary' in nestedRes ? nestedRes.summary : undefined).toEqual({
    totalCount: 3,
    estimateDaysSum: 5.5,
    estimateDaysCount: 2,
    dedupedParentCount: 1,
  });
});

test('queryTable keeps single auth query and stays within query budget across flat, hierarchy, and grouped modes', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const project = await createTestProject();
  const iter = await saveIteration(actor, project.id, {
    name: '预算迭代',
    startsOn: '2026-05-01',
    endsOn: '2026-05-15',
  });
  const iterScope: Scope = { kind: 'iteration', iterationId: iter.id };
  const parent = await createItem(actor, project.id, { title: '父任务', scope: iterScope, estimateDays: 5 });
  await createItem(actor, project.id, { title: '子任务', scope: iterScope, parentId: parent.id, estimateDays: 2 });

  const flatMeasured = await withQueryCounter(() =>
    queryTable(actor, project.id, iterScope, { config: defaultView, layout: 'flat' }),
  );
  const hierMeasured = await withQueryCounter(() =>
    queryTable(actor, project.id, iterScope, { config: defaultView, layout: 'hierarchy' }),
  );
  const groupedMeasured = await withQueryCounter(() =>
    queryTable(actor, project.id, iterScope, { config: { ...defaultView, groupBy: ['status'] }, layout: 'hierarchy' }),
  );

  expect(flatMeasured.queries.length).toBe(7);
  expect(hierMeasured.queries.length).toBe(8);
  expect(groupedMeasured.queries.length).toBe(6);
  expect(groupedMeasured.queries.some((q) => q.sql.includes('with matched as'))).toBe(false);
  expect(flatMeasured.queries.filter((q) => q.sql.includes('from project_members m'))).toHaveLength(1);
});

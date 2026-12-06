import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Actor, Scope } from '../../src/server/contracts';
import { bootstrapAdmin, createAccount, setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword, login } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { withTestDatabase } from '../support/setup-db';

const backlog: Scope = { kind: 'backlog' };

let cleanup: () => Promise<void>;
let actor: Actor;
let memberActor: Actor;
let db: typeof import('../../src/server/db').db;
let commands: typeof import('../../src/server/work-items/commands');
let customFields: typeof import('../../src/server/work-items/custom-fields');
let sequence = 0;

beforeAll(async () => {
  cleanup = await withTestDatabase();
  const { userId } = await bootstrapAdmin({
    login: 'cf-root',
    displayName: '管理员',
    password: 'Custom fields test 2026!',
  });
  actor = { kind: 'user', userId };
  const member = await createAccount(actor, { login: 'cf-member', displayName: '普通成员' });
  await changePassword((await login('cf-member', member.credential)).secret, 'Custom fields test 2026!');
  memberActor = { kind: 'user', userId: member.userId };
  db = (await import('../../src/server/db')).db;
  commands = await import('../../src/server/work-items/commands');
  customFields = await import('../../src/server/work-items/custom-fields');
});

afterAll(async () => {
  await cleanup?.();
});

const project = async () => {
  const id = (
    await createProject(actor, {
      name: '自定义字段测试项目',
      code: `CF${++sequence}`,
      adminUserId: actor.kind === 'user' ? actor.userId : '',
    })
  ).id;
  if (memberActor.kind === 'user') {
    await setProjectMembership(actor, id, memberActor.userId, 'member');
  }
  return id;
};

test('enforces_15_enabled_field_limit_under_concurrency_and_option_soft_disable', async () => {
  const p = await project();

  // Regular member rejected (forbidden)
  await expect(
    customFields.saveCustomField(memberActor, p, {
      name: '普通成员尝试创建',
      fieldType: 'number',
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });

  // Create single_select and multi_select fields with options [optA, optB, optC]
  const singleField = await customFields.saveCustomField(actor, p, {
    name: '所属模块',
    fieldType: 'single_select',
    options: [
      { label: '模块A', color: 'blue' },
      { label: '模块B', color: 'emerald' },
      { label: '模块C', color: 'slate' },
    ],
    showInTable: true,
    showInBoard: true,
  });
  expect(singleField.options).toHaveLength(3);
  const [sOptA, sOptB, sOptC] = singleField.options;

  const multiField = await customFields.saveCustomField(actor, p, {
    name: '标签',
    fieldType: 'multi_select',
    options: [
      { label: '标签A', color: 'amber' },
      { label: '标签B', color: 'violet' },
      { label: '标签C', color: 'rose' },
    ],
  });
  expect(multiField.options).toHaveLength(3);
  const [mOptA, mOptB, mOptC] = multiField.options;

  // Field type immutable on update (invalid)
  await expect(
    customFields.saveCustomField(actor, p, {
      id: singleField.id,
      name: '所属模块',
      fieldType: 'number',
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Assign optA to an archived item and optB to an active item, leaving optC unused
  let archivedItem = await commands.createItem(actor, p, { title: '将归档的工作项', scope: backlog });
  archivedItem = await commands.editItem(actor, p, archivedItem.id, archivedItem.version, {
    customFields: {
      [singleField.id]: sOptA.id,
      [multiField.id]: [mOptA.id],
    },
  });
  archivedItem = await commands.archiveItem(actor, p, archivedItem.id, archivedItem.version);
  expect(archivedItem.archivedAt).not.toBeNull();

  const activeItem = await commands.createItem(actor, p, { title: '活跃工作项', scope: backlog });
  await commands.editItem(actor, p, activeItem.id, activeItem.version, {
    customFields: {
      [singleField.id]: sOptB.id,
      [multiField.id]: [mOptB.id],
    },
  });

  // Rename optA while preserving optA.id
  const renamedSingle = await customFields.saveCustomField(actor, p, {
    id: singleField.id,
    name: '所属模块',
    options: [
      { id: sOptA.id, label: '模块A-重命名', color: 'blue', enabled: true },
      { id: sOptB.id, label: sOptB.label, color: 'emerald', enabled: true },
      { id: sOptC.id, label: sOptC.label, color: 'slate', enabled: true },
    ],
  });
  expect(renamedSingle.options.find((o) => o.id === sOptA.id)?.label).toBe('模块A-重命名');

  // Omit optA & optC (keep only optB): optC is physically removed, optA is preserved with enabled: false
  const prunedSingle = await customFields.saveCustomField(actor, p, {
    id: singleField.id,
    name: '所属模块',
    options: [{ id: sOptB.id, label: sOptB.label, color: 'emerald', enabled: true }],
  });
  expect(prunedSingle.options.find((o) => o.id === sOptC.id)).toBeUndefined();
  expect(prunedSingle.options.find((o) => o.id === sOptA.id)).toMatchObject({
    id: sOptA.id,
    label: '模块A-重命名',
    enabled: false,
  });
  expect(prunedSingle.options.find((o) => o.id === sOptB.id)).toMatchObject({
    id: sOptB.id,
    enabled: true,
  });

  // Same soft-disable vs hard-delete check for multi_select
  const prunedMulti = await customFields.saveCustomField(actor, p, {
    id: multiField.id,
    name: '标签',
    options: [{ id: mOptB.id, label: mOptB.label, color: 'violet', enabled: true }],
  });
  expect(prunedMulti.options.find((o) => o.id === mOptC.id)).toBeUndefined();
  expect(prunedMulti.options.find((o) => o.id === mOptA.id)).toMatchObject({
    id: mOptA.id,
    enabled: false,
  });

  // Concurrency test: create 12 more enabled fields (total = 14 enabled fields)
  for (let i = 3; i <= 14; i += 1) {
    await customFields.saveCustomField(actor, p, {
      name: `数值字段 ${i}`,
      fieldType: 'number',
    });
  }

  // Race 2 concurrent saveCustomField calls creating fields #15 and #16
  const raceResults = await Promise.allSettled([
    customFields.saveCustomField(actor, p, { name: '并发字段 15', fieldType: 'number' }),
    customFields.saveCustomField(actor, p, { name: '并发字段 16', fieldType: 'number' }),
  ]);

  const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
  const rejected = raceResults.filter((r) => r.status === 'rejected');
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'conflict' });

  const allFields = await customFields.listCustomFields(actor, p);
  expect(allFields.filter((f) => f.enabled)).toHaveLength(15);

  // Reorder works for admin and rejects regular member
  await expect(customFields.reorderCustomField(memberActor, p, singleField.id, 'down')).rejects.toMatchObject({
    code: 'forbidden',
  });
  await customFields.reorderCustomField(actor, p, singleField.id, 'down');
  const reordered = await customFields.listCustomFields(actor, p);
  expect(reordered[0].id).toBe(multiField.id);
  expect(reordered[1].id).toBe(singleField.id);
});

test('validates_custom_field_values_atomically_inside_editItem_with_disabled_option_retention', async () => {
  const p = await project();
  const otherProject = await project();

  const foreignField = await customFields.saveCustomField(actor, otherProject, {
    name: '跨项目字段',
    fieldType: 'single_select',
    options: [{ label: '跨项目选项' }],
  });

  const singleField = await customFields.saveCustomField(actor, p, {
    name: '客户等级',
    fieldType: 'single_select',
    options: [{ label: 'VIP' }, { label: '普通' }],
  });

  const multiField = await customFields.saveCustomField(actor, p, {
    name: '影响范围',
    fieldType: 'multi_select',
    options: [{ label: '旧选项1' }, { label: '旧选项2' }, { label: '活跃1' }, { label: '活跃2' }],
  });
  const [disabledOpt1, disabledOpt2, activeOpt1, activeOpt2] = multiField.options;

  const numberField = await customFields.saveCustomField(actor, p, {
    name: '预估工时',
    fieldType: 'number',
  });

  const disabledField = await customFields.saveCustomField(actor, p, {
    name: '已停用数值',
    fieldType: 'number',
    enabled: false,
  });

  let item = await commands.createItem(actor, p, { title: '初始标题', scope: backlog });

  // Assign [disabledOpt1, activeOpt1] before disabling disabledOpt1 & disabledOpt2
  item = await commands.editItem(actor, p, item.id, item.version, {
    customFields: {
      [multiField.id]: [disabledOpt1.id, activeOpt1.id],
    },
  });

  // Disable disabledOpt1 and disabledOpt2
  await customFields.saveCustomField(actor, p, {
    id: multiField.id,
    name: '影响范围',
    options: [
      { id: disabledOpt1.id, label: disabledOpt1.label, enabled: false },
      { id: disabledOpt2.id, label: disabledOpt2.label, enabled: false },
      { id: activeOpt1.id, label: activeOpt1.label, enabled: true },
      { id: activeOpt2.id, label: activeOpt2.label, enabled: true },
    ],
  });

  // Reject cross-project field ID
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: { [foreignField.id]: foreignField.options[0].id },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Reject cross-project option ID on local field
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: { [singleField.id]: foreignField.options[0].id },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Reject non-finite numbers (NaN / Infinity)
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: { [numberField.id]: Number.NaN },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: { [numberField.id]: Number.POSITIVE_INFINITY },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Reject writes to disabled field
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: { [disabledField.id]: 42 },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Multi-select: updating [disabledOpt1, activeOpt1] -> [disabledOpt1, activeOpt2] succeeds
  item = await commands.editItem(actor, p, item.id, item.version, {
    customFields: {
      [multiField.id]: [disabledOpt1.id, activeOpt2.id],
    },
  });
  const valuesAfterRetain = await customFields.loadItemFieldValues(actor, p, [item.id]);
  expect(valuesAfterRetain.get(item.id)?.[multiField.id]).toEqual([disabledOpt1.id, activeOpt2.id]);

  // Multi-select: adding a DIFFERENT disabled option [disabledOpt1, disabledOpt2] rejects with invalid
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      customFields: {
        [multiField.id]: [disabledOpt1.id, disabledOpt2.id],
      },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  // Updating ONLY a custom field increments work_items.version by 1 and appends 0 rows to work_item_events
  const eventsBefore = (
    await db.query<{ count: number }>('select count(*)::int as count from work_item_events where item_id=$1', [item.id])
  ).rows[0].count;
  const versionBefore = item.version;

  item = await commands.editItem(actor, p, item.id, item.version, {
    customFields: {
      [numberField.id]: 12.5,
    },
  });
  expect(item.version).toBe(versionBefore + 1);

  const eventsAfter = (
    await db.query<{ count: number }>('select count(*)::int as count from work_item_events where item_id=$1', [item.id])
  ).rows[0].count;
  expect(eventsAfter).toBe(eventsBefore);

  // Setting null deletes the work_item_field_values row
  item = await commands.editItem(actor, p, item.id, item.version, {
    customFields: {
      [numberField.id]: null,
    },
  });
  const storedNumberRow = await db.query(
    'select 1 from work_item_field_values where project_id=$1 and item_id=$2 and field_id=$3',
    [p, item.id, numberField.id],
  );
  expect(storedNumberRow.rowCount).toBe(0);

  // Combining a valid title edit with an invalid custom field rolls back BOTH atomically
  await expect(
    commands.editItem(actor, p, item.id, item.version, {
      title: '不应被保存的标题',
      customFields: {
        [singleField.id]: singleField.options[0].id,
        [disabledField.id]: 99,
      },
    }),
  ).rejects.toMatchObject({ code: 'invalid' });

  const afterRollbackInvalid = await commands.getItem(actor, p, item.id);
  expect(afterRollbackInvalid.title).toBe('初始标题');
  expect(afterRollbackInvalid.version).toBe(item.version);
  const valuesAfterRollbackInvalid = await customFields.loadItemFieldValues(actor, p, [item.id]);
  expect(valuesAfterRollbackInvalid.get(item.id)?.[singleField.id]).toBeUndefined();

  // Combining a valid title edit + valid custom field with a stale version rolls back BOTH atomically
  await expect(
    commands.editItem(actor, p, item.id, item.version - 1, {
      title: '过期版本标题',
      customFields: {
        [singleField.id]: singleField.options[0].id,
      },
    }),
  ).rejects.toMatchObject({ code: 'conflict' });

  const afterRollbackConflict = await commands.getItem(actor, p, item.id);
  expect(afterRollbackConflict.title).toBe('初始标题');
  expect(afterRollbackConflict.version).toBe(item.version);
  const valuesAfterRollbackConflict = await customFields.loadItemFieldValues(actor, p, [item.id]);
  expect(valuesAfterRollbackConflict.get(item.id)?.[singleField.id]).toBeUndefined();
});

test('filters_groups_and_saves_views_with_custom_fields_and_silently_falls_back_when_disabled', async () => {
  const { defaultView, queryTable } = await import('../../src/server/views/queries');
  const { saveView, listViews } = await import('../../src/server/views/preferences');
  const { exportTableCsv } = await import('../../src/server/views/csv');

  const p = await project();
  const otherProject = await project();
  const foreignField = await customFields.saveCustomField(actor, otherProject, {
    name: '外部模块',
    fieldType: 'single_select',
    options: [{ label: '外部A' }],
  });

  const moduleField = await customFields.saveCustomField(actor, p, {
    name: '所属模块',
    fieldType: 'single_select',
    options: [{ label: '认证' }, { label: '支付' }, { label: '报表' }],
    showInTable: true,
    showInBoard: true,
  });
  const [optAuth, optPay, optReport] = moduleField.options;

  const tagField = await customFields.saveCustomField(actor, p, {
    name: '标签',
    fieldType: 'multi_select',
    options: [{ label: '前端' }, { label: '后端' }, { label: '性能' }],
    showInTable: true,
  });
  const [tagFe, tagBe, tagPerf] = tagField.options;

  const i1 = await commands.createItem(actor, p, { title: '认证前端任务', scope: backlog, type: 'task' });
  await commands.editItem(actor, p, i1.id, i1.version, {
    customFields: { [moduleField.id]: optAuth.id, [tagField.id]: [tagFe.id] },
  });

  const i2 = await commands.createItem(actor, p, { title: '支付后端任务', scope: backlog, type: 'task' });
  await commands.editItem(actor, p, i2.id, i2.version, {
    customFields: { [moduleField.id]: optPay.id, [tagField.id]: [tagBe.id] },
  });

  const i3 = await commands.createItem(actor, p, { title: '报表性能需求', scope: backlog, type: 'requirement' });
  await commands.editItem(actor, p, i3.id, i3.version, {
    customFields: { [moduleField.id]: optReport.id, [tagField.id]: [tagFe.id, tagPerf.id] },
  });

  const i4 = await commands.createItem(actor, p, { title: '未填模块任务', scope: backlog, type: 'task' });

  // OR within single_select field
  const orSingle = await queryTable(actor, p, backlog, {
    config: { ...defaultView, filters: { customFields: { [moduleField.id]: [optAuth.id, optPay.id] } } },
  });
  expect(orSingle.kind).toBe('flat');
  if (orSingle.kind === 'flat') {
    expect(orSingle.items.map((r) => r.id)).toEqual([i1.id, i2.id]);
    expect(orSingle.items[0].customFields[moduleField.id]).toBe(optAuth.id);
  }

  // OR within multi_select field + AND across fields (built-in + custom)
  const andAcross = await queryTable(actor, p, backlog, {
    config: {
      ...defaultView,
      filters: {
        types: ['task'],
        customFields: {
          [moduleField.id]: [optAuth.id, optPay.id],
          [tagField.id]: [tagFe.id, tagPerf.id],
        },
      },
    },
  });
  expect(andAcross.kind).toBe('flat');
  if (andAcross.kind === 'flat') {
    expect(andAcross.items.map((r) => r.id)).toEqual([i1.id]);
  }

  // Cross-project field ID in filters.customFields is silently ignored
  const foreignIgnored = await queryTable(actor, p, backlog, {
    config: {
      ...defaultView,
      filters: { customFields: { [foreignField.id]: [foreignField.options[0].id] } },
    },
  });
  expect(foreignIgnored.kind).toBe('flat');
  if (foreignIgnored.kind === 'flat') {
    expect(foreignIgnored.items.map((r) => r.id)).toEqual([i1.id, i2.id, i3.id, i4.id]);
  }

  // Grouping by single_select orders filled groups by option order and puts empty in 未填写 last
  const grouped = await queryTable(actor, p, backlog, {
    config: { ...defaultView, groupBy: [`cf:${moduleField.id}`] },
  });
  expect(grouped.kind).toBe('grouped');
  if (grouped.kind === 'grouped') {
    expect(grouped.groups.map((g) => ({ key: g.key, label: g.label, count: g.count }))).toEqual([
      { key: optAuth.id, label: '认证', count: 1 },
      { key: optPay.id, label: '支付', count: 1 },
      { key: optReport.id, label: '报表', count: 1 },
      { key: '__empty__', label: '未填写', count: 1 },
    ]);
  }

  // Saved view persists cf:<id> columns, groupBy, and filters.customFields
  const saved = await saveView(actor, p, {
    name: '模块视图',
    kind: 'team',
    config: {
      ...defaultView,
      columns: ['title', `cf:${moduleField.id}`, `cf:${tagField.id}`],
      groupBy: [`cf:${moduleField.id}`],
      filters: { customFields: { [moduleField.id]: [optAuth.id] } },
    },
  });
  const storedViews = await listViews(actor, p);
  expect(storedViews.find((v) => v.id === saved.id)?.config).toMatchObject({
    columns: ['title', `cf:${moduleField.id}`, `cf:${tagField.id}`],
    groupBy: [`cf:${moduleField.id}`],
    filters: { customFields: { [moduleField.id]: [optAuth.id] } },
  });

  // Disabling the field causes zero error on query & CSV export (silently falls back)
  await customFields.saveCustomField(actor, p, { id: moduleField.id, name: moduleField.name, enabled: false });
  const afterDisableQuery = await queryTable(actor, p, backlog, { config: saved.config });
  expect(afterDisableQuery.kind).toBe('flat');
  if (afterDisableQuery.kind === 'flat') {
    expect(afterDisableQuery.items).toHaveLength(4);
  }
  const afterDisableCsv = await exportTableCsv(actor, p, backlog, { config: saved.config });
  expect(afterDisableCsv.status).toBe(200);
  const csvText = await afterDisableCsv.text();
  expect(csvText.split('\r\n')[0]).toBe('"标题","标签"');
});

test('exports_visible_custom_field_columns_to_csv_with_formula_protection', async () => {
  const { defaultView } = await import('../../src/server/views/queries');
  const { exportTableCsv } = await import('../../src/server/views/csv');

  const p = await project();
  const formulaField = await customFields.saveCustomField(actor, p, {
    name: '=HYPERLINK("http://evil.test","模块")',
    fieldType: 'single_select',
    options: [{ label: '=HYPERLINK("http://evil.test","点击")' }],
    showInTable: true,
  });
  const hiddenField = await customFields.saveCustomField(actor, p, {
    name: '故事点',
    fieldType: 'number',
    showInTable: false,
  });

  const item = await commands.createItem(actor, p, { title: '安全测试', scope: backlog });
  await commands.editItem(actor, p, item.id, item.version, {
    customFields: {
      [formulaField.id]: formulaField.options[0].id,
      [hiddenField.id]: 8,
    },
  });

  // Default view exports enabled showInTable fields (not hiddenField) with formula protection
  const defaultRes = await exportTableCsv(actor, p, backlog, {
    config: { ...defaultView, columns: ['title'] },
    isDefaultView: true,
  });
  const defaultCsv = await defaultRes.text();
  expect(defaultCsv).toBe(
    `"标题","'=HYPERLINK(""http://evil.test"",""模块"")"\r\n"安全测试","'=HYPERLINK(""http://evil.test"",""点击"")"\r\n`,
  );

  // Saved view exports only its explicitly chosen columns
  const savedRes = await exportTableCsv(actor, p, backlog, {
    config: { ...defaultView, columns: ['title', `cf:${hiddenField.id}`] },
    isDefaultView: false,
  });
  const savedCsv = await savedRes.text();
  expect(savedCsv).toBe(`"标题","故事点"\r\n"安全测试","8"\r\n`);
});

test('reorders_custom_fields_atomically_and_rejects_invalid_permutation', async () => {
  const p = await project();
  const foreignProject = await project();

  const f1 = await customFields.saveCustomField(actor, p, { name: '字段一', fieldType: 'number' });
  const f2 = await customFields.saveCustomField(actor, p, { name: '字段二', fieldType: 'number' });
  const f3 = await customFields.saveCustomField(actor, p, { name: '字段三', fieldType: 'number' });
  const foreignField = await customFields.saveCustomField(actor, foreignProject, {
    name: '跨项目字段',
    fieldType: 'number',
  });

  const reordered = await customFields.reorderCustomFields(actor, p, [f3.id, f1.id, f2.id]);
  expect(reordered.map((row) => ({ id: row.id, position: row.position }))).toEqual([
    { id: f3.id, position: 1 },
    { id: f1.id, position: 2 },
    { id: f2.id, position: 3 },
  ]);
  expect((await customFields.listCustomFields(actor, p)).map((row) => row.id)).toEqual([f3.id, f1.id, f2.id]);

  // Rejects non-admin member
  await expect(customFields.reorderCustomFields(memberActor, p, [f1.id, f2.id, f3.id])).rejects.toMatchObject({
    code: 'forbidden',
  });

  // Rejects duplicates, missing IDs, and foreign project field IDs
  await expect(customFields.reorderCustomFields(actor, p, [f3.id, f3.id, f1.id])).rejects.toMatchObject({
    code: 'invalid',
  });
  await expect(customFields.reorderCustomFields(actor, p, [f3.id, f1.id])).rejects.toMatchObject({ code: 'invalid' });
  await expect(customFields.reorderCustomFields(actor, p, [f3.id, f1.id, foreignField.id])).rejects.toMatchObject({
    code: 'invalid',
  });

  // Order remains intact after rejected attempts
  expect((await customFields.listCustomFields(actor, p)).map((row) => row.id)).toEqual([f3.id, f1.id, f2.id]);
});

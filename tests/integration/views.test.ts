import { afterAll, beforeAll, expect, test } from 'vitest';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { saveStatus, listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { defaultView, queryTable } from '../../src/server/views/queries';

const backlog = { kind: 'backlog' } as const;
let clean: () => Promise<void>;
let actor: { kind: 'user'; userId: string };
let views: typeof import('../../src/server/views/preferences');
let csv: typeof import('../../src/server/views/csv');
beforeAll(async () => {
  clean = await withTestDatabase();
  actor = {
    kind: 'user',
    ...(await bootstrapAdmin({ login: 'root', displayName: '管理员', password: 'Saved views test password!' })),
  };
  views = await import('../../src/server/views/preferences');
  csv = await import('../../src/server/views/csv');
});
afterAll(async () => {
  await clean?.();
});
const project = (code: string) => createProject(actor, { code, name: '项目', adminUserId: actor.userId });

test('saved_filter_survives_status_rename', async () => {
  const { id: p } = await project('VIEWS');
  const [status] = await listStatuses(actor, p);
  await createItem(actor, p, { title: '匹配', scope: backlog });
  const view = await views.saveView(actor, p, {
    name: '团队常用',
    kind: 'team',
    config: { ...defaultView, filters: { statusIds: [status.id] } },
  });
  await saveStatus(actor, p, { id: status.id, name: '准备开始' });
  const [stored] = await views.listViews(actor, p);
  expect(stored).toMatchObject({ id: view.id, config: { filters: { statusIds: [status.id] } } });
  expect(await queryTable(actor, p, backlog, { config: stored.config })).toMatchObject({
    kind: 'flat',
    items: [{ title: '匹配', statusName: '准备开始' }],
  });
});

test('returns_to_backlog_if_remembered_iteration_is_archived', async () => {
  const { id: p } = await project('PREF');
  const i = await saveIteration(actor, p, { name: '即将归档', startsOn: '2026-01-01', endsOn: '2026-01-02' });
  const scope = { kind: 'iteration', iterationId: i.id } as const;
  await views.rememberScope(actor, p, scope);
  expect(await views.resolveScope(actor, p)).toEqual(scope);
  await setIterationArchived(actor, p, i.id, true);
  expect(await views.resolveScope(actor, p)).toEqual(backlog);
  expect(await views.resolveScope(actor, p, scope)).toEqual(scope);
});

test('csv_neutralizes_formulas_and_round_trips_delimiters', async () => {
  const { id: p } = await project('CSV');
  const title = '逗号, "引用"\n第二行';
  await createItem(actor, p, { title: '=1+1', scope: backlog });
  await createItem(actor, p, { title, scope: backlog });
  // Imported historical text may retain whitespace even though new titles are trimmed.
  const { db } = await import('../../src/server/db');
  await db.query("update work_items set title=E' \\t=1+1' where project_id=$1 and number=1", [p]);
  const response = await csv.exportTableCsv(actor, p, backlog, { config: { ...defaultView, columns: ['title'] } });
  expect(response.headers.get('content-type')).toContain('text/csv');
  const encoded = await response.text();
  expect(encoded).toBe(`"标题"\r\n"' \t=1+1"\r\n"逗号, ""引用""\n第二行"\r\n`);
  const decoded = [...encoded.matchAll(/"((?:[^\"]|"")*)"\r\n/g)].map((row) => row[1].replaceAll('""', '"'));
  expect(decoded).toEqual(['标题', "' \t=1+1", title]);
});

test('saved_view_preserves_custom_field_columns_and_filters', async () => {
  const { saveCustomField } = await import('../../src/server/work-items/custom-fields');
  const { editItem } = await import('../../src/server/work-items/commands');
  const { id: p } = await project('VCF');
  const field = await saveCustomField(actor, p, {
    name: '模块',
    fieldType: 'single_select',
    options: [{ label: '核心' }, { label: '边缘' }],
    showInTable: true,
  });
  const [optCore] = field.options;
  const item = await createItem(actor, p, { title: '核心项', scope: backlog });
  await editItem(actor, p, item.id, item.version, { customFields: { [field.id]: optCore.id } });
  await createItem(actor, p, { title: '其他项', scope: backlog });

  const saved = await views.saveView(actor, p, {
    name: '核心模块',
    kind: 'personal',
    config: {
      ...defaultView,
      columns: ['title', `cf:${field.id}`],
      filters: { customFields: { [field.id]: [optCore.id] } },
    },
  });
  const res = await queryTable(actor, p, backlog, { config: saved.config });
  expect(res).toMatchObject({
    kind: 'flat',
    items: [{ id: item.id, customFields: { [field.id]: optCore.id } }],
  });
});

import { afterAll, beforeAll, expect, test } from 'vitest';
import { createItem } from '../../src/server/work-items/commands';
import { saveStatus, listStatuses, saveIteration, setIterationArchived } from '../../src/server/work-items/settings';
import { defaultView, queryTable } from '../../src/server/views/queries';
import { BACKLOG_SCOPE as backlog, createIntegrationEnv, type UserActor } from '../support/integration-env';

let env: Awaited<ReturnType<typeof createIntegrationEnv>>;
let actor: UserActor;
let views: typeof import('../../src/server/views/preferences');
let csv: typeof import('../../src/server/views/csv');
beforeAll(async () => {
  env = await createIntegrationEnv({ login: 'root', displayName: '管理员', password: 'Saved views test password!' });
  actor = env.actor;
  views = await import('../../src/server/views/preferences');
  csv = await import('../../src/server/views/csv');
});
afterAll(async () => {
  await env?.cleanup();
});
const project = (code: string) => env.makeProject({ code, name: '项目' });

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

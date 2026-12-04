import type { Actor, Id, Scope } from '../contracts';
import { getProject } from '../projects/access';
import { allMatchingRows, type ColumnKey, type TableRow, type ViewConfig } from './queries';
import type { QuickFilterKey } from './quick-filters';

const heading: Record<ColumnKey, string> = {
  number: '编号',
  title: '标题',
  status: '状态',
  assignee: '负责人',
  type: '类型',
  priority: '优先级',
  dueDate: '截止日期',
};
const cell = (value: string) => {
  // The apostrophe is before any leading whitespace, not after it.
  const dangerous =
    /^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]*[=+\-@＝＋－＠]/u.test(value) || /^[\t\r\n]/.test(value);
  return `"${(dangerous ? `'${value}` : value).replaceAll('"', '""')}"`;
};

export async function exportTableCsv(
  actor: Actor,
  projectId: Id,
  scope: Scope,
  input: { config: ViewConfig; search?: string; archived?: boolean; quickFilters?: readonly QuickFilterKey[] },
): Promise<Response> {
  const project = await getProject(actor, projectId);
  const rows = await allMatchingRows(actor, project.id, scope, input);
  const columns = input.config.titlePinned
    ? ['title' as const, ...input.config.columns.filter((c) => c !== 'title')]
    : input.config.columns;
  const value = (w: TableRow, c: ColumnKey): string =>
    ({
      number: `${project.code}-${w.number}`,
      title: w.title,
      status: w.statusName,
      assignee: w.assigneeName ?? '未分配',
      type: { task: '任务', defect: '缺陷', requirement: '需求' }[w.type],
      priority: { low: '低', normal: '普通', high: '高', urgent: '紧急' }[w.priority],
      dueDate: w.dueDate ?? '',
    })[c];
  const line = (xs: string[]) => xs.map(cell).join(',') + '\r\n';
  return new Response(
    line(columns.map((c) => heading[c])) + rows.map((row) => line(columns.map((c) => value(row, c)))).join(''),
    {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${project.code}-work-items.csv"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    },
  );
}

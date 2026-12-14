import { domainLabel } from '@/shared/i18n/domain';
import { localizedStatus } from '@/shared/i18n/status';
import type { Locale } from '@/shared/i18n';
import { parse, type Actor, type Id, type Scope } from '@/shared/contracts';
import { getProject } from '../projects/access';
import { listCustomFields } from '../work-items/custom-fields';
import { formatCustomFieldDisplay, parseCustomFieldKey, resolveEffectiveViewConfig } from '@/shared/view-config';
import {
  allMatchingRows,
  viewConfigSchema,
  type BuiltinColumnKey,
  type ColumnKey,
  type TableRow,
  type ViewConfig,
} from './queries';
import type { QuickFilterKey } from './quick-filters';

const heading: Record<BuiltinColumnKey, string> = {
  number: '编号',
  title: '标题',
  status: '状态',
  assignee: '负责人',
  type: '类型',
  priority: '优先级',
  startDate: '计划开始',
  dueDate: '截止日期',
  estimateDays: '预估人天',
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
  input: {
    locale?: Locale;
    config: ViewConfig;
    search?: string;
    archived?: boolean;
    quickFilters?: readonly QuickFilterKey[];
    isDefaultView?: boolean;
  },
): Promise<Response> {
  const locale = input.locale ?? 'zh-CN';
  const label = (value: string) => domainLabel(value, locale);
  const [project, defs] = await Promise.all([getProject(actor, projectId), listCustomFields(actor, projectId)]);
  const effectiveConfig = resolveEffectiveViewConfig(
    parse(viewConfigSchema, input.config),
    defs,
    input.isDefaultView ?? false,
  );
  const rows = await allMatchingRows(actor, project.id, scope, {
    config: effectiveConfig,
    search: input.search,
    archived: input.archived,
    quickFilters: input.quickFilters,
    isDefaultView: false,
    defs,
  });
  const columns = effectiveConfig.titlePinned
    ? ['title' as const, ...effectiveConfig.columns.filter((c) => c !== 'title')]
    : effectiveConfig.columns;
  const defById = new Map(defs.map((def) => [def.id, def]));
  const columnHeading = (c: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(c);
    if (fieldId) return defById.get(fieldId)?.name ?? '';
    return label(heading[c as BuiltinColumnKey]);
  };
  const value = (w: TableRow, c: ColumnKey): string => {
    const fieldId = parseCustomFieldKey(c);
    if (fieldId) {
      const def = defById.get(fieldId);
      return def ? formatCustomFieldDisplay(def, w.customFields[fieldId], locale === 'en' ? ', ' : undefined) : '';
    }
    return {
      number: `${project.code}-${w.number}`,
      title: w.title,
      status: localizedStatus(w.statusName, locale),
      assignee: w.assigneeName ?? label('未分配'),
      type: label({ task: '任务', defect: '缺陷', requirement: '需求' }[w.type]),
      priority: label({ low: '低', normal: '普通', high: '高', urgent: '紧急' }[w.priority]),
      startDate: w.startDate ?? '',
      dueDate: w.dueDate ?? '',
      estimateDays: w.estimateDays === null ? '' : String(w.estimateDays),
    }[c as BuiltinColumnKey];
  };
  const line = (xs: string[]) => xs.map(cell).join(',') + '\r\n';
  return new Response(
    line(columns.map(columnHeading)) + rows.map((row) => line(columns.map((c) => value(row, c)))).join(''),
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

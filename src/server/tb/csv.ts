import { TbError } from './types';

const FORMULA_GUARD_PATTERN = /^'([\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]*[=+\-@＝＋－＠]|[\t\r\n])/u;

export function stripFormulaGuard(value: string): string {
  return FORMULA_GUARD_PATTERN.test(value) ? value.slice(1) : value;
}

export function parseCsvMatrix(raw: string): string[][] {
  const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      row.push(stripFormulaGuard(field));
      field = '';
      continue;
    }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(stripFormulaGuard(field));
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(stripFormulaGuard(field));
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }

  if (inQuotes) {
    throw new TbError('INVALID_INPUT', 'CSV 格式错误：存在未闭合的双引号');
  }
  if (field.length > 0 || row.length > 0) {
    row.push(stripFormulaGuard(field));
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export function parseCsv(raw: string): Record<string, string>[] {
  const matrix = parseCsvMatrix(raw);
  if (matrix.length === 0) return [];
  const headers = matrix[0]!.map((h) => h.trim());
  const records: Record<string, string>[] = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const cells = matrix[i]!;
    if (cells.every((cell) => cell.trim() === '')) continue;
    const record: Record<string, string> = {};
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header) continue;
      record[header] = cells[col] ?? '';
    }
    records.push(record);
  }
  return records;
}

const BUILTIN_HEADER_ALIASES: Record<string, string> = {
  编号: 'key',
  number: 'key',
  key: 'key',
  id: 'id',
  ref: 'ref',
  parentref: 'parentRef',
  标题: 'title',
  title: 'title',
  描述: 'description',
  description: 'description',
  状态: 'status',
  status: 'status',
  负责人: 'assignee',
  assignee: 'assignee',
  类型: 'type',
  type: 'type',
  优先级: 'priority',
  priority: 'priority',
  计划开始: 'startDate',
  开始日期: 'startDate',
  startdate: 'startDate',
  start_date: 'startDate',
  截止日期: 'dueDate',
  duedate: 'dueDate',
  due_date: 'dueDate',
  预估人天: 'estimateDays',
  estimatedays: 'estimateDays',
  estimate_days: 'estimateDays',
  迭代: 'scope',
  范围: 'scope',
  scope: 'scope',
  iteration: 'scope',
  父任务: 'parent',
  parent: 'parent',
  外部编号: 'externalKey',
  externalkey: 'externalKey',
  external_key: 'externalKey',
  外部链接: 'externalUrl',
  externalurl: 'externalUrl',
  external_url: 'externalUrl',
};

export function normalizeCsvRecord(record: Record<string, string>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  const customFields: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(record)) {
    const key = rawKey.trim();
    const lowerKey = key.toLowerCase();
    const mapped = Object.hasOwn(BUILTIN_HEADER_ALIASES, key)
      ? BUILTIN_HEADER_ALIASES[key]
      : Object.hasOwn(BUILTIN_HEADER_ALIASES, lowerKey)
        ? BUILTIN_HEADER_ALIASES[lowerKey]
        : undefined;
    if (mapped) {
      if (rawValue !== '') normalized[mapped] = rawValue;
    } else if (rawValue !== '') {
      customFields[key] = rawValue;
    }
  }
  if (Object.keys(customFields).length > 0) {
    normalized.fields = customFields;
  }
  return normalized;
}

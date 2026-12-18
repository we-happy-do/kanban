import {
  DomainError,
  statusCategorySchema,
  type Actor,
  type Id,
  type StatusCategory,
  type TypeFilter,
} from '@/shared/contracts';
import { CUSTOM_FIELD_EMPTY_FILTER, columnKeys, type BuiltinColumnKey } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { listWorkspaceAccounts } from '@/server/accounts/admin';
import { db } from '@/server/db';
import { LOCAL_ADMIN_LOGIN, listVisibleProjects, requireProject } from '@/server/projects/access';
import { parseIsoDateParts } from '@/server/reporting/timezone';
import { listCustomFields } from '@/server/work-items/custom-fields';
import {
  loadProjectCandidates,
  parseItemTypeValue,
  resolveFromCandidates,
  resolveProjectForContext,
  type Candidate,
} from './resolve';
import { getStringFlag, TbError, type TbCommandContext } from './types';

export type TbProjectSummary = { id: Id; code: string; name: string };
export type ResolvedProjectsScope =
  { isCrossProject: false; projects: [TbProjectSummary] } | { isCrossProject: true; projects: TbProjectSummary[] };

export type CustomFieldFilterSpec =
  | { kind: 'select'; fieldId: Id; fieldType: 'single_select' | 'multi_select'; optionIds: Id[]; includeEmpty: boolean }
  | { kind: 'number'; fieldId: Id; numbers: number[]; includeEmpty: boolean };

/** Splits a comma-separated flag value and rejects empty lists. */
export function splitCommaValues(raw: string, flagName: string): string[] {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new TbError('INVALID_INPUT', `参数 --${flagName} 不能为空`);
  return parts;
}

/** Parses a type filter flag supporting `'all'` or item type aliases. */
export function parseTypeFilterValue(raw: string): TypeFilter {
  return raw.trim().toLowerCase() === 'all' ? 'all' : parseItemTypeValue(raw);
}

/** Resolves target project scope (`--project`, `--projects`, or all accessible projects). */
export async function resolveQueryProjectsScope(
  ctx: TbCommandContext,
  options?: { includeArchivedProjects?: boolean },
): Promise<ResolvedProjectsScope> {
  const projectFlag = getStringFlag(ctx.flags, 'project');
  const projectsFlag = getStringFlag(ctx.flags, 'projects');
  if (projectFlag !== undefined && projectsFlag !== undefined) {
    throw new TbError('INVALID_INPUT', '不能同时指定 --project 与 --projects');
  }
  if (ctx.remote?.kind === 'project') {
    if (projectsFlag !== undefined) {
      throw new TbError('FORBIDDEN', '单项目远程令牌不支持 --projects 跨项目查询');
    }
    return { isCrossProject: false, projects: [await resolveProjectForContext(ctx)] };
  }
  if (projectFlag !== undefined) {
    const project = await resolveProjectForContext(ctx);
    await requireProject(ctx.actor, project.id, 'read');
    return { isCrossProject: false, projects: [project] };
  }
  if (projectsFlag !== undefined) {
    const refs = splitCommaValues(projectsFlag, 'projects');
    const { visibleIds, candidates } = await loadProjectCandidates(ctx.actor, {
      includeWorkspaceProjects: ctx.remote?.kind !== 'workspace',
      includeArchived: true,
    });
    const seen = new Set<Id>();
    const projects: TbProjectSummary[] = [];
    for (const ref of refs) {
      const resolved = resolveFromCandidates('项目', ref, candidates, { caseInsensitive: true }).value!;
      if (!visibleIds.has(resolved.id)) {
        throw new TbError(
          'FORBIDDEN',
          `当前执行账号未加入项目 ${resolved.code}，无法读取该项目数据（可先执行 settings members supplement-admin 补位，或使用全局远程令牌）`,
        );
      }
      if (!seen.has(resolved.id)) {
        seen.add(resolved.id);
        projects.push(resolved);
      }
    }
    return { isCrossProject: true, projects };
  }
  const includeArchived = options?.includeArchivedProjects ?? false;
  const visible = await listVisibleProjects(ctx.actor, { includeArchived });
  return { isCrossProject: true, projects: visible.map((p) => ({ id: p.id, code: p.code, name: p.name })) };
}

/** Validates and normalizes an ISO calendar date flag (`YYYY-MM-DD`). */
export function parseIsoDateFlag(raw: string | undefined, flagName: string): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  try {
    parseIsoDateParts(trimmed);
  } catch {
    throw new TbError('INVALID_INPUT', `参数 --${flagName} 日期格式无效，应为 YYYY-MM-DD`);
  }
  return trimmed;
}

/** Parses a comma-separated status category filter into unique categories. */
export function parseStatusCategories(raw: string | undefined): StatusCategory[] | undefined {
  if (raw === undefined) return undefined;
  const values = splitCommaValues(raw, 'status-category').map((item) => {
    const parsed = statusCategorySchema.safeParse(item.toLowerCase());
    if (!parsed.success) {
      throw new TbError('INVALID_INPUT', `不支持的状态分类：${item}（仅支持 unstarted | started | completed）`);
    }
    return parsed.data;
  });
  return [...new Set(values)];
}

/** Parses `--sort <col:asc|desc>[,...]` into validated sort descriptors. */
export function parseSortSpecs(raw: string | undefined): Array<{ key: BuiltinColumnKey; direction: 'asc' | 'desc' }> {
  if (raw === undefined) return [];
  const allowed = new Set<string>(columnKeys);
  return splitCommaValues(raw, 'sort').map((part) => {
    const pieces = part.split(':');
    const col = pieces[0]?.trim();
    const dir = pieces[1]?.trim();
    if (pieces.length !== 2 || !col || (dir !== 'asc' && dir !== 'desc')) {
      throw new TbError('INVALID_INPUT', '参数 --sort 格式应为 <column:asc|desc>');
    }
    if (!allowed.has(col)) {
      throw new TbError('INVALID_INPUT', `不支持的排序字段：${col}（支持 ${columnKeys.join(' | ')}）`);
    }
    return { key: col as BuiltinColumnKey, direction: dir };
  });
}

/** Resolves an assignee filter across workspace accounts or project members. */
export async function resolveCrossProjectAssigneeFilter(
  actor: Actor,
  projectIds: readonly Id[],
  raw: string,
): Promise<Id | null> {
  const trimmed = raw.trim();
  const lowered = trimmed.toLowerCase();
  if (!trimmed || lowered === 'none' || lowered === 'unassigned' || lowered === 'null' || trimmed === '未分配') {
    return null;
  }
  let accounts: Array<{ id: Id; login: string; displayName: string }>;
  try {
    const all = await listWorkspaceAccounts(actor);
    accounts = all
      .filter((a) => a.login !== LOCAL_ADMIN_LOGIN)
      .map((a) => ({ id: a.id, login: a.login, displayName: a.displayName }));
  } catch (error) {
    if (!(error instanceof DomainError && error.code === 'forbidden')) throw error;
    const { rows } = await db.query<{ id: Id; login: string; displayName: string }>(
      `select distinct a.id, a.login, a.display_name as "displayName"
       from accounts a
       join project_members m on m.user_id = a.id
       where m.project_id = any($1::uuid[])
         and a.login <> $2
       order by a.login asc`,
      [projectIds, LOCAL_ADMIN_LOGIN],
    );
    accounts = rows;
  }
  const candidates: Candidate<Id>[] = accounts.map((a) => ({
    id: a.id,
    label: `${a.displayName} (${a.login})`,
    aliases: [a.login, a.displayName],
    value: a.id,
  }));
  return resolveFromCandidates('负责人', trimmed, candidates, { caseInsensitive: true }).value!;
}

/** Parses repeatable `--field <name=v1,v2>` filters for a single project, merging repeated keys. */
export async function parseCustomFieldFilters(
  actor: Actor,
  projectId: Id,
  rawSpecs: readonly string[],
): Promise<CustomFieldFilterSpec[]> {
  if (rawSpecs.length === 0) return [];
  const defs = await listCustomFields(actor, projectId);
  const fieldCandidates: Candidate<CustomFieldDef>[] = defs.map((d) => ({
    id: d.id,
    label: d.name,
    aliases: [d.name],
    value: d,
  }));
  const byFieldId = new Map<Id, CustomFieldFilterSpec>();

  for (const spec of rawSpecs) {
    const eqIdx = spec.indexOf('=');
    if (eqIdx <= 0) throw new TbError('INVALID_INPUT', '参数 --field 格式应为 <字段名=值1,值2>');
    const def = resolveFromCandidates('自定义字段', spec.slice(0, eqIdx).trim(), fieldCandidates).value!;
    if (!def.enabled) throw new TbError('INVALID_INPUT', `自定义字段“${def.name}”未启用`);
    const tokens = splitCommaValues(spec.slice(eqIdx + 1), 'field');

    if (def.fieldType === 'number') {
      const entry = (byFieldId.get(def.id) as Extract<CustomFieldFilterSpec, { kind: 'number' }> | undefined) ?? {
        kind: 'number',
        fieldId: def.id,
        numbers: [],
        includeEmpty: false,
      };
      for (const token of tokens) {
        if (token === CUSTOM_FIELD_EMPTY_FILTER || token.toLowerCase() === 'none' || token === '未填写') {
          entry.includeEmpty = true;
        } else {
          const n = Number(token);
          if (!Number.isFinite(n)) {
            throw new TbError('INVALID_INPUT', `自定义字段“${def.name}”筛选值必须是数字：${token}`);
          }
          if (!entry.numbers.includes(n)) entry.numbers.push(n);
        }
      }
      byFieldId.set(def.id, entry);
      continue;
    }

    const optionCandidates: Candidate<Id>[] = def.options.map((o) => ({
      id: o.id,
      label: o.label,
      aliases: [o.label],
      value: o.id,
    }));
    const entry = (byFieldId.get(def.id) as Extract<CustomFieldFilterSpec, { kind: 'select' }> | undefined) ?? {
      kind: 'select',
      fieldId: def.id,
      fieldType: def.fieldType,
      optionIds: [],
      includeEmpty: false,
    };
    for (const token of tokens) {
      if (token === CUSTOM_FIELD_EMPTY_FILTER) {
        entry.includeEmpty = true;
        continue;
      }
      try {
        const optionId = resolveFromCandidates(`字段“${def.name}”选项`, token, optionCandidates).value!;
        if (!entry.optionIds.includes(optionId)) entry.optionIds.push(optionId);
      } catch (error) {
        if (
          error instanceof TbError &&
          error.code === 'NOT_FOUND' &&
          (token.toLowerCase() === 'none' || token === '未填写')
        ) {
          entry.includeEmpty = true;
        } else {
          throw error;
        }
      }
    }
    byFieldId.set(def.id, entry);
  }
  return [...byFieldId.values()];
}

/** Appends parameterized SQL predicates for custom field filters onto `where`. */
export function appendCustomFieldClauses(
  where: string[],
  parameter: (value: unknown) => string,
  specs: readonly CustomFieldFilterSpec[],
): void {
  for (const spec of specs) {
    const fieldParam = parameter(spec.fieldId);
    const clauses: string[] = [];
    if (spec.kind === 'number') {
      if (spec.numbers.length > 0) {
        const numsParam = parameter(spec.numbers);
        clauses.push(
          `exists (select 1 from work_item_field_values v where v.project_id=w.project_id and v.item_id=w.id and v.field_id=${fieldParam}::uuid and jsonb_typeof(v.value_json)='number' and (v.value_json #>> '{}')::numeric=any(${numsParam}::numeric[]))`,
        );
      }
      if (spec.includeEmpty) {
        clauses.push(
          `not exists (select 1 from work_item_field_values v where v.project_id=w.project_id and v.item_id=w.id and v.field_id=${fieldParam}::uuid)`,
        );
      }
    } else {
      if (spec.optionIds.length > 0) {
        const optsParam = parameter(spec.optionIds);
        const pred =
          spec.fieldType === 'single_select'
            ? `(v.value_json #>> '{}')=any(${optsParam}::text[])`
            : `v.value_json ?| ${optsParam}::text[]`;
        clauses.push(
          `exists (select 1 from work_item_field_values v where v.project_id=w.project_id and v.item_id=w.id and v.field_id=${fieldParam}::uuid and ${pred})`,
        );
      }
      if (spec.includeEmpty) {
        clauses.push(
          `not exists (select 1 from work_item_field_values v where v.project_id=w.project_id and v.item_id=w.id and v.field_id=${fieldParam}::uuid and (jsonb_typeof(v.value_json)<>'array' or jsonb_array_length(v.value_json)>0))`,
        );
      }
    }
    if (clauses.length > 0) where.push(`(${clauses.join(' or ')})`);
  }
}

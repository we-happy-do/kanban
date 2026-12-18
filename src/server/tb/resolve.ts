import {
  DomainError,
  idSchema,
  itemTypeSchema,
  prioritySchema,
  tokenScopeSchema,
  type Actor,
  type Id,
  type ItemType,
  type Priority,
  type Scope,
  type TokenScope,
} from '@/shared/contracts';
import { localizedStatus } from '@/shared/i18n/status';
import { db } from '@/server/db';
import { configuredAppUrl } from '@/server/accounts/auth';
import { listWorkspaceAccounts, listWorkspaceProjects } from '@/server/accounts/admin';
import { getProject, listProjectMembers, listVisibleProjects } from '@/server/projects/access';
import { listCustomFields } from '@/server/work-items/custom-fields';
import { listIterations, listStatuses } from '@/server/work-items/settings';
import type { CustomFieldDef, CustomFieldPatch, CustomFieldValue, Iteration, Status } from '@/server/work-items/types';
import { getIntFlag, getStringFlag, requireStringFlag, TbError, type TbCommandContext } from './types';

export type Candidate<T = unknown> = {
  id: string;
  label: string;
  aliases: string[];
  value?: T;
};

export function resolveFromCandidates<T>(
  entityLabel: string,
  ref: string,
  candidates: readonly Candidate<T>[],
  options?: { caseInsensitive?: boolean },
): Candidate<T> {
  const needle = ref.trim();
  if (!needle) {
    throw new TbError('INVALID_INPUT', `${entityLabel}引用不能为空`);
  }
  const byId = candidates.find((candidate) => candidate.id === needle);
  if (byId) return byId;

  const normalize = (value: string) => (options?.caseInsensitive ? value.trim().toLowerCase() : value.trim());
  const normalizedNeedle = normalize(needle);
  const matches = candidates.filter((candidate) =>
    candidate.aliases.some((alias) => normalize(alias) === normalizedNeedle),
  );
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new TbError('AMBIGUOUS', `${entityLabel}“${needle}”匹配到多个对象，请改用精确 ID`, {
      candidates: matches.map((match) => ({ id: match.id, label: match.label })),
    });
  }
  throw new TbError('NOT_FOUND', `找不到${entityLabel}：${needle}`);
}

const MAX_PG_INT4 = 2_147_483_647;

export type ProjectSummaryRef = { id: Id; code: string; name: string };

export async function loadProjectCandidates(
  actor: Actor,
  options?: { includeWorkspaceProjects?: boolean; includeArchived?: boolean },
): Promise<{
  visible: ProjectSummaryRef[];
  visibleIds: Set<Id>;
  candidates: Candidate<ProjectSummaryRef>[];
}> {
  const includeArchived = options?.includeArchived ?? true;
  const visibleRows = await listVisibleProjects(actor, { includeArchived });
  const visible: ProjectSummaryRef[] = visibleRows.map((p) => ({ id: p.id, code: p.code, name: p.name }));
  const visibleIds = new Set(visible.map((p) => p.id));
  const merged = new Map<Id, ProjectSummaryRef>(visible.map((p) => [p.id, p]));
  if (options?.includeWorkspaceProjects) {
    try {
      const workspaceProjects = await listWorkspaceProjects(actor);
      for (const p of workspaceProjects) {
        if (!includeArchived && p.archivedAt) continue;
        if (!merged.has(p.id)) {
          merged.set(p.id, { id: p.id, code: p.code, name: p.name });
        }
      }
    } catch (error) {
      if (!(error instanceof DomainError && error.code === 'forbidden')) throw error;
    }
  }
  const candidates: Candidate<ProjectSummaryRef>[] = [...merged.values()].map((p) => ({
    id: p.id,
    label: `${p.code} (${p.name})`,
    aliases: [p.code, p.name],
    value: p,
  }));
  return { visible, visibleIds, candidates };
}

export async function resolveProjectRefs(
  actor: Actor,
  refs: readonly string[],
  options?: { includeWorkspaceProjects?: boolean; includeArchived?: boolean },
): Promise<ProjectSummaryRef[]> {
  if (refs.length === 0) return [];
  const { candidates } = await loadProjectCandidates(actor, {
    includeWorkspaceProjects: options?.includeWorkspaceProjects ?? true,
    includeArchived: options?.includeArchived ?? true,
  });
  return refs.map((ref) => {
    const needle = ref.trim();
    if (!needle) throw new TbError('INVALID_INPUT', '项目引用不能为空');
    return resolveFromCandidates('项目', needle, candidates, { caseInsensitive: true }).value!;
  });
}

export async function resolveProjectRef(actor: Actor, ref: string): Promise<ProjectSummaryRef> {
  const [resolved] = await resolveProjectRefs(actor, [ref], { includeWorkspaceProjects: true, includeArchived: true });
  return resolved!;
}

export async function resolveProjectForContext(
  ctx: TbCommandContext,
  flagName = 'project',
): Promise<{ id: Id; code: string; name: string }> {
  if (ctx.remote?.kind === 'project') {
    const bound = await getProject(ctx.actor, ctx.remote.projectId);
    const provided = getStringFlag(ctx.flags, flagName);
    if (provided !== undefined) {
      const needle = provided.trim();
      const matchesBound =
        needle === bound.id ||
        needle.toLowerCase() === bound.code.toLowerCase() ||
        needle.toLowerCase() === bound.name.toLowerCase();
      if (!matchesBound) {
        throw new TbError('FORBIDDEN', `当前令牌仅限操作绑定项目 ${bound.code} (${bound.id})`);
      }
    }
    return { id: bound.id, code: bound.code, name: bound.name };
  }
  return resolveProjectRef(ctx.actor, requireStringFlag(ctx.flags, flagName));
}

export async function resolveItemRef(
  projectId: Id,
  projectCode: string,
  ref: string,
): Promise<{ id: Id; number: number; version: number }> {
  const needle = ref.trim();
  if (!needle) throw new TbError('INVALID_INPUT', '工作项引用不能为空');
  if (idSchema.safeParse(needle).success) {
    const {
      rows: [row],
    } = await db.query<{ id: Id; number: number; version: number }>(
      'select id, number, version from work_items where project_id=$1 and id=$2',
      [projectId, needle],
    );
    if (!row) throw new TbError('NOT_FOUND', `找不到工作项：${needle}`);
    return row;
  }

  if (needle.includes('\u0000')) {
    throw new TbError('INVALID_INPUT', '工作项引用包含非法空字节');
  }
  if (needle.startsWith('ext:')) {
    const extKey = needle.slice(4).trim();
    if (!extKey) {
      throw new TbError('INVALID_INPUT', '外部编号引用不能为空：ext:<externalKey>');
    }
    const {
      rows: [row],
    } = await db.query<{ id: Id; number: number; version: number }>(
      'select id, number, version from work_items where project_id=$1 and external_key=$2',
      [projectId, extKey],
    );
    if (!row) throw new TbError('NOT_FOUND', `找不到工作项：${needle}`);
    return row;
  }

  let parsedNumber: number | null = null;
  if (/^\d+$/.test(needle)) {
    parsedNumber = Number(needle);
  } else {
    const match = /^([A-Za-z0-9_-]+)-(\d+)$/.exec(needle);
    if (match && match[1]!.toUpperCase() === projectCode.toUpperCase()) {
      parsedNumber = Number(match[2]!);
    }
  }
  if (parsedNumber === null || !Number.isInteger(parsedNumber) || parsedNumber <= 0 || parsedNumber > MAX_PG_INT4) {
    throw new TbError(
      'INVALID_INPUT',
      `无法解析工作项引用：${needle}（支持 UUID、${projectCode}-12、12 或 ext:<externalKey>）`,
    );
  }
  const {
    rows: [row],
  } = await db.query<{ id: Id; number: number; version: number }>(
    'select id, number, version from work_items where project_id=$1 and number=$2',
    [projectId, parsedNumber],
  );
  if (!row) throw new TbError('NOT_FOUND', `找不到工作项：${needle}`);
  return row;
}

export async function resolveIterationRef(actor: Actor, projectId: Id, ref: string): Promise<Iteration> {
  const iterations = await listIterations(actor, projectId);
  const candidates: Candidate<Iteration>[] = iterations.map((iter) => ({
    id: iter.id,
    label: iter.name,
    aliases: [iter.name],
    value: iter,
  }));
  return resolveFromCandidates('迭代', ref, candidates).value!;
}

export async function resolveScopeRef(actor: Actor, projectId: Id, ref?: string): Promise<Scope> {
  if (!ref || !ref.trim() || ref.trim().toLowerCase() === 'backlog' || ref.trim() === '需求池') {
    return { kind: 'backlog' };
  }
  const iter = await resolveIterationRef(actor, projectId, ref);
  return { kind: 'iteration', iterationId: iter.id };
}

export function resolveStatusRefFromList(
  statuses: readonly Status[],
  ref: string,
  options?: { itemType?: ItemType },
): Status {
  const pool = options?.itemType ? statuses.filter((s) => s.applicableTypes.includes(options.itemType!)) : statuses;
  const candidates: Candidate<Status>[] = pool.map((s) => ({
    id: s.id,
    label: s.name,
    aliases: [s.name, localizedStatus(s.name, 'zh-CN'), localizedStatus(s.name, 'en')],
    value: s,
  }));
  return resolveFromCandidates('状态', ref, candidates, { caseInsensitive: true }).value!;
}

export async function resolveStatusRef(
  actor: Actor,
  projectId: Id,
  ref: string,
  options?: { itemType?: ItemType },
): Promise<Status> {
  const statuses = await listStatuses(actor, projectId);
  return resolveStatusRefFromList(statuses, ref, options);
}

export async function resolveStatusRefs(
  actor: Actor,
  projectId: Id,
  refs: readonly string[],
  options?: { itemType?: ItemType },
): Promise<Status[]> {
  if (refs.length === 0) return [];
  const statuses = await listStatuses(actor, projectId);
  return refs.map((ref) => resolveStatusRefFromList(statuses, ref, options));
}

export async function loadLoginsByUserIds(userIds: readonly Id[]): Promise<Map<Id, string>> {
  if (userIds.length === 0) return new Map();
  const { rows } = await db.query<{ id: Id; login: string }>(
    'select id, login from accounts where id = any($1::uuid[])',
    [userIds],
  );
  return new Map(rows.map((r) => [r.id, r.login]));
}

/** Resolves the base origin used to format web detail URLs for CLI output. */
export function resolveTbWebBaseUrl(ctx: Pick<TbCommandContext, 'baseUrl'>): string | null {
  if (ctx.baseUrl) return ctx.baseUrl.replace(/\/+$/, '');
  const envName = process.env.NODE_ENV ?? (process.env.ALLOW_INSECURE_LAN_HTTP === '1' ? 'production' : 'development');
  try {
    return configuredAppUrl(process.env.APP_BASE_URL, envName).origin;
  } catch {
    return null;
  }
}

/** Formats a work item's web detail URL when a valid base origin is configured. */
export function buildItemWebUrl(ctx: Pick<TbCommandContext, 'baseUrl'>, projectId: Id, itemId: Id): string | null {
  const baseUrl = resolveTbWebBaseUrl(ctx);
  return baseUrl ? `${baseUrl}/projects/${projectId}/items/${itemId}` : null;
}

export async function buildAssignableMemberCandidates(actor: Actor, projectId: Id): Promise<Candidate<Id>[]> {
  const members = await listProjectMembers(actor, projectId);
  const assignable = members.filter((m) => m.active && m.assignable);
  const logins = await loadLoginsByUserIds(assignable.map((m) => m.id));
  return assignable.map((m) => {
    const login = logins.get(m.id);
    return {
      id: m.id,
      label: login ? `${m.displayName} (${login})` : m.displayName,
      aliases: login ? [login, m.displayName] : [m.displayName],
      value: m.id,
    };
  });
}

export async function resolveAssigneeRef(actor: Actor, projectId: Id, ref: string): Promise<Id | null> {
  const trimmed = ref.trim();
  const lowered = trimmed.toLowerCase();
  if (!trimmed || lowered === 'none' || lowered === 'unassigned' || lowered === 'null' || trimmed === '未分配') {
    return null;
  }
  const candidates = await buildAssignableMemberCandidates(actor, projectId);
  return resolveFromCandidates('负责人', trimmed, candidates, { caseInsensitive: true }).value!;
}

export async function resolveAccountRef(
  actor: Actor,
  ref: string,
): Promise<{ id: Id; login: string; displayName: string }> {
  const accounts = await listWorkspaceAccounts(actor);
  const candidates: Candidate<{ id: Id; login: string; displayName: string }>[] = accounts.map((a) => ({
    id: a.id,
    label: `${a.displayName} (${a.login})`,
    aliases: [a.login, a.displayName],
    value: { id: a.id, login: a.login, displayName: a.displayName },
  }));
  return resolveFromCandidates('账号', ref, candidates, { caseInsensitive: true }).value!;
}

export async function resolveProjectMemberRef(
  actor: Actor,
  projectId: Id,
  ref: string,
): Promise<{ userId: Id; login: string; displayName: string }> {
  const members = await listProjectMembers(actor, projectId);
  const logins = await loadLoginsByUserIds(members.map((m) => m.id));
  const candidates: Candidate<{ userId: Id; login: string; displayName: string }>[] = members.map((m) => {
    const login = logins.get(m.id) ?? '';
    return {
      id: m.id,
      label: login ? `${m.displayName} (${login})` : m.displayName,
      aliases: login ? [login, m.displayName] : [m.displayName],
      value: { userId: m.id, login, displayName: m.displayName },
    };
  });
  return resolveFromCandidates('项目成员', ref, candidates, { caseInsensitive: true }).value!;
}

export async function resolveCustomFieldRef(actor: Actor, projectId: Id, ref: string): Promise<CustomFieldDef> {
  const defs = await listCustomFields(actor, projectId);
  const candidates: Candidate<CustomFieldDef>[] = defs.map((d) => ({
    id: d.id,
    label: d.name,
    aliases: [d.name],
    value: d,
  }));
  return resolveFromCandidates('自定义字段', ref, candidates).value!;
}

export function parseItemTypeValue(raw: string): ItemType {
  const lowered = raw.trim().toLowerCase();
  const map: Record<string, ItemType> = {
    task: 'task',
    任务: 'task',
    requirement: 'requirement',
    需求: 'requirement',
    defect: 'defect',
    缺陷: 'defect',
    bug: 'defect',
  };
  const resolved = map[lowered];
  if (resolved) return resolved;
  const parsed = itemTypeSchema.safeParse(lowered);
  if (parsed.success) return parsed.data;
  throw new TbError('INVALID_INPUT', `不支持的工作项类型：${raw}（支持 task/requirement/defect 或 任务/需求/缺陷）`);
}

export function parsePriorityValue(raw: string): Priority {
  const lowered = raw.trim().toLowerCase();
  const map: Record<string, Priority> = {
    low: 'low',
    低: 'low',
    normal: 'normal',
    普通: 'normal',
    medium: 'normal',
    中: 'normal',
    high: 'high',
    高: 'high',
    urgent: 'urgent',
    紧急: 'urgent',
  };
  const resolved = map[lowered];
  if (resolved) return resolved;
  const parsed = prioritySchema.safeParse(lowered);
  if (parsed.success) return parsed.data;
  throw new TbError('INVALID_INPUT', `不支持的优先级：${raw}（支持 low/normal/high/urgent 或 低/普通/高/紧急）`);
}

export function resolveCustomFieldValue(def: CustomFieldDef, raw: unknown): CustomFieldValue | null {
  if (raw === null || raw === undefined || raw === '') return null;
  switch (def.fieldType) {
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) throw new TbError('INVALID_INPUT', `自定义字段“${def.name}”需要数字值`);
      return n;
    }
    case 'single_select': {
      const optionCandidates: Candidate<string>[] = def.options.map((o) => ({
        id: o.id,
        label: o.label,
        aliases: [o.label],
        value: o.id,
      }));
      return resolveFromCandidates(`字段“${def.name}”选项`, String(raw), optionCandidates).value!;
    }
    case 'multi_select': {
      const rawItems = Array.isArray(raw)
        ? raw.map((x) => String(x))
        : String(raw)
            .split(/[、,，]/)
            .map((x) => x.trim())
            .filter(Boolean);
      const optionCandidates: Candidate<string>[] = def.options.map((o) => ({
        id: o.id,
        label: o.label,
        aliases: [o.label],
        value: o.id,
      }));
      const optionIds = [
        ...new Set(
          rawItems.map((item) => resolveFromCandidates(`字段“${def.name}”选项`, item, optionCandidates).value!),
        ),
      ];
      return optionIds.length > 0 ? optionIds : null;
    }
  }
}

export async function resolveCustomFieldPatch(
  actor: Actor,
  projectId: Id,
  rawFields: Record<string, unknown>,
  cached?: { defs?: CustomFieldDef[] },
): Promise<CustomFieldPatch> {
  const defs = cached?.defs ?? (await listCustomFields(actor, projectId));
  const fieldCandidates: Candidate<CustomFieldDef>[] = defs.map((d) => ({
    id: d.id,
    label: d.name,
    aliases: [d.name],
    value: d,
  }));
  const patch: CustomFieldPatch = {};
  for (const [key, rawVal] of Object.entries(rawFields)) {
    const def = resolveFromCandidates('自定义字段', key, fieldCandidates).value!;
    patch[def.id] = resolveCustomFieldValue(def, rawVal);
  }
  return patch;
}

export function parseTokenScope(raw: string | undefined): TokenScope {
  if (raw === undefined) return 'read_only';
  const parsed = tokenScopeSchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new TbError('INVALID_INPUT', `不支持的令牌权限：${raw}（仅支持 read_only | read_write）`);
  }
  return parsed.data;
}

export function resolveTokenExpiresAt(flags: Record<string, string | boolean>): string {
  const expiresAtFlag = getStringFlag(flags, 'expires-at');
  const expiresInDays = getIntFlag(flags, 'expires-in-days');
  if (expiresAtFlag !== undefined && expiresInDays !== undefined) {
    throw new TbError('INVALID_INPUT', '不能同时指定 --expires-in-days 与 --expires-at');
  }
  if (expiresAtFlag !== undefined) {
    return expiresAtFlag;
  }
  const days = expiresInDays ?? 90;
  if (days <= 0) {
    throw new TbError('INVALID_INPUT', '参数 --expires-in-days 必须是正整数');
  }
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

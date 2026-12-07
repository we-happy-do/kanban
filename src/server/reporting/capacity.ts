import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DomainError, idSchema, parse, postgresText, type Actor, type Id } from '@/shared/contracts';
import { db, transaction } from '../db';
import { lockWorkspace, requireActiveAccount, requireWorkspaceAdmin } from '../projects/access';
import type { CapacityResolver } from './analytics';
import type { MonthCapacityLookup } from './capacity-math';

export type WorkspaceCapacityDefaults = {
  defaultMonthlyCapacity: number;
  defaultWeeklyCapacity: number;
};

export type MonthCapacityOverride = {
  month: string;
  workingDays: number;
};

export type MemberMonthCapacityOverride = {
  userId: Id;
  month: string;
  availableDays: number;
  note: string;
};

export type MonthCapacitySnapshot = {
  defaults: WorkspaceCapacityDefaults;
  monthOverride: MonthCapacityOverride | null;
  effectiveCompanyDays: number;
  memberOverrides: Record<Id, MemberMonthCapacityOverride>;
};

export type SaveCapacityConfigInput = {
  month: string;
  defaults?: {
    defaultMonthlyCapacity?: number;
    defaultWeeklyCapacity?: number;
  };
  monthOverride?: {
    workingDays: number | null;
  };
  memberOverrides?: {
    userId: Id;
    availableDays: number | null;
    note?: string;
  }[];
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const twoDecimals = (n: number) => Math.round(n * 100) / 100 === n;

const monthSchema = z.string().regex(MONTH_RE);
const monthlyDaysSchema = z.number().finite().gt(0).max(31).refine(twoDecimals);
const weeklyDaysSchema = z.number().finite().gt(0).max(7).refine(twoDecimals);
const availableDaysSchema = z.number().finite().min(0).max(31).refine(twoDecimals);
const noteSchema = postgresText.trim().max(120);

const updateDefaultsSchema = z.object({
  defaultMonthlyCapacity: monthlyDaysSchema,
  defaultWeeklyCapacity: weeklyDaysSchema,
});

const partialDefaultsSchema = z
  .object({
    defaultMonthlyCapacity: monthlyDaysSchema.optional(),
    defaultWeeklyCapacity: weeklyDaysSchema.optional(),
  })
  .refine((v) => v.defaultMonthlyCapacity !== undefined || v.defaultWeeklyCapacity !== undefined);

const upsertMonthSchema = z.object({
  month: monthSchema,
  workingDays: monthlyDaysSchema.nullable(),
});

const upsertMemberMonthSchema = z.object({
  userId: idSchema,
  month: monthSchema,
  availableDays: availableDaysSchema.nullable(),
  note: noteSchema.optional(),
});

const saveCapacityConfigSchema = z.object({
  month: monthSchema,
  defaults: partialDefaultsSchema.optional(),
  monthOverride: z
    .object({
      workingDays: monthlyDaysSchema.nullable(),
    })
    .optional(),
  memberOverrides: z
    .array(
      z.object({
        userId: idSchema,
        availableDays: availableDaysSchema.nullable(),
        note: noteSchema.optional(),
      }),
    )
    .optional(),
});

type Queryer = Pick<typeof db, 'query'>;

type WorkspaceDefaultsRow = {
  defaultMonthlyCapacity: string | number;
  defaultWeeklyCapacity: string | number;
};

type MonthOverrideRow = {
  month: string;
  workingDays: string | number;
};

type MemberMonthOverrideRow = {
  userId: Id;
  month: string;
  availableDays: string | number;
  note: string;
};

async function queryWorkspaceDefaults(sql: Queryer = db): Promise<WorkspaceCapacityDefaults> {
  const { rows } = await sql.query<WorkspaceDefaultsRow>(
    `select default_monthly_capacity as "defaultMonthlyCapacity",
            default_weekly_capacity as "defaultWeeklyCapacity"
     from workspace
     where id = true`,
  );
  const row = rows[0];
  if (!row) {
    return { defaultMonthlyCapacity: 21, defaultWeeklyCapacity: 5 };
  }
  return {
    defaultMonthlyCapacity: Number(row.defaultMonthlyCapacity),
    defaultWeeklyCapacity: Number(row.defaultWeeklyCapacity),
  };
}

async function isActiveWorkspaceAdmin(actor: Actor, sql: Queryer = db): Promise<boolean> {
  if (actor.kind !== 'user') return false;
  const { rowCount } = await sql.query(
    `select 1
     from accounts
     where id = $1
       and workspace_admin
       and disabled_at is null
       and password_hash is not null`,
    [actor.userId],
  );
  return Boolean(rowCount);
}

async function canAdministerMemberCapacity(client: PoolClient, actor: Actor, targetUserId: Id): Promise<boolean> {
  if (actor.kind !== 'user') return false;
  if (await isActiveWorkspaceAdmin(actor, client)) return true;

  const { rowCount } = await client.query(
    `select 1
     from project_members pm_actor
     join accounts a_actor on a_actor.id = pm_actor.user_id
     join project_members pm_target on pm_target.project_id = pm_actor.project_id
     where pm_actor.user_id = $1
       and pm_actor.role = 'admin'
       and pm_actor.exited_at is null
       and a_actor.disabled_at is null
       and a_actor.password_hash is not null
       and pm_target.user_id = $2
       and pm_target.exited_at is null
     limit 1`,
    [actor.userId, targetUserId],
  );
  return Boolean(rowCount);
}

export async function loadCapacityResolver(
  months: readonly string[],
  userIds: readonly Id[],
): Promise<CapacityResolver> {
  const uniqueMonths = [...new Set(months)].filter((m) => MONTH_RE.test(m));
  const uniqueUserIds = [...new Set(userIds)];

  const [defaults, monthRes, memberRes] = await Promise.all([
    queryWorkspaceDefaults(),
    uniqueMonths.length > 0
      ? db.query<MonthOverrideRow>(
          `select month, working_days as "workingDays"
           from workspace_month_capacities
           where month = any($1::text[])`,
          [uniqueMonths],
        )
      : Promise.resolve({ rows: [] as MonthOverrideRow[] }),
    uniqueMonths.length > 0 && uniqueUserIds.length > 0
      ? db.query<MemberMonthOverrideRow>(
          `select user_id as "userId", month, available_days as "availableDays", note
           from member_month_capacities
           where month = any($1::text[])
             and user_id = any($2::uuid[])`,
          [uniqueMonths, uniqueUserIds],
        )
      : Promise.resolve({ rows: [] as MemberMonthOverrideRow[] }),
  ]);

  const monthOverrideMap = new Map<string, number>();
  for (const row of monthRes.rows) {
    monthOverrideMap.set(row.month, Number(row.workingDays));
  }

  const memberOverrideMap = new Map<Id, Map<string, number>>();
  for (const row of memberRes.rows) {
    let byMonth = memberOverrideMap.get(row.userId);
    if (!byMonth) {
      byMonth = new Map<string, number>();
      memberOverrideMap.set(row.userId, byMonth);
    }
    byMonth.set(row.month, Number(row.availableDays));
  }

  const lookupCompany: MonthCapacityLookup = (month) => {
    const companyOverride = monthOverrideMap.get(month);
    if (companyOverride !== undefined) {
      return { effectiveDays: companyOverride, hasOverride: true };
    }
    return { effectiveDays: defaults.defaultMonthlyCapacity, hasOverride: false };
  };

  const lookupForMember = (userId: Id): MonthCapacityLookup => {
    const userOverrides = memberOverrideMap.get(userId);
    return (month) => {
      const memberOverride = userOverrides?.get(month);
      if (memberOverride !== undefined) {
        return { effectiveDays: memberOverride, hasOverride: true };
      }
      return lookupCompany(month);
    };
  };

  return {
    defaultMonthlyDays: defaults.defaultMonthlyCapacity,
    defaultWeeklyDays: defaults.defaultWeeklyCapacity,
    lookupForMember,
    lookupCompany,
  };
}

export async function getMonthCapacitySnapshot(
  actor: Actor,
  month: string,
  memberIds: readonly Id[],
): Promise<MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] }> {
  const validMonth = parse(monthSchema, month);
  const validMemberIds = [...new Set(parse(z.array(idSchema), [...memberIds]))];

  const [defaults, monthRes, memberRes, isWorkspaceAdmin] = await Promise.all([
    queryWorkspaceDefaults(),
    db.query<MonthOverrideRow>(
      `select month, working_days as "workingDays"
       from workspace_month_capacities
       where month = $1`,
      [validMonth],
    ),
    validMemberIds.length > 0
      ? db.query<MemberMonthOverrideRow>(
          `select user_id as "userId", month, available_days as "availableDays", note
           from member_month_capacities
           where month = $1
             and user_id = any($2::uuid[])`,
          [validMonth, validMemberIds],
        )
      : Promise.resolve({ rows: [] as MemberMonthOverrideRow[] }),
    isActiveWorkspaceAdmin(actor),
  ]);

  const monthRow = monthRes.rows[0];
  const monthOverride: MonthCapacityOverride | null = monthRow
    ? { month: monthRow.month, workingDays: Number(monthRow.workingDays) }
    : null;
  const effectiveCompanyDays = monthOverride ? monthOverride.workingDays : defaults.defaultMonthlyCapacity;

  const memberOverrides: Record<Id, MemberMonthCapacityOverride> = {};
  for (const row of memberRes.rows) {
    memberOverrides[row.userId] = {
      userId: row.userId,
      month: row.month,
      availableDays: Number(row.availableDays),
      note: row.note,
    };
  }

  let editableMemberIds: Id[] = [];
  if (actor.kind === 'user' && validMemberIds.length > 0) {
    if (isWorkspaceAdmin) {
      const { rows } = await db.query<{ id: Id }>(
        `select id from accounts where id = any($1::uuid[]) and disabled_at is null`,
        [validMemberIds],
      );
      const activeSet = new Set(rows.map((r) => r.id));
      editableMemberIds = validMemberIds.filter((id) => activeSet.has(id));
    } else {
      const { rows } = await db.query<{ userId: Id }>(
        `select distinct pm_target.user_id as "userId"
         from project_members pm_actor
         join accounts a_actor on a_actor.id = pm_actor.user_id
         join project_members pm_target on pm_target.project_id = pm_actor.project_id
         join accounts a_target on a_target.id = pm_target.user_id
         where pm_actor.user_id = $1
           and pm_actor.role = 'admin'
           and pm_actor.exited_at is null
           and a_actor.disabled_at is null
           and a_actor.password_hash is not null
           and pm_target.user_id = any($2::uuid[])
           and pm_target.exited_at is null
           and a_target.disabled_at is null`,
        [actor.userId, validMemberIds],
      );
      const editableSet = new Set(rows.map((r) => r.userId));
      editableMemberIds = validMemberIds.filter((id) => editableSet.has(id));
    }
  }

  return {
    defaults,
    monthOverride,
    effectiveCompanyDays,
    memberOverrides,
    canEditWorkspace: isWorkspaceAdmin,
    editableMemberIds,
  };
}

async function applyWorkspaceCapacityDefaults(
  client: PoolClient,
  actor: Actor,
  input: z.infer<typeof partialDefaultsSchema>,
): Promise<WorkspaceCapacityDefaults> {
  await requireWorkspaceAdmin(actor, client);
  const {
    rows: [row],
  } = await client.query<WorkspaceDefaultsRow>(
    `update workspace
     set default_monthly_capacity = coalesce($1, default_monthly_capacity),
         default_weekly_capacity = coalesce($2, default_weekly_capacity)
     where id = true
     returning default_monthly_capacity as "defaultMonthlyCapacity",
               default_weekly_capacity as "defaultWeeklyCapacity"`,
    [input.defaultMonthlyCapacity ?? null, input.defaultWeeklyCapacity ?? null],
  );
  return {
    defaultMonthlyCapacity: Number(row.defaultMonthlyCapacity),
    defaultWeeklyCapacity: Number(row.defaultWeeklyCapacity),
  };
}

async function applyWorkspaceMonthCapacity(
  client: PoolClient,
  actor: Actor,
  input: z.infer<typeof upsertMonthSchema>,
): Promise<MonthCapacityOverride | null> {
  await requireWorkspaceAdmin(actor, client);
  if (input.workingDays === null) {
    await client.query(`delete from workspace_month_capacities where month = $1`, [input.month]);
    return null;
  }
  const actorUserId = actor.kind === 'user' ? actor.userId : null;
  const {
    rows: [row],
  } = await client.query<MonthOverrideRow>(
    `insert into workspace_month_capacities (month, working_days, updated_by, updated_at)
     values ($1, $2, $3, clock_timestamp())
     on conflict (month) do update
       set working_days = excluded.working_days,
           updated_by = excluded.updated_by,
           updated_at = clock_timestamp()
     returning month, working_days as "workingDays"`,
    [input.month, input.workingDays, actorUserId],
  );
  return {
    month: row.month,
    workingDays: Number(row.workingDays),
  };
}

async function applyMemberMonthCapacity(
  client: PoolClient,
  actor: Actor,
  input: z.infer<typeof upsertMemberMonthSchema>,
): Promise<MemberMonthCapacityOverride | null> {
  if (!(await canAdministerMemberCapacity(client, actor, input.userId))) {
    throw new DomainError('forbidden');
  }
  await requireActiveAccount(client, input.userId);
  if (input.availableDays === null) {
    await client.query(`delete from member_month_capacities where user_id = $1 and month = $2`, [
      input.userId,
      input.month,
    ]);
    return null;
  }
  const actorUserId = actor.kind === 'user' ? actor.userId : null;
  const {
    rows: [row],
  } = await client.query<MemberMonthOverrideRow>(
    `insert into member_month_capacities (user_id, month, available_days, note, updated_by, updated_at)
     values ($1, $2, $3, $4, $5, clock_timestamp())
     on conflict (user_id, month) do update
       set available_days = excluded.available_days,
           note = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = clock_timestamp()
     returning user_id as "userId", month, available_days as "availableDays", note`,
    [input.userId, input.month, input.availableDays, input.note ?? '', actorUserId],
  );
  return {
    userId: row.userId,
    month: row.month,
    availableDays: Number(row.availableDays),
    note: row.note,
  };
}

export async function updateWorkspaceCapacityDefaults(
  actor: Actor,
  raw: { defaultMonthlyCapacity: number; defaultWeeklyCapacity: number },
): Promise<WorkspaceCapacityDefaults> {
  const input = parse(updateDefaultsSchema, raw);
  return transaction(async (client) => {
    await lockWorkspace(client);
    return applyWorkspaceCapacityDefaults(client, actor, input);
  });
}

export async function upsertWorkspaceMonthCapacity(
  actor: Actor,
  raw: { month: string; workingDays: number | null },
): Promise<MonthCapacityOverride | null> {
  const input = parse(upsertMonthSchema, raw);
  return transaction(async (client) => {
    await lockWorkspace(client);
    return applyWorkspaceMonthCapacity(client, actor, input);
  });
}

export async function upsertMemberMonthCapacity(
  actor: Actor,
  raw: { userId: Id; month: string; availableDays: number | null; note?: string },
): Promise<MemberMonthCapacityOverride | null> {
  const input = parse(upsertMemberMonthSchema, raw);
  return transaction(async (client) => {
    await lockWorkspace(client);
    return applyMemberMonthCapacity(client, actor, input);
  });
}

export async function saveCapacityConfig(actor: Actor, raw: SaveCapacityConfigInput): Promise<void> {
  const input = parse(saveCapacityConfigSchema, raw);
  await transaction(async (client) => {
    await lockWorkspace(client);
    if (input.defaults) {
      await applyWorkspaceCapacityDefaults(client, actor, input.defaults);
    }
    if (input.monthOverride !== undefined) {
      await applyWorkspaceMonthCapacity(client, actor, {
        month: input.month,
        workingDays: input.monthOverride.workingDays,
      });
    }
    if (input.memberOverrides) {
      for (const entry of input.memberOverrides) {
        await applyMemberMonthCapacity(client, actor, {
          userId: entry.userId,
          month: input.month,
          availableDays: entry.availableDays,
          note: entry.note,
        });
      }
    }
  });
}

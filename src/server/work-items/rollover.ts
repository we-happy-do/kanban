import { z } from 'zod';
import {
  DomainError,
  idSchema,
  parse,
  type Actor,
  type Id,
  type ItemType,
  type Scope,
  type StatusColor,
} from '@/shared/contracts';
import { db, transaction } from '../db';
import { lockProject, requireProject } from '../projects/access';
import { moveItemsInTx } from './commands';
import { saveIterationInTx } from './settings';
import { versionSchema, type Iteration } from './types';

export type RolloverCandidate = {
  id: Id;
  number: number;
  title: string;
  type: ItemType;
  statusName: string;
  statusColor: StatusColor | null;
  assigneeName: string | null;
  dueDate: string | null;
  version: number;
};

export type RolloverPreview = {
  iteration: Iteration;
  completedCount: number;
  incompleteCount: number;
  completionRate: number | null;
  candidates: RolloverCandidate[];
  targetIterations: Iteration[];
  suggestedTarget: { kind: 'iteration'; iterationId: Id } | { kind: 'backlog' };
};

export type RolloverTarget =
  | { kind: 'backlog' }
  | { kind: 'iteration'; iterationId: Id }
  | { kind: 'new_iteration'; name: string; startsOn: string; endsOn: string };

export type RolloverInput = {
  sourceIterationId: Id;
  selected: Array<{ id: Id; version: number }>;
  target: RolloverTarget;
  archiveSource: boolean;
};

export type RolloverResult = {
  moved: number;
  targetScope: Scope;
  createdIteration: Iteration | null;
  sourceArchived: boolean;
};

type IterationRow = Omit<Iteration, 'archivedAt'> & { archivedAt: Date | null };
const iterationColumns = `id,name,starts_on::text as "startsOn",ends_on::text as "endsOn",archived_at as "archivedAt"`;
const mapIteration = (row: IterationRow): Iteration => ({ ...row, archivedAt: row.archivedAt?.toISOString() ?? null });

const rolloverTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('backlog') }),
  z.object({ kind: z.literal('iteration'), iterationId: idSchema }),
  z
    .object({
      kind: z.literal('new_iteration'),
      name: z.string().trim().min(1).max(120),
      startsOn: z.iso.date(),
      endsOn: z.iso.date(),
    })
    .refine((x) => x.endsOn >= x.startsOn, '结束日期不能早于开始日期'),
]);

const rolloverInputSchema = z.object({
  sourceIterationId: idSchema,
  selected: z.array(z.object({ id: idSchema, version: versionSchema })).max(1000),
  target: rolloverTargetSchema,
  archiveSource: z.boolean(),
});

export async function getRolloverPreview(actor: Actor, projectId: Id, sourceIterationId: Id): Promise<RolloverPreview> {
  await requireProject(actor, projectId, 'admin');
  if (!idSchema.safeParse(sourceIterationId).success) throw new DomainError('not_found');

  const {
    rows: [sourceRow],
  } = await db.query<IterationRow>(`select ${iterationColumns} from iterations where project_id=$1 and id=$2`, [
    projectId,
    sourceIterationId,
  ]);
  if (!sourceRow) throw new DomainError('not_found');
  if (sourceRow.archivedAt) throw new DomainError('conflict', '该迭代已归档，无法执行结转');
  const iteration = mapIteration(sourceRow);

  const [countsResult, candidatesResult, targetsResult] = await Promise.all([
    db.query<{ completedCount: string; incompleteCount: string }>(
      `select
        count(*) filter (where s.category='completed')::text as "completedCount",
        count(*) filter (where s.category<>'completed')::text as "incompleteCount"
      from work_items w
      join statuses s on s.project_id=w.project_id and s.id=w.status_id
      where w.project_id=$1 and w.iteration_id=$2 and w.archived_at is null`,
      [projectId, sourceIterationId],
    ),
    db.query<RolloverCandidate>(
      `select
        w.id,
        w.number,
        w.title,
        w.type,
        s.name as "statusName",
        s.color as "statusColor",
        a.display_name as "assigneeName",
        w.due_date::text as "dueDate",
        w.version
      from work_items w
      join statuses s on s.project_id=w.project_id and s.id=w.status_id
      left join accounts a on a.id=w.assignee_id
      where w.project_id=$1 and w.iteration_id=$2 and w.archived_at is null and s.category<>'completed'
      order by w.number asc`,
      [projectId, sourceIterationId],
    ),
    db.query<IterationRow>(
      `select ${iterationColumns} from iterations
      where project_id=$1 and id<>$2 and archived_at is null
      order by starts_on asc, id asc`,
      [projectId, sourceIterationId],
    ),
  ]);

  const completedCount = Number(countsResult.rows[0]?.completedCount ?? 0);
  const incompleteCount = Number(countsResult.rows[0]?.incompleteCount ?? 0);
  const total = completedCount + incompleteCount;
  const completionRate = total === 0 ? null : completedCount / total;
  const targetIterations = targetsResult.rows.map(mapIteration);
  const nextIteration = targetIterations.find((iter) => iter.startsOn > iteration.startsOn);
  const suggestedTarget: RolloverPreview['suggestedTarget'] = nextIteration
    ? { kind: 'iteration', iterationId: nextIteration.id }
    : { kind: 'backlog' };

  return {
    iteration,
    completedCount,
    incompleteCount,
    completionRate,
    candidates: candidatesResult.rows,
    targetIterations,
    suggestedTarget,
  };
}

export async function rolloverIteration(actor: Actor, projectId: Id, raw: RolloverInput): Promise<RolloverResult> {
  const input = parse(rolloverInputSchema, raw);

  const versions = new Map<Id, number>();
  for (const item of input.selected) {
    const existing = versions.get(item.id);
    if (existing !== undefined && existing !== item.version) {
      throw new DomainError('invalid');
    }
    versions.set(item.id, item.version);
  }
  const selectedIds = [...versions.keys()];

  if (selectedIds.length === 0 && !input.archiveSource) {
    throw new DomainError('invalid', '请至少选择一个待结转工作项或勾选归档当前迭代');
  }
  if (input.target.kind === 'iteration' && input.target.iterationId === input.sourceIterationId) {
    throw new DomainError('invalid', '目标迭代不能与当前迭代相同');
  }

  return transaction(async (client) => {
    await lockProject(client, actor, projectId, 'admin');

    const lockIterationIds =
      selectedIds.length > 0 && input.target.kind === 'iteration'
        ? [input.sourceIterationId, input.target.iterationId].sort()
        : [input.sourceIterationId];

    const { rows: lockedIterations } = await client.query<{ id: Id; archivedAt: Date | null }>(
      `select id, archived_at as "archivedAt" from iterations
      where project_id=$1 and id=any($2::uuid[])
      order by id
      for update`,
      [projectId, lockIterationIds],
    );
    const lockedById = new Map(lockedIterations.map((row) => [row.id, row]));

    const sourceRow = lockedById.get(input.sourceIterationId);
    if (!sourceRow) throw new DomainError('not_found');
    if (sourceRow.archivedAt) throw new DomainError('conflict', '当前迭代已归档，无法执行结转');

    if (selectedIds.length > 0 && input.target.kind === 'iteration') {
      const targetRow = lockedById.get(input.target.iterationId);
      if (!targetRow) throw new DomainError('not_found');
      if (targetRow.archivedAt) throw new DomainError('conflict', '目标迭代已归档，请选择其他未归档迭代');
    }

    let moved = 0;
    let createdIteration: Iteration | null = null;
    let targetScope: Scope =
      input.target.kind === 'iteration'
        ? { kind: 'iteration', iterationId: input.target.iterationId }
        : { kind: 'backlog' };

    if (selectedIds.length > 0) {
      if (input.target.kind === 'new_iteration') {
        createdIteration = await saveIterationInTx(client, projectId, {
          name: input.target.name,
          startsOn: input.target.startsOn,
          endsOn: input.target.endsOn,
        });
        targetScope = { kind: 'iteration', iterationId: createdIteration.id };
      }

      const moveResult = await moveItemsInTx(client, actor, projectId, {
        ids: selectedIds,
        source: { kind: 'iteration', iterationId: input.sourceIterationId },
        target: targetScope,
        versions,
        requireIncomplete: true,
      });
      moved = moveResult.moved;
    }

    if (input.archiveSource) {
      await client.query('update iterations set archived_at=clock_timestamp() where project_id=$1 and id=$2', [
        projectId,
        input.sourceIterationId,
      ]);
    }

    return {
      moved,
      targetScope,
      createdIteration,
      sourceArchived: input.archiveSource,
    };
  });
}

import { DomainError, type Actor, type Id } from '@/shared/contracts';
import { db } from '../db';
import { type ProjectDbRow, type ProjectRef, mapProjectRow, projectColumnsWithAlias, requireProject } from './access';

export type ProjectCardSummary = ProjectRef & {
  isFavorite: boolean;
  openItemCount: number;
  totalItemCount: number;
  completedItemCount: number;
  activeIterationName: string | null;
  memberCount: number;
  canAdmin: boolean;
};

type ProjectCardRow = ProjectDbRow & {
  isFavorite: boolean;
  openItemCount: number;
  totalItemCount: number;
  completedItemCount: number;
  activeIterationName: string | null;
  memberCount: number;
  canAdmin: boolean;
};

export async function listProjectCards(actor: Actor): Promise<ProjectCardSummary[]> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');

  const { rows } = await db.query<ProjectCardRow>(
    `select
       ${projectColumnsWithAlias('p')},
       (f.project_id is not null) as "isFavorite",
       coalesce(work_item_counts.open_cnt, 0)::int as "openItemCount",
       coalesce(work_item_counts.total_cnt, 0)::int as "totalItemCount",
       coalesce(work_item_counts.completed_cnt, 0)::int as "completedItemCount",
       active_iter.name as "activeIterationName",
       coalesce(members.cnt, 0)::int as "memberCount",
       (m.role = 'admin') as "canAdmin"
     from projects p
     join project_members m on m.project_id = p.id
     join accounts a on a.id = m.user_id
     left join project_favorites f on f.project_id = p.id and f.user_id = $1
     left join lateral (
       select
         count(*)::int as total_cnt,
         count(*) filter (where s.category = 'completed')::int as completed_cnt,
         count(*) filter (where s.category <> 'completed')::int as open_cnt
       from work_items w
       join statuses s on s.project_id = w.project_id and s.id = w.status_id
       where w.project_id = p.id and w.archived_at is null
     ) work_item_counts on true
     left join lateral (
       select i.name
       from iterations i
       where i.project_id = p.id and i.archived_at is null
       order by i.starts_on desc, i.id asc
       limit 1
     ) active_iter on true
     left join lateral (
       select count(*)::int as cnt
       from project_members pm
       join accounts pa on pa.id = pm.user_id
       where pm.project_id = p.id and pm.exited_at is null and pa.disabled_at is null
     ) members on true
     where m.user_id = $1
       and m.exited_at is null
       and a.disabled_at is null
       and a.password_hash is not null
     order by p.archived_at is not null asc, (f.project_id is not null) desc, p.code asc`,
    [actor.userId],
  );

  return rows.map((row) => ({
    ...mapProjectRow(row),
    isFavorite: row.isFavorite,
    openItemCount: row.openItemCount,
    totalItemCount: row.totalItemCount,
    completedItemCount: row.completedItemCount,
    activeIterationName: row.activeIterationName,
    memberCount: row.memberCount,
    canAdmin: row.canAdmin,
  }));
}

export async function setProjectFavorite(actor: Actor, projectId: Id, favorite: boolean): Promise<void> {
  if (actor.kind !== 'user') throw new DomainError('forbidden');
  await requireProject(actor, projectId, 'read');
  if (favorite) {
    await db.query(
      `insert into project_favorites(user_id, project_id) values ($1, $2) on conflict (user_id, project_id) do nothing`,
      [actor.userId, projectId],
    );
  } else {
    await db.query('delete from project_favorites where user_id=$1 and project_id=$2', [actor.userId, projectId]);
  }
}

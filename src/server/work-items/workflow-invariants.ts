import type { PoolClient } from 'pg';
import { DomainError, itemTypeSchema, statusCategorySchema, type Id } from '@/shared/contracts';

export const typeDefaultsFrom = `from unnest($2::text[]) as types(item_type)
  left join project_type_defaults d on d.project_id=$1 and d.item_type=types.item_type
  left join statuses legacy on legacy.project_id=$1 and legacy.is_default`;

/** 校验项目内每个工作项类型均保留三种语义分类的启用状态及有效的默认未开始状态。 */
export async function assertWorkflowInvariants(client: PoolClient, projectId: Id): Promise<void> {
  const missing = await client.query(
    `select 1 from unnest($2::text[]) as types(item_type)
    cross join unnest($3::text[]) as categories(category)
    where not exists (select 1 from statuses s where s.project_id=$1 and s.enabled
      and s.category=categories.category and types.item_type=any(s.applicable_types)) limit 1`,
    [projectId, itemTypeSchema.options, statusCategorySchema.options],
  );
  if (missing.rowCount) throw new DomainError('conflict', '每个类型的每种语义分类须至少保留一个启用状态');
  const invalid = await client.query(
    `select 1 ${typeDefaultsFrom}
    left join statuses s on s.project_id=$1 and s.id=coalesce(d.status_id,legacy.id)
    where s.id is null or not s.enabled or s.category<>'unstarted' or not types.item_type=any(s.applicable_types)
    or (types.item_type='task' and not s.is_default) limit 1`,
    [projectId, itemTypeSchema.options],
  );
  if (invalid.rowCount) throw new DomainError('conflict', '每个类型须保留适用且启用的默认未开始状态');
}

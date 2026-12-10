import { z } from 'zod';
import { configuredAppUrl } from '../accounts/auth';
import {
  dateRangeSchema,
  DomainError,
  idSchema,
  parse,
  scopeSchema,
  typeFilterSchema,
  type Actor,
  type Id,
} from '@/shared/contracts';
import { getProject, listProjectMembers, listVisibleProjects, type ProjectRef } from '../projects/access';
import { getIterationAnalytics } from '../reporting/analytics';
import { getIterationChangeSummary, listChanges } from '../reporting/changes';
import { getIterationMemberStats } from '../reporting/members';
import { changeCategorySchema, categories } from '../reporting/types';
import { defaultView, queryTable } from '../views/queries';
import { getItem } from '../work-items/commands';
import { listItemComments, loadChecklistProgress } from '../work-items/comments';
import { listCustomFields, loadItemFieldValues } from '../work-items/custom-fields';
import type { ItemSnapshot } from '../work-items/events';
import { loadHierarchySummaries, type ItemProgress } from '../work-items/hierarchy';
import { listItemLinks, loadBlockedByCounts } from '../work-items/links';
import { listIterations, requireScope } from '../work-items/settings';
import {
  sameScope,
  type CustomFieldDef,
  type CustomFieldType,
  type CustomFieldValue,
  type WorkItem,
} from '../work-items/types';
import { formatCustomFieldDisplay } from '@/shared/view-config';

const project = z.object({ projectId: idSchema });
const iteration = project.extend({ iterationId: idSchema, type: typeFilterSchema.optional() });
const scoped = project.extend({ scope: scopeSchema });
const cursor = z.string().min(1).max(8192).optional();
const analyticsPeriodSchema = z.enum(['iteration', 'month', 'week']);
const isoMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const readInputs = {
  list_projects: z.strictObject({}),
  list_iterations: project,
  list_items: scoped.extend({
    itemId: idSchema.optional(),
    cursor,
    search: z.string().max(240).optional(),
    type: typeFilterSchema.optional(),
    archived: z.boolean().optional(),
  }),
  list_item_comments: project.extend({ itemId: idSchema, cursor }),
  list_item_links: project.extend({ itemId: idSchema }),
  get_iteration_member_stats: iteration,
  get_iteration_analytics: iteration.extend({
    period: analyticsPeriodSchema.optional(),
    month: isoMonthSchema.optional(),
    week: z.iso.date().optional(),
    tz: z.string().min(1).max(100).optional(),
  }),
  list_changes: scoped.extend({
    ...dateRangeSchema.shape,
    type: typeFilterSchema.optional(),
    category: changeCategorySchema.optional(),
    cursor,
  }),
  get_iteration_change_summary: iteration.extend(dateRangeSchema.shape),
} as const;
export type ReadOperation = keyof typeof readInputs;

const link = (pathname: string) => new URL(pathname, configuredAppUrl()).href;
const itemLink = (p: Id, w: Id) => link(`/projects/${p}/items/${w}`);
const scopeLink = (p: Id) => link(`/projects/${p}`);
function assignee(id: Id | null, displayName: string | null) {
  return id === null ? null : { id, displayName };
}
const emptyProgress: ItemProgress = { completed: 0, total: 0 };

type ProjectedCustomField = {
  fieldId: Id;
  name: string;
  type: CustomFieldType;
  value: CustomFieldValue;
  displayValue: string;
};

function projectCustomFields(
  defs: readonly CustomFieldDef[],
  values: Record<Id, CustomFieldValue> | undefined,
): ProjectedCustomField[] {
  if (!values) return [];
  const result: ProjectedCustomField[] = [];
  for (const def of defs) {
    const value = values[def.id];
    if (value === undefined) continue;
    result.push({
      fieldId: def.id,
      name: def.name,
      type: def.fieldType,
      value,
      displayValue: formatCustomFieldDisplay(def, value),
    });
  }
  return result;
}

function workItem(
  p: ProjectRef,
  w: WorkItem,
  displayName: string | null,
  childProgress: ItemProgress | null,
  checklistProgress: ItemProgress,
  customFields: ProjectedCustomField[],
  blockedByCount: number,
  estimateRolledUp = false,
) {
  return {
    id: w.id,
    projectId: p.id,
    number: w.number,
    shortNumber: `${p.code}-${w.number}`,
    title: w.title,
    type: w.type,
    statusId: w.statusId,
    statusCategory: w.statusCategory,
    assignee: assignee(w.assigneeId, displayName),
    priority: w.priority,
    startDate: w.startDate,
    dueDate: w.dueDate,
    estimateDays: w.estimateDays,
    estimateRolledUp,
    scope: w.scope,
    parentId: w.parentId,
    childProgress,
    checklistProgress,
    blockedByCount,
    customFields,
    archivedAt: w.archivedAt,
    createdAt: w.createdAt,
    url: itemLink(p.id, w.id),
  };
}
function snapshot(snapshot: ItemSnapshot | null, displayName: string | null) {
  return (
    snapshot && {
      scope: snapshot.scope,
      type: snapshot.type,
      statusId: snapshot.statusId,
      statusCategory: snapshot.statusCategory,
      assignee: assignee(snapshot.assigneeId, displayName),
      archivedAt: snapshot.archivedAt,
    }
  );
}

export async function read(operation: ReadOperation, actor: Actor, raw: unknown): Promise<Record<string, unknown>> {
  switch (operation) {
    case 'list_projects': {
      parse(readInputs.list_projects, raw);
      return {
        items: (await listVisibleProjects(actor)).map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          archivedAt: p.archivedAt,
          url: scopeLink(p.id),
        })),
      };
    }
    case 'list_iterations': {
      const { projectId } = parse(readInputs.list_iterations, raw);
      const items = await listIterations(actor, projectId);
      return {
        projectId,
        items: items.map((i) => ({
          id: i.id,
          name: i.name,
          startsOn: i.startsOn,
          endsOn: i.endsOn,
          archivedAt: i.archivedAt,
          url: link(`/projects/${projectId}?scope=${i.id}`),
        })),
      };
    }
    case 'list_items': {
      const { projectId, scope, itemId, search, archived, cursor, type } = parse(readInputs.list_items, raw);
      const p = await getProject(actor, projectId);
      if (itemId) {
        await requireScope(p.id, scope);
        const w = await getItem(actor, p.id, itemId);
        if (!sameScope(scope, w.scope)) throw new DomainError('not_found');
        const [members, hierarchies, checklists, customFieldDefs, customFieldValues, blockedByCounts] =
          await Promise.all([
            w.assigneeId ? listProjectMembers(actor, p.id) : Promise.resolve([]),
            loadHierarchySummaries(actor, p.id, [w.id]),
            loadChecklistProgress(actor, p.id, [w.id]),
            listCustomFields(actor, p.id),
            loadItemFieldValues(actor, p.id, [w.id]),
            loadBlockedByCounts(actor, p.id, [w.id]),
          ]);
        const summary = hierarchies.get(w.id);
        const estimateRolledUp = Boolean(summary?.hasActiveChildren);
        const effectiveItem = estimateRolledUp ? { ...w, estimateDays: summary?.activeChildEstimateSum ?? null } : w;
        return {
          projectId: p.id,
          scope,
          items: [
            workItem(
              p,
              effectiveItem,
              members.find((m) => m.id === w.assigneeId)?.displayName ?? null,
              summary?.childProgress ?? null,
              checklists.get(w.id) ?? emptyProgress,
              projectCustomFields(customFieldDefs, customFieldValues.get(w.id)),
              blockedByCounts.get(w.id) ?? 0,
              estimateRolledUp,
            ),
          ],
          nextCursor: null,
        };
      }
      const customFieldDefs = await listCustomFields(actor, p.id);
      const page = await queryTable(actor, p.id, scope, {
        config: { ...defaultView, filters: type && type !== 'all' ? { types: [type] } : {} },
        search,
        archived,
        cursor,
        defs: customFieldDefs,
      });
      if (page.kind !== 'flat') throw new Error('Expected flat work-item page');
      const checklists = await loadChecklistProgress(
        actor,
        p.id,
        page.items.map((row) => row.id),
      );
      return {
        projectId: p.id,
        scope,
        items: page.items.map((row) =>
          workItem(
            p,
            row,
            row.assigneeName,
            row.childProgress,
            checklists.get(row.id) ?? emptyProgress,
            projectCustomFields(customFieldDefs, row.customFields),
            row.blockedByCount,
            row.estimateRolledUp,
          ),
        ),
        nextCursor: page.nextCursor,
      };
    }
    case 'list_item_comments': {
      const { projectId, itemId, cursor } = parse(readInputs.list_item_comments, raw);
      const { items, nextCursor } = await listItemComments(actor, projectId, itemId, { cursor });
      return {
        projectId,
        itemId,
        items: items.map((comment) => ({
          id: comment.id,
          author: { id: comment.author.id, displayName: comment.author.displayName },
          body: comment.body,
          mentionedUserIds: comment.mentionedUserIds,
          createdAt: comment.createdAt,
          updatedAt: comment.updatedAt,
        })),
        nextCursor,
      };
    }
    case 'list_item_links': {
      const { projectId, itemId } = parse(readInputs.list_item_links, raw);
      const items = await listItemLinks(actor, projectId, itemId);
      return {
        projectId,
        itemId,
        items: items.map((entry) => ({
          id: entry.id,
          linkType: entry.linkType,
          direction: entry.direction,
          target: {
            id: entry.target.id,
            number: entry.target.number,
            shortNumber: entry.target.shortNumber,
            title: entry.target.title,
            type: entry.target.type,
            statusId: entry.target.statusId,
            statusCategory: entry.target.statusCategory,
            scope: entry.target.scope,
            archivedAt: entry.target.archivedAt,
            url: itemLink(projectId, entry.target.id),
          },
          createdAt: entry.createdAt,
        })),
      };
    }
    case 'get_iteration_member_stats': {
      const { projectId, iterationId, type } = parse(readInputs.get_iteration_member_stats, raw);
      const stats = await getIterationMemberStats(actor, projectId, iterationId, type);
      return {
        projectId: stats.projectId,
        scope: stats.scope,
        type: stats.type,
        members: stats.members.map((m) => ({
          assigneeId: m.assigneeId,
          displayName: m.displayName,
          active: m.active,
          total: m.total,
          completed: m.completed,
          open: m.open,
          rate: m.rate,
          estimateDays: m.estimateDays,
        })),
        url: link(`/projects/${projectId}/stats?scope=${iterationId}&type=${stats.type}`),
      };
    }
    case 'get_iteration_analytics': {
      const { projectId, iterationId, period, month, week, type, tz } = parse(readInputs.get_iteration_analytics, raw);
      const analytics = await getIterationAnalytics(actor, projectId, iterationId, {
        period,
        month,
        week,
        type,
        tz,
      });
      const urlQuery = new URLSearchParams({
        scope: iterationId,
        period: analytics.period,
        type: analytics.type,
      });
      if (analytics.period === 'month' && analytics.range.month) {
        urlQuery.set('month', analytics.range.month);
      } else if (analytics.period === 'week' && analytics.range.weekStart) {
        urlQuery.set('week', analytics.range.weekStart);
      }
      return {
        projectId: analytics.projectId,
        iterationId: analytics.iteration.id,
        period: analytics.period,
        range: {
          startDate: analytics.range.startDate,
          endDate: analytics.range.endDate,
          label: analytics.range.label,
          month: analytics.range.month,
          weekStart: analytics.range.weekStart,
          previousRange: analytics.range.previousRange
            ? {
                startDate: analytics.range.previousRange.startDate,
                endDate: analytics.range.previousRange.endDate,
                label: analytics.range.previousRange.label,
              }
            : null,
        },
        type: analytics.type,
        timezone: analytics.tz,
        url: link(`/projects/${projectId}/stats?${urlQuery}`),
        kpis: {
          plannedDays: analytics.kpis.plannedDays,
          completedDays: analytics.kpis.completedDays,
          openDays: analytics.kpis.openDays,
          overdueDays: analytics.kpis.overdueDays,
          deliveredDays: analytics.kpis.deliveredDays,
          previousDeliveredDays: analytics.kpis.previousDeliveredDays,
          unscheduledCount: analytics.alerts.unscheduledCount,
          unestimatedCount: analytics.alerts.unestimatedCount,
        },
        statusBreakdown: analytics.statusBreakdown.map((slice) => ({
          key: slice.key,
          label: slice.label,
          count: slice.count,
          days: slice.days,
        })),
        typeBreakdown: {
          mode: analytics.typeBreakdown.mode,
          slices: analytics.typeBreakdown.slices.map((slice) => ({
            key: slice.key,
            label: slice.label,
            count: slice.count,
            days: slice.days,
          })),
        },
        burndown: analytics.burndown.map((point) => ({
          date: point.date,
          idealDays: point.idealDays,
          remainingDays: point.remainingDays,
          totalDays: point.totalDays,
          completedDays: point.completedDays,
          remainingCount: point.remainingCount,
          totalCount: point.totalCount,
          completedCount: point.completedCount,
        })),
        members: analytics.members.map((m) => ({
          assigneeId: m.assigneeId,
          displayName: m.displayName,
          active: m.active,
          assignedDays: m.assignedDays,
          capacityDays: m.capacityDays,
          loadRate: m.loadRate,
          status: m.status,
          completedCount: m.completed,
          openCount: m.open,
          totalCount: m.total,
        })),
      };
    }
    case 'list_changes': {
      const { projectId, scope, from, to, type = 'all', category, cursor } = parse(readInputs.list_changes, raw);
      const p = await getProject(actor, projectId);
      const changes = await listChanges(actor, p.id, scope, { from, to, type, category, cursor });
      return {
        projectId: p.id,
        scope,
        from,
        to,
        type,
        category: category ?? null,
        nextCursor: changes.nextCursor,
        items: changes.items.map((e) => ({
          id: e.id,
          itemId: e.itemId,
          kind: e.kind,
          category: e.category,
          createdCompleted: e.createdCompleted,
          occurredAt: e.occurredAt,
          changeId: e.changeId,
          item: {
            id: e.item.id,
            shortNumber: `${p.code}-${e.item.number}`,
            title: e.item.title,
            url: itemLink(p.id, e.itemId),
          },
          actor: { id: e.actorId, displayName: e.actorName },
          before: snapshot(e.before, e.beforeAssigneeName),
          after: snapshot(e.after, e.afterAssigneeName),
        })),
      };
    }
    case 'get_iteration_change_summary': {
      const { projectId, iterationId, from, to, type } = parse(readInputs.get_iteration_change_summary, raw);
      const summary = await getIterationChangeSummary(actor, projectId, iterationId, { from, to, type });
      const sources = Object.fromEntries(
        categories.map((category) => {
          const q = new URLSearchParams({
            scope: iterationId,
            from: summary.from,
            to: summary.to,
            type: summary.type,
            category,
          });
          return [category, link(`/api/v1/projects/${projectId}/changes?${q}`)];
        }),
      );
      return {
        projectId: summary.projectId,
        scope: summary.scope,
        from: summary.from,
        to: summary.to,
        type: summary.type,
        counts: summary.counts,
        sources,
      };
    }
  }
}

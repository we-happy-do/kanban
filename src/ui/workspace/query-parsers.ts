import { createParser, createSerializer, parseAsInteger, parseAsString, parseAsStringEnum } from 'nuqs';
import type { Id, TypeFilter } from '@/shared/contracts';
import type { TimelineGroupBy, TimelineScale } from '@/shared/timeline-model';
import type { AnalyticsPeriod, AnalyticsUnit, DrilldownFilter } from '@/server/reporting/analytics';
import type { WorkloadPeriod, WorkloadStatusScope } from '@/server/reporting/workload';
import type { MyTasksCategory, MyTasksOrder } from '@/server/work-items/my-tasks';
import { configFromQuery, type ViewConfig } from '@/shared/view-config';

export type WorkloadAlertFilter = 'unscheduled' | 'unestimated';

export const SERVER_QUERY_OPTIONS = {
  shallow: false,
  history: 'push',
} as const;

export const DRAWER_QUERY_OPTIONS = {
  shallow: true,
  scroll: false,
  history: 'push',
} as const;

export const parseAsViewConfig = createParser<ViewConfig>({
  parse: (raw) => configFromQuery(raw),
  serialize: (value) => JSON.stringify(value),
  eq: (a, b) => JSON.stringify(a) === JSON.stringify(b),
});

const parseAsFlag = createParser<boolean>({
  parse: (raw) => raw === '1',
  serialize: (value) => (value ? '1' : ''),
});

const parseAsCsvIds = createParser<Id[]>({
  parse: (raw) => {
    const ids: Id[] = [];
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || ids.includes(trimmed)) continue;
      ids.push(trimmed);
    }
    return ids;
  },
  serialize: (ids) => ids.join(','),
  eq: (a, b) => a.length === b.length && a.every((v, idx) => v === b[idx]),
});

export const drawerQueryParsers = {
  item: parseAsString,
  drawerProject: parseAsString,
};

export const workspaceQueryParsers = {
  q: parseAsString.withDefault(''),
  config: parseAsViewConfig,
  cursor: parseAsString,
  item: parseAsString,
  drawerProject: parseAsString,
  scale: parseAsStringEnum<TimelineScale>(['day', 'week']),
  group: parseAsStringEnum<TimelineGroupBy>(['hierarchy', 'assignee']),
};

export const statsQueryParsers = {
  scope: parseAsString,
  type: parseAsStringEnum<TypeFilter>(['all', 'task', 'requirement', 'defect']),
  period: parseAsStringEnum<AnalyticsPeriod>(['iteration', 'month', 'week']),
  month: parseAsString,
  week: parseAsString,
  unit: parseAsStringEnum<AnalyticsUnit>(['days', 'count']),
  a: parseAsString,
  filter: parseAsStringEnum<DrilldownFilter>(['all', 'completed', 'open', 'overdue', 'unscheduled', 'unestimated']),
  completed: parseAsFlag,
  cursor: parseAsString,
  item: parseAsString,
};

export const workloadQueryParsers = {
  period: parseAsStringEnum<WorkloadPeriod>(['month', 'week']).withDefault('month'),
  month: parseAsString,
  week: parseAsString,
  projects: parseAsCsvIds.withDefault([]),
  type: parseAsStringEnum<TypeFilter>(['all', 'task', 'requirement', 'defect']).withDefault('all'),
  status: parseAsStringEnum<WorkloadStatusScope>(['active', 'open']).withDefault('active'),
  onlyOverloaded: parseAsFlag.withDefault(false),
  member: parseAsString,
  weekIdx: parseAsInteger,
  projectId: parseAsString,
  alert: parseAsStringEnum<WorkloadAlertFilter>(['unscheduled', 'unestimated']),
  item: parseAsString,
  drawerProject: parseAsString,
};

export const myTasksQueryParsers = {
  project: parseAsString.withDefault(''),
  category: parseAsStringEnum<MyTasksCategory>(['open', 'unstarted', 'started', 'completed']).withDefault('open'),
  overdue: parseAsFlag.withDefault(false),
  q: parseAsString.withDefault(''),
  order: parseAsStringEnum<MyTasksOrder>(['project', 'dueDate']),
  due: parseAsString.withDefault(''),
  item: parseAsString,
  drawerProject: parseAsString,
  createProject: parseAsString,
  createScope: parseAsString,
};

export const serializeStatsQuery = createSerializer(statsQueryParsers);
export const serializeWorkloadQuery = createSerializer(workloadQueryParsers);
export const serializeMyTasksQuery = createSerializer(myTasksQueryParsers);

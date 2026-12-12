import { describe, expect, it } from 'vitest';
import {
  myTasksQueryParsers,
  parseAsViewConfig,
  serializeMyTasksQuery,
  statsQueryParsers,
  workloadQueryParsers,
  workspaceQueryParsers,
} from '../../src/ui/workspace/query-parsers';
import type { ViewConfig } from '@/shared/view-config';

describe('query-parsers', () => {
  it('round_trips_view_config_and_rejects_corrupted_json', () => {
    const sample: ViewConfig = {
      filters: {
        statusIds: ['11111111-1111-4111-8111-111111111111'],
        assignees: ['unassigned', '22222222-2222-4222-8222-222222222222'],
        types: ['task', 'defect'],
        priorities: ['high', 'urgent'],
      },
      columns: ['number', 'title', 'status', 'assignee'],
      groupBy: ['status'],
      sort: [{ key: 'dueDate', direction: 'desc' }],
      titlePinned: true,
    };

    const serialized = parseAsViewConfig.serialize(sample);
    expect(serialized).toBe(JSON.stringify(sample));
    expect(parseAsViewConfig.parse(serialized)).toEqual(sample);

    // Corrupted / invalid payloads must safely fall back to null
    expect(parseAsViewConfig.parse('{"invalid":1}')).toBeNull();
    expect(parseAsViewConfig.parse('{not-json')).toBeNull();
    expect(parseAsViewConfig.parse('')).toBeNull();
    // Missing mandatory 'title' column
    expect(
      parseAsViewConfig.parse(
        JSON.stringify({
          filters: {},
          columns: ['number', 'status'],
          groupBy: [],
          sort: [],
          titlePinned: false,
        }),
      ),
    ).toBeNull();
    // Oversized payload (> 16384 chars)
    expect(parseAsViewConfig.parse('x'.repeat(16_385))).toBeNull();
  });

  it('preserves_exact_legacy_url_parameter_names_for_stats_workload_and_my_tasks', () => {
    expect(Object.keys(workspaceQueryParsers).sort()).toEqual([
      'config',
      'cursor',
      'drawerProject',
      'group',
      'item',
      'q',
      'scale',
    ]);
    expect(workspaceQueryParsers.scale.parse('day')).toBe('day');
    expect(workspaceQueryParsers.scale.parse('invalid')).toBeNull();
    expect(workspaceQueryParsers.group.parse('assignee')).toBe('assignee');
    expect(workspaceQueryParsers.group.parse('invalid')).toBeNull();

    expect(Object.keys(statsQueryParsers).sort()).toEqual([
      'a',
      'completed',
      'cursor',
      'filter',
      'item',
      'month',
      'period',
      'scope',
      'type',
      'unit',
      'week',
    ]);

    expect(Object.keys(workloadQueryParsers).sort()).toEqual([
      'alert',
      'drawerProject',
      'item',
      'member',
      'month',
      'onlyOverloaded',
      'period',
      'projectId',
      'projects',
      'status',
      'type',
      'week',
      'weekIdx',
    ]);

    expect(Object.keys(myTasksQueryParsers).sort()).toEqual([
      'category',
      'createProject',
      'createScope',
      'drawerProject',
      'due',
      'item',
      'order',
      'overdue',
      'project',
      'q',
    ]);

    // Legacy '1' boolean flags must stay backward compatible with SSR checks (=== '1')
    expect(workloadQueryParsers.onlyOverloaded.serialize(true)).toBe('1');
    expect(workloadQueryParsers.onlyOverloaded.parse('1')).toBe(true);
    expect(workloadQueryParsers.onlyOverloaded.parse('0')).toBe(false);
    expect(myTasksQueryParsers.overdue.serialize(true)).toBe('1');
    expect(myTasksQueryParsers.overdue.parse('1')).toBe(true);
    expect(myTasksQueryParsers.overdue.parse('invalid')).toBe(false);

    // Comma-separated project IDs
    const p1 = '11111111-1111-4111-8111-111111111111';
    const p2 = '22222222-2222-4222-8222-222222222222';
    expect(workloadQueryParsers.projects.serialize([p1, p2])).toBe(`${p1},${p2}`);
    expect(workloadQueryParsers.projects.parse(`${p1},${p2}`)).toEqual([p1, p2]);

    // Enum invalid values fall back to null
    expect(statsQueryParsers.period.parse('invalid')).toBeNull();
    expect(statsQueryParsers.period.parse('month')).toBe('month');
    expect(statsQueryParsers.type.parse('bogus')).toBeNull();
    expect(statsQueryParsers.filter.parse('overdue')).toBe('overdue');
    expect(statsQueryParsers.completed.parse('1')).toBe(true);
    expect(statsQueryParsers.completed.parse('0')).toBe(false);
    expect(statsQueryParsers.completed.serialize(true)).toBe('1');
    expect(workloadQueryParsers.weekIdx.parse('3')).toBe(3);
    expect(workloadQueryParsers.weekIdx.parse('abc')).toBeNull();
    expect(myTasksQueryParsers.category.parse('started')).toBe('started');
    expect(myTasksQueryParsers.category.parse('nope')).toBeNull();
    expect(myTasksQueryParsers.order.parse('dueDate')).toBe('dueDate');
    expect(myTasksQueryParsers.order.parse('project')).toBe('project');
    expect(myTasksQueryParsers.order.parse('nope')).toBeNull();
    expect(serializeMyTasksQuery({ order: 'project' })).toBe('?order=project');
    expect(serializeMyTasksQuery({ order: 'dueDate' })).toBe('?order=dueDate');
    expect(serializeMyTasksQuery({ order: null })).toBe('');
    expect(myTasksQueryParsers.due.parse('2026-12-31')).toBe('2026-12-31');
    expect(serializeMyTasksQuery({ due: '2026-12-31' })).toBe('?due=2026-12-31');
    expect(serializeMyTasksQuery({ due: '' })).toBe('');
  });
});

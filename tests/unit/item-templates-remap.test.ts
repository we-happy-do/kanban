import { describe, expect, it } from 'vitest';
import { remapClonedViewConfig } from '@/shared/item-templates';
import { viewConfigSchema, type ViewConfig } from '@/shared/view-config';

const oldStatus1 = '11111111-1111-4111-8111-111111111111';
const oldStatus2 = '11111111-1111-4111-8111-111111111112';
const newStatus1 = '22222222-2222-4222-8222-222222222221';
const oldFieldEnabled = '33333333-3333-4333-8333-333333333331';
const oldFieldDisabled = '33333333-3333-4333-8333-333333333332';
const newFieldEnabled = '44444444-4444-4444-8444-444444444441';
const memberId = '55555555-5555-4555-8555-555555555551';
const opt1 = '66666666-6666-4666-8666-666666666661';

describe('remapClonedViewConfig', () => {
  it('remaps statuses and enabled custom fields, drops disabled fields and member assignees, and keeps unassigned', () => {
    const source: ViewConfig = {
      columns: ['number', 'title', `cf:${oldFieldDisabled}`, `cf:${oldFieldEnabled}`, 'status'],
      filters: {
        statusIds: [oldStatus1, oldStatus2],
        assignees: [memberId, 'unassigned'],
        types: ['defect'],
        priorities: ['high'],
        customFields: {
          [oldFieldEnabled]: [opt1],
          [oldFieldDisabled]: [opt1],
        },
      },
      groupBy: [`cf:${oldFieldDisabled}`, `cf:${oldFieldEnabled}`, 'priority'],
      sort: [{ key: 'dueDate', direction: 'asc' }],
      titlePinned: true,
    };

    const remapped = remapClonedViewConfig(source, {
      statusIds: new Map([[oldStatus1, newStatus1]]),
      customFieldIds: new Map([[oldFieldEnabled, newFieldEnabled]]),
    });

    expect(viewConfigSchema.parse(remapped)).toEqual({
      columns: ['number', 'title', `cf:${newFieldEnabled}`, 'status'],
      filters: {
        statusIds: [newStatus1],
        assignees: ['unassigned'],
        types: ['defect'],
        priorities: ['high'],
        customFields: { [newFieldEnabled]: [opt1] },
      },
      groupBy: [`cf:${newFieldEnabled}`, 'priority'],
      sort: [{ key: 'dueDate', direction: 'asc' }],
      titlePinned: true,
    });
  });

  it('drops statusIds when status map is empty (workflow not cloned) and omits empty assignees', () => {
    const source: ViewConfig = {
      columns: ['title', `cf:${oldFieldDisabled}`],
      filters: {
        statusIds: [oldStatus1],
        assignees: [memberId],
      },
      groupBy: [`cf:${oldFieldDisabled}`],
      sort: [],
      titlePinned: false,
    };

    const remapped = remapClonedViewConfig(source, {
      statusIds: new Map(),
      customFieldIds: new Map(),
    });

    expect(viewConfigSchema.parse(remapped)).toEqual({
      columns: ['title'],
      filters: {},
      groupBy: [],
      sort: [],
      titlePinned: false,
    });
  });

  it('strips invalid sort keys, unknown columns/groups, and normalizes uppercase custom field UUIDs', () => {
    const dirtySource = {
      columns: ['unknownCol', 'title', `cf:${oldFieldEnabled.toUpperCase()}`],
      filters: {
        statusIds: [oldStatus1.toUpperCase()],
        customFields: {
          [oldFieldEnabled.toUpperCase()]: [opt1],
        },
      },
      groupBy: ['unknownGroup', `cf:${oldFieldEnabled.toUpperCase()}`],
      sort: [
        { key: `cf:${oldFieldDisabled}`, direction: 'asc' },
        { key: 'dueDate', direction: 'desc' },
      ],
      titlePinned: true,
    } as unknown as ViewConfig;

    const remapped = remapClonedViewConfig(dirtySource, {
      statusIds: new Map([[oldStatus1, newStatus1]]),
      customFieldIds: new Map([[oldFieldEnabled, newFieldEnabled]]),
    });

    expect(viewConfigSchema.parse(remapped)).toEqual({
      columns: ['title', `cf:${newFieldEnabled}`],
      filters: {
        statusIds: [newStatus1],
        customFields: { [newFieldEnabled]: [opt1] },
      },
      groupBy: [`cf:${newFieldEnabled}`],
      sort: [{ key: 'dueDate', direction: 'desc' }],
      titlePinned: true,
    });
  });
});

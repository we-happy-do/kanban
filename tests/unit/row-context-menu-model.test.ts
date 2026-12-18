import { describe, expect, it } from 'vitest';
import type { TableRow } from '@/shared/view-config';
import type { Iteration, Status } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import {
  buildMoveScopeTargets,
  buildRowMenuCapabilities,
  classifyOutsidePressForRowMenu,
  reconcileSelectionAfterSingleAction,
  resolveBulkTypeCompatibility,
  resolveRowContextMenuMode,
  shouldIgnoreRowContextMenu,
} from '@/ui/table/row-context-menu-model';

const statuses: Status[] = [
  {
    id: 'st-todo',
    name: '待处理',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
  {
    id: 'st-doing',
    name: '进行中',
    category: 'started',
    color: 'blue',
    position: 2,
    enabled: true,
    isDefault: false,
    applicableTypes: ['task', 'requirement'],
  },
  {
    id: 'st-bug-only',
    name: '待复现',
    category: 'unstarted',
    color: 'rose',
    position: 3,
    enabled: true,
    isDefault: false,
    applicableTypes: ['defect'],
  },
  {
    id: 'st-disabled',
    name: '已停用状态',
    category: 'started',
    color: 'amber',
    position: 4,
    enabled: false,
    isDefault: false,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
];

function makeRow(overrides: Partial<TableRow> = {}): TableRow {
  return {
    id: 'row-1',
    projectId: 'proj-1',
    number: 1,
    title: '工作项 1',
    description: '',
    type: 'task',
    statusId: 'st-todo',
    statusName: '待处理',
    statusColor: 'slate',
    statusPosition: 1,
    statusCategory: 'unstarted',
    assigneeId: null,
    assigneeName: null,
    assigneeActive: null,
    priority: 'normal',
    scope: { kind: 'backlog' },
    parentId: null,
    externalKey: null,
    externalUrl: null,
    parentNumber: null,
    parentArchived: false,
    childProgress: null,
    blockedByCount: 0,
    estimateDays: null,
    estimateRolledUp: false,
    startDate: null,
    dueDate: null,
    customFields: {},
    depth: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('row-context-menu-model', () => {
  it('resolves single vs bulk mode across selection counts, trigger kind, and locked state', () => {
    expect(
      resolveRowContextMenuMode({
        rowId: 'r1',
        selectedIds: new Set(),
        triggerKind: 'contextmenu',
        locked: false,
      }),
    ).toBe('single');

    expect(
      resolveRowContextMenuMode({
        rowId: 'r1',
        selectedIds: new Set(['r1']),
        triggerKind: 'contextmenu',
        locked: false,
      }),
    ).toBe('single');

    expect(
      resolveRowContextMenuMode({
        rowId: 'r1',
        selectedIds: new Set(['r1', 'r2']),
        triggerKind: 'contextmenu',
        locked: false,
      }),
    ).toBe('bulk');

    expect(
      resolveRowContextMenuMode({
        rowId: 'r3',
        selectedIds: new Set(['r1', 'r2']),
        triggerKind: 'contextmenu',
        locked: false,
      }),
    ).toBe('single');

    expect(
      resolveRowContextMenuMode({
        rowId: 'r1',
        selectedIds: new Set(['r1', 'r2']),
        triggerKind: 'button',
        locked: false,
      }),
    ).toBe('single');

    expect(
      resolveRowContextMenuMode({
        rowId: 'r1',
        selectedIds: new Set(['r1', 'r2']),
        triggerKind: 'contextmenu',
        locked: true,
      }),
    ).toBe('single');
  });

  it('ignores contextmenu inside editable inputs and explicit opt-out targets', () => {
    const makeTarget = (matched: string | null) =>
      ({
        closest: (selector: string) =>
          matched && selector.split(',').some((part) => part.trim() === matched) ? {} : null,
      }) as unknown as EventTarget;

    expect(shouldIgnoreRowContextMenu(makeTarget('input'))).toBe(true);
    expect(shouldIgnoreRowContextMenu(makeTarget('textarea'))).toBe(true);
    expect(shouldIgnoreRowContextMenu(makeTarget('[contenteditable="true"]'))).toBe(true);
    expect(shouldIgnoreRowContextMenu(makeTarget('[data-context-menu-ignore]'))).toBe(true);
    expect(shouldIgnoreRowContextMenu(makeTarget('td'))).toBe(false);
    expect(shouldIgnoreRowContextMenu(makeTarget('a'))).toBe(false);
    expect(shouldIgnoreRowContextMenu(makeTarget('button'))).toBe(false);
    expect(shouldIgnoreRowContextMenu(null)).toBe(false);
  });

  it('builds move scope targets excluding current scope and archived iterations', () => {
    const iterations: Iteration[] = [
      { id: 'iter-1', name: '迭代一', startsOn: '2026-12-01', endsOn: '2026-12-07', archivedAt: null },
      { id: 'iter-2', name: '迭代二', startsOn: '2026-12-08', endsOn: '2026-12-14', archivedAt: null },
      {
        id: 'iter-old',
        name: '已归档迭代',
        startsOn: '2026-11-01',
        endsOn: '2026-11-07',
        archivedAt: '2026-11-10T00:00:00.000Z',
      },
    ];

    expect(buildMoveScopeTargets({ kind: 'backlog' }, iterations)).toEqual([
      { key: 'iteration:iter-1', label: '迭代一', scope: { kind: 'iteration', iterationId: 'iter-1' } },
      { key: 'iteration:iter-2', label: '迭代二', scope: { kind: 'iteration', iterationId: 'iter-2' } },
    ]);

    expect(buildMoveScopeTargets({ kind: 'iteration', iterationId: 'iter-1' }, iterations)).toEqual([
      { key: 'backlog', label: '待办池', scope: { kind: 'backlog' } },
      { key: 'iteration:iter-2', label: '迭代二', scope: { kind: 'iteration', iterationId: 'iter-2' } },
    ]);
  });

  it('reconciles selection after single-row destructive or move actions without clearing other picked rows', () => {
    expect(reconcileSelectionAfterSingleAction(['r1', 'r2', 'r3'], 'r2')).toEqual(['r1', 'r3']);
    const original = ['r1', 'r2'];
    expect(reconcileSelectionAfterSingleAction(original, 'r3')).toBe(original);
  });

  it('checks bulk type compatibility against applicable statuses', () => {
    const compatibleRows = [makeRow({ id: 'r1', type: 'task', statusId: 'st-todo' })];
    expect(resolveBulkTypeCompatibility(statuses, compatibleRows, 'defect')).toEqual({ needsRemap: false });

    const incompatibleRows = [
      makeRow({ id: 'r1', type: 'task', statusId: 'st-todo' }),
      makeRow({ id: 'r2', type: 'task', statusId: 'st-doing' }),
    ];
    expect(resolveBulkTypeCompatibility(statuses, incompatibleRows, 'defect')).toEqual({ needsRemap: true });

    const alreadyDefectRows = [makeRow({ id: 'r1', type: 'defect', statusId: 'st-bug-only' })];
    expect(resolveBulkTypeCompatibility(statuses, alreadyDefectRows, 'defect')).toEqual({ needsRemap: false });
  });

  it('computes menu capabilities for root, subtask, readonly, archived, and bulk modes', () => {
    const workflow: ProjectWorkflowConfig = {
      typeDefaults: { task: 'st-todo', requirement: 'st-todo', defect: 'st-bug-only' },
      rules: { task: true, requirement: false, defect: false },
      transitions: [{ itemType: 'task', fromStatusId: 'st-todo', toStatusId: 'st-doing' }],
    };

    const rootCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'root', depth: 0, parentId: null, statusId: 'st-todo', type: 'task' }),
      pickedRows: [],
      statuses,
      workflow,
      requiredBuiltinFields: [],
      hasNestedChildren: true,
      canCreate: true,
      archived: false,
      readOnly: false,
    });
    expect(rootCaps).toMatchObject({
      canEditTitle: true,
      canCreateSubtask: true,
      canToggleChildren: true,
      canUnlinkParent: false,
      canArchive: true,
      canRestore: false,
      needsRestoreStatusSelection: false,
      includeUnassigned: true,
    });
    expect(rootCaps.allowedStatuses.map((s) => s.id)).toEqual(['st-todo', 'st-doing']);

    const subtaskCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'sub', depth: 1, parentId: 'root', statusId: 'st-todo', type: 'task' }),
      pickedRows: [
        makeRow({ id: 'sub', depth: 1, parentId: 'root' }),
        makeRow({ id: 'other', depth: 0, parentId: null }),
      ],
      statuses,
      workflow,
      requiredBuiltinFields: ['assignee'],
      hasNestedChildren: false,
      canCreate: true,
      archived: false,
      readOnly: false,
    });
    expect(subtaskCaps).toMatchObject({
      canCreateSubtask: false,
      canToggleChildren: false,
      canUnlinkParent: true,
      bulkCanUnlinkParent: true,
      includeUnassigned: false,
    });

    const readonlyCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'ro', depth: 0, parentId: null }),
      pickedRows: [],
      statuses,
      workflow,
      requiredBuiltinFields: [],
      hasNestedChildren: true,
      canCreate: true,
      archived: false,
      readOnly: true,
    });
    expect(readonlyCaps).toMatchObject({
      canEditTitle: false,
      canCreateSubtask: false,
      canToggleChildren: true,
      canArchive: false,
      canRestore: false,
      needsRestoreStatusSelection: false,
    });

    const archivedOkCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'arc-ok', type: 'task', statusId: 'st-todo', archivedAt: '2026-12-05T00:00:00.000Z' }),
      pickedRows: [],
      statuses,
      workflow,
      requiredBuiltinFields: [],
      hasNestedChildren: false,
      canCreate: false,
      archived: true,
      readOnly: false,
    });
    expect(archivedOkCaps).toMatchObject({
      canEditTitle: false,
      canArchive: false,
      canRestore: true,
      needsRestoreStatusSelection: false,
    });

    const archivedBadStatusCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'arc-bad', type: 'defect', statusId: 'st-disabled', archivedAt: '2026-12-05T00:00:00.000Z' }),
      pickedRows: [],
      statuses,
      workflow,
      requiredBuiltinFields: [],
      hasNestedChildren: false,
      canCreate: false,
      archived: true,
      readOnly: false,
    });
    expect(archivedBadStatusCaps).toMatchObject({
      canRestore: false,
      needsRestoreStatusSelection: true,
    });

    const disabledCurrentCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'dis-cur', type: 'task', statusId: 'st-disabled' }),
      pickedRows: [],
      statuses,
      workflow,
      requiredBuiltinFields: [],
      hasNestedChildren: false,
      canCreate: true,
      archived: false,
      readOnly: false,
    });
    expect(disabledCurrentCaps.inactiveCurrentStatus).toEqual({
      id: 'st-disabled',
      name: '已停用状态（已停用）',
      category: 'started',
      color: 'amber',
    });

    const strictNoEdgeWorkflow: ProjectWorkflowConfig = {
      typeDefaults: { task: 'st-todo', requirement: 'st-todo', defect: 'st-bug-only' },
      rules: { task: true, requirement: false, defect: false },
      transitions: [],
    };
    const inapplicableWorkflowCaps = buildRowMenuCapabilities({
      row: makeRow({ id: 'inapp-cur', type: 'task', statusId: 'st-bug-only' }),
      pickedRows: [],
      statuses,
      workflow: strictNoEdgeWorkflow,
      requiredBuiltinFields: [],
      hasNestedChildren: false,
      canCreate: true,
      archived: false,
      readOnly: false,
    });
    expect(inapplicableWorkflowCaps.allowedStatuses).toEqual([]);
    expect(inapplicableWorkflowCaps.inactiveCurrentStatus).toEqual({
      id: 'st-bug-only',
      name: '待复现',
      category: 'unstarted',
      color: 'rose',
    });
  });

  it('classifies outside-press events for seamless row/button switching', () => {
    const makeNode = (matches: Record<string, unknown>) =>
      ({
        closest: (selector: string) => {
          for (const part of selector.split(',').map((s) => s.trim())) {
            if (part in matches) return matches[part];
          }
          return null;
        },
      }) as unknown as EventTarget;

    const otherRowCell = makeNode({ '[data-row-context-target]': {} });
    const rowInput = makeNode({ '[data-row-context-target]': {}, input: {} });
    const outsideArea = makeNode({});
    const sameTrigger = makeNode({
      '[data-row-menu-trigger]': { dataset: { rowMenuTrigger: 'r1' } },
      '[data-row-context-target]': {},
    });
    const otherTrigger = makeNode({
      '[data-row-menu-trigger]': { dataset: { rowMenuTrigger: 'r2' } },
      '[data-row-context-target]': {},
    });

    expect(
      classifyOutsidePressForRowMenu({
        target: otherRowCell,
        button: 2,
        activeRowId: 'r1',
        activeTriggerKind: 'contextmenu',
      }),
    ).toBe('cancel-switch');

    expect(
      classifyOutsidePressForRowMenu({
        target: rowInput,
        button: 2,
        activeRowId: 'r1',
        activeTriggerKind: 'contextmenu',
      }),
    ).toBe('close');

    expect(
      classifyOutsidePressForRowMenu({
        target: outsideArea,
        button: 2,
        activeRowId: 'r1',
        activeTriggerKind: 'contextmenu',
      }),
    ).toBe('close');

    expect(
      classifyOutsidePressForRowMenu({
        target: sameTrigger,
        button: 0,
        activeRowId: 'r1',
        activeTriggerKind: 'button',
      }),
    ).toBe('cancel-switch');

    expect(
      classifyOutsidePressForRowMenu({
        target: otherTrigger,
        button: 0,
        activeRowId: 'r1',
        activeTriggerKind: 'button',
      }),
    ).toBe('cancel-switch');

    expect(
      classifyOutsidePressForRowMenu({
        target: sameTrigger,
        button: 0,
        activeRowId: 'r1',
        activeTriggerKind: 'contextmenu',
      }),
    ).toBe('cancel-switch');

    expect(
      classifyOutsidePressForRowMenu({
        target: otherRowCell,
        button: 0,
        activeRowId: 'r1',
        activeTriggerKind: 'contextmenu',
      }),
    ).toBe('close');
  });
});

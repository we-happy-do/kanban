import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { TableRow } from '@/server/views/queries';
import type { BoardCard } from '@/shared/board-model';
import { defaultCardFields } from '@/shared/board-model';
import { CUSTOM_FIELD_EMPTY_FILTER, type Filters } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';

const projectId = '11111111-1111-4111-8111-111111111111';
const fieldSingleId = '22222222-2222-4222-8222-222222222221';
const fieldMultiId = '22222222-2222-4222-8222-222222222222';
const fieldNumId = '22222222-2222-4222-8222-222222222223';
const optIndigo = '33333333-3333-4333-8333-333333333331';
const optRose = '33333333-3333-4333-8333-333333333332';
const optEmerald = '33333333-3333-4333-8333-333333333333';
const statusTodoId = '44444444-4444-4444-8444-444444444441';
const memberId = '55555555-5555-4555-8555-555555555551';

const sampleFields: CustomFieldDef[] = [
  {
    id: fieldSingleId,
    projectId,
    name: '所属领域',
    fieldType: 'single_select',
    options: [
      { id: optIndigo, label: '后端', color: 'indigo', enabled: true },
      { id: optRose, label: '旧端', color: 'rose', enabled: false },
    ],
    position: 1,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: true,
  },
  {
    id: fieldMultiId,
    projectId,
    name: '特性标签',
    fieldType: 'multi_select',
    options: [{ id: optEmerald, label: '加速', color: 'emerald', enabled: true }],
    position: 2,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: false,
  },
  {
    id: fieldNumId,
    projectId,
    name: '故事点',
    fieldType: 'number',
    options: [],
    position: 3,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: false,
  },
];

const sampleStatuses: Status[] = [
  {
    id: statusTodoId,
    name: '待办',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
];

function walk(node: ReactNode, visit: (el: ReactElement<Record<string, unknown>>) => void) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  visit(node);
  if (node.props.children) walk(node.props.children as ReactNode, visit);
}

describe('P8 8-color tags, board helpers, and active filter bar', () => {
  test('CustomFieldTag renders span when static and button stopping propagation when interactive', async () => {
    const { CustomFieldTag } = await import('@/ui/workspace/custom-field-tag');

    const staticHtml = renderToStaticMarkup(createElement(CustomFieldTag, { label: '静态标签', color: null }));
    expect(staticHtml).toContain('<span');
    expect(staticHtml).toContain('data-status-color="slate"');
    expect(staticHtml).toContain('bg-[var(--ws-status-bg)]');
    expect(staticHtml).toContain('text-[var(--ws-status-fg)]');
    expect(staticHtml).toContain('border-[var(--ws-status-border)]');

    const onClick = vi.fn();
    const buttonEl = CustomFieldTag({
      label: '交互标签',
      color: 'indigo',
      active: true,
      title: '点击按「交互标签」筛选',
      onClick,
    }) as ReactElement<{
      onPointerDown: (ev: { stopPropagation: () => void }) => void;
      onClick: (ev: { stopPropagation: () => void }) => void;
    }>;
    const pointerStop = vi.fn();
    const clickStop = vi.fn();
    buttonEl.props.onPointerDown({ stopPropagation: pointerStop });
    buttonEl.props.onClick({ stopPropagation: clickStop });
    expect(pointerStop).toHaveBeenCalledTimes(1);
    expect(clickStop).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
    const buttonHtml = renderToStaticMarkup(buttonEl);
    expect(buttonHtml).toContain('<button');
    expect(buttonHtml).toContain('data-active="true"');
    expect(buttonHtml).toContain('aria-pressed="true"');
  });

  test('getCardBadgeInfo separates structured select tag chips and number chips', async () => {
    const { getCardBadgeInfo } = await import('@/ui/board/board-helpers');
    const card: BoardCard = {
      id: 'item-1',
      number: 1,
      title: '卡片',
      type: 'task',
      statusId: statusTodoId,
      assigneeId: null,
      assigneeName: null,
      assigneeActive: null,
      priority: 'normal',
      startDate: null,
      dueDate: null,
      estimateDays: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      version: 1,
      childProgress: null,
      blockedByCount: 0,
      estimateRolledUp: false,
      customFields: {
        [fieldSingleId]: optIndigo,
        [fieldMultiId]: [optEmerald],
        [fieldNumId]: 5,
      },
    };
    const info = getCardBadgeInfo(card, 'unstarted', '2026-12-10', defaultCardFields, sampleFields);
    expect(info.selectChips).toEqual([
      { fieldId: fieldSingleId, fieldName: '所属领域', optionId: optIndigo, label: '后端', color: 'indigo' },
      { fieldId: fieldMultiId, fieldName: '特性标签', optionId: optEmerald, label: '加速', color: 'emerald' },
    ]);
    expect(info.numberChips).toEqual([{ fieldId: fieldNumId, fieldName: '故事点', display: '5' }]);
    expect(info.showBadges).toBe(true);
  });

  test('ActiveFilterBar renders pills with dots, removes single pill, and preserves statusIds on board clear', async () => {
    const { ActiveFilterBar } = await import('@/ui/workspace/active-filter-bar');

    // Empty when only statusIds exist and ignoreStatusIds=true
    const emptyBoardMarkup = renderToStaticMarkup(
      createElement(ActiveFilterBar, {
        filters: { statusIds: [statusTodoId] },
        statuses: sampleStatuses,
        members: [],
        customFields: sampleFields,
        ignoreStatusIds: true,
        onUpdateFilters: vi.fn(),
      }),
    );
    expect(emptyBoardMarkup).toBe('');

    const onUpdateFilters = vi.fn<(next: Filters) => void>();
    const filters: Filters = {
      statusIds: [statusTodoId],
      assignees: ['unassigned', memberId],
      types: ['task'],
      priorities: ['high'],
      customFields: {
        [fieldSingleId]: [CUSTOM_FIELD_EMPTY_FILTER, optIndigo],
      },
    };

    const el = ActiveFilterBar({
      filters,
      statuses: sampleStatuses,
      members: [
        {
          id: memberId,
          displayName: '开发甲',
          role: 'member',
          active: true,
          assignable: true,
        },
      ],
      customFields: sampleFields,
      ignoreStatusIds: true,
      onUpdateFilters,
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('所属领域:');
    expect(html).toContain('未填写');
    expect(html).toContain('后端');
    expect(html).toContain('data-status-color="indigo"');
    expect(html).not.toContain('待办');
    expect(html).toContain('未分配');
    expect(html).toContain('开发甲');

    const buttons: Array<ReactElement<{ 'aria-label'?: string; onClick?: () => void; children?: ReactNode }>> = [];
    walk(el, (node) => {
      if (node.type === 'button') buttons.push(node as (typeof buttons)[number]);
    });

    const emptyRemoveBtn = buttons.find((b) => b.props['aria-label'] === '移除筛选 所属领域：未填写');
    expect(emptyRemoveBtn).toBeDefined();
    emptyRemoveBtn!.props.onClick?.();
    expect(onUpdateFilters).toHaveBeenLastCalledWith({
      ...filters,
      customFields: { [fieldSingleId]: [optIndigo] },
    });

    const clearAllBtn = buttons.find((b) => b.props.children === '清空筛选');
    expect(clearAllBtn).toBeDefined();
    clearAllBtn!.props.onClick?.();
    expect(onUpdateFilters).toHaveBeenLastCalledWith({ statusIds: [statusTodoId] });

    const longName = '超'.repeat(60);
    const longFieldHtml = renderToStaticMarkup(
      createElement(ActiveFilterBar, {
        filters: { customFields: { [fieldSingleId]: [optIndigo] } },
        statuses: sampleStatuses,
        members: [],
        customFields: [{ ...sampleFields[0], name: longName }],
        ignoreStatusIds: false,
        onUpdateFilters: vi.fn(),
      }),
    );
    expect(longFieldHtml).toContain('overflow-hidden');
    expect(longFieldHtml).toContain('min-w-0 max-w-[9rem] truncate');
    expect(longFieldHtml).toContain(`${longName}:`);
  });

  test('toggleCustomFieldFilterValue toggles options and cleans empty keys', async () => {
    const { toggleCustomFieldFilterValue } = await import('@/ui/table/toolbar-filters');
    const added = toggleCustomFieldFilterValue({ types: ['task'] }, fieldSingleId, optIndigo);
    expect(added).toEqual({ types: ['task'], customFields: { [fieldSingleId]: [optIndigo] } });

    const removed = toggleCustomFieldFilterValue(added, fieldSingleId, optIndigo);
    expect(removed).toEqual({ types: ['task'] });
    expect('customFields' in removed).toBe(false);
  });

  test('CustomFieldCell renders 8-color CustomFieldTag on single_select and multi_select', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const row: TableRow = {
      id: 'item-1',
      projectId,
      number: 1,
      title: '行',
      description: '',
      type: 'task',
      statusId: statusTodoId,
      statusName: '待办',
      statusCategory: 'unstarted',
      statusColor: 'slate',
      statusPosition: 1,
      assigneeId: null,
      assigneeName: null,
      assigneeActive: null,
      priority: 'normal',
      startDate: null,
      dueDate: null,
      estimateDays: null,
      scope: { kind: 'backlog' },
      parentId: null,
      externalKey: null,
      externalUrl: null,
      parentNumber: null,
      parentArchived: false,
      blockedByCount: 0,
      estimateRolledUp: false,
      depth: 0,
      childProgress: null,
      version: 1,
      archivedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      customFields: {
        [fieldSingleId]: optIndigo,
        [fieldMultiId]: [optEmerald],
      },
    };

    const singleHtml = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: sampleFields[0],
        row,
        short: 'P8-1',
        locked: false,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(singleHtml).toContain('data-status-color="indigo"');
    expect(singleHtml).toContain('后端');

    const multiHtml = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: sampleFields[1],
        row,
        short: 'P8-1',
        locked: false,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(multiHtml).toContain('data-status-color="emerald"');
    expect(multiHtml).toContain('加速');
    expect(multiHtml).toContain('aria-label="特性标签 P8-1"');

    const disabledOptMultiField: CustomFieldDef = {
      ...sampleFields[1],
      options: [...sampleFields[1].options, { id: optRose, label: '已废弃标签', color: 'rose', enabled: false }],
    };
    const lockedDisabledHtml = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: disabledOptMultiField,
        row: {
          ...row,
          customFields: { [fieldMultiId]: [optRose, optEmerald] },
        },
        short: 'P8-1',
        locked: true,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(lockedDisabledHtml).toContain('已废弃标签（已停用）');
    expect(lockedDisabledHtml).toContain('加速');
  });
});

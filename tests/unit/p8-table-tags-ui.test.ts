import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import type { ProjectMember } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-mock-popover': 'true' }, children),
  PopoverTrigger: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
    createElement('button', props, children),
  PopoverContent: ({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) =>
    createElement('div', { role: 'dialog', ...props }, children),
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const fieldRequiredMultiId = '22222222-2222-4222-8222-222222222201';
const fieldOptionalSingleId = '22222222-2222-4222-8222-222222222202';
const fieldNumberId = '22222222-2222-4222-8222-222222222203';
const fieldDisabledSelectId = '22222222-2222-4222-8222-222222222204';

const optEnabledA = '33333333-3333-4333-8333-333333333301';
const optEnabledB = '33333333-3333-4333-8333-333333333302';
const optDisabledSaved = '33333333-3333-4333-8333-333333333303';
const optDisabledUnselected = '33333333-3333-4333-8333-333333333304';
const optSingleEnabled = '33333333-3333-4333-8333-333333333305';
const optSingleDisabled = '33333333-3333-4333-8333-333333333306';

const requiredMultiField: CustomFieldDef = {
  id: fieldRequiredMultiId,
  projectId,
  name: '特性标签',
  fieldType: 'multi_select',
  options: [
    { id: optEnabledA, label: '高风险', color: 'rose', enabled: true },
    { id: optEnabledB, label: '加速', color: 'emerald', enabled: true },
    { id: optDisabledSaved, label: '历史标签', color: 'amber', enabled: false },
    { id: optDisabledUnselected, label: '未选废弃', color: 'slate', enabled: false },
  ],
  position: 1,
  showInTable: true,
  showInBoard: true,
  enabled: true,
  required: true,
};

const optionalSingleField: CustomFieldDef = {
  id: fieldOptionalSingleId,
  projectId,
  name: '所属领域',
  fieldType: 'single_select',
  options: [
    { id: optSingleEnabled, label: '后端', color: 'indigo', enabled: true },
    { id: optSingleDisabled, label: '停用端', color: 'slate', enabled: false },
  ],
  position: 2,
  showInTable: true,
  showInBoard: true,
  enabled: true,
  required: false,
};

const numberField: CustomFieldDef = {
  id: fieldNumberId,
  projectId,
  name: '故事点',
  fieldType: 'number',
  options: [],
  position: 3,
  showInTable: true,
  showInBoard: false,
  enabled: true,
  required: false,
};

const disabledSelectField: CustomFieldDef = {
  id: fieldDisabledSelectId,
  projectId,
  name: '已停用选择字段',
  fieldType: 'single_select',
  options: [{ id: optSingleEnabled, label: '不可用', color: 'slate', enabled: true }],
  position: 4,
  showInTable: false,
  showInBoard: false,
  enabled: false,
  required: false,
};

const statuses: Status[] = [
  {
    id: '44444444-4444-4444-8444-444444444401',
    name: '待办',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task'],
  },
];

const members: ProjectMember[] = [
  { id: '55555555-5555-4555-8555-555555555501', displayName: '张三', role: 'member', active: true, assignable: true },
];

describe('P8 Task 10: MultiSelectCell & BulkCustomFieldPopover', () => {
  test('MultiSelectCell helpers enforce Review Focus #2 soft-disabled & required rules', async () => {
    const {
      buildMultiSelectCellOptions,
      formatCustomFieldOptionLabel,
      hasMultiSelectSelectionChanged,
      normalizeMultiSelectIds,
      toggleMultiSelectDraftOption,
      validateMultiSelectDraft,
    } = await import('@/ui/table/multi-select-cell');

    expect(formatCustomFieldOptionLabel({ label: '高风险', enabled: true })).toBe('高风险');
    expect(formatCustomFieldOptionLabel({ label: '历史标签', enabled: false })).toBe('历史标签（已停用）');

    const savedIds = normalizeMultiSelectIds(requiredMultiField, [optDisabledSaved, optDisabledSaved, 'unknown-id']);
    expect(savedIds).toEqual([optDisabledSaved]);

    // Initially, saved soft-disabled option is checked and uncheckable; unselected disabled option is hidden.
    const initial = buildMultiSelectCellOptions({
      def: requiredMultiField,
      savedIds,
      draftIds: savedIds,
    });
    expect(initial.visibleCount).toBe(3);
    expect(initial.options.map((o) => o.id)).toEqual([optEnabledA, optEnabledB, optDisabledSaved]);
    expect(initial.options.find((o) => o.id === optDisabledSaved)).toMatchObject({
      displayLabel: '历史标签（已停用）',
      checked: true,
      disabled: false,
    });

    // Uncheck the soft-disabled option -> draft becomes [], required validation blocks save, and it cannot be re-checked.
    const disabledOpt = requiredMultiField.options[2];
    const afterUncheckDisabled = toggleMultiSelectDraftOption(savedIds, disabledOpt, false);
    expect(afterUncheckDisabled).toEqual([]);
    expect(validateMultiSelectDraft(requiredMultiField, afterUncheckDisabled)).toBe('该字段为必填项，至少保留一个选项');
    expect(toggleMultiSelectDraftOption(afterUncheckDisabled, disabledOpt, true)).toEqual([]);

    const afterUncheckView = buildMultiSelectCellOptions({
      def: requiredMultiField,
      savedIds,
      draftIds: afterUncheckDisabled,
    });
    expect(afterUncheckView.options.find((o) => o.id === optDisabledSaved)).toMatchObject({
      checked: false,
      disabled: true,
    });

    // Unchecking disabled option while keeping/selecting an enabled option succeeds validation.
    const withEnabled = toggleMultiSelectDraftOption(afterUncheckDisabled, requiredMultiField.options[0], true);
    expect(withEnabled).toEqual([optEnabledA]);
    expect(validateMultiSelectDraft(requiredMultiField, withEnabled)).toBeNull();
    expect(hasMultiSelectSelectionChanged(savedIds, withEnabled)).toBe(true);
    expect(hasMultiSelectSelectionChanged([optEnabledA, optEnabledB], [optEnabledB, optEnabledA])).toBe(false);

    // Optional field allows empty draft.
    expect(validateMultiSelectDraft({ required: false }, [])).toBeNull();

    // Search filters visible options while keeping visibleCount unchanged (> 8 triggers search box).
    const manyOptionsDef: CustomFieldDef = {
      ...requiredMultiField,
      options: Array.from({ length: 9 }, (_, idx) => ({
        id: `33333333-3333-4333-8333-33333333331${idx}`,
        label: idx === 8 ? '特殊检索标签' : `选项 ${idx + 1}`,
        color: 'blue',
        enabled: true,
      })),
    };
    const searchResult = buildMultiSelectCellOptions({
      def: manyOptionsDef,
      savedIds: [],
      draftIds: [],
      query: '特殊检索',
    });
    expect(searchResult.visibleCount).toBe(9);
    expect(searchResult.options.map((o) => o.label)).toEqual(['特殊检索标签']);
  });

  test('MultiSelectCell renders chips with （已停用）, search when > 8 options, and required alert when empty', async () => {
    const { MultiSelectCell } = await import('@/ui/table/multi-select-cell');

    const htmlWithSaved = renderToStaticMarkup(
      createElement(MultiSelectCell, {
        def: requiredMultiField,
        selectedIds: [optDisabledSaved],
        ariaLabel: '特性标签 P8-1',
        onSave: vi.fn(),
      }),
    );
    expect(htmlWithSaved).toContain('aria-label="特性标签 P8-1"');
    expect(htmlWithSaved).toContain('历史标签（已停用）');
    expect(htmlWithSaved).toContain('max-w-[calc(100vw-24px)]');
    expect(htmlWithSaved).not.toContain('未选废弃');
    expect(htmlWithSaved).not.toContain('placeholder="搜索选项..."');

    // Empty required field renders `—` trigger, required alert, and disabled 清空/保存 buttons.
    const emptyRequiredHtml = renderToStaticMarkup(
      createElement(MultiSelectCell, {
        def: requiredMultiField,
        selectedIds: [],
        ariaLabel: '特性标签 P8-2',
        onSave: vi.fn(),
      }),
    );
    expect(emptyRequiredHtml).toContain('>—<');
    expect(emptyRequiredHtml).toContain('该字段为必填项，至少保留一个选项');

    const manyOptionsDef: CustomFieldDef = {
      ...requiredMultiField,
      options: Array.from({ length: 9 }, (_, idx) => ({
        id: `33333333-3333-4333-8333-33333333332${idx}`,
        label: `标签-${idx + 1}`,
        color: 'indigo',
        enabled: true,
      })),
    };
    const manyHtml = renderToStaticMarkup(
      createElement(MultiSelectCell, {
        def: manyOptionsDef,
        selectedIds: [],
        ariaLabel: '特性标签 P8-3',
        onSave: vi.fn(),
      }),
    );
    expect(manyHtml).toContain('placeholder="搜索选项..."');

    // 3+ selected options render single-line overflow badge (+N), full title tooltip, and sr-only hidden labels.
    const { splitVisibleMultiSelectOptions } = await import('@/ui/table/multi-select-cell');
    expect(splitVisibleMultiSelectOptions(['a'])).toEqual({ visible: ['a'], hidden: [] });
    expect(splitVisibleMultiSelectOptions(['a', 'b'])).toEqual({ visible: ['a', 'b'], hidden: [] });
    expect(splitVisibleMultiSelectOptions(['a', 'b', 'c', 'd'])).toEqual({ visible: ['a'], hidden: ['b', 'c', 'd'] });

    const overflowHtml = renderToStaticMarkup(
      createElement(MultiSelectCell, {
        def: manyOptionsDef,
        selectedIds: manyOptionsDef.options.slice(0, 4).map((o) => o.id),
        ariaLabel: '特性标签 P8-4',
        onSave: vi.fn(),
      }),
    );
    expect(overflowHtml).toContain('data-slot="multiselect-overflow"');
    expect(overflowHtml).toContain('>+3<');
    expect(overflowHtml).toContain('title="标签-1、标签-2、标签-3、标签-4"');
    expect(overflowHtml).toContain('class="sr-only">标签-2、标签-3、标签-4</span>');
  });

  test('CustomFieldCell renders lazy trigger for unlocked single_select without mounting select portal', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const row: TableRow = {
      id: 'item-single-lazy',
      projectId,
      number: 9,
      title: '单选惰性测试',
      description: '',
      type: 'task',
      statusId: statuses[0].id,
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
        [fieldOptionalSingleId]: optSingleEnabled,
      },
    };
    const html = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: optionalSingleField,
        row,
        short: 'P8-9',
        locked: false,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-label="所属领域 P8-9"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toContain('data-slot="select-content"');
  });

  test('CustomFieldCell renders disabled suffix in locked multi_select and delegates unlocked to MultiSelectCell', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const row: TableRow = {
      id: 'item-1',
      projectId,
      number: 1,
      title: '测试行',
      description: '',
      type: 'task',
      statusId: statuses[0].id,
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
        [fieldRequiredMultiId]: [optDisabledSaved, optEnabledA],
      },
    };

    const lockedHtml = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: requiredMultiField,
        row,
        short: 'P8-1',
        locked: true,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(lockedHtml).toContain('历史标签（已停用）');
    expect(lockedHtml).toContain('高风险');
    expect(lockedHtml).not.toContain('role="dialog"');

    const unlockedHtml = renderToStaticMarkup(
      createElement(CustomFieldCell, {
        def: requiredMultiField,
        row,
        short: 'P8-1',
        locked: false,
        pending: false,
        onCommitPatch: vi.fn(),
        onError: vi.fn(),
      }),
    );
    expect(unlockedHtml).toContain('aria-label="特性标签 P8-1"');
    expect(unlockedHtml).toContain('历史标签（已停用）');
    expect(unlockedHtml).toContain('role="dialog"');
  });

  test('BulkCustomFieldPopover helpers filter fields, gate required clear, and build BulkCustomFieldOperation', async () => {
    const { buildBulkCustomFieldOperation, getBulkModeOptions, getBulkSelectableCustomFields, getDefaultBulkMode } =
      await import('@/ui/table/bulk-custom-field-popover');

    const selectable = getBulkSelectableCustomFields([
      numberField,
      disabledSelectField,
      requiredMultiField,
      optionalSingleField,
    ]);
    expect(selectable.map((f) => f.id)).toEqual([fieldRequiredMultiId, fieldOptionalSingleId]);

    expect(getDefaultBulkMode(requiredMultiField)).toBe('add');
    expect(getDefaultBulkMode(optionalSingleField)).toBe('set');

    expect(getBulkModeOptions(requiredMultiField)).toEqual([
      { mode: 'add', label: '追加标签', disabled: false },
      { mode: 'set', label: '覆盖为', disabled: false },
      { mode: 'clear', label: '清空', disabled: true },
    ]);
    expect(getBulkModeOptions(optionalSingleField)).toEqual([
      { mode: 'set', label: '设为', disabled: false },
      { mode: 'clear', label: '清空', disabled: false },
    ]);

    // Required field cannot build clear operation
    expect(
      buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'clear',
        singleOptionId: '',
        multiOptionIds: [],
      }),
    ).toBeNull();

    // Empty / soft-disabled option selection rejected
    expect(
      buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'add',
        singleOptionId: '',
        multiOptionIds: [optDisabledSaved],
      }),
    ).toBeNull();
    expect(
      buildBulkCustomFieldOperation({
        field: optionalSingleField,
        mode: 'set',
        singleOptionId: optSingleDisabled,
        multiOptionIds: [],
      }),
    ).toBeNull();

    // Valid operations
    expect(
      buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'add',
        singleOptionId: '',
        multiOptionIds: [optEnabledA, optEnabledB, optEnabledA],
      }),
    ).toEqual({
      kind: 'custom_field',
      fieldId: fieldRequiredMultiId,
      mode: 'add',
      value: [optEnabledA, optEnabledB],
    });

    expect(
      buildBulkCustomFieldOperation({
        field: optionalSingleField,
        mode: 'set',
        singleOptionId: optSingleEnabled,
        multiOptionIds: [],
      }),
    ).toEqual({
      kind: 'custom_field',
      fieldId: fieldOptionalSingleId,
      mode: 'set',
      value: optSingleEnabled,
    });

    expect(
      buildBulkCustomFieldOperation({
        field: optionalSingleField,
        mode: 'clear',
        singleOptionId: '',
        multiOptionIds: [],
      }),
    ).toEqual({
      kind: 'custom_field',
      fieldId: fieldOptionalSingleId,
      mode: 'clear',
    });
  });

  test('BulkCustomFieldPopover and TableBulkBar mount only with enabled select fields and expose expected controls', async () => {
    const { BulkCustomFieldPopover } = await import('@/ui/table/bulk-custom-field-popover');
    const { TableBulkBar } = await import('@/ui/table/table-bulk-bar');

    const hiddenHtml = renderToStaticMarkup(
      createElement(BulkCustomFieldPopover, {
        customFields: [numberField, disabledSelectField],
        selectedCount: 2,
        onApply: vi.fn(),
      }),
    );
    expect(hiddenHtml).toBe('');

    const popoverHtml = renderToStaticMarkup(
      createElement(BulkCustomFieldPopover, {
        customFields: [requiredMultiField, optionalSingleField],
        selectedCount: 3,
        onApply: vi.fn(),
      }),
    );
    expect(popoverHtml).toContain('批量改标签');
    expect(popoverHtml).toContain('特性标签');
    expect(popoverHtml).toContain('多选');
    expect(popoverHtml).toContain('* 必填');
    expect(popoverHtml).toContain('所属领域');
    expect(popoverHtml).toContain('单选');
    expect(popoverHtml).toContain('追加标签');
    expect(popoverHtml).toContain('覆盖为');
    expect(popoverHtml).toContain('清空');
    expect(popoverHtml).toContain('应用到已选 3 项');
    expect(popoverHtml).toContain('max-w-[calc(100vw-24px)]');
    expect(popoverHtml).not.toContain('历史标签');

    const bulkBarEl = createElement(TableBulkBar, {
      pickedCount: 2,
      statuses,
      activeMembers: members,
      includeUnassigned: true,
      customFields: [requiredMultiField, optionalSingleField],
      scopeOptions: [],
      target: '',
      pending: false,
      onTargetChange: vi.fn(),
      onBulkUpdate: vi.fn(),
      onMove: vi.fn(),
      onClearSelection: vi.fn(),
    });
    const bulkBarHtml = renderToStaticMarkup(bulkBarEl);
    expect(bulkBarHtml).toContain('aria-label="批量操作"');
    expect(bulkBarHtml).toContain('批量改标签');
    expect(bulkBarHtml).toContain('应用到已选 2 项');
  });
});

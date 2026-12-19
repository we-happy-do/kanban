// @vitest-environment happy-dom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { UI_IDS, makeCustomField, makeMember, makeStatus, makeTableRow } from '../support/ui-fixtures';

const [fieldRequiredMultiId, fieldOptionalSingleId, fieldNumberId, fieldDisabledSelectId] = [
  UI_IDS.fieldMulti,
  UI_IDS.fieldSingle,
  UI_IDS.fieldNumber,
  UI_IDS.fieldDisabled,
];
const [optEnabledA, optEnabledB, optDisabledSaved, optDisabledUnselected, optSingleEnabled, optSingleDisabled] = [
  '33333333-3333-4333-8333-333333333301',
  '33333333-3333-4333-8333-333333333302',
  '33333333-3333-4333-8333-333333333303',
  '33333333-3333-4333-8333-333333333304',
  '33333333-3333-4333-8333-333333333305',
  '33333333-3333-4333-8333-333333333306',
];

const requiredMultiField = makeCustomField({
  id: fieldRequiredMultiId,
  name: '特性标签',
  fieldType: 'multi_select',
  required: true,
  options: [
    { id: optEnabledA, label: '高风险', color: 'rose', enabled: true },
    { id: optEnabledB, label: '加速', color: 'emerald', enabled: true },
    { id: optDisabledSaved, label: '历史标签', color: 'amber', enabled: false },
    { id: optDisabledUnselected, label: '未选废弃', color: 'slate', enabled: false },
  ],
});
const optionalSingleField = makeCustomField({
  id: fieldOptionalSingleId,
  name: '所属领域',
  position: 2,
  options: [
    { id: optSingleEnabled, label: '后端', color: 'indigo', enabled: true },
    { id: optSingleDisabled, label: '停用端', color: 'slate', enabled: false },
  ],
});
const numberField = makeCustomField({
  id: fieldNumberId,
  name: '故事点',
  fieldType: 'number',
  position: 3,
  showInBoard: false,
});
const disabledSelectField = makeCustomField({
  id: fieldDisabledSelectId,
  name: '已停用选择字段',
  position: 4,
  showInTable: false,
  showInBoard: false,
  enabled: false,
  options: [{ id: optSingleEnabled, label: '不可用', color: 'slate', enabled: true }],
});
const statuses = [makeStatus({ applicableTypes: ['task'] })];
const members = [makeMember({ role: 'member' })];

describe('P8 Task 10: MultiSelectCell & BulkCustomFieldPopover', () => {
  test('MultiSelectCell helpers enforce Review Focus #2 soft-disabled & required rules', async () => {
    const m = await import('@/ui/table/multi-select-cell');
    expect(m.formatCustomFieldOptionLabel({ label: '高风险', enabled: true })).toBe('高风险');
    expect(m.formatCustomFieldOptionLabel({ label: '历史标签', enabled: false })).toBe('历史标签（已停用）');

    const savedIds = m.normalizeMultiSelectIds(requiredMultiField, [optDisabledSaved, optDisabledSaved, 'unknown-id']);
    expect(savedIds).toEqual([optDisabledSaved]);

    const initial = m.buildMultiSelectCellOptions({ def: requiredMultiField, savedIds, draftIds: savedIds });
    expect(initial.visibleCount).toBe(3);
    expect(initial.options.map((o) => o.id)).toEqual([optEnabledA, optEnabledB, optDisabledSaved]);
    expect(initial.options.find((o) => o.id === optDisabledSaved)).toMatchObject({
      displayLabel: '历史标签（已停用）',
      checked: true,
      disabled: false,
    });

    const disabledOpt = requiredMultiField.options[2];
    const afterUncheck = m.toggleMultiSelectDraftOption(savedIds, disabledOpt, false);
    expect(afterUncheck).toEqual([]);
    expect(m.validateMultiSelectDraft(requiredMultiField, afterUncheck)).toBe('该字段为必填项，至少保留一个选项');
    expect(m.toggleMultiSelectDraftOption(afterUncheck, disabledOpt, true)).toEqual([]);
    expect(
      m
        .buildMultiSelectCellOptions({ def: requiredMultiField, savedIds, draftIds: afterUncheck })
        .options.find((o) => o.id === optDisabledSaved),
    ).toMatchObject({ checked: false, disabled: true });

    const withEnabled = m.toggleMultiSelectDraftOption(afterUncheck, requiredMultiField.options[0], true);
    expect(withEnabled).toEqual([optEnabledA]);
    expect(m.validateMultiSelectDraft(requiredMultiField, withEnabled)).toBeNull();
    expect(m.hasMultiSelectSelectionChanged(savedIds, withEnabled)).toBe(true);
    expect(m.hasMultiSelectSelectionChanged([optEnabledA, optEnabledB], [optEnabledB, optEnabledA])).toBe(false);
    expect(m.validateMultiSelectDraft({ required: false }, [])).toBeNull();

    const manyOptionsDef: CustomFieldDef = {
      ...requiredMultiField,
      options: Array.from({ length: 9 }, (_, i) => ({
        id: `33333333-3333-4333-8333-33333333331${i}`,
        label: i === 8 ? '特殊检索标签' : `选项 ${i + 1}`,
        color: 'blue',
        enabled: true,
      })),
    };
    const searchRes = m.buildMultiSelectCellOptions({
      def: manyOptionsDef,
      savedIds: [],
      draftIds: [],
      query: '特殊检索',
    });
    expect(searchRes.visibleCount).toBe(9);
    expect(searchRes.options.map((o) => o.label)).toEqual(['特殊检索标签']);
  });

  test('MultiSelectCell renders chips with （已停用）, search when > 8 options, and required alert when empty', async () => {
    const { MultiSelectCell, splitVisibleMultiSelectOptions } = await import('@/ui/table/multi-select-cell');
    const user = userEvent.setup();

    const r1 = render(
      <MultiSelectCell
        def={requiredMultiField}
        selectedIds={[optDisabledSaved]}
        ariaLabel="特性标签 P8-1"
        onSave={vi.fn()}
      />,
    );
    const trigger1 = screen.getByRole('button', { name: '特性标签 P8-1' });
    expect(trigger1).toHaveTextContent('历史标签（已停用）');
    await user.click(trigger1);
    const popup1 = document.querySelector('[data-slot="popover-content"]') as HTMLElement;
    expect(popup1).not.toBeNull();
    expect(popup1).toHaveClass('max-w-[calc(100vw-24px)]');
    expect(popup1.textContent).toContain('历史标签（已停用）');
    expect(popup1.textContent).not.toContain('未选废弃');
    expect(within(popup1).queryByPlaceholderText('搜索选项...')).toBeNull();
    r1.unmount();

    const r2 = render(
      <MultiSelectCell def={requiredMultiField} selectedIds={[]} ariaLabel="特性标签 P8-2" onSave={vi.fn()} />,
    );
    const trigger2 = screen.getByRole('button', { name: '特性标签 P8-2' });
    expect(trigger2).toHaveTextContent('—');
    await user.click(trigger2);
    expect(screen.getByText('该字段为必填项，至少保留一个选项')).toBeInTheDocument();
    r2.unmount();

    const manyOptionsDef: CustomFieldDef = {
      ...requiredMultiField,
      options: Array.from({ length: 9 }, (_, i) => ({
        id: `33333333-3333-4333-8333-33333333332${i}`,
        label: `标签-${i + 1}`,
        color: 'indigo',
        enabled: true,
      })),
    };
    const r3 = render(
      <MultiSelectCell def={manyOptionsDef} selectedIds={[]} ariaLabel="特性标签 P8-3" onSave={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: '特性标签 P8-3' }));
    expect(screen.getByPlaceholderText('搜索选项...')).toBeInTheDocument();
    r3.unmount();

    expect(splitVisibleMultiSelectOptions(['a'])).toEqual({ visible: ['a'], hidden: [] });
    expect(splitVisibleMultiSelectOptions(['a', 'b'])).toEqual({ visible: ['a', 'b'], hidden: [] });
    expect(splitVisibleMultiSelectOptions(['a', 'b', 'c', 'd'])).toEqual({ visible: ['a'], hidden: ['b', 'c', 'd'] });

    const r4 = render(
      <MultiSelectCell
        def={manyOptionsDef}
        selectedIds={manyOptionsDef.options.slice(0, 4).map((o) => o.id)}
        ariaLabel="特性标签 P8-4"
        onSave={vi.fn()}
      />,
    );
    expect(r4.container.querySelector('[data-slot="multiselect-overflow"]')).toHaveTextContent('+3');
    expect(r4.container.querySelector('[title="标签-1、标签-2、标签-3、标签-4"]')).not.toBeNull();
    expect(r4.container.querySelector('span.sr-only')).toHaveTextContent('标签-2、标签-3、标签-4');
  });

  test('CustomFieldCell renders lazy trigger for unlocked single_select without mounting select portal', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const rowSingle = makeTableRow({
      id: 'item-single-lazy',
      number: 9,
      customFields: { [fieldOptionalSingleId]: optSingleEnabled },
    });
    const { container } = render(
      <CustomFieldCell
        def={optionalSingleField}
        row={rowSingle}
        short="P8-9"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: '所属领域 P8-9' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-slot', 'select-trigger');
    expect(container.querySelector('[data-slot="select-content"]')).toBeNull();
  });

  test('CustomFieldCell renders disabled suffix in locked multi_select and delegates unlocked to MultiSelectCell', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const user = userEvent.setup();
    const rowMulti = makeTableRow({ customFields: { [fieldRequiredMultiId]: [optDisabledSaved, optEnabledA] } });

    const rLocked = render(
      <CustomFieldCell
        def={requiredMultiField}
        row={rowMulti}
        short="P8-1"
        locked
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(rLocked.container.textContent).toContain('历史标签（已停用）');
    expect(rLocked.container.textContent).toContain('高风险');
    expect(rLocked.container.querySelector('button')).toBeNull();
    rLocked.unmount();

    render(
      <CustomFieldCell
        def={requiredMultiField}
        row={rowMulti}
        short="P8-1"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    const trigger = screen.getByRole('button', { name: '特性标签 P8-1' });
    expect(trigger).toHaveTextContent('历史标签（已停用）');
    await user.click(trigger);
    expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull();
  });

  test('BulkCustomFieldPopover helpers filter fields, gate required clear, and build BulkCustomFieldOperation', async () => {
    const b = await import('@/ui/table/bulk-custom-field-popover');

    expect(
      b
        .getBulkSelectableCustomFields([numberField, disabledSelectField, requiredMultiField, optionalSingleField])
        .map((f) => f.id),
    ).toEqual([fieldRequiredMultiId, fieldOptionalSingleId]);
    expect(b.getDefaultBulkMode(requiredMultiField)).toBe('add');
    expect(b.getDefaultBulkMode(optionalSingleField)).toBe('set');
    expect(b.getBulkModeOptions(requiredMultiField)).toEqual([
      { mode: 'add', label: '追加标签', disabled: false },
      { mode: 'set', label: '覆盖为', disabled: false },
      { mode: 'clear', label: '清空', disabled: true },
    ]);
    expect(b.getBulkModeOptions(optionalSingleField)).toEqual([
      { mode: 'set', label: '设为', disabled: false },
      { mode: 'clear', label: '清空', disabled: false },
    ]);

    expect(
      b.buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'clear',
        singleOptionId: '',
        multiOptionIds: [],
      }),
    ).toBeNull();
    expect(
      b.buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'add',
        singleOptionId: '',
        multiOptionIds: [optDisabledSaved],
      }),
    ).toBeNull();
    expect(
      b.buildBulkCustomFieldOperation({
        field: optionalSingleField,
        mode: 'set',
        singleOptionId: optSingleDisabled,
        multiOptionIds: [],
      }),
    ).toBeNull();
    expect(
      b.buildBulkCustomFieldOperation({
        field: requiredMultiField,
        mode: 'add',
        singleOptionId: '',
        multiOptionIds: [optEnabledA, optEnabledB, optEnabledA],
      }),
    ).toEqual({ kind: 'custom_field', fieldId: fieldRequiredMultiId, mode: 'add', value: [optEnabledA, optEnabledB] });
    expect(
      b.buildBulkCustomFieldOperation({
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
      b.buildBulkCustomFieldOperation({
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
    const user = userEvent.setup();

    const rHidden = render(
      <BulkCustomFieldPopover customFields={[numberField, disabledSelectField]} selectedCount={2} onApply={vi.fn()} />,
    );
    expect(rHidden.container.firstChild).toBeNull();
    rHidden.unmount();

    const rPop = render(
      <BulkCustomFieldPopover
        customFields={[requiredMultiField, optionalSingleField]}
        selectedCount={3}
        onApply={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: '批量改标签' }));
    const popup = document.querySelector('[data-slot="popover-content"]') as HTMLElement;
    expect(popup).toHaveClass('max-w-[calc(100vw-24px)]');
    for (const txt of [
      '特性标签',
      '多选',
      '* 必填',
      '所属领域',
      '单选',
      '追加标签',
      '覆盖为',
      '清空',
      '应用到已选 3 项',
    ]) {
      expect(popup.textContent).toContain(txt);
    }
    expect(popup.textContent).not.toContain('历史标签');
    rPop.unmount();

    render(
      <TableBulkBar
        pickedCount={2}
        statuses={statuses}
        activeMembers={members}
        includeUnassigned
        customFields={[requiredMultiField, optionalSingleField]}
        scopeOptions={[]}
        target=""
        pending={false}
        onTargetChange={vi.fn()}
        onBulkUpdate={vi.fn()}
        onMove={vi.fn()}
        onClearSelection={vi.fn()}
      />,
    );
    const bar = screen.getByRole('region', { name: '批量操作' });
    await user.click(within(bar).getByRole('button', { name: '批量改标签' }));
    expect(screen.getByRole('button', { name: '应用到已选 2 项' })).toBeInTheDocument();
  });
});

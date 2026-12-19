// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { defaultCardFields } from '@/shared/board-model';
import { CUSTOM_FIELD_EMPTY_FILTER, type Filters } from '@/shared/view-config';
import type { CustomFieldDef } from '@/shared/work-item-types';
import { UI_IDS, makeBoardCard, makeCustomField, makeMember, makeStatus, makeTableRow } from '../support/ui-fixtures';

const [fieldSingleId, fieldMultiId, fieldNumId] = [UI_IDS.fieldSingle, UI_IDS.fieldMulti, UI_IDS.fieldNumber];
const [optIndigo, optRose, optEmerald] = [
  '33333333-3333-4333-8333-333333333331',
  '33333333-3333-4333-8333-333333333332',
  '33333333-3333-4333-8333-333333333333',
];

const sampleFields: CustomFieldDef[] = [
  makeCustomField({
    id: fieldSingleId,
    name: '所属领域',
    required: true,
    options: [
      { id: optIndigo, label: '后端', color: 'indigo', enabled: true },
      { id: optRose, label: '旧端', color: 'rose', enabled: false },
    ],
  }),
  makeCustomField({
    id: fieldMultiId,
    name: '特性标签',
    fieldType: 'multi_select',
    position: 2,
    options: [{ id: optEmerald, label: '加速', color: 'emerald', enabled: true }],
  }),
  makeCustomField({ id: fieldNumId, name: '故事点', fieldType: 'number', position: 3 }),
];
const sampleStatuses = [makeStatus()];

describe('P8 8-color tags, board helpers, and active filter bar', () => {
  test('CustomFieldTag renders span when static and button stopping propagation when interactive', async () => {
    const { CustomFieldTag } = await import('@/ui/workspace/custom-field-tag');
    const r1 = render(<CustomFieldTag label="静态标签" color={null} />);
    const span = r1.container.querySelector('span[data-status-color="slate"]');
    expect(span).not.toBeNull();
    expect(span?.className).toContain('bg-[var(--ws-status-bg)]');
    expect(span?.className).toContain('text-[var(--ws-status-fg)]');
    expect(span?.className).toContain('border-[var(--ws-status-border)]');
    r1.unmount();

    const onClick = vi.fn();
    const parentPointerDown = vi.fn();
    const parentClick = vi.fn();
    render(
      <div onPointerDown={parentPointerDown} onClick={parentClick}>
        <CustomFieldTag label="交互标签" color="indigo" active title="点击按「交互标签」筛选" onClick={onClick} />
      </div>,
    );
    const btn = screen.getByRole('button', { name: '交互标签' });
    expect(btn).toHaveAttribute('data-active', 'true');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.pointerDown(btn);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(parentPointerDown).not.toHaveBeenCalled();
    expect(parentClick).not.toHaveBeenCalled();
  });

  test('getCardBadgeInfo separates structured select tag chips and number chips', async () => {
    const { getCardBadgeInfo } = await import('@/ui/board/board-helpers');
    const card = makeBoardCard({
      customFields: { [fieldSingleId]: optIndigo, [fieldMultiId]: [optEmerald], [fieldNumId]: 5 },
    });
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
    const rEmpty = render(
      <ActiveFilterBar
        filters={{ statusIds: [UI_IDS.statusTodo] }}
        statuses={sampleStatuses}
        members={[]}
        customFields={sampleFields}
        ignoreStatusIds
        onUpdateFilters={vi.fn()}
      />,
    );
    expect(rEmpty.container.firstChild).toBeNull();
    rEmpty.unmount();

    const onUpdateFilters = vi.fn<(next: Filters) => void>();
    const filters: Filters = {
      statusIds: [UI_IDS.statusTodo],
      assignees: ['unassigned', UI_IDS.user],
      types: ['task'],
      priorities: ['high'],
      customFields: { [fieldSingleId]: [CUSTOM_FIELD_EMPTY_FILTER, optIndigo] },
    };
    const rActive = render(
      <ActiveFilterBar
        filters={filters}
        statuses={sampleStatuses}
        members={[makeMember({ displayName: '开发甲', role: 'member' })]}
        customFields={sampleFields}
        ignoreStatusIds
        onUpdateFilters={onUpdateFilters}
      />,
    );
    for (const txt of ['所属领域:', '未填写', '后端', '未分配', '开发甲']) {
      expect(rActive.container.textContent).toContain(txt);
    }
    expect(rActive.container.textContent).not.toContain('待办');
    expect(rActive.container.querySelector('[data-status-color="indigo"]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '移除筛选 所属领域：未填写' }));
    expect(onUpdateFilters).toHaveBeenLastCalledWith({ ...filters, customFields: { [fieldSingleId]: [optIndigo] } });

    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(onUpdateFilters).toHaveBeenLastCalledWith({ statusIds: [UI_IDS.statusTodo] });
    rActive.unmount();

    const longName = '超'.repeat(60);
    const rLong = render(
      <ActiveFilterBar
        filters={{ customFields: { [fieldSingleId]: [optIndigo] } }}
        statuses={sampleStatuses}
        members={[]}
        customFields={[{ ...sampleFields[0], name: longName }]}
        ignoreStatusIds={false}
        onUpdateFilters={vi.fn()}
      />,
    );
    expect(rLong.container.querySelector('.overflow-hidden')).not.toBeNull();
    expect(rLong.container.querySelector('.min-w-0.max-w-\\[9rem\\].truncate')).not.toBeNull();
    expect(rLong.container.textContent).toContain(`${longName}:`);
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
    const row = makeTableRow({ customFields: { [fieldSingleId]: optIndigo, [fieldMultiId]: [optEmerald] } });

    const r1 = render(
      <CustomFieldCell
        def={sampleFields[0]}
        row={row}
        short="P8-1"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(r1.container.querySelector('[data-status-color="indigo"]')).not.toBeNull();
    expect(r1.container.textContent).toContain('后端');
    r1.unmount();

    const r2 = render(
      <CustomFieldCell
        def={sampleFields[1]}
        row={row}
        short="P8-1"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(r2.container.querySelector('[data-status-color="emerald"]')).not.toBeNull();
    expect(r2.container.textContent).toContain('加速');
    expect(r2.container.querySelector('[aria-label="特性标签 P8-1"]')).not.toBeNull();
    r2.unmount();

    const disabledOptMultiField: CustomFieldDef = {
      ...sampleFields[1],
      options: [...sampleFields[1].options, { id: optRose, label: '已废弃标签', color: 'rose', enabled: false }],
    };
    const r3 = render(
      <CustomFieldCell
        def={disabledOptMultiField}
        row={{ ...row, customFields: { [fieldMultiId]: [optRose, optEmerald] } }}
        short="P8-1"
        locked
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(r3.container.textContent).toContain('已废弃标签（已停用）');
    expect(r3.container.textContent).toContain('加速');
  });
});

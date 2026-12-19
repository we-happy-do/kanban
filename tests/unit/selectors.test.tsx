// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, test } from 'vitest';
import { ItemTypeSelect } from '@/ui/workspace/item-type-select';
import {
  MemberCombobox,
  UNASSIGNED_MEMBER_VALUE,
  buildMemberComboboxOptions,
  getMemberInitial,
} from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect, buildStatusSelectOptions } from '@/ui/workspace/status-select';
import { makeMember, makeStatus } from '../support/ui-fixtures';

const statuses = [
  makeStatus({ id: 'st-todo', name: '待办', category: 'unstarted', color: 'slate', position: 1 }),
  makeStatus({ id: 'st-doing', name: '进行中', category: 'started', color: 'blue', position: 2, isDefault: false }),
  makeStatus({
    id: 'st-disabled-current',
    name: '旧评审',
    category: 'started',
    color: 'amber',
    position: 3,
    isDefault: false,
    enabled: false,
  }),
  makeStatus({
    id: 'st-disabled-other',
    name: '已废弃阶段',
    category: 'completed',
    color: 'rose',
    position: 4,
    isDefault: false,
    enabled: false,
  }),
];

const members = [
  makeMember({ id: 'u-admin', displayName: '本地管理员', role: 'admin', active: true, assignable: false }),
  makeMember({ id: 'u-1', displayName: '张伟', role: 'admin' }),
  makeMember({ id: 'u-2', displayName: '李娜', role: 'member' }),
  makeMember({ id: 'u-3', displayName: '王磊', role: 'member', active: false }),
  makeMember({ id: 'u-4', displayName: '赵敏', role: 'member', active: false }),
];

describe('domain selectors (Review Focus #4)', () => {
  test('status_select_preserves_disabled_current_status_while_excluding_other_disabled_statuses', () => {
    const options = buildStatusSelectOptions(statuses, 'st-disabled-current');
    expect(options.map((o) => o.value)).toEqual(['st-todo', 'st-doing', 'st-disabled-current']);
    expect(options.find((o) => o.value === 'st-disabled-other')).toBeUndefined();
    expect(options.find((o) => o.value === 'st-disabled-current')).toMatchObject({
      label: '旧评审（已停用）',
      disabled: true,
      isDisabledCurrent: true,
      color: 'amber',
    });
    expect(buildStatusSelectOptions(statuses, 'st-todo').map((o) => o.value)).toEqual(['st-todo', 'st-doing']);

    const { container } = render(
      <StatusSelect
        statuses={statuses}
        value="st-disabled-current"
        onValueChange={() => {}}
        ariaLabel="状态"
        name="statusId"
      />,
    );
    expect(container.textContent).toContain('旧评审（已停用）');
    expect(container.querySelector('[data-status-color="amber"]')).not.toBeNull();
    expect(container.querySelector('input[type="hidden"][name="statusId"]')).toHaveValue('st-disabled-current');
  });

  test('member_combobox_filters_active_members_by_chinese_query_and_retains_former_assignee_readonly', () => {
    expect(getMemberInitial('张伟')).toBe('张');
    expect(getMemberInitial('alice')).toBe('A');

    const allWithFormer = buildMemberComboboxOptions({ members, value: 'u-3', includeUnassigned: true });
    expect(allWithFormer.map((o) => o.id)).toEqual([null, 'u-3', 'u-1', 'u-2']);
    expect(allWithFormer.find((o) => o.id === 'u-4')).toBeUndefined();
    expect(allWithFormer.find((o) => o.id === 'u-3')).toMatchObject({
      label: '王磊（已退出）',
      isFormer: true,
      disabled: true,
      initial: '王',
    });

    const filtered = buildMemberComboboxOptions({ members, value: 'u-3', includeUnassigned: true, query: '李娜' });
    expect(filtered.map((o) => o.id)).toEqual(['u-2']);
    expect(filtered[0]?.label).toBe('李娜');
    expect(
      buildMemberComboboxOptions({ members, value: 'u-1', includeUnassigned: true, query: '不存在的成员' }),
    ).toEqual([]);

    const activeOnly = members.filter((m) => m.active);
    expect(
      buildMemberComboboxOptions({
        members: activeOnly,
        value: 'u-3',
        currentFormer: { id: 'u-3', displayName: '王磊' },
        includeUnassigned: true,
      }).find((o) => o.id === 'u-3'),
    ).toMatchObject({ label: '王磊（已退出）', isFormer: true, disabled: true });

    const normalOptions = buildMemberComboboxOptions({ members, value: null, includeUnassigned: true });
    expect(normalOptions.map((o) => o.id)).toEqual([null, 'u-1', 'u-2']);
    expect(normalOptions.find((o) => o.id === 'u-admin')).toBeUndefined();

    const historicalAdmin = buildMemberComboboxOptions({ members, value: 'u-admin', includeUnassigned: true });
    expect(historicalAdmin.map((o) => o.id)).toEqual([null, 'u-admin', 'u-1', 'u-2']);
    expect(historicalAdmin.find((o) => o.id === 'u-admin')).toMatchObject({
      label: '本地管理员',
      isFormer: false,
      disabled: true,
    });

    const { container } = render(
      <MemberCombobox
        members={activeOnly}
        value="u-3"
        currentFormer={{ id: 'u-3', displayName: '王磊' }}
        onValueChange={() => {}}
        ariaLabel="负责人"
        name="assigneeId"
      />,
    );
    expect(container.textContent).toContain('王磊（已退出）');
    expect(container.querySelector('[role="combobox"]')).not.toBeNull();
    expect(container.querySelector('input[type="hidden"][name="assigneeId"]')).toHaveValue('u-3');
  });

  test('member_combobox_allows_clearing_to_unassigned', () => {
    const options = buildMemberComboboxOptions({ members, value: 'u-1', includeUnassigned: true });
    expect(options.find((o) => o.id === null)).toMatchObject({
      value: UNASSIGNED_MEMBER_VALUE,
      id: null,
      label: '未分配',
      isUnassigned: true,
      disabled: false,
    });

    const { container } = render(
      <MemberCombobox members={members} value={null} onValueChange={() => {}} ariaLabel="负责人" name="assigneeId" />,
    );
    expect(container.textContent).toContain('未分配');
    expect(container.querySelector('input[type="hidden"][name="assigneeId"]')).toHaveValue('');
  });

  test('dropdown_triggers_render_pointer_cursor_class', () => {
    const cases: Array<[ReactElement, string]> = [
      [
        <StatusSelect key="s" statuses={statuses} value="st-todo" onValueChange={() => {}} ariaLabel="状态" compact />,
        'select-trigger',
      ],
      [
        <MemberCombobox key="m" members={members} value={null} onValueChange={() => {}} ariaLabel="负责人" compact />,
        'combobox-trigger',
      ],
      [<PrioritySelect key="p" value="normal" onValueChange={() => {}} ariaLabel="优先级" compact />, 'select-trigger'],
      [<ItemTypeSelect key="t" value="task" onValueChange={() => {}} ariaLabel="类型" compact />, 'select-trigger'],
    ];
    for (const [el, slot] of cases) {
      const { container, unmount } = render(el);
      expect(container.querySelector(`[data-slot="${slot}"]`)).toHaveClass('cursor-pointer');
      unmount();
    }
  });
});

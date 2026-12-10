import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { ProjectMember } from '@/server/projects/access';
import type { Status } from '@/server/work-items/types';

const statuses: Status[] = [
  {
    id: 'st-todo',
    name: '待办',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    isDefault: true,
    enabled: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
  {
    id: 'st-doing',
    name: '进行中',
    category: 'started',
    color: 'blue',
    position: 2,
    isDefault: false,
    enabled: true,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
  {
    id: 'st-disabled-current',
    name: '旧评审',
    category: 'started',
    color: 'amber',
    position: 3,
    isDefault: false,
    enabled: false,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
  {
    id: 'st-disabled-other',
    name: '已废弃阶段',
    category: 'completed',
    color: 'rose',
    position: 4,
    isDefault: false,
    enabled: false,
    applicableTypes: ['task', 'requirement', 'defect'],
  },
];

const members: ProjectMember[] = [
  { id: 'u-admin', displayName: '本地管理员', role: 'admin', active: true, assignable: false },
  { id: 'u-1', displayName: '张伟', role: 'admin', active: true, assignable: true },
  { id: 'u-2', displayName: '李娜', role: 'member', active: true, assignable: true },
  { id: 'u-3', displayName: '王磊', role: 'member', active: false, assignable: true },
  { id: 'u-4', displayName: '赵敏', role: 'member', active: false, assignable: true },
];

describe('domain selectors (Review Focus #4)', () => {
  test('status_select_preserves_disabled_current_status_while_excluding_other_disabled_statuses', async () => {
    const { StatusSelect, buildStatusSelectOptions } = await import('../../src/ui/workspace/status-select');

    const options = buildStatusSelectOptions(statuses, 'st-disabled-current');
    expect(options.map((o) => o.value)).toEqual(['st-todo', 'st-doing', 'st-disabled-current']);
    expect(options.find((o) => o.value === 'st-disabled-other')).toBeUndefined();

    const current = options.find((o) => o.value === 'st-disabled-current');
    expect(current).toMatchObject({
      label: '旧评审（已停用）',
      disabled: true,
      isDisabledCurrent: true,
      color: 'amber',
    });

    // When another work item has an enabled status, no disabled statuses are assignable or shown.
    const activeOnly = buildStatusSelectOptions(statuses, 'st-todo');
    expect(activeOnly.map((o) => o.value)).toEqual(['st-todo', 'st-doing']);

    // SSR output preserves status dot, disabled suffix in trigger, and hidden input for FormData.
    const html = renderToStaticMarkup(
      createElement(StatusSelect, {
        statuses,
        value: 'st-disabled-current',
        onValueChange: () => {},
        ariaLabel: '状态',
        name: 'statusId',
      }),
    );
    expect(html).toContain('旧评审（已停用）');
    expect(html).toContain('data-status-color="amber"');
    expect(html).toContain('type="hidden"');
    expect(html).toContain('name="statusId"');
    expect(html).toContain('value="st-disabled-current"');
  });

  test('member_combobox_filters_active_members_by_chinese_query_and_retains_former_assignee_readonly', async () => {
    const { MemberCombobox, buildMemberComboboxOptions, getMemberInitial } =
      await import('../../src/ui/workspace/member-combobox');

    expect(getMemberInitial('张伟')).toBe('张');
    expect(getMemberInitial('alice')).toBe('A');

    // Former current assignee u-3 is retained as disabled read-only; other former member u-4 is excluded.
    const allWithFormer = buildMemberComboboxOptions({
      members,
      value: 'u-3',
      includeUnassigned: true,
    });
    expect(allWithFormer.map((o) => o.id)).toEqual([null, 'u-3', 'u-1', 'u-2']);
    expect(allWithFormer.find((o) => o.id === 'u-4')).toBeUndefined();
    expect(allWithFormer.find((o) => o.id === 'u-3')).toMatchObject({
      label: '王磊（已退出）',
      isFormer: true,
      disabled: true,
      initial: '王',
    });

    // Chinese query filtering matches only matching active members (and never surfaces u-4).
    const filtered = buildMemberComboboxOptions({
      members,
      value: 'u-3',
      includeUnassigned: true,
      query: '李娜',
    });
    expect(filtered.map((o) => o.id)).toEqual(['u-2']);
    expect(filtered[0]?.label).toBe('李娜');

    const emptyFiltered = buildMemberComboboxOptions({
      members,
      value: 'u-1',
      includeUnassigned: true,
      query: '不存在的成员',
    });
    expect(emptyFiltered).toEqual([]);

    // Explicit currentFormer prop works even when members only contains active members.
    const activeOnlyMembers = members.filter((m) => m.active);
    const withExplicitFormer = buildMemberComboboxOptions({
      members: activeOnlyMembers,
      value: 'u-3',
      currentFormer: { id: 'u-3', displayName: '王磊' },
      includeUnassigned: true,
    });
    expect(withExplicitFormer.find((o) => o.id === 'u-3')).toMatchObject({
      label: '王磊（已退出）',
      isFormer: true,
      disabled: true,
    });

    // Non-assignable local admin is excluded from selectable options,
    // and if historically assigned is retained only as disabled read-only without exited suffix.
    const normalOptions = buildMemberComboboxOptions({
      members,
      value: null,
      includeUnassigned: true,
    });
    expect(normalOptions.map((o) => o.id)).toEqual([null, 'u-1', 'u-2']);
    expect(normalOptions.find((o) => o.id === 'u-admin')).toBeUndefined();

    const historicalLocalAdmin = buildMemberComboboxOptions({
      members,
      value: 'u-admin',
      includeUnassigned: true,
    });
    expect(historicalLocalAdmin.map((o) => o.id)).toEqual([null, 'u-admin', 'u-1', 'u-2']);
    expect(historicalLocalAdmin.find((o) => o.id === 'u-admin')).toMatchObject({
      label: '本地管理员',
      isFormer: false,
      disabled: true,
    });

    // SSR output renders trigger with former assignee label, avatar initial, and hidden FormData input.
    const html = renderToStaticMarkup(
      createElement(MemberCombobox, {
        members: activeOnlyMembers,
        value: 'u-3',
        currentFormer: { id: 'u-3', displayName: '王磊' },
        onValueChange: () => {},
        ariaLabel: '负责人',
        name: 'assigneeId',
      }),
    );
    expect(html).toContain('王磊（已退出）');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('type="hidden"');
    expect(html).toContain('name="assigneeId"');
    expect(html).toContain('value="u-3"');
  });

  test('member_combobox_allows_clearing_to_unassigned', async () => {
    const { MemberCombobox, buildMemberComboboxOptions, UNASSIGNED_MEMBER_VALUE } =
      await import('../../src/ui/workspace/member-combobox');

    const options = buildMemberComboboxOptions({
      members,
      value: 'u-1',
      includeUnassigned: true,
    });
    const unassigned = options.find((o) => o.id === null);
    expect(unassigned).toMatchObject({
      value: UNASSIGNED_MEMBER_VALUE,
      id: null,
      label: '未分配',
      isUnassigned: true,
      disabled: false,
    });

    // When value is null, trigger displays 未分配 and hidden input carries empty string.
    const html = renderToStaticMarkup(
      createElement(MemberCombobox, {
        members,
        value: null,
        onValueChange: () => {},
        ariaLabel: '负责人',
        name: 'assigneeId',
      }),
    );
    expect(html).toContain('未分配');
    expect(html).toContain('name="assigneeId"');
    expect(html).toContain('value=""');
  });

  test('dropdown_triggers_render_pointer_cursor_class', async () => {
    const { StatusSelect } = await import('../../src/ui/workspace/status-select');
    const { MemberCombobox } = await import('../../src/ui/workspace/member-combobox');
    const { PrioritySelect } = await import('../../src/ui/workspace/priority-select');
    const { ItemTypeSelect } = await import('../../src/ui/workspace/item-type-select');

    const statusHtml = renderToStaticMarkup(
      createElement(StatusSelect, {
        statuses,
        value: 'st-todo',
        onValueChange: () => {},
        ariaLabel: '状态',
        compact: true,
      }),
    );
    const memberHtml = renderToStaticMarkup(
      createElement(MemberCombobox, {
        members,
        value: null,
        onValueChange: () => {},
        ariaLabel: '负责人',
        compact: true,
      }),
    );
    const priorityHtml = renderToStaticMarkup(
      createElement(PrioritySelect, {
        value: 'normal',
        onValueChange: () => {},
        ariaLabel: '优先级',
        compact: true,
      }),
    );
    const typeHtml = renderToStaticMarkup(
      createElement(ItemTypeSelect, {
        value: 'task',
        onValueChange: () => {},
        ariaLabel: '类型',
        compact: true,
      }),
    );

    expect(statusHtml).toMatch(
      /data-slot="select-trigger"[^>]*cursor-pointer|cursor-pointer[^>]*data-slot="select-trigger"/,
    );
    expect(memberHtml).toMatch(
      /data-slot="combobox-trigger"[^>]*cursor-pointer|cursor-pointer[^>]*data-slot="combobox-trigger"/,
    );
    expect(priorityHtml).toMatch(
      /data-slot="select-trigger"[^>]*cursor-pointer|cursor-pointer[^>]*data-slot="select-trigger"/,
    );
    expect(typeHtml).toMatch(
      /data-slot="select-trigger"[^>]*cursor-pointer|cursor-pointer[^>]*data-slot="select-trigger"/,
    );
  });
});

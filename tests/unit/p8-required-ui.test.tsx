// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import { defaultView } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import {
  UI_IDS,
  makeCustomField,
  makeMember,
  makeProject,
  makeStatus,
  makeTableRow,
  makeWorkItem,
  makeWorkflow,
} from '../support/ui-fixtures';

const routerRefreshMock = vi.fn();
const notifySuccessMock = vi.fn();
const createChildItemActionMock = vi.fn();
const createItemInlineMock = vi.fn();
const getItemDetailActionMock = vi.fn();
const searchParentCandidatesActionMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerRefreshMock }),
  usePathname: () => `/projects/${UI_IDS.project}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => ({ default: (await import('../support/ui-fixtures')).MockNextLink }));
vi.mock('nuqs', async () => ({
  ...(await vi.importActual<typeof import('nuqs')>('nuqs')),
  useQueryStates: () => [{ q: '' }, vi.fn()],
}));
vi.mock('@/ui/workspace/toast', () => ({ notifySuccess: (...a: unknown[]) => notifySuccessMock(...a) }));
vi.mock('@/actions/project', async () => ({
  ...(await vi.importActual<typeof import('@/actions/project')>('@/actions/project')),
  createChildItemAction: (...a: unknown[]) => createChildItemActionMock(...a),
  createItemInline: (...a: unknown[]) => createItemInlineMock(...a),
  getItemDetailAction: (...a: unknown[]) => getItemDetailActionMock(...a),
  searchParentCandidatesAction: (...a: unknown[]) => searchParentCandidatesActionMock(...a),
}));
vi.mock('@/ui/item-detail/activity-section', () => ({ ActivitySection: () => <section data-mock-activity="true" /> }));
vi.mock('@/ui/item-detail/checklist-section', () => ({
  ChecklistSection: () => <section data-mock-checklist="true" />,
}));
vi.mock('@/ui/item-detail/attachments-section', () => ({
  AttachmentsSection: () => <section data-mock-attachments="true" />,
}));
vi.mock('@/ui/item-detail/attachment-lightbox', () => ({ AttachmentLightbox: () => null }));

const { project: projectId, iter: iterId, statusTodo: statusTodoId, user: userId, item: itemId } = UI_IDS;
const [singleId, multiId, numberId, disabledId] = [
  UI_IDS.fieldSingle,
  UI_IDS.fieldMulti,
  UI_IDS.fieldNumber,
  UI_IDS.fieldDisabled,
];

const sampleProject = makeProject({ code: 'P8U', name: '必填交互测试项目' });
const sampleStatuses: Status[] = [makeStatus()];
const sampleWorkflow = makeWorkflow(statusTodoId);
const sampleMembers = [makeMember()];
const sampleItem = makeWorkItem({
  title: '父任务',
  startDate: '2026-12-01',
  dueDate: '2026-12-10',
  estimateDays: 3,
  scope: { kind: 'iteration', iterationId: iterId },
});
const sampleFields: CustomFieldDef[] = [
  makeCustomField({
    id: singleId,
    name: '来源渠道',
    fieldType: 'single_select',
    required: true,
    options: [
      { id: 'opt-s1', label: '客户反馈', color: 'rose', enabled: true },
      { id: 'opt-s2', label: '旧选项', color: null, enabled: false },
    ],
  }),
  makeCustomField({
    id: multiId,
    name: '影响范围',
    fieldType: 'multi_select',
    position: 2,
    showInBoard: false,
    options: [
      { id: 'opt-m1', label: 'Web', color: 'blue', enabled: true },
      { id: 'opt-m2', label: '停用端', color: 'slate', enabled: false },
    ],
  }),
  makeCustomField({ id: numberId, name: '故事点', fieldType: 'number', position: 3, required: true }),
  makeCustomField({
    id: disabledId,
    name: '已停用字段',
    fieldType: 'number',
    position: 4,
    showInTable: false,
    showInBoard: false,
    enabled: false,
    required: true,
  }),
];

describe('P8 required-field UI helpers, components & lifecycle wiring', () => {
  beforeEach(() => {
    for (const fn of [
      routerRefreshMock,
      notifySuccessMock,
      createChildItemActionMock,
      createItemInlineMock,
      getItemDetailActionMock,
      searchParentCandidatesActionMock,
    ]) {
      fn.mockReset();
    }
  });

  afterEach(() => vi.restoreAllMocks());

  test('required-field helpers accept 0, detect missing fields, and enforce inline rollback rules', async () => {
    const h = await import('@/ui/workspace/required-field-helpers');

    expect(h.parseEstimateDaysValue('')).toEqual({ ok: true, value: null });
    expect(h.parseEstimateDaysValue('0')).toEqual({ ok: true, value: 0 });
    expect(h.parseEstimateDaysValue('1.25')).toEqual({ ok: true, value: 1.25 });
    expect(h.parseEstimateDaysValue('-1').ok).toBe(false);
    expect(h.parseEstimateDaysValue('', true).ok).toBe(false);

    expect(h.hasRequiredFields(sampleProject, [sampleFields[1], sampleFields[3]])).toBe(false);
    expect(h.hasRequiredFields({ requiredBuiltinFields: ['dueDate'] }, [])).toBe(true);
    expect(h.hasRequiredFields(sampleProject, sampleFields)).toBe(true);

    expect(
      h.findMissingRequiredFieldLabels({
        requiredBuiltinFields: ['assignee', 'estimateDays', 'description'],
        builtinValues: { assigneeId: userId, startDate: null, dueDate: null, estimateDays: 0, description: '详细说明' },
        customFields: sampleFields,
        resolveCustomFieldValue: (f) => (f.id === singleId ? 'opt-s2' : f.id === numberId ? 0 : undefined),
      }),
    ).toEqual([]);
    expect(
      h.findMissingRequiredFieldLabels({
        requiredBuiltinFields: ['assignee', 'startDate', 'estimateDays', 'description'],
        builtinValues: { assigneeId: null, startDate: '', dueDate: null, estimateDays: null, description: '   ' },
        customFields: sampleFields,
        resolveCustomFieldValue: () => null,
      }),
    ).toEqual(['负责人', '计划开始', '预估人天', '描述', '来源渠道', '故事点']);

    expect(
      h.extractCustomFieldPatchForCreate(sampleFields, {
        [singleId]: 'opt-s1',
        [multiId]: ['opt-m1'],
        [numberId]: '0',
      }),
    ).toEqual({ ok: true, patch: { [singleId]: 'opt-s1', [multiId]: ['opt-m1'], [numberId]: 0 } });
    expect(
      h.buildInheritedRequiredCustomFields(sampleFields, {
        [singleId]: 'opt-s2',
        [multiId]: ['opt-m1'],
        [numberId]: 0,
      }),
    ).toEqual({ [numberId]: 0 });
    expect(h.buildCustomFieldDraftsFromPatch(sampleFields, { [singleId]: 'opt-s1', [numberId]: 0 })).toEqual({
      [singleId]: 'opt-s1',
      [numberId]: '0',
    });

    const init = h.buildInitialCreateDialogState(
      { title: '子任务标题', type: 'task', customFields: { [numberId]: 0 } },
      sampleStatuses,
      sampleFields,
      { task: '模板内容', requirement: '', defect: '' },
    );
    expect(init).toMatchObject({ title: '子任务标题', description: '模板内容', customValues: { [numberId]: '0' } });

    expect(
      h.buildQuickCreateFallbackPrefill({
        title: '快建项',
        status: { ...sampleStatuses[0], applicableTypes: ['defect'] },
        filterTypes: ['defect'],
        assigneeId: userId,
      }),
    ).toEqual({
      title: '快建项',
      statusId: statusTodoId,
      type: 'defect',
      assigneeId: userId,
      notice: '当前项目有必填字段，请补全后创建',
    });

    for (const order of ['createThenClose', 'closeThenCreate', 'cancelOnly'] as const) {
      const clearSpy = vi.fn();
      let fb: { prefill: { title?: string }; onDone: () => void } | null = {
        prefill: { title: '项' },
        onDone: clearSpy,
      };
      const binding = h.createQuickCreateDialogBinding(fb, (next) => {
        fb = next;
      });
      expect(binding.externalOpen).toBe(true);
      if (order === 'createThenClose') {
        binding.onCreated();
        binding.onExternalOpenChange(false);
      } else if (order === 'closeThenCreate') {
        binding.onExternalOpenChange(false);
        binding.onCreated();
      } else {
        binding.onExternalOpenChange(false);
      }
      expect(clearSpy).toHaveBeenCalledTimes(order === 'cancelOnly' ? 0 : 1);
      expect(fb).toBeNull();
    }

    const submitEvents: string[] = [];
    await h.performCreateItemSubmit({
      createAction: async (raw) => {
        submitEvents.push(`createAction:${raw.title}`);
        return { ok: true, item: { id: 'item-new', number: 7, title: raw.title } };
      },
      input: { title: '新建落盘', type: 'task', parentId: itemId, customFields: { [numberId]: 0 } },
      onCreated: () => submitEvents.push('onCreated'),
      closeDialog: () => submitEvents.push('closeDialog'),
      onSuccessNotify: () => submitEvents.push('notifySuccess'),
      onRefresh: () => submitEvents.push('refresh'),
      onError: () => submitEvents.push('error'),
    });
    expect(submitEvents).toEqual(['createAction:新建落盘', 'onCreated', 'closeDialog', 'notifySuccess', 'refresh']);

    const errEvents: string[] = [];
    await h.performCreateItemSubmit({
      createAction: async () => ({ ok: false, error: '不能关联已归档的父工作项' }),
      input: { title: '冲突子任务', type: 'task', parentId: itemId },
      onCreated: () => errEvents.push('onCreated'),
      closeDialog: () => errEvents.push('closeDialog'),
      onSuccessNotify: () => errEvents.push('notifySuccess'),
      onRefresh: () => errEvents.push('refresh'),
      onError: (msg) => errEvents.push(`error:${msg}`),
    });
    expect(errEvents).toEqual(['error:不能关联已归档的父工作项']);

    const [blockedDate, committedDate, resetEst, errEst, commitEst, resetNum, errNum, commitNum] = Array.from(
      { length: 8 },
      () => vi.fn(),
    );
    h.commitInlineDateValue({
      nextValue: '',
      previousValue: '2026-12-01',
      isRequired: true,
      fieldLabel: '计划开始',
      onBlocked: blockedDate,
      onCommit: committedDate,
    });
    expect(blockedDate).toHaveBeenCalledWith('必填字段「计划开始」不能为空。');
    expect(committedDate).not.toHaveBeenCalled();

    h.commitInlineEstimateValue({
      rawValue: '',
      badInput: false,
      previousValue: 3,
      isRequired: true,
      resetInput: resetEst,
      onError: errEst,
      onCommit: commitEst,
    });
    expect(resetEst).toHaveBeenCalledTimes(1);
    expect(errEst).toHaveBeenCalledWith('必填字段「预估人天」不能为空。');
    expect(commitEst).not.toHaveBeenCalled();
    h.commitInlineEstimateValue({
      rawValue: '0',
      badInput: false,
      previousValue: 3,
      isRequired: true,
      resetInput: resetEst,
      onError: errEst,
      onCommit: commitEst,
    });
    expect(commitEst).toHaveBeenCalledWith(0);

    h.commitInlineCustomNumberValue({
      rawValue: '',
      badInput: false,
      previousValue: 5,
      fieldName: '故事点',
      isRequired: true,
      resetInput: resetNum,
      onError: errNum,
      onCommit: commitNum,
    });
    expect(resetNum).toHaveBeenCalledTimes(1);
    expect(errNum).toHaveBeenCalledWith('必填字段「故事点」不能为空。');
    expect(commitNum).not.toHaveBeenCalled();

    expect(
      h.resolveHierarchyChildCreation({
        project: { requiredBuiltinFields: ['assignee'] },
        customFields: sampleFields,
        customFieldValues: { [singleId]: 'opt-s2', [numberId]: 0 },
        parentId: itemId,
        title: '  子任务A  ',
      }),
    ).toEqual({
      kind: 'dialog',
      prefill: {
        title: '子任务A',
        type: 'task',
        parentId: itemId,
        customFields: { [numberId]: 0 },
        notice: '当前项目有必填字段，请补全后创建',
      },
    });
    expect(
      h.resolveHierarchyChildCreation({
        project: { requiredBuiltinFields: [] },
        customFields: sampleFields,
        customFieldValues: {},
        parentId: itemId,
        title: '  子任务B  ',
      }),
    ).toEqual({ kind: 'direct', title: '子任务B' });
  });

  test('CreateItemCustomFields, DescriptionField, and CustomFieldsSection render required markers cleanly', async () => {
    const { CreateItemCustomFields } = await import('@/ui/workspace/create-item-custom-fields');
    const { DescriptionField } = await import('@/ui/item-detail/description-field');
    const { CustomFieldsSection } = await import('@/ui/item-detail/custom-fields-section');

    const r1 = render(
      <CreateItemCustomFields
        baseId="test"
        fields={sampleFields}
        values={{ [singleId]: 'opt-s1', [numberId]: '0' }}
        onChange={() => {}}
      />,
    );
    expect(r1.container.textContent).toContain('来源渠道');
    expect(r1.container.textContent).toContain('故事点');
    expect(r1.container.textContent).not.toContain('已停用字段');
    expect(r1.container.textContent).not.toContain('旧选项');
    expect(r1.container.querySelector('.ws-status-dot[data-status-color="rose"]')).not.toBeNull();
    expect(r1.container.querySelector('[aria-required="true"]')).not.toBeNull();
    r1.unmount();

    const r2 = render(
      <DescriptionField
        projectId={projectId}
        itemId={itemId}
        descId="desc"
        mode="page"
        description=""
        preview={false}
        disabled={false}
        required
        onPreviewChange={() => {}}
        onChange={() => {}}
        onApplyDescription={() => {}}
        onAttachmentUploaded={() => {}}
        onPreviewImage={() => {}}
      />,
    );
    expect(r2.container.querySelector('[aria-required="true"]')).not.toBeNull();
    expect(r2.container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    r2.unmount();

    const r3 = render(
      <CustomFieldsSection
        baseId="detail"
        fields={sampleFields.filter((f) => f.enabled)}
        savedValues={{ [singleId]: 'opt-s2', [numberId]: 0 }}
        drafts={{}}
        disabled={false}
        onDraftsChange={() => {}}
      />,
    );
    expect(r3.container.textContent).toContain('旧选项（已停用）');
    expect(r3.container.querySelector('[aria-required="true"]')).not.toBeNull();
    expect(r3.container.querySelector('input[value="0"]')).not.toBeNull();
  });

  test('CreateItemDialog renders prefill notice/0 and blocks submission when required fields are missing', async () => {
    const { CreateItemDialog } = await import('@/ui/workspace/create-item-dialog');
    const user = userEvent.setup();
    const createAction = vi.fn(async (raw: CreateItemInlineInput): Promise<CreateItemInlineResult> => ({
      ok: true,
      item: { id: 'new-item-1', number: 12, title: raw.title },
    }));
    const baseProps = {
      hideTrigger: true,
      statuses: sampleStatuses,
      workflow: sampleWorkflow,
      members: sampleMembers,
      createAction,
      externalOpen: true,
      onExternalOpenChange: vi.fn(),
      onCreated: vi.fn(),
    };

    const r1 = render(
      <CreateItemDialog
        {...baseProps}
        project={{ ...sampleProject, requiredBuiltinFields: ['estimateDays'] }}
        customFields={sampleFields}
        initialPrefill={{ title: '缺预估任务', type: 'task', notice: '当前项目有必填字段，请补全后创建' }}
      />,
    );
    const dialog1 = screen.getByRole('dialog');
    await user.click(within(dialog1).getByRole('button', { name: '创建' }));
    expect(createAction).not.toHaveBeenCalled();
    r1.unmount();

    const r2 = render(
      <CreateItemDialog
        {...baseProps}
        project={sampleProject}
        customFields={[sampleFields[2]]}
        initialPrefill={{
          title: '缺故事点任务',
          statusId: statusTodoId,
          type: 'task',
          parentId: itemId,
          notice: '当前项目有必填字段，请补全后创建',
        }}
      />,
    );
    const dialog2 = screen.getByRole('dialog');
    expect(within(dialog2).getByText('当前项目有必填字段，请补全后创建')).toBeInTheDocument();
    expect(dialog2.textContent).toContain('故事点');
    await user.click(within(dialog2).getByRole('button', { name: '创建' }));
    expect(createAction).not.toHaveBeenCalled();
    r2.unmount();

    render(
      <CreateItemDialog
        {...baseProps}
        project={sampleProject}
        customFields={[sampleFields[2]]}
        initialPrefill={{
          title: '零值自定义字段任务',
          statusId: statusTodoId,
          type: 'task',
          parentId: itemId,
          customFields: { [numberId]: 0 },
          notice: '当前项目有必填字段，请补全后创建',
        }}
      />,
    );
    expect(within(screen.getByRole('dialog')).getByRole('spinbutton', { name: /故事点/ })).toHaveValue(0);
  });

  test('CustomFieldCell hides clear option on required single_select when non-empty and rolls back required number clear', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const rowBase = makeTableRow({
      assigneeId: userId,
      assigneeName: '张三',
      assigneeActive: true,
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      estimateDays: 3,
      scope: { kind: 'iteration', iterationId: iterId },
      customFields: { [singleId]: 'opt-s1', [numberId]: 5 },
    });

    const r1 = render(
      <CustomFieldCell
        def={sampleFields[0]}
        row={rowBase}
        short="P8U-1"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(r1.container.textContent).not.toContain('—');
    r1.unmount();

    const r2 = render(
      <CustomFieldCell
        def={sampleFields[0]}
        row={{ ...rowBase, customFields: {} }}
        short="P8U-1"
        locked={false}
        pending={false}
        onCommitPatch={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(r2.container.textContent).toContain('—');
    r2.unmount();

    const onCommitPatch = vi.fn();
    const onError = vi.fn();
    render(
      <CustomFieldCell
        def={sampleFields[2]}
        row={rowBase}
        short="P8U-1"
        locked={false}
        pending={false}
        onCommitPatch={onCommitPatch}
        onError={onError}
      />,
    );
    const input = screen.getByRole('spinbutton') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.blur(input);
    expect(input.value).toBe('5');
    expect(onError).toHaveBeenCalledWith('必填字段「故事点」不能为空。');
    expect(onCommitPatch).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.blur(input);
    expect(onCommitPatch).toHaveBeenCalledWith({ customFields: { [numberId]: 0 } }, expect.any(Object));
  });

  test('WorkTable blocks required keyboard date clear without mutating and routes quick-create through fallback dialog', async () => {
    const { WorkTable } = await import('@/ui/table/work-table');
    const user = userEvent.setup();
    const mutate = vi.fn(async () => ({ ok: true as const }));
    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'x', number: 2, title: 'x' } }));

    render(
      <WorkTable
        project={{ ...sampleProject, requiredBuiltinFields: ['assignee', 'startDate', 'dueDate', 'estimateDays'] }}
        scope={{ kind: 'iteration', iterationId: iterId }}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        iterations={[]}
        config={{ ...defaultView, columns: ['title', 'assignee', 'startDate', 'dueDate', 'estimateDays'] }}
        result={{
          kind: 'flat',
          items: [
            makeTableRow({
              title: '列表任务',
              assigneeId: userId,
              assigneeName: '张三',
              assigneeActive: true,
              startDate: '2026-12-01',
              dueDate: '2026-12-10',
              estimateDays: 2,
              scope: { kind: 'iteration', iterationId: iterId },
            }),
          ],
          nextCursor: null,
          summary: { totalCount: 1, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
        }}
        archived={false}
        canCreate
        href={`/projects/${projectId}`}
        mutate={mutate}
        createItem={createItem}
      />,
    );

    // Required assignee omits "未分配" option when combobox opens
    await user.click(screen.getByRole('combobox', { name: '负责人' }));
    expect(screen.queryByRole('option', { name: '未分配' })).toBeNull();
    await user.keyboard('{Escape}');

    // Required start/due DatePicker inputs carry required attribute and block keyboard clear without mutating
    const startInput = screen.getByLabelText('计划开始 P8U-1');
    const dueInput = screen.getByLabelText('截止日期');
    expect(startInput).toHaveAttribute('required');
    expect(dueInput).toHaveAttribute('required');
    await user.clear(startInput);
    await user.keyboard('{Enter}');
    await user.clear(dueInput);
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalled();

    // QuickCreateRow routes into real fallback CreateItemDialog without calling createItem directly
    const quickInput = screen.getByRole('textbox', { name: /快速新建/ });
    await user.type(quickInput, '需要补全必填的任务{Enter}');
    expect(createItem).not.toHaveBeenCalled();
    const fallbackDialog = screen.getByRole('dialog');
    expect(within(fallbackDialog).getByText('当前项目有必填字段，请补全后创建')).toBeInTheDocument();
    expect(within(fallbackDialog).getByDisplayValue('需要补全必填的任务')).toBeInTheDocument();
  });

  test('Board quick-create routes through fallback dialog when project has required fields', async () => {
    const { Board } = await import('@/ui/board/board');
    const user = userEvent.setup();
    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'x', number: 2, title: 'x' } }));

    render(
      <Board
        board={{ lanes: [{ id: 'all', label: '全部', columns: [{ status: sampleStatuses[0], items: [] }] }] }}
        project={{ ...sampleProject, requiredBuiltinFields: ['dueDate'] }}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        swimlanes={false}
        ignoredFilter={false}
        toggleHref={`/projects/${projectId}?tab=board&lanes=1`}
        changeStatus={vi.fn(async () => ({ ok: true as const }))}
        canCreate
        createItem={createItem}
      />,
    );

    await user.click(screen.getByRole('button', { name: /快速新建/ }));
    const colInput = screen.getByRole('textbox', { name: /在待办列快速新建/ });
    await user.type(colInput, '看板快建任务{Enter}');
    expect(createItem).not.toHaveBeenCalled();
    const fallbackDialog = screen.getByRole('dialog');
    expect(within(fallbackDialog).getByText('当前项目有必填字段，请补全后创建')).toBeInTheDocument();
    expect(within(fallbackDialog).getByDisplayValue('看板快建任务')).toBeInTheDocument();
  });

  test('HierarchySection refreshes children on CreateItemDialog onCreated and ItemDetailEditor enforces noValidate required save', async () => {
    const { HierarchySection } = await import('@/ui/item-detail/hierarchy-section');
    const { ItemDetailEditor } = await import('@/ui/item-detail/item-detail-editor');
    const user = userEvent.setup();
    getItemDetailActionMock.mockResolvedValue({
      ok: true,
      data: {
        children: [
          {
            id: 'child-1',
            number: 2,
            title: '新子任务',
            type: 'task',
            statusId: statusTodoId,
            statusName: '待办',
            statusCategory: 'unstarted',
            statusColor: 'slate',
            assigneeName: null,
            scope: { kind: 'backlog' },
            archivedAt: null,
          },
        ],
      },
    });
    const saveAction = vi.fn(async () => ({ ok: true as const, item: { ...sampleItem, version: 2 } }));
    const archiveAction = vi.fn(async () => ({ ok: true as const, item: sampleItem }));

    const r1 = render(
      <ItemDetailEditor
        mode="page"
        initialDetail={{
          item: { ...sampleItem, description: '' },
          estimateRolledUp: false,
          project: {
            ...sampleProject,
            requiredBuiltinFields: ['assignee', 'startDate', 'dueDate', 'estimateDays', 'description'],
          },
          statuses: sampleStatuses,
          members: sampleMembers,
          iterations: [],
          currentUserId: userId,
          isProjectAdmin: true,
          comments: [],
          commentsNextCursor: null,
          checklists: [],
          activities: [],
          workflow: sampleWorkflow,
          parent: null,
          children: [],
          childProgress: null,
          customFields: sampleFields,
          customFieldValues: { [singleId]: 'opt-s2', [numberId]: 0 },
          attachments: [],
          links: [],
        }}
        saveAction={saveAction}
        archiveAction={archiveAction}
      />,
    );

    expect(r1.container.querySelector('form')).toHaveAttribute('novalidate');
    await user.click(screen.getByRole('combobox', { name: '负责人' }));
    expect(screen.queryByRole('option', { name: '未分配' })).toBeNull();
    await user.keyboard('{Escape}');
    for (const label of ['开始日期', '截止日期']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('required');
    }
    expect(r1.container.textContent).not.toContain('清除开始');
    expect(r1.container.textContent).not.toContain('清除截止');
    r1.unmount();

    render(
      <HierarchySection
        mode="page"
        project={{ ...sampleProject, requiredBuiltinFields: ['assignee'] }}
        projectId={projectId}
        projectCode={sampleProject.code}
        item={sampleItem}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        customFieldValues={{ [singleId]: 'opt-s2', [numberId]: 0 }}
        iterations={[]}
        parent={null}
        childrenItems={[]}
        childProgress={null}
        saveAction={saveAction}
        onItemUpdated={vi.fn()}
      />,
    );
    expect(screen.getByText('添加子任务')).toBeInTheDocument();
  });

  test('WorkTable, Board, and HierarchySection wire CreateItemDialog quick-create completion before clearing fallback', async () => {
    const createdDialogProps: Array<Record<string, unknown>> = [];
    vi.resetModules();
    vi.doMock('@/ui/workspace/create-item-dialog', () => ({
      CreateItemDialog: (props: Record<string, unknown>) => {
        createdDialogProps.push(props);
        return <div data-mock-create-dialog="true" />;
      },
    }));

    const { WorkTable } = await import('@/ui/table/work-table');
    const { Board } = await import('@/ui/board/board');
    const { HierarchySection } = await import('@/ui/item-detail/hierarchy-section');
    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'c1', number: 9, title: 'created' } }));
    const reqProject = { ...sampleProject, requiredBuiltinFields: ['assignee' as const] };
    const itemTemplates = { task: '模板', requirement: '', defect: '' };

    render(
      <WorkTable
        project={reqProject}
        scope={{ kind: 'iteration', iterationId: iterId }}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        itemTemplates={itemTemplates}
        iterations={[]}
        config={defaultView}
        result={{
          kind: 'flat',
          items: [],
          nextCursor: null,
          summary: { totalCount: 0, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
        }}
        archived={false}
        canCreate
        href={`/projects/${projectId}`}
        mutate={vi.fn(async () => ({ ok: true as const }))}
        createItem={createItem}
      />,
    );
    render(
      <Board
        board={{ lanes: [{ id: 'all', label: '全部', columns: [{ status: sampleStatuses[0], items: [] }] }] }}
        project={reqProject}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        itemTemplates={itemTemplates}
        swimlanes={false}
        ignoredFilter={false}
        toggleHref={`/projects/${projectId}?tab=board&lanes=1`}
        changeStatus={vi.fn(async () => ({ ok: true as const }))}
        canCreate
        createItem={createItem}
      />,
    );
    getItemDetailActionMock.mockResolvedValue({
      ok: true,
      data: {
        children: [
          {
            id: 'child-9',
            number: 10,
            title: '子任务9',
            type: 'task',
            statusId: statusTodoId,
            statusName: '待办',
            statusCategory: 'unstarted',
            statusColor: 'slate',
            assigneeName: null,
            scope: { kind: 'backlog' },
            archivedAt: null,
          },
        ],
      },
    });
    render(
      <HierarchySection
        mode="page"
        project={reqProject}
        projectId={projectId}
        projectCode={sampleProject.code}
        item={sampleItem}
        statuses={sampleStatuses}
        workflow={sampleWorkflow}
        members={sampleMembers}
        customFields={sampleFields}
        customFieldValues={{ [numberId]: 0 }}
        iterations={[]}
        parent={null}
        childrenItems={[]}
        childProgress={null}
        saveAction={vi.fn(async () => ({ ok: true as const, item: sampleItem }))}
        onItemUpdated={vi.fn()}
      />,
    );

    const hiddenDialogs = createdDialogProps.filter((p) => p.hideTrigger === true);
    expect(hiddenDialogs).toHaveLength(3);
    for (const dp of hiddenDialogs) {
      expect(dp.externalOpen).toBe(false);
      expect(dp.customFields).toEqual(sampleFields);
    }
    (hiddenDialogs[2].onCreated as (() => void) | undefined)?.();
    expect(getItemDetailActionMock).toHaveBeenCalledWith(projectId, itemId);
    expect(() => {
      (hiddenDialogs[0].onExternalOpenChange as (open: boolean) => void)(false);
      (hiddenDialogs[0].onCreated as () => void)();
      (hiddenDialogs[1].onExternalOpenChange as (open: boolean) => void)(false);
      (hiddenDialogs[1].onCreated as () => void)();
    }).not.toThrow();

    vi.doUnmock('@/ui/workspace/create-item-dialog');
  });
});

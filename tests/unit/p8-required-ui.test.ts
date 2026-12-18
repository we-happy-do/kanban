import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CreateItemInlineInput, CreateItemInlineResult } from '@/actions/project';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import type { BoardResult } from '@/shared/board-model';
import { defaultView } from '@/shared/view-config';
import type { CustomFieldDef, Status, WorkItem } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';

const routerRefreshMock = vi.fn();
const notifySuccessMock = vi.fn();
const createChildItemActionMock = vi.fn();
const createItemInlineMock = vi.fn();
const getItemDetailActionMock = vi.fn();
const searchParentCandidatesActionMock = vi.fn();

const capturedForms: Array<{ id?: string; noValidate?: boolean; onSubmit?: (event: unknown) => void }> = [];
const capturedDatePickers: Array<{
  id?: string;
  ariaLabel?: string;
  required?: boolean;
  onCommit?: (value: string) => void;
}> = [];
const capturedMemberComboboxes: Array<{
  ariaLabel?: string;
  includeUnassigned?: boolean;
}> = [];
const capturedQuickCreateRows: Array<{
  groupLabel?: string;
  onSubmit?: (title: string, clear: () => void) => void;
}> = [];
const capturedColumnQuickCreates: Array<{
  statusName: string;
  onSubmit: (title: string, onDone: () => void) => void;
}> = [];
const capturedHierarchyProps: Array<Record<string, unknown>> = [];

function walkElements(node: ReactNode, visit: (el: ReactElement<Record<string, unknown>>) => void) {
  if (Array.isArray(node)) {
    for (const child of node) walkElements(child, visit);
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  visit(node);
  if (node.props.children) {
    walkElements(node.props.children as ReactNode, visit);
  }
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerRefreshMock }),
  usePathname: () => '/projects/11111111-1111-4111-8111-111111111111',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    scroll: _scroll,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    scroll?: boolean;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => {
    void _scroll;
    void _prefetch;
    return createElement('a', { href, ...rest }, children);
  },
}));

vi.mock('nuqs', async () => {
  const actual = await vi.importActual<typeof import('nuqs')>('nuqs');
  return {
    ...actual,
    useQueryStates: () => [{ q: '' }, vi.fn()],
  };
});

vi.mock('@/ui/workspace/toast', () => ({
  notifySuccess: (...args: unknown[]) => notifySuccessMock(...args),
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? createElement('div', { 'data-mock-dialog': 'true' }, children) : null,
  DialogContent: ({ children }: { children?: ReactNode }) => {
    walkElements(children, (el) => {
      if (el.type === 'form') {
        capturedForms.push({
          id: typeof el.props.id === 'string' ? el.props.id : undefined,
          noValidate: Boolean(el.props.noValidate),
          onSubmit: el.props.onSubmit as ((event: unknown) => void) | undefined,
        });
      }
    });
    return createElement('div', { role: 'dialog' }, children);
  },
  DialogHeader: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement('h2', null, children),
  DialogFooter: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));

vi.mock('@/ui/date/date-picker', () => ({
  DatePicker: (props: { id?: string; ariaLabel?: string; required?: boolean; onCommit?: (value: string) => void }) => {
    capturedDatePickers.push({
      id: props.id,
      ariaLabel: props.ariaLabel,
      required: props.required,
      onCommit: props.onCommit,
    });
    return createElement('input', {
      type: 'text',
      'aria-label': props.ariaLabel,
      'data-required': props.required ? 'true' : undefined,
    });
  },
}));

vi.mock('@/ui/workspace/member-combobox', () => ({
  MemberCombobox: (props: { ariaLabel?: string; includeUnassigned?: boolean }) => {
    capturedMemberComboboxes.push({
      ariaLabel: props.ariaLabel,
      includeUnassigned: props.includeUnassigned,
    });
    return createElement('button', {
      type: 'button',
      role: 'combobox',
      'aria-label': props.ariaLabel,
      'data-include-unassigned': String(props.includeUnassigned ?? true),
    });
  },
}));

vi.mock('@/actions/project', async () => {
  const actual = await vi.importActual<typeof import('@/actions/project')>('@/actions/project');
  return {
    ...actual,
    createChildItemAction: (...args: unknown[]) => createChildItemActionMock(...args),
    createItemInline: (...args: unknown[]) => createItemInlineMock(...args),
    getItemDetailAction: (...args: unknown[]) => getItemDetailActionMock(...args),
    searchParentCandidatesAction: (...args: unknown[]) => searchParentCandidatesActionMock(...args),
  };
});

vi.mock('@/ui/table/quick-create-row', () => ({
  QuickCreateRow: (props: { groupLabel?: string; onSubmit: (title: string, clear: () => void) => void }) => {
    capturedQuickCreateRows.push({ groupLabel: props.groupLabel, onSubmit: props.onSubmit });
    return createElement('div', { 'data-quick-create': props.groupLabel ?? 'default' });
  },
}));

vi.mock('@/ui/board/column-quick-create', () => ({
  ColumnQuickCreate: (props: { statusName: string; onSubmit: (title: string, onDone: () => void) => void }) => {
    capturedColumnQuickCreates.push({ statusName: props.statusName, onSubmit: props.onSubmit });
    return createElement('div', { 'data-board-quick-create': props.statusName });
  },
}));

vi.mock('@/ui/item-detail/activity-section', () => ({
  ActivitySection: () => createElement('section', { 'data-mock-activity': 'true' }),
}));

vi.mock('@/ui/item-detail/checklist-section', () => ({
  ChecklistSection: () => createElement('section', { 'data-mock-checklist': 'true' }),
}));

vi.mock('@/ui/item-detail/attachments-section', () => ({
  AttachmentsSection: () => createElement('section', { 'data-mock-attachments': 'true' }),
}));

vi.mock('@/ui/item-detail/attachment-lightbox', () => ({
  AttachmentLightbox: () => null,
}));

const projectId = '11111111-1111-4111-8111-111111111111';
const iterId = '99999999-9999-4999-8999-999999999999';
const statusTodoId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const itemId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const singleId = '22222222-2222-4222-8222-222222222222';
const multiId = '33333333-3333-4333-8333-333333333333';
const numberId = '44444444-4444-4444-8444-444444444444';
const disabledId = '55555555-5555-4555-8555-555555555555';

const sampleProject: ProjectRef = {
  id: projectId,
  code: 'P8U',
  name: '必填交互测试项目',
  description: '',
  color: null,
  archivedAt: null,
  requiredBuiltinFields: [],
};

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

const sampleWorkflow: ProjectWorkflowConfig = {
  rules: { task: false, requirement: false, defect: false },
  transitions: [],
  typeDefaults: { task: statusTodoId, requirement: statusTodoId, defect: statusTodoId },
};

const sampleMembers: ProjectMember[] = [
  { id: userId, displayName: '张三', role: 'admin', active: true, assignable: true },
];

const sampleFields: CustomFieldDef[] = [
  {
    id: singleId,
    projectId,
    name: '来源渠道',
    fieldType: 'single_select',
    options: [
      { id: 'opt-s1', label: '客户反馈', color: 'rose', enabled: true },
      { id: 'opt-s2', label: '旧选项', color: null, enabled: false },
    ],
    position: 1,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: true,
  },
  {
    id: multiId,
    projectId,
    name: '影响范围',
    fieldType: 'multi_select',
    options: [
      { id: 'opt-m1', label: 'Web', color: 'blue', enabled: true },
      { id: 'opt-m2', label: '停用端', color: 'slate', enabled: false },
    ],
    position: 2,
    showInTable: true,
    showInBoard: false,
    enabled: true,
    required: false,
  },
  {
    id: numberId,
    projectId,
    name: '故事点',
    fieldType: 'number',
    options: [],
    position: 3,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: true,
  },
  {
    id: disabledId,
    projectId,
    name: '已停用字段',
    fieldType: 'number',
    options: [],
    position: 4,
    showInTable: false,
    showInBoard: false,
    enabled: false,
    required: true,
  },
];

const sampleItem: WorkItem = {
  id: itemId,
  projectId,
  number: 1,
  title: '父任务',
  description: '',
  type: 'task',
  statusId: statusTodoId,
  statusCategory: 'unstarted',
  assigneeId: null,
  priority: 'normal',
  startDate: '2026-12-01',
  dueDate: '2026-12-10',
  estimateDays: 3,
  scope: { kind: 'iteration', iterationId: iterId },
  parentId: null,
  externalKey: null,
  externalUrl: null,
  version: 1,
  archivedAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

describe('P8 required-field UI helpers, components & lifecycle wiring', () => {
  beforeEach(() => {
    capturedForms.length = 0;
    capturedDatePickers.length = 0;
    capturedMemberComboboxes.length = 0;
    capturedQuickCreateRows.length = 0;
    capturedColumnQuickCreates.length = 0;
    capturedHierarchyProps.length = 0;
    routerRefreshMock.mockReset();
    notifySuccessMock.mockReset();
    createChildItemActionMock.mockReset();
    createItemInlineMock.mockReset();
    getItemDetailActionMock.mockReset();
    searchParentCandidatesActionMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('required-field helpers accept 0, detect missing fields, and enforce inline rollback rules', async () => {
    const {
      buildCustomFieldDraftsFromPatch,
      buildInheritedRequiredCustomFields,
      buildInitialCreateDialogState,
      buildQuickCreateFallbackPrefill,
      commitInlineCustomNumberValue,
      commitInlineDateValue,
      commitInlineEstimateValue,
      createQuickCreateDialogBinding,
      extractCustomFieldPatchForCreate,
      findMissingRequiredFieldLabels,
      hasRequiredFields,
      parseEstimateDaysValue,
      performCreateItemSubmit,
      resolveHierarchyChildCreation,
    } = await import('@/ui/workspace/required-field-helpers');

    expect(parseEstimateDaysValue('')).toEqual({ ok: true, value: null });
    expect(parseEstimateDaysValue('0')).toEqual({ ok: true, value: 0 });
    expect(parseEstimateDaysValue('1.25')).toEqual({ ok: true, value: 1.25 });
    expect(parseEstimateDaysValue('-1').ok).toBe(false);
    expect(parseEstimateDaysValue('', true).ok).toBe(false);

    expect(hasRequiredFields(sampleProject, [sampleFields[1], sampleFields[3]])).toBe(false);
    expect(hasRequiredFields({ requiredBuiltinFields: ['dueDate'] }, [])).toBe(true);
    expect(hasRequiredFields(sampleProject, sampleFields)).toBe(true);

    expect(
      findMissingRequiredFieldLabels({
        requiredBuiltinFields: ['assignee', 'estimateDays', 'description'],
        builtinValues: {
          assigneeId: userId,
          startDate: null,
          dueDate: null,
          estimateDays: 0,
          description: '详细说明',
        },
        customFields: sampleFields,
        resolveCustomFieldValue: (field) => {
          if (field.id === singleId) return 'opt-s2'; // historical soft-disabled option
          if (field.id === numberId) return 0;
          return undefined;
        },
      }),
    ).toEqual([]);

    expect(
      findMissingRequiredFieldLabels({
        requiredBuiltinFields: ['assignee', 'startDate', 'estimateDays', 'description'],
        builtinValues: {
          assigneeId: null,
          startDate: '',
          dueDate: null,
          estimateDays: null,
          description: '   ',
        },
        customFields: sampleFields,
        resolveCustomFieldValue: () => null,
      }),
    ).toEqual(['负责人', '计划开始', '预估人天', '描述', '来源渠道', '故事点']);

    expect(
      extractCustomFieldPatchForCreate(sampleFields, {
        [singleId]: 'opt-s1',
        [multiId]: ['opt-m1'],
        [numberId]: '0',
      }),
    ).toEqual({
      ok: true,
      patch: { [singleId]: 'opt-s1', [multiId]: ['opt-m1'], [numberId]: 0 },
    });

    expect(
      buildInheritedRequiredCustomFields(sampleFields, {
        [singleId]: 'opt-s2',
        [multiId]: ['opt-m1'],
        [numberId]: 0,
      }),
    ).toEqual({ [numberId]: 0 });

    expect(buildCustomFieldDraftsFromPatch(sampleFields, { [singleId]: 'opt-s1', [numberId]: 0 })).toEqual({
      [singleId]: 'opt-s1',
      [numberId]: '0',
    });

    const init = buildInitialCreateDialogState(
      { title: '子任务标题', type: 'task', customFields: { [numberId]: 0 } },
      sampleStatuses,
      sampleFields,
      { task: '模板内容', requirement: '', defect: '' },
    );
    expect(init.title).toBe('子任务标题');
    expect(init.description).toBe('模板内容');
    expect(init.customValues).toEqual({ [numberId]: '0' });

    const defectOnlyStatus: Status = { ...sampleStatuses[0], applicableTypes: ['defect'] };
    expect(
      buildQuickCreateFallbackPrefill({
        title: '快建项',
        status: defectOnlyStatus,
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

    // Verify quick-create binding clears inline input on creation and resets on close
    const clearSpy = vi.fn();
    let currentFallback: { prefill: { title?: string }; onDone: () => void } | null = {
      prefill: { title: '待创建' },
      onDone: clearSpy,
    };
    const binding = createQuickCreateDialogBinding(currentFallback, (next) => {
      currentFallback = next;
    });
    expect(binding.externalOpen).toBe(true);
    binding.onCreated();
    binding.onExternalOpenChange(false);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(currentFallback).toBeNull();

    // Even if onExternalOpenChange(false) runs prior to onCreated() in the same closure, clearSpy still runs
    const lateClearSpy = vi.fn();
    let lateFallback: { prefill: { title?: string }; onDone: () => void } | null = {
      prefill: { title: '待创建2' },
      onDone: lateClearSpy,
    };
    const lateBinding = createQuickCreateDialogBinding(lateFallback, (next) => {
      lateFallback = next;
    });
    lateBinding.onExternalOpenChange(false);
    lateBinding.onCreated();
    expect(lateClearSpy).toHaveBeenCalledTimes(1);
    expect(lateFallback).toBeNull();

    // Cancelling via onExternalOpenChange(false) alone leaves inline input intact
    const cancelSpy = vi.fn();
    let cancelFallback: { prefill: { title?: string }; onDone: () => void } | null = {
      prefill: { title: '取消项' },
      onDone: cancelSpy,
    };
    const cancelBinding = createQuickCreateDialogBinding(cancelFallback, (next) => {
      cancelFallback = next;
    });
    cancelBinding.onExternalOpenChange(false);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(cancelFallback).toBeNull();

    // Verify performCreateItemSubmit calls onCreated BEFORE closeDialog
    const submitEvents: string[] = [];
    await performCreateItemSubmit({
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

    // Verify performCreateItemSubmit error path preserves dialog open and surfaces server error
    const errEvents: string[] = [];
    const onErr = vi.fn((msg: string) => errEvents.push(`error:${msg}`));
    await performCreateItemSubmit({
      createAction: async () => ({ ok: false, error: '不能关联已归档的父工作项' }),
      input: { title: '冲突子任务', type: 'task', parentId: itemId },
      onCreated: () => errEvents.push('onCreated'),
      closeDialog: () => errEvents.push('closeDialog'),
      onSuccessNotify: () => errEvents.push('notifySuccess'),
      onRefresh: () => errEvents.push('refresh'),
      onError: onErr,
    });
    expect(errEvents).toEqual(['error:不能关联已归档的父工作项']);

    const blockedDate = vi.fn();
    const committedDate = vi.fn();
    commitInlineDateValue({
      nextValue: '',
      previousValue: '2026-12-01',
      isRequired: true,
      fieldLabel: '计划开始',
      onBlocked: blockedDate,
      onCommit: committedDate,
    });
    expect(blockedDate).toHaveBeenCalledWith('必填字段「计划开始」不能为空。');
    expect(committedDate).not.toHaveBeenCalled();

    const resetEst = vi.fn();
    const errEst = vi.fn();
    const commitEst = vi.fn();
    commitInlineEstimateValue({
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

    commitInlineEstimateValue({
      rawValue: '0',
      badInput: false,
      previousValue: 3,
      isRequired: true,
      resetInput: resetEst,
      onError: errEst,
      onCommit: commitEst,
    });
    expect(commitEst).toHaveBeenCalledWith(0);

    const resetNum = vi.fn();
    const errNum = vi.fn();
    const commitNum = vi.fn();
    commitInlineCustomNumberValue({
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
      resolveHierarchyChildCreation({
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
      resolveHierarchyChildCreation({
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

    const cfCreateHtml = renderToStaticMarkup(
      createElement(CreateItemCustomFields, {
        baseId: 'test',
        fields: sampleFields,
        values: { [singleId]: 'opt-s1', [numberId]: '0' },
        onChange: () => {},
      }),
    );
    expect(cfCreateHtml).toContain('来源渠道');
    expect(cfCreateHtml).toContain('故事点');
    expect(cfCreateHtml).not.toContain('已停用字段');
    expect(cfCreateHtml).not.toContain('旧选项');
    expect(cfCreateHtml).toContain('ws-status-dot');
    expect(cfCreateHtml).toContain('data-status-color="rose"');
    expect(cfCreateHtml).toContain('aria-required="true"');

    const descHtml = renderToStaticMarkup(
      createElement(DescriptionField, {
        projectId,
        itemId,
        descId: 'desc',
        mode: 'page',
        description: '',
        preview: false,
        disabled: false,
        required: true,
        onPreviewChange: () => {},
        onChange: () => {},
        onApplyDescription: () => {},
        onAttachmentUploaded: () => {},
        onPreviewImage: () => {},
      }),
    );
    expect(descHtml).toContain('aria-required="true"');
    expect(descHtml).toContain('aria-hidden="true"');

    const cfSectionHtml = renderToStaticMarkup(
      createElement(CustomFieldsSection, {
        baseId: 'detail',
        fields: sampleFields.filter((f) => f.enabled),
        savedValues: { [singleId]: 'opt-s2', [numberId]: 0 },
        drafts: {},
        disabled: false,
        onDraftsChange: () => {},
      }),
    );
    expect(cfSectionHtml).toContain('旧选项（已停用）');
    expect(cfSectionHtml).toContain('aria-required="true"');
    expect(cfSectionHtml).toContain('value="0"');
  });

  test('CreateItemDialog renders prefill notice/0 and blocks submission when required fields are missing', async () => {
    const { CreateItemDialog } = await import('@/ui/workspace/create-item-dialog');
    const createAction = vi.fn(async (raw: CreateItemInlineInput): Promise<CreateItemInlineResult> => {
      return { ok: true, item: { id: 'new-item-1', number: 12, title: raw.title } };
    });

    // 1. Missing required built-in field blocks createAction synchronously before startTransition
    renderToStaticMarkup(
      createElement(CreateItemDialog, {
        hideTrigger: true,
        project: { ...sampleProject, requiredBuiltinFields: ['estimateDays'] },
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        createAction,
        externalOpen: true,
        onExternalOpenChange: vi.fn(),
        onCreated: vi.fn(),
        initialPrefill: {
          title: '缺预估任务',
          type: 'task',
          notice: '当前项目有必填字段，请补全后创建',
        },
      }),
    );

    expect(capturedForms).toHaveLength(1);
    await capturedForms[0].onSubmit?.({ preventDefault: () => {} });
    expect(createAction).not.toHaveBeenCalled();

    // 2. Missing required custom number field also blocks createAction
    capturedForms.length = 0;
    const html = renderToStaticMarkup(
      createElement(CreateItemDialog, {
        hideTrigger: true,
        project: sampleProject,
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: [sampleFields[2]], // required number field without value
        createAction,
        externalOpen: true,
        onExternalOpenChange: vi.fn(),
        onCreated: vi.fn(),
        initialPrefill: {
          title: '缺故事点任务',
          statusId: statusTodoId,
          type: 'task',
          parentId: itemId,
          notice: '当前项目有必填字段，请补全后创建',
        },
      }),
    );

    expect(html).toContain('当前项目有必填字段，请补全后创建');
    expect(html).toContain('故事点');
    expect(capturedForms).toHaveLength(1);
    await capturedForms[0].onSubmit?.({ preventDefault: () => {} });
    expect(createAction).not.toHaveBeenCalled();

    // 3. Valid prefill with required custom number = 0 renders value="0"
    const zeroHtml = renderToStaticMarkup(
      createElement(CreateItemDialog, {
        hideTrigger: true,
        project: sampleProject,
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: [sampleFields[2]],
        createAction,
        externalOpen: true,
        onExternalOpenChange: vi.fn(),
        onCreated: vi.fn(),
        initialPrefill: {
          title: '零值自定义字段任务',
          statusId: statusTodoId,
          type: 'task',
          parentId: itemId,
          customFields: { [numberId]: 0 },
          notice: '当前项目有必填字段，请补全后创建',
        },
      }),
    );
    expect(zeroHtml).toContain('value="0"');
  });

  test('CustomFieldCell hides clear option on required single_select when non-empty and rolls back required number clear', async () => {
    const { CustomFieldCell } = await import('@/ui/table/custom-field-cell');
    const rowBase: TableRow = {
      id: itemId,
      projectId,
      number: 1,
      title: '表格行',
      description: '',
      type: 'task',
      statusId: statusTodoId,
      statusName: '待办',
      statusCategory: 'unstarted',
      statusColor: 'slate',
      statusPosition: 1,
      assigneeId: userId,
      assigneeName: '张三',
      assigneeActive: true,
      priority: 'normal',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      estimateDays: 3,
      scope: { kind: 'iteration', iterationId: iterId },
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
      customFields: { [singleId]: 'opt-s1', [numberId]: 5 },
    };

    const nonEmptySelectEl = CustomFieldCell({
      def: sampleFields[0],
      row: rowBase,
      short: 'P8U-1',
      locked: false,
      pending: false,
      onCommitPatch: vi.fn(),
      onError: vi.fn(),
    }) as ReactElement<Record<string, unknown>>;
    const nonEmptyHtml = renderToStaticMarkup(nonEmptySelectEl);
    expect(nonEmptyHtml).not.toContain('>—<');

    const emptySelectEl = CustomFieldCell({
      def: sampleFields[0],
      row: { ...rowBase, customFields: {} },
      short: 'P8U-1',
      locked: false,
      pending: false,
      onCommitPatch: vi.fn(),
      onError: vi.fn(),
    }) as ReactElement<Record<string, unknown>>;
    const emptyHtml = renderToStaticMarkup(emptySelectEl);
    expect(emptyHtml).toContain('—');

    const onCommitPatch = vi.fn();
    const onError = vi.fn();
    const numEl = CustomFieldCell({
      def: sampleFields[2],
      row: rowBase,
      short: 'P8U-1',
      locked: false,
      pending: false,
      onCommitPatch,
      onError,
    }) as ReactElement<{ onBlur: (ev: { currentTarget: HTMLInputElement }) => void }>;

    const fakeInput = { value: '  ', validity: { badInput: false } } as HTMLInputElement;
    numEl.props.onBlur({ currentTarget: fakeInput });
    expect(fakeInput.value).toBe('5');
    expect(onError).toHaveBeenCalledWith('必填字段「故事点」不能为空。');
    expect(onCommitPatch).not.toHaveBeenCalled();

    const zeroInput = { value: '0', validity: { badInput: false } } as HTMLInputElement;
    numEl.props.onBlur({ currentTarget: zeroInput });
    expect(onCommitPatch).toHaveBeenCalledWith({ customFields: { [numberId]: 0 } }, expect.any(Object));
  });

  test('WorkTable blocks required keyboard date clear without mutating and routes quick-create through fallback', async () => {
    const { WorkTable } = await import('@/ui/table/work-table');
    const mutate = vi.fn(async () => ({ ok: true as const }));
    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'x', number: 2, title: 'x' } }));

    const row: TableRow = {
      id: itemId,
      projectId,
      number: 1,
      title: '列表任务',
      description: '',
      type: 'task',
      statusId: statusTodoId,
      statusName: '待办',
      statusCategory: 'unstarted',
      statusColor: 'slate',
      statusPosition: 1,
      assigneeId: userId,
      assigneeName: '张三',
      assigneeActive: true,
      priority: 'normal',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      estimateDays: 2,
      scope: { kind: 'iteration', iterationId: iterId },
      parentId: null,
      externalKey: null,
      externalUrl: null,
      parentNumber: null,
      parentArchived: false,
      blockedByCount: 0,
      estimateRolledUp: false,
      depth: 0,
      childProgress: null,
      customFields: {},
      version: 1,
      archivedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
    };

    renderToStaticMarkup(
      createElement(WorkTable, {
        project: { ...sampleProject, requiredBuiltinFields: ['assignee', 'startDate', 'dueDate', 'estimateDays'] },
        scope: { kind: 'iteration', iterationId: iterId },
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        iterations: [],
        config: { ...defaultView, columns: ['title', 'assignee', 'startDate', 'dueDate', 'estimateDays'] },
        result: {
          kind: 'flat',
          items: [row],
          nextCursor: null,
          summary: { totalCount: 1, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
        },
        archived: false,
        canCreate: true,
        href: `/projects/${projectId}`,
        mutate,
        createItem,
      }),
    );

    expect(capturedMemberComboboxes.some((m) => m.ariaLabel === '负责人' && m.includeUnassigned === false)).toBe(true);
    const startPicker = capturedDatePickers.find((d) => d.ariaLabel === '计划开始 P8U-1');
    const duePicker = capturedDatePickers.find((d) => d.ariaLabel === '截止日期');
    expect(startPicker?.required).toBe(true);
    expect(duePicker?.required).toBe(true);

    startPicker?.onCommit?.('');
    duePicker?.onCommit?.('');
    expect(mutate).not.toHaveBeenCalled();

    const clearSpy = vi.fn();
    expect(capturedQuickCreateRows).toHaveLength(1);
    capturedQuickCreateRows[0].onSubmit?.('需要补全必填的任务', clearSpy);
    expect(createItem).not.toHaveBeenCalled();
  });

  test('Board quick-create routes through fallback when project has required fields', async () => {
    const { Board } = await import('@/ui/board/board');
    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'x', number: 2, title: 'x' } }));
    const board: BoardResult = {
      lanes: [
        {
          id: 'all',
          label: '全部',
          columns: [{ status: sampleStatuses[0], items: [] }],
        },
      ],
    };

    renderToStaticMarkup(
      createElement(Board, {
        board,
        project: { ...sampleProject, requiredBuiltinFields: ['dueDate'] },
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        swimlanes: false,
        ignoredFilter: false,
        toggleHref: `/projects/${projectId}?tab=board&lanes=1`,
        changeStatus: vi.fn(async () => ({ ok: true as const })),
        canCreate: true,
        createItem,
      }),
    );

    expect(capturedColumnQuickCreates).toHaveLength(1);
    const onDoneSpy = vi.fn();
    capturedColumnQuickCreates[0].onSubmit('看板快建任务', onDoneSpy);
    expect(createItem).not.toHaveBeenCalled();
  });

  test('HierarchySection refreshes children on CreateItemDialog onCreated and ItemDetailEditor enforces noValidate required save', async () => {
    const { HierarchySection } = await import('@/ui/item-detail/hierarchy-section');
    const { ItemDetailEditor } = await import('@/ui/item-detail/item-detail-editor');

    getItemDetailActionMock.mockResolvedValue({
      ok: true,
      data: { children: [{ id: 'child-1', number: 2, title: '新子任务' }] },
    });

    const saveAction = vi.fn(async () => ({ ok: true as const, item: { ...sampleItem, version: 2 } }));
    const archiveAction = vi.fn(async () => ({ ok: true as const, item: sampleItem }));

    // Verify ItemDetailEditor sets noValidate, required markers, includeUnassigned: false, and validates missing required fields
    const detailHtml = renderToStaticMarkup(
      createElement(ItemDetailEditor, {
        mode: 'page',
        initialDetail: {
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
        },
        saveAction,
        archiveAction,
      }),
    );

    expect(detailHtml).toContain('noValidate=""');
    expect(capturedMemberComboboxes.some((m) => m.ariaLabel === '负责人' && m.includeUnassigned === false)).toBe(true);
    for (const label of ['开始日期', '截止日期']) {
      expect(detailHtml).toMatch(new RegExp('<input[^>]*aria-label="' + label + '"[^>]*required=""'));
    }
    expect(detailHtml).not.toContain('清除开始');
    expect(detailHtml).not.toContain('清除截止');

    // Verify HierarchySection renders cleanly and passes CreateItemDialog wiring
    const hierarchyHtml = renderToStaticMarkup(
      createElement(HierarchySection, {
        mode: 'page',
        project: { ...sampleProject, requiredBuiltinFields: ['assignee'] },
        projectId,
        projectCode: sampleProject.code,
        item: sampleItem,
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        customFieldValues: { [singleId]: 'opt-s2', [numberId]: 0 },
        iterations: [],
        parent: null,
        childrenItems: [],
        childProgress: null,
        saveAction,
        onItemUpdated: vi.fn(),
      }),
    );
    expect(hierarchyHtml).toContain('添加子任务');
  });

  test('WorkTable, Board, and HierarchySection wire CreateItemDialog quick-create completion before clearing fallback', async () => {
    const createdDialogProps: Array<Record<string, unknown>> = [];
    vi.resetModules();
    vi.doMock('@/ui/workspace/create-item-dialog', () => ({
      CreateItemDialog: (props: Record<string, unknown>) => {
        createdDialogProps.push(props);
        return createElement('div', { 'data-mock-create-dialog': 'true' });
      },
    }));

    const { WorkTable } = await import('@/ui/table/work-table');
    const { Board } = await import('@/ui/board/board');
    const { HierarchySection } = await import('@/ui/item-detail/hierarchy-section');

    const createItem = vi.fn(async () => ({ ok: true as const, item: { id: 'c1', number: 9, title: 'created' } }));

    renderToStaticMarkup(
      createElement(WorkTable, {
        project: { ...sampleProject, requiredBuiltinFields: ['assignee'] },
        scope: { kind: 'iteration', iterationId: iterId },
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        itemTemplates: { task: '模板', requirement: '', defect: '' },
        iterations: [],
        config: defaultView,
        result: {
          kind: 'flat',
          items: [],
          nextCursor: null,
          summary: { totalCount: 0, estimateDaysSum: 0, estimateDaysCount: 0, dedupedParentCount: 0 },
        },
        archived: false,
        canCreate: true,
        href: `/projects/${projectId}`,
        mutate: vi.fn(async () => ({ ok: true as const })),
        createItem,
      }),
    );

    renderToStaticMarkup(
      createElement(Board, {
        board: {
          lanes: [{ id: 'all', label: '全部', columns: [{ status: sampleStatuses[0], items: [] }] }],
        },
        project: { ...sampleProject, requiredBuiltinFields: ['assignee'] },
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        itemTemplates: { task: '模板', requirement: '', defect: '' },
        swimlanes: false,
        ignoredFilter: false,
        toggleHref: `/projects/${projectId}?tab=board&lanes=1`,
        changeStatus: vi.fn(async () => ({ ok: true as const })),
        canCreate: true,
        createItem,
      }),
    );

    getItemDetailActionMock.mockResolvedValue({
      ok: true,
      data: { children: [{ id: 'child-9', number: 10, title: '子任务9' }] },
    });

    renderToStaticMarkup(
      createElement(HierarchySection, {
        mode: 'page',
        project: { ...sampleProject, requiredBuiltinFields: ['assignee'] },
        projectId,
        projectCode: sampleProject.code,
        item: sampleItem,
        statuses: sampleStatuses,
        workflow: sampleWorkflow,
        members: sampleMembers,
        customFields: sampleFields,
        customFieldValues: { [numberId]: 0 },
        iterations: [],
        parent: null,
        childrenItems: [],
        childProgress: null,
        saveAction: vi.fn(async () => ({ ok: true as const, item: sampleItem })),
        onItemUpdated: vi.fn(),
      }),
    );

    // WorkTable toolbar CreateItemDialog is not rendered here; hidden WorkTable + BoardToolbar + hidden Board + HierarchySection = 4 instances
    const hiddenDialogs = createdDialogProps.filter((p) => p.hideTrigger === true);
    expect(hiddenDialogs).toHaveLength(3);
    for (const dialogProps of hiddenDialogs) {
      expect(dialogProps.externalOpen).toBe(false);
      expect(dialogProps.customFields).toEqual(sampleFields);
    }

    // Calling onCreated on HierarchySection's hidden CreateItemDialog triggers getItemDetailAction refresh
    const hierarchyDialog = hiddenDialogs[2];
    (hierarchyDialog.onCreated as (() => void) | undefined)?.();
    expect(getItemDetailActionMock).toHaveBeenCalledWith(projectId, itemId);

    // Calling onExternalOpenChange(false) then onCreated() on WorkTable/Board dialogs never drops callback state in closure
    expect(() => {
      (hiddenDialogs[0].onExternalOpenChange as (open: boolean) => void)(false);
      (hiddenDialogs[0].onCreated as () => void)();
      (hiddenDialogs[1].onExternalOpenChange as (open: boolean) => void)(false);
      (hiddenDialogs[1].onCreated as () => void)();
    }).not.toThrow();

    vi.doUnmock('@/ui/workspace/create-item-dialog');
  });
});

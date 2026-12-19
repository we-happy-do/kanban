import { render, type RenderResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { ProjectMember, ProjectRef } from '@/server/projects/access';
import type { TableRow } from '@/server/views/queries';
import type { BoardCard } from '@/shared/board-model';
import type { Locale } from '@/shared/i18n';
import type { TimelineItem } from '@/shared/timeline-model';
import type { CustomFieldDef, Status, WorkItem } from '@/shared/work-item-types';
import type { ProjectWorkflowConfig } from '@/shared/workflow-helpers';
import { LocaleProvider } from '@/ui/i18n/locale-context';

export const UI_IDS = {
  project: '11111111-1111-4111-8111-111111111111',
  iter: '99999999-9999-4999-8999-999999999999',
  statusTodo: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  statusDoing: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
  user: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  item: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  fieldSingle: '22222222-2222-4222-8222-222222222221',
  fieldMulti: '22222222-2222-4222-8222-222222222222',
  fieldNumber: '22222222-2222-4222-8222-222222222223',
  fieldDisabled: '22222222-2222-4222-8222-222222222224',
} as const;

export function makeProject(overrides: Partial<ProjectRef> = {}): ProjectRef {
  return {
    id: UI_IDS.project,
    code: 'DEV',
    name: '测试项目',
    description: '',
    color: null,
    archivedAt: null,
    requiredBuiltinFields: [],
    ...overrides,
  };
}

export function makeStatus(overrides: Partial<Status> = {}): Status {
  return {
    id: UI_IDS.statusTodo,
    name: '待办',
    category: 'unstarted',
    color: 'slate',
    position: 1,
    enabled: true,
    isDefault: true,
    applicableTypes: ['task', 'requirement', 'defect'],
    ...overrides,
  };
}

export function makeWorkflow(defaultStatusId: string = UI_IDS.statusTodo): ProjectWorkflowConfig {
  return {
    rules: { task: false, requirement: false, defect: false },
    transitions: [],
    typeDefaults: { task: defaultStatusId, requirement: defaultStatusId, defect: defaultStatusId },
  };
}

export function makeMember(overrides: Partial<ProjectMember> = {}): ProjectMember {
  return {
    id: UI_IDS.user,
    displayName: '张三',
    role: 'admin',
    active: true,
    assignable: true,
    ...overrides,
  };
}

export function makeCustomField(overrides: Partial<CustomFieldDef> = {}): CustomFieldDef {
  return {
    id: UI_IDS.fieldSingle,
    projectId: UI_IDS.project,
    name: '来源渠道',
    fieldType: 'single_select',
    options: [],
    position: 1,
    showInTable: true,
    showInBoard: true,
    enabled: true,
    required: false,
    ...overrides,
  };
}

export function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: UI_IDS.item,
    projectId: UI_IDS.project,
    number: 1,
    title: '测试工作项',
    description: '',
    type: 'task',
    statusId: UI_IDS.statusTodo,
    statusCategory: 'unstarted',
    assigneeId: null,
    priority: 'normal',
    startDate: null,
    dueDate: null,
    estimateDays: null,
    scope: { kind: 'backlog' },
    parentId: null,
    externalKey: null,
    externalUrl: null,
    version: 1,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeTableRow(overrides: Partial<TableRow> = {}): TableRow {
  return {
    id: UI_IDS.item,
    projectId: UI_IDS.project,
    number: 1,
    title: '表格行',
    description: '',
    type: 'task',
    statusId: UI_IDS.statusTodo,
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
    customFields: {},
    version: 1,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

export function makeBoardCard(overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id: UI_IDS.item,
    number: 1,
    title: '看板卡片',
    type: 'task',
    statusId: UI_IDS.statusTodo,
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
    customFields: {},
    ...overrides,
  };
}

export function makeTimelineItem(overrides: Partial<TimelineItem> & Pick<TimelineItem, 'id' | 'number'>): TimelineItem {
  return {
    projectId: UI_IDS.project,
    title: `工作项 ${overrides.number}`,
    type: 'task',
    statusId: UI_IDS.statusDoing,
    statusName: '进行中',
    statusColor: 'blue',
    statusCategory: 'started',
    priority: 'normal',
    assigneeId: null,
    assigneeName: null,
    assigneeActive: null,
    startDate: null,
    dueDate: null,
    estimateDays: null,
    scope: { kind: 'iteration', iterationId: UI_IDS.iter },
    parentId: null,
    parentNumber: null,
    parentArchived: false,
    childProgress: null,
    hasActiveChildInScope: false,
    blockedByCount: 0,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

export function MockNextLink({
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
}) {
  void _scroll;
  void _prefetch;
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

export function renderWithLocale(initialLocale: Locale, ui: ReactNode): RenderResult {
  return render(<LocaleProvider initialLocale={initialLocale}>{ui}</LocaleProvider>);
}

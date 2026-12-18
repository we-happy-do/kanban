import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@/shared/contracts';
import type { WorkItemLinkItem } from '@/shared/work-item-links';
import type { WorkItem } from '@/shared/work-item-types';

const mockRevalidatePath = vi.fn();
const mockProtectedAction = vi.fn();
const mockListLinkCandidates = vi.fn();
const mockCreateWorkItemLink = vi.fn();
const mockDeleteWorkItemLink = vi.fn();
const mockToastWarning = vi.fn();

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/projects/11111111-1111-4111-8111-111111111111',
  useSearchParams: () => new URLSearchParams('scope=backlog&tab=table'),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    dismiss: vi.fn(),
  },
}));

vi.mock('@/actions/session', () => ({
  withProtectedAction: (run: (actor: unknown) => Promise<unknown>, mapError: (err: DomainError) => unknown) =>
    mockProtectedAction(run, mapError),
}));

vi.mock('@/server/work-items/links', () => ({
  listLinkCandidates: (...args: unknown[]) => mockListLinkCandidates(...args),
  createWorkItemLink: (...args: unknown[]) => mockCreateWorkItemLink(...args),
  deleteWorkItemLink: (...args: unknown[]) => mockDeleteWorkItemLink(...args),
}));

import {
  createWorkItemLinkAction,
  deleteWorkItemLinkAction,
  searchLinkCandidatesAction,
} from '@/actions/work-item-links';
import { BlockedBanner } from '@/ui/item-detail/blocked-banner';
import { LinksSection } from '@/ui/item-detail/links-section';
import { getCardBadgeInfo } from '@/ui/board/board-helpers';
import { BlockedBadge } from '@/ui/workspace/blocked-badge';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { notifyWarning } from '@/ui/workspace/toast';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const TARGET_A = '33333333-3333-4333-8333-333333333333';
const TARGET_B = '44444444-4444-4444-8444-444444444444';
const TARGET_C = '55555555-5555-4555-8555-555555555555';
const TARGET_D = '66666666-6666-4666-8666-666666666666';
const STATUS_ID = '77777777-7777-4777-8777-777777777777';
const LINK_ID = '88888888-8888-4888-8888-888888888888';

function makeWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: ITEM_ID,
    projectId: PROJECT_ID,
    number: 10,
    title: '主任务',
    description: '',
    type: 'task',
    statusId: STATUS_ID,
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
    archivedAt: null,
    version: 1,
    createdAt: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

function makeLink(overrides: Partial<WorkItemLinkItem> = {}): WorkItemLinkItem {
  return {
    id: overrides.id ?? LINK_ID,
    linkType: overrides.linkType ?? 'blocks',
    direction: overrides.direction ?? 'blocked_by',
    target: {
      id: TARGET_A,
      number: 12,
      shortNumber: 'DEV-12',
      title: '接口鉴权重构',
      type: 'requirement',
      statusId: STATUS_ID,
      statusName: '进行中',
      statusCategory: 'started',
      statusColor: null,
      scope: { kind: 'backlog' },
      iterationName: null,
      archivedAt: null,
      ...overrides.target,
    },
    createdAt: '2026-12-10T01:00:00.000Z',
  };
}

describe('work-item-links UI & actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProtectedAction.mockImplementation(
      async (run: (actor: unknown) => Promise<unknown>, mapError: (err: DomainError) => unknown) => {
        try {
          return await run({ kind: 'user', userId: 'user-1' });
        } catch (err) {
          if (err instanceof DomainError) return mapError(err);
          throw err;
        }
      },
    );
  });

  it('renders BlockedBadge only when count > 0 and includes tooltip count', () => {
    expect(renderToStaticMarkup(createElement(BlockedBadge, { count: 0 }))).toBe('');
    const html = renderToStaticMarkup(createElement(BlockedBadge, { count: 2, compact: true }));
    expect(html).toContain('阻塞 2');
    expect(html).toContain('title="有 2 个未完成前置依赖"');
  });

  it('includes 已阻塞 in QuickFilterBar with qf=blocked', () => {
    const inactiveHtml = renderToStaticMarkup(
      createElement(QuickFilterBar, {
        active: [],
        href: `/projects/${PROJECT_ID}?scope=backlog`,
        includeOpen: true,
      }),
    );
    expect(inactiveHtml).toContain('已阻塞');
    expect(inactiveHtml).toContain('qf=blocked');

    const activeHtml = renderToStaticMarkup(
      createElement(QuickFilterBar, {
        active: ['blocked'],
        href: `/projects/${PROJECT_ID}?scope=backlog&qf=blocked`,
        includeOpen: true,
      }),
    );
    expect(activeHtml).toContain('data-active="true" aria-current="true">已阻塞</a>');
  });

  it('renders BlockedBanner up to 3 items and preserves drawer/page hrefs', () => {
    expect(
      renderToStaticMarkup(createElement(BlockedBanner, { mode: 'drawer', projectId: PROJECT_ID, blockers: [] })),
    ).toBe('');

    const blockers = [
      makeLink({ id: 'l1', target: { ...makeLink().target, id: TARGET_A, shortNumber: 'DEV-1', title: '前置一' } }),
      makeLink({ id: 'l2', target: { ...makeLink().target, id: TARGET_B, shortNumber: 'DEV-2', title: '前置二' } }),
      makeLink({ id: 'l3', target: { ...makeLink().target, id: TARGET_C, shortNumber: 'DEV-3', title: '前置三' } }),
      makeLink({ id: 'l4', target: { ...makeLink().target, id: TARGET_D, shortNumber: 'DEV-4', title: '前置四' } }),
    ];

    const drawerHtml = renderToStaticMarkup(
      createElement(BlockedBanner, { mode: 'drawer', projectId: PROJECT_ID, blockers }),
    );
    expect(drawerHtml).toContain('当前被 4 个未完成前置项阻塞');
    expect(drawerHtml).toContain('DEV-1');
    expect(drawerHtml).toContain('DEV-3');
    expect(drawerHtml).not.toContain('DEV-4');
    expect(drawerHtml).toContain('等共 4 项');
    expect(drawerHtml).toContain(`item=${TARGET_A}`);

    const pageHtml = renderToStaticMarkup(
      createElement(BlockedBanner, { mode: 'page', projectId: PROJECT_ID, blockers }),
    );
    expect(pageHtml).toContain(`href="/projects/${PROJECT_ID}/items/${TARGET_A}"`);
  });

  it('renders LinksSection grouped by direction and respects readOnly & archived target rules', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(LinksSection, {
        mode: 'page',
        projectId: PROJECT_ID,
        item: makeWorkItem(),
        links: [],
        onLinksChange: () => {},
      }),
    );
    expect(emptyHtml).toContain('暂无关联工作项');
    expect(emptyHtml).toContain('添加关联');

    const links: WorkItemLinkItem[] = [
      makeLink({ id: 'l1', direction: 'blocked_by' }),
      makeLink({
        id: 'l2',
        linkType: 'relates_to',
        direction: 'relates_to',
        target: {
          ...makeLink().target,
          id: TARGET_B,
          shortNumber: 'DEV-15',
          title: '归档关联项',
          archivedAt: '2026-12-09T00:00:00.000Z',
        },
      }),
    ];

    const editableHtml = renderToStaticMarkup(
      createElement(LinksSection, {
        mode: 'drawer',
        projectId: PROJECT_ID,
        item: makeWorkItem(),
        links,
        readOnly: false,
        onLinksChange: () => {},
      }),
    );
    expect(editableHtml).toContain('前置依赖（被阻塞）');
    expect(editableHtml).toContain('普通关联');
    expect(editableHtml).not.toContain('阻塞以下工作项');
    expect(editableHtml).not.toContain('重复');
    expect(editableHtml).toContain('已归档');
    expect(editableHtml).toContain('aria-label="移除关联 DEV-15"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(LinksSection, {
        mode: 'page',
        projectId: PROJECT_ID,
        item: makeWorkItem({ archivedAt: '2026-12-09T00:00:00.000Z' }),
        links,
        readOnly: true,
        onLinksChange: () => {},
      }),
    );
    expect(readOnlyHtml).not.toContain('添加关联');
    expect(readOnlyHtml).not.toContain('移除关联');
  });

  it('emits toast.warning via notifyWarning', () => {
    notifyWarning('状态已更新，但仍有 1 个前置依赖未完成');
    expect(mockToastWarning).toHaveBeenCalledTimes(1);
  });

  it('always includes blocked card badge in Board getCardBadgeInfo showBadges when blockedByCount > 0', () => {
    const basePrefs = {
      number: false,
      type: false,
      priority: false,
      assignee: false,
      startDate: false,
      dueDate: false,
      estimateDays: false,
      childProgress: false,
      customFields: {},
    };
    const card = {
      id: ITEM_ID,
      number: 1,
      title: '被阻塞卡片',
      type: 'task' as const,
      statusId: STATUS_ID,
      assigneeId: null,
      assigneeName: null,
      assigneeActive: null,
      priority: 'normal' as const,
      startDate: null,
      dueDate: null,
      estimateDays: null,
      createdAt: '2026-12-10T00:00:00.000Z',
      version: 1,
      childProgress: null,
      blockedByCount: 2,
      estimateRolledUp: false,
      customFields: {},
    };
    expect(getCardBadgeInfo(card, 'unstarted', '2026-12-10', basePrefs, []).showBadges).toBe(true);
    expect(getCardBadgeInfo({ ...card, blockedByCount: 0 }, 'unstarted', '2026-12-10', basePrefs, []).showBadges).toBe(
      false,
    );
  });

  it('wraps link server actions with withProtectedAction and revalidates project, item, and my-tasks on writes', async () => {
    mockListLinkCandidates.mockResolvedValue({ items: [], nextCursor: 'cur-1' });
    const searchRes = await searchLinkCandidatesAction(PROJECT_ID, {
      itemId: ITEM_ID,
      direction: 'blocked_by',
      search: 'DEV',
    });
    expect(searchRes).toEqual({ ok: true, candidates: [], nextCursor: 'cur-1' });
    expect(mockRevalidatePath).not.toHaveBeenCalled();

    const created = makeLink();
    mockCreateWorkItemLink.mockResolvedValue(created);
    const createRes = await createWorkItemLinkAction(PROJECT_ID, {
      itemId: ITEM_ID,
      targetItemId: TARGET_A,
      direction: 'blocked_by',
    });
    expect(createRes).toEqual({ ok: true, link: created });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${PROJECT_ID}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${PROJECT_ID}/items/${ITEM_ID}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${PROJECT_ID}/items/${TARGET_A}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/my-tasks');

    mockRevalidatePath.mockClear();
    mockDeleteWorkItemLink.mockRejectedValue(new DomainError('conflict', '已归档工作项不能移除关联'));
    const delErrRes = await deleteWorkItemLinkAction(PROJECT_ID, { itemId: ITEM_ID, linkId: LINK_ID });
    expect(delErrRes).toEqual({ ok: false, error: '已归档工作项不能移除关联' });

    mockDeleteWorkItemLink.mockResolvedValue(undefined);
    const delOkRes = await deleteWorkItemLinkAction(PROJECT_ID, { itemId: ITEM_ID, linkId: LINK_ID });
    expect(delOkRes).toEqual({ ok: true });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${PROJECT_ID}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/projects/${PROJECT_ID}/items/${ITEM_ID}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith('/my-tasks');
  });
});

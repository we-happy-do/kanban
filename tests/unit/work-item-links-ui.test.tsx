// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@/shared/contracts';
import type { WorkItemLinkItem } from '@/shared/work-item-links';
import { UI_IDS, makeBoardCard, makeWorkItem } from '../support/ui-fixtures';

const mockRevalidatePath = vi.fn();
const mockProtectedAction = vi.fn();
const mockListLinkCandidates = vi.fn();
const mockCreateWorkItemLink = vi.fn();
const mockDeleteWorkItemLink = vi.fn();
const mockToastWarning = vi.fn();

vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidatePath(...a) }));
vi.mock('next/link', async () => ({ default: (await import('../support/ui-fixtures')).MockNextLink }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => `/projects/${UI_IDS.project}`,
  useSearchParams: () => new URLSearchParams('scope=backlog&tab=table'),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: (...a: unknown[]) => mockToastWarning(...a), dismiss: vi.fn() },
}));
vi.mock('@/actions/session', () => ({
  withProtectedAction: (run: (actor: unknown) => Promise<unknown>, mapError: (err: DomainError) => unknown) =>
    mockProtectedAction(run, mapError),
}));
vi.mock('@/server/work-items/links', () => ({
  listLinkCandidates: (...a: unknown[]) => mockListLinkCandidates(...a),
  createWorkItemLink: (...a: unknown[]) => mockCreateWorkItemLink(...a),
  deleteWorkItemLink: (...a: unknown[]) => mockDeleteWorkItemLink(...a),
}));

import {
  createWorkItemLinkAction,
  deleteWorkItemLinkAction,
  searchLinkCandidatesAction,
} from '@/actions/work-item-links';
import { getCardBadgeInfo } from '@/ui/board/board-helpers';
import { BlockedBanner } from '@/ui/item-detail/blocked-banner';
import { LinksSection } from '@/ui/item-detail/links-section';
import { BlockedBadge } from '@/ui/workspace/blocked-badge';
import { QuickFilterBar } from '@/ui/workspace/quick-filter-bar';
import { notifyWarning } from '@/ui/workspace/toast';

const [TARGET_A, TARGET_B, TARGET_C, TARGET_D, LINK_ID] = [
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666',
  '88888888-8888-4888-8888-888888888888',
];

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
      statusId: UI_IDS.statusTodo,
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
    const { container, rerender } = render(<BlockedBadge count={0} />);
    expect(container.firstChild).toBeNull();
    rerender(<BlockedBadge count={2} compact />);
    expect(container.textContent).toContain('阻塞 2');
    expect(container.querySelector('[title="有 2 个未完成前置依赖"]')).not.toBeNull();
  });

  it('includes 已阻塞 in QuickFilterBar with qf=blocked', () => {
    const { container, rerender } = render(
      <QuickFilterBar active={[]} href={`/projects/${UI_IDS.project}?scope=backlog`} includeOpen />,
    );
    const inactiveLink = container.querySelector('a[href*="qf=blocked"]');
    expect(inactiveLink).toHaveTextContent('已阻塞');

    rerender(
      <QuickFilterBar active={['blocked']} href={`/projects/${UI_IDS.project}?scope=backlog&qf=blocked`} includeOpen />,
    );
    expect(container.querySelector('a[data-active="true"][aria-current="true"]')).toHaveTextContent('已阻塞');
  });

  it('renders BlockedBanner up to 3 items and preserves drawer/page hrefs', () => {
    const { container, rerender } = render(<BlockedBanner mode="drawer" projectId={UI_IDS.project} blockers={[]} />);
    expect(container.firstChild).toBeNull();

    const blockers = [TARGET_A, TARGET_B, TARGET_C, TARGET_D].map((id, i) =>
      makeLink({
        id: `l${i + 1}`,
        target: { ...makeLink().target, id, shortNumber: `DEV-${i + 1}`, title: `前置${i + 1}` },
      }),
    );
    rerender(<BlockedBanner mode="drawer" projectId={UI_IDS.project} blockers={blockers} />);
    expect(container.textContent).toContain('当前被 4 个未完成前置项阻塞');
    expect(container.textContent).toContain('DEV-1');
    expect(container.textContent).toContain('DEV-3');
    expect(container.textContent).not.toContain('DEV-4');
    expect(container.textContent).toContain('等共 4 项');
    expect(container.querySelector(`a[href*="item=${TARGET_A}"]`)).not.toBeNull();

    rerender(<BlockedBanner mode="page" projectId={UI_IDS.project} blockers={blockers} />);
    expect(container.querySelector(`a[href="/projects/${UI_IDS.project}/items/${TARGET_A}"]`)).not.toBeNull();
  });

  it('renders LinksSection grouped by direction and respects readOnly & archived target rules', () => {
    const { container, rerender } = render(
      <LinksSection
        mode="page"
        projectId={UI_IDS.project}
        item={makeWorkItem({ number: 10 })}
        links={[]}
        onLinksChange={() => {}}
      />,
    );
    expect(container.textContent).toContain('暂无关联工作项');
    expect(container.textContent).toContain('添加关联');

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
    rerender(
      <LinksSection
        mode="drawer"
        projectId={UI_IDS.project}
        item={makeWorkItem({ number: 10 })}
        links={links}
        readOnly={false}
        onLinksChange={() => {}}
      />,
    );
    expect(container.textContent).toContain('前置依赖（被阻塞）');
    expect(container.textContent).toContain('普通关联');
    expect(container.textContent).not.toContain('阻塞以下工作项');
    expect(container.textContent).not.toContain('重复');
    expect(container.textContent).toContain('已归档');
    expect(container.querySelector('[aria-label="移除关联 DEV-15"]')).not.toBeNull();

    rerender(
      <LinksSection
        mode="page"
        projectId={UI_IDS.project}
        item={makeWorkItem({ number: 10, archivedAt: '2026-12-09T00:00:00.000Z' })}
        links={links}
        readOnly
        onLinksChange={() => {}}
      />,
    );
    expect(container.textContent).not.toContain('添加关联');
    expect(container.querySelector('[aria-label^="移除关联"]')).toBeNull();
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
    const card = makeBoardCard({ blockedByCount: 2 });
    expect(getCardBadgeInfo(card, 'unstarted', '2026-12-10', basePrefs, []).showBadges).toBe(true);
    expect(getCardBadgeInfo({ ...card, blockedByCount: 0 }, 'unstarted', '2026-12-10', basePrefs, []).showBadges).toBe(
      false,
    );
  });

  it('wraps link server actions with withProtectedAction and revalidates project, item, and my-tasks on writes', async () => {
    mockListLinkCandidates.mockResolvedValue({ items: [], nextCursor: 'cur-1' });
    expect(
      await searchLinkCandidatesAction(UI_IDS.project, { itemId: UI_IDS.item, direction: 'blocked_by', search: 'DEV' }),
    ).toEqual({ ok: true, candidates: [], nextCursor: 'cur-1' });
    expect(mockRevalidatePath).not.toHaveBeenCalled();

    const created = makeLink();
    mockCreateWorkItemLink.mockResolvedValue(created);
    expect(
      await createWorkItemLinkAction(UI_IDS.project, {
        itemId: UI_IDS.item,
        targetItemId: TARGET_A,
        direction: 'blocked_by',
      }),
    ).toEqual({ ok: true, link: created });
    for (const p of [
      `/projects/${UI_IDS.project}`,
      `/projects/${UI_IDS.project}/items/${UI_IDS.item}`,
      `/projects/${UI_IDS.project}/items/${TARGET_A}`,
      '/my-tasks',
    ]) {
      expect(mockRevalidatePath).toHaveBeenCalledWith(p);
    }

    mockRevalidatePath.mockClear();
    mockDeleteWorkItemLink.mockRejectedValue(new DomainError('conflict', '已归档工作项不能移除关联'));
    expect(await deleteWorkItemLinkAction(UI_IDS.project, { itemId: UI_IDS.item, linkId: LINK_ID })).toEqual({
      ok: false,
      error: '已归档工作项不能移除关联',
    });

    mockDeleteWorkItemLink.mockResolvedValue(undefined);
    expect(await deleteWorkItemLinkAction(UI_IDS.project, { itemId: UI_IDS.item, linkId: LINK_ID })).toEqual({
      ok: true,
    });
    for (const p of [`/projects/${UI_IDS.project}`, `/projects/${UI_IDS.project}/items/${UI_IDS.item}`, '/my-tasks']) {
      expect(mockRevalidatePath).toHaveBeenCalledWith(p);
    }
  });
});

'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, useTransition, type FormEvent, type MouseEvent } from 'react';
import { Box, LayoutGrid, LogOut, PanelsTopLeft, Settings, UserRound, Users, type LucideIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import type { Id } from '@/shared/contracts';
import { isPlainLeftClick, useDetailNavigation } from '@/ui/item-detail/detail-navigation';

type WorkspaceRailProps = {
  userId: Id;
  projectId?: Id;
  visibleIds: readonly Id[];
  canAdmin: boolean;
  signOut: () => Promise<void>;
};

function subscribe(onChange: () => void) {
  window.addEventListener('pageshow', onChange);
  return () => window.removeEventListener('pageshow', onChange);
}

function useRecentProject(userId: Id, projectId?: Id) {
  const key = `workspace:last-project:${userId}`;
  useEffect(() => {
    if (!projectId) return;
    try {
      sessionStorage.setItem(key, projectId);
    } catch {
      // 浏览器禁用存储时，当前项目仍可直接打开。
    }
  }, [key, projectId]);
  return useSyncExternalStore(
    subscribe,
    () => {
      try {
        return sessionStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
}

export function WorkspaceRail({ userId, projectId, visibleIds, canAdmin, signOut }: WorkspaceRailProps) {
  const path = usePathname();
  const router = useRouter();
  const { requestLeave } = useDetailNavigation();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [, startSignOutTransition] = useTransition();
  const recent = useRecentProject(userId, projectId);
  const current = projectId ?? (recent && visibleIds.includes(recent) ? recent : undefined);
  function handleEntryClick(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    if (`${window.location.pathname}${window.location.search}` === href) return;
    requestLeave(() => {
      router.push(href);
    });
  }
  function handleSignOutSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAccountMenuOpen(false);
    requestLeave(() => {
      startSignOutTransition(() => {
        void signOut();
      });
    });
  }
  function entry(Icon: LucideIcon, label: string, href: string, name = label, active = path === href) {
    return (
      <Link
        href={href}
        data-detail-guarded="true"
        aria-label={name}
        aria-current={active ? 'page' : undefined}
        onClick={(event) => handleEntryClick(event, href)}
        className="flex h-[60px] w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-md text-xs text-foreground hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-primary"
      >
        <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
        {label}
      </Link>
    );
  }
  return (
    <nav
      aria-label="工作区导航"
      // 开发服务器的浮动按钮占据左下角，给账户入口留出可点击空间。
      className={`sticky top-0 flex h-dvh flex-col items-center gap-2 overflow-y-auto border-r border-border bg-card pt-5 ${process.env.NODE_ENV === 'development' ? 'pb-16' : 'pb-5'}`}
    >
      <div
        className="mb-5 flex size-7 shrink-0 items-start justify-center gap-0.5 rounded-lg bg-primary pt-1.5 text-primary-foreground"
        aria-hidden="true"
      >
        <span className="h-4 w-1 rounded-full bg-current" />
        <span className="h-2 w-1 rounded-full bg-current" />
        <span className="h-3 w-1 rounded-full bg-current" />
      </div>
      {entry(PanelsTopLeft, '工作台', '/my-tasks', '我的工作台')}
      {entry(Box, '项目', current ? `/projects/${current}` : '/projects', '当前项目', !!projectId)}
      {entry(LayoutGrid, '项目库', '/projects')}
      {entry(Users, '人力', '/workload', '团队人力')}
      <div className="mt-auto" />
      {canAdmin && entry(Settings, '管理', '/admin', '工作区管理')}
      <Popover open={accountMenuOpen} onOpenChange={setAccountMenuOpen}>
        <PopoverTrigger
          aria-label="账户菜单"
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted"
        >
          <span className="grid size-8 place-items-center rounded-full bg-accent text-primary">
            <UserRound size={17} aria-hidden="true" />
          </span>
        </PopoverTrigger>
        <PopoverContent side="right" align="end">
          <PopoverTitle className="border-b border-border px-2 py-2 text-sm font-medium">
            {canAdmin ? '工作区管理员' : '工作区成员'}
          </PopoverTitle>
          <form action={signOut} onSubmit={handleSignOutSubmit}>
            <button
              className="mt-1 flex w-full cursor-pointer items-center gap-2 rounded-sm p-2 text-sm hover:bg-muted"
              type="submit"
            >
              <LogOut size={16} aria-hidden="true" />
              退出登录
            </button>
          </form>
        </PopoverContent>
      </Popover>
    </nav>
  );
}

'use client';

import {
  AlertTriangle,
  Calendar,
  FileText,
  GitBranch,
  History,
  KeyRound,
  ListPlus,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type SettingsNavIcon =
  'general' | 'iterations' | 'statuses' | 'fields' | 'templates' | 'members' | 'tokens' | 'audit' | 'danger';

export type SettingsNavItem = {
  id: string;
  label: string;
  icon: SettingsNavIcon;
  badge?: number;
  tone?: 'default' | 'danger';
  href?: string;
};

export type SettingsNavShellProps = {
  items: SettingsNavItem[];
  initialSectionId?: string;
  autoScrollSectionId?: string;
  children: ReactNode;
};

const iconMap: Record<SettingsNavIcon, typeof SlidersHorizontal> = {
  general: SlidersHorizontal,
  iterations: Calendar,
  statuses: GitBranch,
  fields: ListPlus,
  templates: FileText,
  members: Users,
  tokens: KeyRound,
  audit: History,
  danger: AlertTriangle,
};

export function SettingsNavShell({ items, initialSectionId, autoScrollSectionId, children }: SettingsNavShellProps) {
  const anchorIdsKey = items
    .filter((item) => !item.href)
    .map((item) => item.id)
    .join(',');
  const anchorIds = useMemo(() => (anchorIdsKey ? anchorIdsKey.split(',') : []), [anchorIdsKey]);
  const firstId = anchorIds[0] ?? '';
  const [activeId, setActiveId] = useState<string>(initialSectionId ?? firstId);
  const [prevAutoScrollId, setPrevAutoScrollId] = useState(autoScrollSectionId);
  if (autoScrollSectionId !== prevAutoScrollId) {
    setPrevAutoScrollId(autoScrollSectionId);
    if (autoScrollSectionId) {
      setActiveId(autoScrollSectionId);
    }
  }
  const pinnedIdRef = useRef<string | null>(null);
  const pinTimerRef = useRef<number | null>(null);
  const navSlotRef = useRef<HTMLDivElement | null>(null);
  const [navBox, setNavBox] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const slot = navSlotRef.current;
    if (!slot) return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const syncNavBox = () => {
      if (!mql.matches) {
        setNavBox(null);
        return;
      }
      const rect = slot.getBoundingClientRect();
      setNavBox((prev) =>
        prev && Math.abs(prev.left - rect.left) < 0.5 && Math.abs(prev.width - rect.width) < 0.5
          ? prev
          : { left: rect.left, width: rect.width },
      );
    };
    syncNavBox();
    const ro = new ResizeObserver(syncNavBox);
    ro.observe(slot);
    window.addEventListener('resize', syncNavBox);
    mql.addEventListener('change', syncNavBox);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncNavBox);
      mql.removeEventListener('change', syncNavBox);
    };
  }, []);

  const releasePin = () => {
    if (pinTimerRef.current !== null) {
      window.clearTimeout(pinTimerRef.current);
      pinTimerRef.current = null;
    }
    if (pinnedIdRef.current) {
      pinnedIdRef.current = null;
    }
  };

  const pinSection = (id: string, releaseAfterMs: number) => {
    if (pinTimerRef.current !== null) {
      window.clearTimeout(pinTimerRef.current);
    }
    pinnedIdRef.current = id;
    pinTimerRef.current = window.setTimeout(() => {
      pinnedIdRef.current = null;
      pinTimerRef.current = null;
    }, releaseAfterMs);
  };

  useEffect(() => {
    if (!autoScrollSectionId) return;
    pinSection(autoScrollSectionId, 200);
    const target = document.getElementById(autoScrollSectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [autoScrollSectionId]);

  useEffect(() => {
    const elements = anchorIds.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const visibleIds = new Set<string>();
    const pickActive = () => {
      if (pinnedIdRef.current) return;
      const atBottom = window.innerHeight + window.scrollY >= Math.max(document.documentElement.scrollHeight - 24, 0);
      if (atBottom && elements.length > 0) {
        const lastId = elements[elements.length - 1]?.id;
        if (lastId) {
          setActiveId(lastId);
          return;
        }
      }
      for (const id of anchorIds) {
        if (visibleIds.has(id)) {
          setActiveId(id);
          return;
        }
      }
    };

    const handleKeyScroll = (event: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) {
        releasePin();
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (!id) continue;
          if (entry.isIntersecting) visibleIds.add(id);
          else visibleIds.delete(id);
        }
        pickActive();
      },
      { rootMargin: '-80px 0px -55% 0px', threshold: 0 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    window.addEventListener('scroll', pickActive, { passive: true });
    window.addEventListener('scrollend', releasePin, { passive: true });
    window.addEventListener('wheel', releasePin, { passive: true });
    window.addEventListener('touchmove', releasePin, { passive: true });
    window.addEventListener('keydown', handleKeyScroll);
    return () => {
      observer.disconnect();
      releasePin();
      window.removeEventListener('scroll', pickActive);
      window.removeEventListener('scrollend', releasePin);
      window.removeEventListener('wheel', releasePin);
      window.removeEventListener('touchmove', releasePin);
      window.removeEventListener('keydown', handleKeyScroll);
    };
  }, [anchorIds]);

  function scrollToSection(id: string) {
    pinSection(id, 900);
    setActiveId(id);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-[1160px] grid-cols-1 items-start gap-6 px-4 py-5 sm:px-5 sm:py-6 lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-7">
      <div ref={navSlotRef} className="lg:min-h-px">
        <nav
          aria-label="项目设置分组导航"
          style={navBox ? { left: navBox.left, width: navBox.width } : undefined}
          className={
            navBox
              ? 'flex items-center gap-1.5 overflow-x-auto border-b border-[var(--ws-border)] pb-3 lg:fixed lg:top-20 lg:z-30 lg:max-h-[calc(100dvh-6rem)] lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-y-auto lg:border-b-0 lg:pb-0'
              : 'flex items-center gap-1.5 overflow-x-auto border-b border-[var(--ws-border)] pb-3 lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-visible lg:border-b-0 lg:pb-0'
          }
        >
          {items.map((item, idx) => {
            const Icon = iconMap[item.icon];
            const isDanger = item.tone === 'danger';
            const isActive = !item.href && activeId === item.id;
            const showDivider = isDanger && idx > 0;
            const baseClass = `inline-flex h-10 shrink-0 items-center justify-between gap-2.5 whitespace-nowrap rounded-[var(--ws-radius-sm)] px-3 text-sm transition-colors lg:w-full ${
              isDanger
                ? isActive
                  ? 'bg-[var(--ws-danger-bg)] font-semibold text-[var(--ws-danger-fg)]'
                  : 'bg-transparent font-medium text-[var(--ws-danger-fg)] hover:bg-[var(--ws-danger-bg)]'
                : isActive
                  ? 'bg-[var(--ws-primary-soft)] font-semibold text-[var(--ws-primary)]'
                  : 'bg-transparent font-medium text-[var(--ws-text-secondary)] hover:bg-muted hover:text-foreground'
            }`;

            return (
              <div
                key={item.id}
                className={showDivider ? 'shrink-0 lg:mt-2 lg:border-t lg:border-border lg:pt-2' : 'shrink-0'}
              >
                {item.href ? (
                  <Link href={item.href} className={`${baseClass} no-underline`}>
                    <span className="inline-flex items-center gap-2.5 whitespace-nowrap">
                      <Icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                      <span>{item.label}</span>
                    </span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    aria-current={isActive ? 'location' : undefined}
                    onClick={() => scrollToSection(item.id)}
                    className={`${baseClass} cursor-pointer border-0 text-left`}
                  >
                    <span className="inline-flex items-center gap-2.5 whitespace-nowrap">
                      <Icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && (
                      <span
                        className={
                          isActive
                            ? 'rounded-full bg-white/80 px-2 py-0.5 text-xs font-semibold text-[var(--ws-primary)] tabular-nums'
                            : 'rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums'
                        }
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </nav>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

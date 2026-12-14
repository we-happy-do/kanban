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
import { useLocale } from '@/ui/i18n/locale-context';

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
  const { t } = useLocale();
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
  const contentRef = useRef<HTMLDivElement | null>(null);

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
    const contentEl = contentRef.current;
    const elements = anchorIds.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    if (!contentEl || elements.length === 0) return;

    const visibleIds = new Set<string>();
    const pickActive = () => {
      if (pinnedIdRef.current) return;
      const atBottom = contentEl.clientHeight + contentEl.scrollTop >= Math.max(contentEl.scrollHeight - 24, 0);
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
      { root: contentEl, rootMargin: '-16px 0px -55% 0px', threshold: 0 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    contentEl.addEventListener('scroll', pickActive, { passive: true });
    contentEl.addEventListener('scrollend', releasePin, { passive: true });
    contentEl.addEventListener('wheel', releasePin, { passive: true });
    contentEl.addEventListener('touchmove', releasePin, { passive: true });
    window.addEventListener('keydown', handleKeyScroll);
    return () => {
      observer.disconnect();
      releasePin();
      contentEl.removeEventListener('scroll', pickActive);
      contentEl.removeEventListener('scrollend', releasePin);
      contentEl.removeEventListener('wheel', releasePin);
      contentEl.removeEventListener('touchmove', releasePin);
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
    <div className="mx-auto grid h-full w-full max-w-[1160px] grid-cols-[224px_minmax(0,1fr)] gap-7 px-5">
      <nav
        aria-label={t('set.nav.ariaLabel')}
        className="flex h-full flex-col items-stretch gap-1 overflow-y-auto border-r border-border py-6 pr-4"
      >
        <p className="mb-1.5 px-3 text-xs font-semibold tracking-wide text-[var(--ws-text-muted)]">
          {t('set.nav.heading')}
        </p>
        {items.map((item, idx) => {
          const Icon = iconMap[item.icon];
          const isDanger = item.tone === 'danger';
          const isActive = !item.href && activeId === item.id;
          const showDivider = isDanger && idx > 0;
          const baseClass = `inline-flex h-9 w-full shrink-0 items-center justify-between gap-2.5 whitespace-nowrap rounded-[var(--ws-radius-sm)] px-3 text-sm transition-colors ${
            isDanger
              ? isActive
                ? 'bg-[var(--ws-danger-bg)] font-semibold text-[var(--ws-danger-fg)]'
                : 'bg-transparent font-medium text-[var(--ws-danger-fg)] hover:bg-[var(--ws-danger-bg)]'
              : isActive
                ? 'bg-[var(--ws-primary-soft)] font-semibold text-[var(--ws-primary)]'
                : 'bg-transparent font-medium text-[var(--ws-text-secondary)] hover:bg-muted hover:text-foreground'
          }`;

          return (
            <div key={item.id} className={showDivider ? 'mt-2 shrink-0 border-t border-border pt-2' : 'shrink-0'}>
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
                    <span className="text-xs font-medium tabular-nums">{item.badge}</span>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </nav>
      <div ref={contentRef} data-settings-scroll-container="true" className="h-full min-w-0 overflow-y-auto py-6 pb-12">
        {children}
      </div>
    </div>
  );
}

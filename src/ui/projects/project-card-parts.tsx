'use client';

import { GanttChart, Kanban, Star, Table2 } from 'lucide-react';
import Link from 'next/link';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import type { ProjectColor } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';

export type ProjectBannerTone = {
  bg: string;
  accentSoft: string;
  accentStrong: string;
};

const projectBannerTones: Record<ProjectColor, ProjectBannerTone> = {
  slate: {
    bg: 'bg-[var(--ws-slate-bg)]',
    accentSoft: 'bg-[var(--ws-slate-border)]',
    accentStrong: 'bg-[var(--ws-slate-dot)]',
  },
  blue: {
    bg: 'bg-[var(--ws-blue-bg)]',
    accentSoft: 'bg-[var(--ws-blue-border)]',
    accentStrong: 'bg-[var(--ws-blue-dot)]',
  },
  indigo: {
    bg: 'bg-[var(--ws-indigo-bg)]',
    accentSoft: 'bg-[var(--ws-indigo-border)]',
    accentStrong: 'bg-[var(--ws-indigo-dot)]',
  },
  violet: {
    bg: 'bg-[var(--ws-violet-bg)]',
    accentSoft: 'bg-[var(--ws-violet-border)]',
    accentStrong: 'bg-[var(--ws-violet-dot)]',
  },
  emerald: {
    bg: 'bg-[var(--ws-emerald-bg)]',
    accentSoft: 'bg-[var(--ws-emerald-border)]',
    accentStrong: 'bg-[var(--ws-emerald-dot)]',
  },
  amber: {
    bg: 'bg-[var(--ws-amber-bg)]',
    accentSoft: 'bg-[var(--ws-amber-border)]',
    accentStrong: 'bg-[var(--ws-amber-dot)]',
  },
  orange: {
    bg: 'bg-[var(--ws-orange-bg)]',
    accentSoft: 'bg-[var(--ws-orange-border)]',
    accentStrong: 'bg-[var(--ws-orange-dot)]',
  },
  rose: {
    bg: 'bg-[var(--ws-rose-bg)]',
    accentSoft: 'bg-[var(--ws-rose-border)]',
    accentStrong: 'bg-[var(--ws-rose-dot)]',
  },
};

export function resolveBannerTone(color: ProjectColor | null | undefined): ProjectBannerTone {
  return color ? projectBannerTones[color] : projectBannerTones.blue;
}

export function getProgressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((completed / total) * 100)));
}

export function ProjectQuickTabs({ projectId }: { projectId: string }) {
  const { t } = useLocale();
  return (
    <div className="inline-flex shrink-0 items-center gap-1" aria-label={t('projects.quickTabsAria')}>
      <Link
        href={`/projects/${projectId}?tab=table`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <Table2 size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>{t('projects.tabTable')}</span>
      </Link>
      <Link
        href={`/projects/${projectId}?tab=board`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <Kanban size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>{t('projects.tabBoard')}</span>
      </Link>
      <Link
        href={`/projects/${projectId}?tab=timeline`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <GanttChart size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>{t('projects.tabTimeline')}</span>
      </Link>
    </div>
  );
}

export function FavoriteButton({
  project,
  busy,
  onToggle,
}: {
  project: ProjectCardSummary;
  busy: boolean;
  onToggle: (project: ProjectCardSummary) => void;
}) {
  const { t } = useLocale();
  return (
    <button
      type="button"
      disabled={busy}
      aria-pressed={project.isFavorite}
      aria-label={
        project.isFavorite
          ? t('projects.unfavoriteAria', { name: project.name })
          : t('projects.favoriteAria', { name: project.name })
      }
      title={project.isFavorite ? t('projects.unfavoriteTitle') : t('projects.favoriteTitle')}
      onClick={() => onToggle(project)}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] border border-transparent transition-colors hover:border-[var(--ws-border)] hover:bg-[var(--ws-bg)] disabled:opacity-50 ${
        project.isFavorite ? 'text-warning' : 'text-[var(--ws-text-secondary)] hover:text-warning'
      }`}
    >
      <Star
        size={16}
        strokeWidth={1.75}
        className={project.isFavorite ? 'fill-[var(--ws-amber-dot)] text-warning' : undefined}
        aria-hidden="true"
      />
    </button>
  );
}

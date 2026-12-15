'use client';

import { FolderKanban, LayoutGrid, List, Search, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { toggleProjectFavoriteAction } from '@/actions/project-lifecycle';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import { useLocale } from '@/ui/i18n/locale-context';
import { FavoriteButton, getProgressPercent, ProjectQuickTabs, resolveBannerTone } from './project-card-parts';
import { resolveProjectColorBgClass } from './project-color-picker';

type FilterTab = 'active' | 'favorites' | 'archived';
type ViewMode = 'card' | 'list';

export type ProjectsHomeProps = {
  projects: ProjectCardSummary[];
};

export function ProjectsHome({ projects }: ProjectsHomeProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [tab, setTab] = useState<FilterTab>('active');
  const [viewMode, setViewMode] = useState<ViewMode>('card');
  const [query, setQuery] = useState('');
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  useEffect(() => {
    const activeIds = projects
      .filter((p) => !p.archivedAt)
      .slice(0, 3)
      .map((p) => p.id);
    if (activeIds.length === 0) return;
    const timer = window.setTimeout(() => {
      for (const id of activeIds) {
        router.prefetch(`/projects/${id}`);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [projects, router]);

  const resolvedProjects = useMemo(() => {
    return projects
      .map((project) => ({
        ...project,
        isFavorite: favoriteOverrides[project.id] ?? project.isFavorite,
      }))
      .sort((a, b) => {
        const aArch = a.archivedAt ? 1 : 0;
        const bArch = b.archivedAt ? 1 : 0;
        if (aArch !== bArch) return aArch - bArch;
        const aFav = a.isFavorite ? 0 : 1;
        const bFav = b.isFavorite ? 0 : 1;
        if (aFav !== bFav) return aFav - bFav;
        return a.code.localeCompare(b.code);
      });
  }, [projects, favoriteOverrides]);

  const counts = useMemo(() => {
    let active = 0;
    let favorites = 0;
    let archived = 0;
    for (const project of resolvedProjects) {
      if (project.archivedAt) archived += 1;
      else active += 1;
      if (project.isFavorite) favorites += 1;
    }
    return { active, favorites, archived };
  }, [resolvedProjects]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return resolvedProjects.filter((project) => {
      if (tab === 'active' && project.archivedAt) return false;
      if (tab === 'favorites' && !project.isFavorite) return false;
      if (tab === 'archived' && !project.archivedAt) return false;
      if (!q) return true;
      return (
        project.name.toLowerCase().includes(q) ||
        project.code.toLowerCase().includes(q) ||
        project.description.toLowerCase().includes(q)
      );
    });
  }, [resolvedProjects, tab, query]);

  function handleToggleFavorite(project: ProjectCardSummary) {
    const nextFavorite = !project.isFavorite;
    setError(null);
    setTogglingId(project.id);
    setFavoriteOverrides((prev) => ({ ...prev, [project.id]: nextFavorite }));

    startTransition(async () => {
      try {
        const res = await toggleProjectFavoriteAction(project.id, nextFavorite);
        if (!res.ok) {
          setFavoriteOverrides((prev) => ({ ...prev, [project.id]: project.isFavorite }));
          setError(res.error);
          return;
        }
        router.refresh();
      } catch {
        setFavoriteOverrides((prev) => ({ ...prev, [project.id]: project.isFavorite }));
        setError(t('projects.favoriteError'));
      } finally {
        setTogglingId((current) => (current === project.id ? null : current));
      }
    });
  }

  function resetFilters() {
    setTab('active');
    setQuery('');
  }

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'active', label: t('projects.filterActive'), count: counts.active },
    { id: 'favorites', label: t('projects.filterFavorites'), count: counts.favorites },
    { id: 'archived', label: t('projects.filterArchived'), count: counts.archived },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[var(--ws-radius-sm)] bg-[var(--ws-surface-hover)] p-1"
          role="group"
          aria-label={t('projects.filterGroupAria')}
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className="inline-flex items-baseline gap-1.5 rounded-[var(--ws-radius-sm)] px-3 py-1.5 text-[13px] text-[var(--ws-text-secondary)] transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-foreground aria-pressed:shadow-xs"
              >
                <span>{item.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{item.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ws-text-secondary)]"
            />
            <input
              type="search"
              className="app-input w-full pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
              aria-label={t('projects.searchAria')}
              placeholder={t('projects.searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={t('projects.clearSearchAria')}
                onClick={() => setQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--ws-text-secondary)] hover:bg-[var(--ws-bg)] hover:text-[var(--ws-text)]"
              >
                <X size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            className="inline-flex items-center gap-0.5 rounded-[var(--ws-radius-sm)] bg-[var(--ws-surface-hover)] p-1"
            role="group"
            aria-label={t('projects.viewSwitchAria')}
          >
            <button
              type="button"
              aria-label={t('projects.viewCard')}
              title={t('projects.viewCard')}
              aria-pressed={viewMode === 'card'}
              onClick={() => setViewMode('card')}
              className="inline-flex h-7 w-8 items-center justify-center rounded-[var(--ws-radius-sm)] text-[var(--ws-text-secondary)] transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              <LayoutGrid size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={t('projects.viewList')}
              title={t('projects.viewList')}
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className="inline-flex h-7 w-8 items-center justify-center rounded-[var(--ws-radius-sm)] text-[var(--ws-text-secondary)] transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              <List size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="ws-alert m-0">
          {error}
        </p>
      )}

      {filteredProjects.length > 0 ? (
        viewMode === 'card' ? (
          <ul className="projects-grid grid grid-cols-2 gap-4 border-t-0 lg:grid-cols-3">
            {filteredProjects.map((project) => {
              const busy = togglingId === project.id;
              const banner = resolveBannerTone(project.color);
              const colorBg = resolveProjectColorBgClass(project.color);
              const progressPercent = getProgressPercent(project.completedItemCount, project.totalItemCount);
              return (
                <li
                  key={project.id}
                  className={`flex flex-col overflow-hidden rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] transition-colors hover:border-[var(--ws-border-strong)] ${
                    project.archivedAt ? 'bg-[var(--ws-surface-subtle)]' : 'bg-card'
                  }`}
                >
                  <div
                    className={`relative h-14 overflow-hidden border-b border-[var(--ws-border)] ${banner.bg}`}
                    aria-hidden="true"
                  >
                    <div className={`absolute -top-6 -right-4 h-20 w-20 rounded-full ${banner.accentSoft}`} />
                    <div className={`absolute -bottom-8 right-12 h-16 w-16 rounded-full ${banner.accentStrong}`} />
                    <div className={`absolute top-3 left-5 h-3 w-12 rounded-full ${banner.accentSoft}`} />
                  </div>

                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/projects/${project.id}`}
                        className="group flex min-w-0 flex-1 items-start gap-2.5 text-foreground no-underline"
                      >
                        <span
                          className={`mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] text-primary-foreground ${colorBg}`}
                          aria-hidden="true"
                        >
                          <FolderKanban size={16} strokeWidth={1.75} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <h2 className="m-0 truncate text-[15px] font-semibold leading-snug text-foreground group-hover:text-primary">
                            {project.name}
                          </h2>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-xs tracking-wide text-muted-foreground">{project.code}</span>
                            {project.archivedAt && (
                              <span className="app-chip app-chip-warn">{t('projects.archivedBadge')}</span>
                            )}
                          </div>
                        </div>
                      </Link>
                      <FavoriteButton project={project} busy={busy} onToggle={handleToggleFavorite} />
                    </div>

                    {project.description && (
                      <p className="m-0 line-clamp-2 wrap-anywhere text-[13px] leading-relaxed text-[var(--ws-text-secondary)]">
                        {project.description}
                      </p>
                    )}

                    <div className="mt-auto flex flex-col gap-1.5 pt-1">
                      <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-[var(--ws-text-secondary)]">
                        <span className="min-w-0 truncate">
                          {project.activeIterationName ?? t('projects.backlogOnly')} ·{' '}
                          {t('projects.openCount', { count: project.openItemCount })}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {project.totalItemCount > 0
                            ? t('projects.progressRatio', {
                                completed: project.completedItemCount,
                                total: project.totalItemCount,
                              })
                            : t('projects.noTasks')}
                        </span>
                      </div>
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ws-surface-hover)]"
                        aria-hidden="true"
                      >
                        {project.totalItemCount > 0 && (
                          <div className={`h-full rounded-full ${colorBg}`} style={{ width: `${progressPercent}%` }} />
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[var(--ws-border)] px-4 py-2 text-xs text-muted-foreground">
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums">
                      <Users size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('projects.membersCount', { count: project.memberCount })}</span>
                    </span>
                    <ProjectQuickTabs projectId={project.id} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="projects-grid">
            {filteredProjects.map((project) => {
              const busy = togglingId === project.id;
              const colorBg = resolveProjectColorBgClass(project.color);
              const progressPercent = getProgressPercent(project.completedItemCount, project.totalItemCount);
              return (
                <li
                  key={project.id}
                  className={`flex items-center gap-4 border-b border-[var(--ws-border)] px-2 py-3.5 transition-colors hover:bg-[var(--ws-surface-subtle)] ${
                    project.archivedAt ? 'bg-[var(--ws-surface-subtle)]' : ''
                  }`}
                >
                  <Link
                    href={`/projects/${project.id}`}
                    className="group flex min-w-0 flex-1 items-start gap-2.5 text-foreground no-underline"
                  >
                    <span
                      className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] text-primary-foreground ${colorBg}`}
                      aria-hidden="true"
                    >
                      <FolderKanban size={14} strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="m-0 text-[15px] font-semibold leading-snug text-foreground group-hover:text-primary">
                          {project.name}
                        </h2>
                        <span className="text-xs tracking-wide text-muted-foreground">{project.code}</span>
                        {project.archivedAt && (
                          <span className="app-chip app-chip-warn">{t('projects.archivedBadge')}</span>
                        )}
                      </div>
                      {project.description && (
                        <p className="mt-1 mb-0 line-clamp-1 wrap-anywhere text-[13px] leading-relaxed text-[var(--ws-text-secondary)]">
                          {project.description}
                        </p>
                      )}
                    </div>
                  </Link>

                  <span className="w-32 shrink-0 truncate text-[13px] text-[var(--ws-text-secondary)]">
                    {project.activeIterationName ?? t('projects.backlogOnly')}
                  </span>

                  <div className="flex w-44 shrink-0 flex-col gap-1 text-xs tabular-nums">
                    <div className="flex items-center justify-between gap-2 text-[var(--ws-text-secondary)]">
                      <span>{t('projects.openCount', { count: project.openItemCount })}</span>
                      <span className="text-muted-foreground">
                        {project.totalItemCount > 0
                          ? t('projects.progressRatio', {
                              completed: project.completedItemCount,
                              total: project.totalItemCount,
                            })
                          : t('projects.noTasks')}
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ws-surface-hover)]"
                      aria-hidden="true"
                    >
                      {project.totalItemCount > 0 && (
                        <div className={`h-full rounded-full ${colorBg}`} style={{ width: `${progressPercent}%` }} />
                      )}
                    </div>
                  </div>

                  <span className="w-20 shrink-0 text-right text-[13px] whitespace-nowrap tabular-nums text-[var(--ws-text-secondary)]">
                    {t('projects.membersCount', { count: project.memberCount })}
                  </span>

                  <ProjectQuickTabs projectId={project.id} />
                  <FavoriteButton project={project} busy={busy} onToggle={handleToggleFavorite} />
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <div className="projects-empty flex flex-col items-center gap-3">
          <p className="projects-empty-text m-0">
            {query.trim()
              ? t('projects.emptySearch', { query: query.trim() })
              : tab === 'favorites'
                ? t('projects.emptyFavorites')
                : tab === 'archived'
                  ? t('projects.emptyArchived')
                  : t('projects.emptyActive')}
          </p>
          {(query.trim() || tab !== 'active') && (
            <button type="button" className="ws-btn" onClick={resetFilters}>
              {t('projects.clearFilters')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

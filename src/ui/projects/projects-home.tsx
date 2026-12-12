'use client';

import { Search, Star, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toggleProjectFavoriteAction } from '@/actions/project-lifecycle';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import { resolveProjectColorBgClass } from './project-color-picker';

type FilterTab = 'active' | 'favorites' | 'archived';

export type ProjectsHomeProps = {
  projects: ProjectCardSummary[];
};

export function ProjectsHome({ projects }: ProjectsHomeProps) {
  const router = useRouter();
  const [tab, setTab] = useState<FilterTab>('active');
  const [query, setQuery] = useState('');
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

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
        setError('更新收藏状态失败，请刷新后重试。');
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
    { id: 'active', label: '全部活跃', count: counts.active },
    { id: 'favorites', label: '仅收藏', count: counts.favorites },
    { id: 'archived', label: '已归档', count: counts.archived },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-5" role="group" aria-label="项目分组筛选">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className="inline-flex items-baseline gap-1.5 border-b-2 border-transparent py-2 text-[13px] text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:font-semibold aria-pressed:text-foreground"
              >
                <span>{item.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{item.count}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-auto sm:min-w-[220px] sm:max-w-xs sm:flex-1">
          <Search
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ws-text-secondary)]"
          />
          <input
            type="search"
            className="app-input w-full pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
            aria-label="搜索项目"
            placeholder="搜索名称、代号或简介"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label="清除搜索关键词"
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--ws-text-secondary)] hover:bg-[var(--ws-bg)] hover:text-[var(--ws-text)]"
            >
              <X size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="ws-alert m-0">
          {error}
        </p>
      )}

      {filteredProjects.length > 0 ? (
        <ul className="projects-grid">
          {filteredProjects.map((project) => {
            const busy = togglingId === project.id;
            return (
              <li
                key={project.id}
                className={`project-card ${project.archivedAt ? 'bg-[var(--ws-surface-subtle)]' : ''}`}
              >
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={project.isFavorite}
                  aria-label={project.isFavorite ? `取消收藏项目 ${project.name}` : `收藏项目 ${project.name}`}
                  title={project.isFavorite ? '取消收藏' : '收藏并置顶'}
                  onClick={() => handleToggleFavorite(project)}
                  className={`absolute top-1/2 right-1 -translate-y-1/2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-[var(--ws-radius-sm)] border border-transparent transition-colors hover:border-[var(--ws-border)] hover:bg-[var(--ws-bg)] disabled:opacity-50 ${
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
                <Link href={`/projects/${project.id}`} className="project-card-link">
                  <div className="min-w-0">
                    <div className="project-card-meta flex-wrap">
                      <div
                        className={`size-2.5 shrink-0 rounded-sm ${resolveProjectColorBgClass(project.color)}`}
                        aria-hidden="true"
                      />
                      <h2 className="project-card-title">{project.name}</h2>
                      <span className="text-xs tracking-wide text-muted-foreground">{project.code}</span>
                      {project.archivedAt && <span className="app-chip app-chip-warn">已归档</span>}
                    </div>

                    {project.description && (
                      <p className="mt-1 ml-[18px] line-clamp-2 wrap-anywhere text-[13px] leading-relaxed text-[var(--ws-text-secondary)]">
                        {project.description}
                      </p>
                    )}
                  </div>
                  <span className="wrap-anywhere">{project.activeIterationName ?? '仅待办池'}</span>
                  <span className="text-right">{project.openItemCount} 项待办</span>
                  <span className="text-right">{project.memberCount} 人</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="projects-empty flex flex-col items-center gap-3">
          <p className="projects-empty-text m-0">
            {query.trim()
              ? `未找到匹配「${query.trim()}」的项目。`
              : tab === 'favorites'
                ? '点击项目右侧的星标，即可收藏并置顶。'
                : tab === 'archived'
                  ? '暂无已归档项目。'
                  : '暂无活跃项目。'}
          </p>
          {(query.trim() || tab !== 'active') && (
            <button type="button" className="ws-btn" onClick={resetFilters}>
              清除筛选
            </button>
          )}
        </div>
      )}
    </div>
  );
}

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
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-card p-1"
          role="group"
          aria-label="项目分组筛选"
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-[var(--ws-radius-sm)] px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--ws-primary)] text-white'
                    : 'text-[var(--ws-text-secondary)] hover:bg-[var(--ws-bg)] hover:text-[var(--ws-text)]'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none font-semibold ${
                    active ? 'bg-white text-[var(--ws-primary)]' : 'bg-[var(--ws-bg)] text-[var(--ws-text-secondary)]'
                  }`}
                >
                  {item.count}
                </span>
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
            className="app-input w-full pr-8 pl-8"
            aria-label="搜索项目"
            placeholder="搜索项目名称、代号或简介..."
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
                className={`project-card relative overflow-hidden before:hidden ${project.archivedAt ? 'bg-[var(--ws-surface-subtle)]' : ''}`}
              >
                <div
                  className={`absolute inset-x-0 top-0 h-[3px] ${resolveProjectColorBgClass(project.color)}`}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={project.isFavorite}
                  aria-label={project.isFavorite ? `取消收藏项目 ${project.name}` : `收藏项目 ${project.name}`}
                  title={project.isFavorite ? '取消收藏' : '收藏并置顶'}
                  onClick={() => handleToggleFavorite(project)}
                  className={`absolute top-3.5 right-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-[var(--ws-radius-sm)] border border-transparent transition-colors hover:border-[var(--ws-border)] hover:bg-[var(--ws-bg)] disabled:opacity-50 ${
                    project.isFavorite ? 'text-amber-500' : 'text-[var(--ws-text-secondary)] hover:text-amber-500'
                  }`}
                >
                  <Star
                    size={16}
                    strokeWidth={1.75}
                    className={project.isFavorite ? 'fill-amber-400 text-amber-500' : undefined}
                    aria-hidden="true"
                  />
                </button>
                <Link href={`/projects/${project.id}`} className="project-card-link">
                  <div className="min-w-0">
                    <div className="project-card-meta flex-wrap pr-10">
                      <span className="ws-project-code">{project.code}</span>
                      {project.archivedAt && <span className="app-chip app-chip-warn">已归档</span>}
                    </div>
                    <h2 className="project-card-title pr-8">{project.name}</h2>
                    {project.description && (
                      <p className="mt-1.5 mb-0 line-clamp-2 text-xs leading-relaxed text-[var(--ws-text-secondary)]">
                        {project.description}
                      </p>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ws-border)] pt-2.5 text-xs text-[var(--ws-text-secondary)]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span>{project.activeIterationName ?? '仅待办池'}</span>
                      <span>·</span>
                      <span>{project.openItemCount} 项待办</span>
                      <span>·</span>
                      <span>{project.memberCount} 人</span>
                    </div>
                    <span className="project-card-cta">进入工作台 →</span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="app-card projects-empty flex flex-col items-center gap-3">
          <p className="projects-empty-text m-0">
            {query.trim()
              ? `未找到匹配「${query.trim()}」的项目。`
              : tab === 'favorites'
                ? '暂无收藏的项目，点击项目卡片右上角星标即可置顶收藏。'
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

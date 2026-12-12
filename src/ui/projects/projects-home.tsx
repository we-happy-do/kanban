'use client';

import { FolderKanban, GanttChart, Kanban, LayoutGrid, List, Search, Star, Table2, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toggleProjectFavoriteAction } from '@/actions/project-lifecycle';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import type { ProjectColor } from '@/shared/contracts';
import { resolveProjectColorBgClass } from './project-color-picker';

type FilterTab = 'active' | 'favorites' | 'archived';
type ViewMode = 'card' | 'list';

type ProjectBannerTone = {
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

function resolveBannerTone(color: ProjectColor | null | undefined): ProjectBannerTone {
  return color ? projectBannerTones[color] : projectBannerTones.blue;
}

function getProgressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((completed / total) * 100)));
}

function ProjectQuickTabs({ projectId }: { projectId: string }) {
  return (
    <div className="inline-flex shrink-0 items-center gap-1" aria-label="快捷视图入口">
      <Link
        href={`/projects/${projectId}?tab=table`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <Table2 size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>表格</span>
      </Link>
      <Link
        href={`/projects/${projectId}?tab=board`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <Kanban size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>看板</span>
      </Link>
      <Link
        href={`/projects/${projectId}?tab=timeline`}
        className="inline-flex items-center gap-1 rounded-[var(--ws-radius-sm)] px-2 py-1 text-xs text-[var(--ws-text-secondary)] no-underline transition-colors hover:bg-[var(--ws-surface-hover)] hover:text-foreground"
      >
        <GanttChart size={13} strokeWidth={1.75} aria-hidden="true" />
        <span>时间线</span>
      </Link>
    </div>
  );
}

function FavoriteButton({
  project,
  busy,
  onToggle,
}: {
  project: ProjectCardSummary;
  busy: boolean;
  onToggle: (project: ProjectCardSummary) => void;
}) {
  return (
    <button
      type="button"
      disabled={busy}
      aria-pressed={project.isFavorite}
      aria-label={project.isFavorite ? `取消收藏项目 ${project.name}` : `收藏项目 ${project.name}`}
      title={project.isFavorite ? '取消收藏' : '收藏并置顶'}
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

export type ProjectsHomeProps = {
  projects: ProjectCardSummary[];
};

export function ProjectsHome({ projects }: ProjectsHomeProps) {
  const router = useRouter();
  const [tab, setTab] = useState<FilterTab>('active');
  const [viewMode, setViewMode] = useState<ViewMode>('card');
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
          className="inline-flex flex-wrap items-center gap-1 rounded-[var(--ws-radius-sm)] bg-[var(--ws-surface-hover)] p-1"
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

          <div
            className="inline-flex items-center gap-0.5 rounded-[var(--ws-radius-sm)] bg-[var(--ws-surface-hover)] p-1"
            role="group"
            aria-label="项目视图切换"
          >
            <button
              type="button"
              aria-label="卡片视图"
              title="卡片视图"
              aria-pressed={viewMode === 'card'}
              onClick={() => setViewMode('card')}
              className="inline-flex h-7 w-8 items-center justify-center rounded-[var(--ws-radius-sm)] text-[var(--ws-text-secondary)] transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              <LayoutGrid size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="列表视图"
              title="列表视图"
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
                            {project.archivedAt && <span className="app-chip app-chip-warn">已归档</span>}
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
                          {project.activeIterationName ?? '仅待办池'} · {project.openItemCount} 项待办
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {project.totalItemCount > 0
                            ? `项目进度 ${project.completedItemCount}/${project.totalItemCount}`
                            : '暂无任务'}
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
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Users size={13} strokeWidth={1.75} aria-hidden="true" />
                      <span>{project.memberCount} 人</span>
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
                        {project.archivedAt && <span className="app-chip app-chip-warn">已归档</span>}
                      </div>
                      {project.description && (
                        <p className="mt-1 mb-0 line-clamp-1 wrap-anywhere text-[13px] leading-relaxed text-[var(--ws-text-secondary)]">
                          {project.description}
                        </p>
                      )}
                    </div>
                  </Link>

                  <span className="w-32 shrink-0 truncate text-[13px] text-[var(--ws-text-secondary)]">
                    {project.activeIterationName ?? '仅待办池'}
                  </span>

                  <div className="flex w-44 shrink-0 flex-col gap-1 text-xs tabular-nums">
                    <div className="flex items-center justify-between gap-2 text-[var(--ws-text-secondary)]">
                      <span>{project.openItemCount} 项待办</span>
                      <span className="text-muted-foreground">
                        {project.totalItemCount > 0
                          ? `项目进度 ${project.completedItemCount}/${project.totalItemCount}`
                          : '暂无任务'}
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

                  <span className="w-14 shrink-0 text-right text-[13px] tabular-nums text-[var(--ws-text-secondary)]">
                    {project.memberCount} 人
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

'use client';

import { ChevronRight, FolderKanban } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import type { MessageKey } from '@/shared/i18n';
import type { ProjectCardSummary } from '@/server/projects/favorites';
import type { MyTasksSummary } from '@/server/work-items/my-tasks';
import { buildAgendaDays } from '@/shared/my-task-dates';
import { useLocale } from '@/ui/i18n/locale-context';
import { resolveProjectColorBgClass } from '@/ui/projects/project-color-picker';

type Props = {
  today: string;
  selectedDueOn: string;
  summary: MyTasksSummary;
  projectCards: readonly ProjectCardSummary[];
  onSelectDay: (date: string) => void;
  onGuardedNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
};

/** Right sidebar on /my-tasks displaying the 7-day due schedule and top 3 favorite-first active projects. */
export function MyTasksSidebar({ today, selectedDueOn, summary, projectCards, onSelectDay, onGuardedNavigate }: Props) {
  const { t } = useLocale();
  const days = buildAgendaDays(today, summary.dueByDay);
  const sevenDayTotal = summary.dueByDay.reduce((sum, count) => sum + count, 0);
  const year = today.slice(0, 4);
  const month = Number(today.slice(5, 7));
  const topProjects = projectCards.filter((project) => !project.archivedAt).slice(0, 3);

  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 min-[960px]:w-[292px]" aria-label={t('mt.side.aria')}>
      <section
        aria-label={t('mt.side.agenda')}
        className="rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold text-foreground">{t('mt.side.agenda')}</h2>
          <span className="text-xs tabular-nums text-muted-foreground">{t('mt.side.yearMonth', { year, month })}</span>
        </div>

        <div className="mt-3 grid grid-cols-7 gap-1" role="group" aria-label={t('mt.side.weekAria')}>
          {days.map((day) => {
            const selected = selectedDueOn === day.date;
            const weekday = day.isToday
              ? t('mt.side.today')
              : t(`mt.side.wd${new Date(`${day.date}T00:00:00Z`).getUTCDay()}` as MessageKey);
            return (
              <button
                key={day.date}
                type="button"
                aria-pressed={selected}
                aria-label={t('mt.side.dayAria', { weekday, month: day.month, day: day.dayOfMonth, count: day.count })}
                title={t('mt.side.dayTitle', { date: day.date, count: day.count })}
                onClick={() => onSelectDay(selected ? '' : day.date)}
                className={`flex flex-col items-center rounded-[var(--ws-radius-sm)] px-1 py-1.5 transition-colors ${
                  selected
                    ? 'bg-primary text-primary-foreground hover:bg-[var(--ws-primary-hover)]'
                    : day.isToday
                      ? 'bg-accent text-primary hover:bg-[var(--ws-blue-border)]'
                      : 'bg-card text-foreground hover:bg-muted'
                }`}
              >
                <span
                  className={`text-[11px] leading-tight ${
                    selected ? 'text-primary-foreground' : day.isToday ? 'text-primary' : 'text-muted-foreground'
                  }`}
                >
                  {weekday}
                </span>
                <span className="mt-1 text-[13px] leading-tight font-semibold tabular-nums">{day.dayOfMonth}</span>
                <span
                  className={`mt-1 h-1.5 w-1.5 rounded-full ${
                    day.count > 0 ? (selected ? 'bg-card' : 'bg-[var(--ws-blue-dot)]') : 'bg-transparent'
                  }`}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--ws-border)] pt-3 text-xs">
          <span className="tabular-nums text-muted-foreground">
            {t('mt.side.next7Pre')} <strong className="font-semibold text-foreground">{sevenDayTotal}</strong>{' '}
            {t('mt.side.next7Post')}
          </span>
          <button
            type="button"
            onClick={() => onSelectDay(selectedDueOn ? '' : today)}
            className="border-0 bg-transparent p-0 text-xs font-medium text-primary hover:underline"
          >
            {selectedDueOn ? t('mt.side.viewAll') : t('mt.side.viewToday')}
          </button>
        </div>
      </section>

      <section
        aria-label={t('mt.side.favAria')}
        className="rounded-[var(--ws-radius-md)] border border-[var(--ws-border)] bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold text-foreground">{t('mt.side.favTitle')}</h2>
          <Link
            href="/projects"
            data-detail-guarded="true"
            onClick={(event) => onGuardedNavigate(event, '/projects')}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-primary no-underline hover:underline"
          >
            <span>{t('mt.side.allProjects')}</span>
            <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>

        {topProjects.length === 0 ? (
          <div className="mt-3">
            <p className="m-0 text-xs text-muted-foreground">{t('mt.side.noProjects')}</p>
            <Link
              href="/projects"
              data-detail-guarded="true"
              onClick={(event) => onGuardedNavigate(event, '/projects')}
              className="ws-btn mt-3 inline-flex"
            >
              {t('mt.list.toProjects')}
            </Link>
          </div>
        ) : (
          <ul className="mt-3 mb-0 flex list-none flex-col gap-3 p-0">
            {topProjects.map((project) => {
              const colorBg = resolveProjectColorBgClass(project.color);
              const progressPercent =
                project.totalItemCount > 0
                  ? Math.min(100, Math.max(0, Math.round((project.completedItemCount / project.totalItemCount) * 100)))
                  : 0;
              const href = `/projects/${project.id}`;
              return (
                <li key={project.id} className="min-w-0">
                  <Link
                    href={href}
                    data-detail-guarded="true"
                    onClick={(event) => onGuardedNavigate(event, href)}
                    className="group -m-1.5 flex flex-col gap-1.5 rounded-[var(--ws-radius-sm)] p-1.5 text-foreground no-underline transition-colors hover:bg-[var(--ws-surface-subtle)]"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] text-primary-foreground ${colorBg}`}
                        aria-hidden="true"
                      >
                        <FolderKanban size={15} strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-semibold text-foreground group-hover:text-primary">
                            {project.name}
                          </span>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {project.totalItemCount > 0
                              ? `${project.completedItemCount}/${project.totalItemCount}`
                              : t('mt.side.noTasks')}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span className="truncate">
                            {project.code} · {project.activeIterationName ?? t('mt.side.backlogOnly')}
                          </span>
                          {project.totalItemCount > 0 && <span className="shrink-0">{t('mt.side.progress')}</span>}
                        </div>
                      </div>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ws-surface-hover)]"
                      aria-hidden="true"
                    >
                      {project.totalItemCount > 0 && (
                        <div className={`h-full rounded-full ${colorBg}`} style={{ width: `${progressPercent}%` }} />
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}

'use client';

import { Check } from 'lucide-react';
import Link from 'next/link';
import { useMemo, type MouseEvent } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Id } from '@/shared/contracts';
import type { MyTaskItem, MyTasksCategory, MyTasksResult } from '@/server/work-items/my-tasks';
import { dueBucket, type DueBucket } from '@/shared/my-task-dates';
import { allowedStatusOptions } from '@/shared/workflow-helpers';
import type { Status } from '@/shared/work-item-types';
import type { MessageKey } from '@/shared/i18n';
import { statusLabel } from '@/shared/i18n/status';
import { useLocale } from '@/ui/i18n/locale-context';
import { getPriorityLabelsT, getTypeLabelsT } from '@/ui/table/config';
import { BlockedBadge } from '@/ui/workspace/blocked-badge';
import { StatusSelect } from '@/ui/workspace/status-select';
import {
  cancelItemDetailPrefetch,
  prefetchItemDetailNow,
  scheduleItemDetailPrefetch,
} from '@/ui/item-detail/detail-prefetch';

export type MyTasksDisplayOrder = 'agenda' | 'project' | 'dueDate';

const AGENDA_BUCKETS: readonly { key: DueBucket; labelKey: MessageKey; titleClass: string }[] = [
  { key: 'overdue', labelKey: 'mt.bucket.overdue', titleClass: 'text-destructive' },
  { key: 'today', labelKey: 'mt.bucket.today', titleClass: 'text-primary' },
  { key: 'soon', labelKey: 'mt.bucket.soon', titleClass: 'text-foreground' },
  { key: 'later', labelKey: 'mt.bucket.later', titleClass: 'text-foreground' },
  { key: 'none', labelKey: 'mt.bucket.none', titleClass: 'text-muted-foreground' },
];

type Props = {
  result: MyTasksResult;
  order: MyTasksDisplayOrder;
  category: MyTasksCategory;
  today: string;
  dueSoonLimit: string;
  activeItemId: Id | null;
  pendingIds: Record<Id, boolean>;
  hasActiveFilters: boolean;
  onOpenDrawer: (row: MyTaskItem) => void;
  onStatusChange: (row: MyTaskItem, nextStatusId: Id) => void;
  onResetFilters: () => void;
  onGuardedNavigate: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
};

/** Renders the /my-tasks task list in agenda-bucket, project-group, due-date, completed, or empty state. */
export function MyTasksList({
  result,
  order,
  category,
  today,
  dueSoonLimit,
  activeItemId,
  pendingIds,
  hasActiveFilters,
  onOpenDrawer,
  onStatusChange,
  onResetFilters,
  onGuardedNavigate,
}: Props) {
  const { t } = useLocale();
  const projectGroups = useMemo(() => {
    const map = new Map<Id, { projectId: Id; projectCode: string; projectName: string; items: MyTaskItem[] }>();
    for (const item of result.items) {
      let group = map.get(item.projectId);
      if (!group) {
        group = {
          projectId: item.projectId,
          projectCode: item.projectCode,
          projectName: item.projectName,
          items: [],
        };
        map.set(item.projectId, group);
      }
      group.items.push(item);
    }
    return [...map.values()];
  }, [result.items]);

  const agendaGroups = useMemo(() => {
    const grouped: Record<DueBucket, MyTaskItem[]> = {
      overdue: [],
      today: [],
      soon: [],
      later: [],
      none: [],
    };
    for (const item of result.items) {
      grouped[dueBucket(item.dueDate, today)].push(item);
    }
    return AGENDA_BUCKETS.map((bucket) => ({
      ...bucket,
      items: grouped[bucket.key],
    })).filter((bucket) => bucket.items.length > 0);
  }, [result.items, today]);

  const renderRow = (row: MyTaskItem, showProjectBadge: boolean) => {
    const projectStatuses = result.statusesByProject[row.projectId] ?? [];
    const projectWorkflow = result.workflowsByProject[row.projectId];
    const allowed = allowedStatusOptions(projectStatuses, projectWorkflow, row.type, row.statusId);
    const hasCurrent = allowed.some((s) => s.id === row.statusId);
    const currentFromProject = projectStatuses.find((s) => s.id === row.statusId);
    const options: Status[] = hasCurrent
      ? allowed
      : [
          currentFromProject ?? {
            id: row.statusId,
            name: statusLabel(row.statusName, t),
            category: row.statusCategory,
            color: null,
            position: 0,
            isDefault: false,
            enabled: false,
            applicableTypes: [row.type],
          },
          ...allowed,
        ];

    const isOpen = row.statusCategory !== 'completed';
    const completedTargets = isOpen ? allowed.filter((s) => s.category === 'completed') : [];
    const isOverdue = isOpen && Boolean(row.dueDate && row.dueDate < today);
    const isDueSoon = isOpen && !isOverdue && Boolean(row.dueDate && row.dueDate <= dueSoonLimit);
    const dueClass = isOverdue ? 'mt-due mt-due-overdue' : isDueSoon ? 'mt-due mt-due-soon' : 'mt-due';
    const projectHref = `/projects/${row.projectId}`;
    const quickCompleteBtnClass =
      'inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--ws-radius-sm)] border border-[var(--ws-border)] bg-card text-muted-foreground transition-colors hover:border-[var(--ws-emerald-border)] hover:bg-[var(--ws-emerald-bg)] hover:text-[var(--ws-emerald-fg)] disabled:opacity-50';

    return (
      <li
        key={row.id}
        className="mt-row data-[detail-open=true]:bg-accent"
        data-detail-open={activeItemId === row.id ? 'true' : undefined}
      >
        <div className="mt-row-main">
          {showProjectBadge && (
            <Link
              href={projectHref}
              data-detail-guarded="true"
              onClick={(event) => onGuardedNavigate(event, projectHref)}
              className="ws-project-code"
              title={row.projectName}
            >
              {row.projectCode}
            </Link>
          )}
          <span className="mt-row-key">
            {row.projectCode}-{row.number}
          </span>
          <span className="mt-row-type" data-item-type={row.type}>
            {getTypeLabelsT(t)[row.type]}
          </span>
          <button
            type="button"
            className="mt-row-title-btn"
            data-detail-trigger={row.id}
            onMouseEnter={() => scheduleItemDetailPrefetch(row.projectId, row.id)}
            onMouseLeave={() => cancelItemDetailPrefetch(row.projectId, row.id)}
            onPointerDown={() => prefetchItemDetailNow(row.projectId, row.id)}
            onClick={() => onOpenDrawer(row)}
          >
            {row.title}
          </button>
          <BlockedBadge count={row.blockedByCount} compact />
        </div>
        <div className="mt-row-meta">
          <span className="mt-row-scope">
            {row.scope.kind === 'backlog' ? t('mt.backlog') : (row.iterationName ?? t('mt.iteration'))}
          </span>
          <span className="mt-priority" data-priority={row.priority}>
            {getPriorityLabelsT(t)[row.priority]}
          </span>
          {row.dueDate && (
            <span className={dueClass}>
              {isOverdue ? t('mt.list.overdueDate', { date: row.dueDate }) : row.dueDate}
            </span>
          )}
          <StatusSelect
            compact
            statuses={options}
            value={row.statusId}
            ariaLabel={t('mt.list.changeStatus', { ref: `${row.projectCode}-${row.number}` })}
            disabled={Boolean(pendingIds[row.id])}
            className="ml-auto max-w-[10rem]"
            onValueChange={(nextStatusId) => onStatusChange(row, nextStatusId)}
          />
          {completedTargets.length === 1 && (
            <button
              type="button"
              className={quickCompleteBtnClass}
              aria-label={t('mt.list.quickComplete', { ref: `${row.projectCode}-${row.number}` })}
              title={t('mt.list.markAs', { name: statusLabel(completedTargets[0].name, t) })}
              disabled={Boolean(pendingIds[row.id])}
              onClick={() => onStatusChange(row, completedTargets[0].id)}
            >
              <Check size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
          {completedTargets.length >= 2 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                type="button"
                className={quickCompleteBtnClass}
                aria-label={t('mt.list.quickComplete', { ref: `${row.projectCode}-${row.number}` })}
                title={t('mt.list.pickCompleted')}
                disabled={Boolean(pendingIds[row.id])}
              >
                <Check size={14} strokeWidth={2} aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t('mt.list.pickCompleted')}</DropdownMenuLabel>
                  {completedTargets.map((target) => (
                    <DropdownMenuItem key={target.id} onClick={() => onStatusChange(row, target.id)}>
                      {statusLabel(target.name, t)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </li>
    );
  };

  if (result.items.length === 0) {
    return (
      <div className="app-card mt-empty">
        <p className="mt-empty-text">{hasActiveFilters ? t('mt.list.emptyFiltered') : t('mt.list.empty')}</p>
        {hasActiveFilters ? (
          <button type="button" className="ws-btn" onClick={onResetFilters}>
            {t('mt.list.resetFilters')}
          </button>
        ) : (
          <Link
            href="/projects"
            data-detail-guarded="true"
            onClick={(event) => onGuardedNavigate(event, '/projects')}
            className="ws-btn"
          >
            {t('mt.list.toProjects')}
          </Link>
        )}
      </div>
    );
  }

  if (order === 'project') {
    return (
      <div className="mt-groups">
        {projectGroups.map((group) => {
          const groupHref = `/projects/${group.projectId}`;
          return (
            <section key={group.projectId} className="app-card">
              <header className="app-card-header">
                <div className="mt-group-head-left">
                  <span className="ws-project-code">{group.projectCode}</span>
                  <Link
                    href={groupHref}
                    data-detail-guarded="true"
                    onClick={(event) => onGuardedNavigate(event, groupHref)}
                    className="mt-group-project-link"
                  >
                    {group.projectName}
                  </Link>
                </div>
                <span className="app-card-meta">{t('mt.list.count', { count: group.items.length })}</span>
              </header>
              <ul className="mt-list">{group.items.map((row) => renderRow(row, false))}</ul>
            </section>
          );
        })}
      </div>
    );
  }

  if (order === 'dueDate') {
    return (
      <section className="app-card">
        <header className="app-card-header">
          <h2 className="app-card-title">{t('mt.list.sortedByDue')}</h2>
          <span className="app-card-meta">{t('mt.list.count', { count: result.items.length })}</span>
        </header>
        <ul className="mt-list">{result.items.map((row) => renderRow(row, true))}</ul>
      </section>
    );
  }

  if (category === 'completed') {
    return (
      <section className="app-card">
        <header className="app-card-header">
          <h2 className="app-card-title">{t('mt.list.completed')}</h2>
          <span className="app-card-meta">{t('mt.list.count', { count: result.items.length })}</span>
        </header>
        <ul className="mt-list">{result.items.map((row) => renderRow(row, true))}</ul>
      </section>
    );
  }

  return (
    <div className="mt-groups">
      {agendaGroups.map((bucket) => (
        <section key={bucket.key} className="app-card" data-agenda-bucket={bucket.key}>
          <header className="app-card-header">
            <h2 className={`m-0 text-[15px] leading-snug font-semibold ${bucket.titleClass}`}>{t(bucket.labelKey)}</h2>
            <span className="app-card-meta">{t('mt.list.count', { count: bucket.items.length })}</span>
          </header>
          <ul className="mt-list">{bucket.items.map((row) => renderRow(row, true))}</ul>
        </section>
      ))}
    </div>
  );
}

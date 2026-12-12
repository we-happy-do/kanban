'use client';

import Link from 'next/link';
import type { MouseEvent } from 'react';
import type { DrilldownFilter, IterationAnalytics } from '@/server/reporting/analytics';
import { formatDaysValue } from '@/ui/charts/chart-options';

export function isPlainLeftClick(event: MouseEvent): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

type StatsAlertStripProps = {
  alerts: IterationAnalytics['alerts'];
  defaultAlertFilter: DrilldownFilter;
  unestimatedHref: string;
  unscheduledHref: string;
  defaultHref: string;
  archived?: boolean;
  isFilterActive: (filter: DrilldownFilter) => boolean;
  onSelectFilter: (event: MouseEvent<HTMLAnchorElement>, alreadyActive: boolean) => void;
};

export function StatsAlertStrip({
  alerts,
  defaultAlertFilter,
  unestimatedHref,
  unscheduledHref,
  defaultHref,
  archived = false,
  isFilterActive,
  onSelectFilter,
}: StatsAlertStripProps) {
  return (
    <div className="report-alert-strip" role="region" aria-label="数据完整性提醒">
      <div className="report-alert-items">
        <span className="report-alert-prefix">数据提醒：</span>
        {alerts.unestimatedCount > 0 && (
          <Link
            href={unestimatedHref}
            className="report-alert-link"
            onClick={(event) => onSelectFilter(event, isFilterActive('unestimated'))}
          >
            未填预估人天 {alerts.unestimatedCount} 项
          </Link>
        )}
        {alerts.unestimatedCount > 0 && alerts.unscheduledCount > 0 && (
          <span className="report-alert-sep" aria-hidden="true">
            ·
          </span>
        )}
        {alerts.unscheduledCount > 0 && (
          <Link
            href={unscheduledHref}
            className="report-alert-link"
            onClick={(event) => onSelectFilter(event, isFilterActive('unscheduled'))}
          >
            未排日期 {alerts.unscheduledCount} 项
            {alerts.unscheduledDays > 0 ? `（共 ${formatDaysValue(alerts.unscheduledDays)} 人天）` : ''}
          </Link>
        )}
      </div>
      <Link
        href={defaultHref}
        className="report-alert-cta"
        onClick={(event) => onSelectFilter(event, isFilterActive(defaultAlertFilter))}
      >
        {archived ? '查看明细 →' : '点击补填 →'}
      </Link>
    </div>
  );
}

'use client';

import Link from 'next/link';
import type { MouseEvent } from 'react';
import type { DrilldownFilter, IterationAnalytics } from '@/server/reporting/analytics';
import { formatDaysValue } from '@/ui/charts/chart-options';
import { useLocale } from '@/ui/i18n/locale-context';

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
  const { t } = useLocale();
  return (
    <div className="report-alert-strip" role="region" aria-label={t('ins.rep.alert.aria')}>
      <div className="report-alert-items">
        <span className="report-alert-prefix">{t('ins.rep.alert.prefix')}</span>
        {alerts.unestimatedCount > 0 && (
          <Link
            href={unestimatedHref}
            className="report-alert-link"
            onClick={(event) => onSelectFilter(event, isFilterActive('unestimated'))}
          >
            {t('ins.rep.alert.unestimated', { count: alerts.unestimatedCount })}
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
            {t('ins.rep.alert.unscheduled', { count: alerts.unscheduledCount })}
            {alerts.unscheduledDays > 0
              ? t('ins.rep.alert.unscheduledDays', { days: formatDaysValue(alerts.unscheduledDays) })
              : ''}
          </Link>
        )}
      </div>
      <Link
        href={defaultHref}
        className="report-alert-cta"
        onClick={(event) => onSelectFilter(event, isFilterActive(defaultAlertFilter))}
      >
        {archived ? t('ins.rep.alert.ctaView') : t('ins.rep.alert.ctaFill')}
      </Link>
    </div>
  );
}

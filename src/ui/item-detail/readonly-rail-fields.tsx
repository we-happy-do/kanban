'use client';

import type { WorkItem } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { getColumnLabels, getPriorityLabelsT, getTypeLabelsT } from '@/ui/table/config';
import { ExternalSourceField } from './external-source-field';

type Props = {
  inline?: boolean;
  item: WorkItem;
  stageName: string | undefined;
  assigneeLabel: string;
  estimateRolledUp: boolean;
  scopeLabel: string;
  scopeRange: string | undefined;
};

/** Read-only property grid shown for archived work items. */
export function ReadonlyRailFields({
  inline = false,
  item,
  stageName,
  assigneeLabel,
  estimateRolledUp,
  scopeLabel,
  scopeRange,
}: Props) {
  const { t } = useLocale();
  const columns = getColumnLabels(t);
  const unset = t('dtl.cf.unset');
  const rows: ReadonlyArray<readonly [string, string, string?]> = [
    [t('dtl.ed.status'), stageName ?? t('dtl.ed.unknownStatus')],
    [t('dtl.ed.priority'), getPriorityLabelsT(t)[item.priority]],
    [t('dtl.ed.assignee'), assigneeLabel],
    [t('dtl.ed.type'), getTypeLabelsT(t)[item.type]],
    [columns.startDate, item.startDate ?? unset],
    [columns.dueDate, item.dueDate ?? unset],
    [
      t('dtl.ed.estimate') + (estimateRolledUp ? t(inline ? 'dtl.ed.rollupShort' : 'dtl.ed.rolledUpSuffix') : ''),
      item.estimateDays !== null ? t('dtl.hier.days', { days: item.estimateDays }) : unset,
    ],
    [t('dtl.ed.scope'), scopeLabel, scopeRange],
  ];
  return (
    <>
      {rows.map(([label, value, title]) => (
        <div key={label} className="app-field">
          <span className="item-rail-label">{label}</span>
          <div className="item-readonly-value" title={title}>
            {label === t('dtl.ed.scope') ? <span className="truncate">{value}</span> : value}
          </div>
        </div>
      ))}
      <ExternalSourceField externalKey={item.externalKey} externalUrl={item.externalUrl} />
    </>
  );
}

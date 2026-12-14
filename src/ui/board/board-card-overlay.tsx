'use client';

import { GripVertical } from 'lucide-react';
import type { ProjectRef } from '@/server/projects/access';
import { formatDays, type BoardCard, type CardFieldPrefs } from '@/shared/board-model';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { getPriorityLabels, getTypeLabels } from '../table/config';
import { BlockedBadge } from '../workspace/blocked-badge';
import { CustomFieldTag } from '../workspace/custom-field-tag';
import { getCardBadgeInfo } from './board-helpers';
import { CardScheduleBadges } from './card-schedule-badges';

export function BoardCardOverlay({
  item,
  project,
  statusCategory,
  todayIso,
  cardFields,
  customFields,
}: {
  item: BoardCard;
  project: ProjectRef;
  statusCategory: Status['category'];
  todayIso: string;
  cardFields: CardFieldPrefs;
  customFields: CustomFieldDef[];
}) {
  const { t, locale } = useLocale();
  const short = `${project.code}-${item.number}`;
  const { overdue, selectChips, numberChips, showBadges } = getCardBadgeInfo(
    item,
    statusCategory,
    todayIso,
    cardFields,
    customFields,
  );

  return (
    <div className="board-card board-card-overlay" data-testid="board-drag-overlay">
      <div className="board-card-top">
        <span className="board-drag board-drag-overlay-handle" aria-hidden="true">
          <GripVertical size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="board-card-link">
          {cardFields.number && <span className="board-card-number">{short}</span>}
          {item.title}
        </span>
      </div>

      {showBadges && (
        <div className="board-card-badges">
          {cardFields.type && (
            <span className="board-chip board-chip-type" data-item-type={item.type}>
              {getTypeLabels(locale)[item.type]}
            </span>
          )}
          {cardFields.priority && (
            <span className="board-chip board-chip-priority" data-priority={item.priority}>
              {getPriorityLabels(locale)[item.priority]}
            </span>
          )}
          {item.blockedByCount > 0 && <BlockedBadge count={item.blockedByCount} compact />}
          {cardFields.estimateDays && item.estimateDays !== null && (
            <span className="board-chip board-chip-estimate">
              {formatDays(item.estimateDays)}
              {t('shl.bd.daysUnit')}
            </span>
          )}
          <CardScheduleBadges item={item} cardFields={cardFields} overdue={overdue} withTooltip={false} />
          {cardFields.childProgress && item.childProgress && (
            <span className="board-chip board-chip-progress">
              {item.childProgress.completed}/{item.childProgress.total}
            </span>
          )}
          {selectChips.map((chip) => (
            <CustomFieldTag key={`${chip.fieldId}:${chip.optionId}`} label={chip.label} color={chip.color} />
          ))}
          {numberChips.map((chip) => (
            <span key={chip.fieldId} className="board-chip board-chip-custom">
              {chip.fieldName}: {chip.display}
            </span>
          ))}
        </div>
      )}

      {cardFields.assignee && (
        <p className="board-card-assignee">
          {item.assigneeName ?? t('shl.bd.unassigned')}
          {item.assigneeActive === false ? t('shl.bd.inactiveSuffix') : ''}
        </p>
      )}
    </div>
  );
}

'use client';

import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import type { BulkUpdateOperation } from '@/server/work-items/bulk-commands';
import type { ProjectMember } from '@/server/projects/access';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';
import { useLocale } from '@/ui/i18n/locale-context';
import { MemberCombobox } from '@/ui/workspace/member-combobox';
import { PrioritySelect } from '@/ui/workspace/priority-select';
import { StatusSelect } from '@/ui/workspace/status-select';
import { BulkCustomFieldPopover } from './bulk-custom-field-popover';

type Props = {
  slot?: HTMLElement | null;
  pickedCount: number;
  statuses: Status[];
  activeMembers: ProjectMember[];
  includeUnassigned?: boolean;
  customFields?: CustomFieldDef[];
  pending: boolean;
  onQuickUpdate: (operation: BulkUpdateOperation) => void;
  onOpenBulkEdit: () => void;
  onOpenBulkMove: () => void;
  onClearSelection: () => void;
};

export function BulkActionBar({
  slot = null,
  pickedCount,
  statuses,
  activeMembers,
  includeUnassigned = true,
  customFields = [],
  pending,
  onQuickUpdate,
  onOpenBulkEdit,
  onOpenBulkMove,
  onClearSelection,
}: Props) {
  const { t } = useLocale();
  if (pickedCount <= 0) return null;
  // Inline (toolbar) variant matches 36px controls on wide toolbars and stays 32px when wrapped so row height never exceeds the regular toolbar.
  const control = slot
    ? 'h-8 px-2 text-xs @max-[900px]:min-w-0 @max-[900px]:gap-0.5 @max-[900px]:px-1 @min-[1000px]:h-9 @min-[1000px]:px-2.5 @min-[1000px]:text-[13px]'
    : undefined;
  const button = slot
    ? 'ws-btn h-8 px-2 text-xs @max-[900px]:px-1 @min-[1000px]:h-9 @min-[1000px]:px-2.5 @min-[1000px]:text-[13px]'
    : 'ws-btn ws-btn-sm';

  const bar = (
    <div
      role="region"
      aria-label={t('tbl.bulk.region')}
      className={cn(
        'flex min-w-0 max-w-full items-center',
        slot
          ? 'w-full flex-wrap justify-between gap-1.5 @max-[900px]:gap-0.5 @min-[1000px]:flex-nowrap @min-[1000px]:gap-2'
          : 'fixed bottom-5 left-1/2 z-40 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap gap-2 rounded-[var(--ws-radius-md)] border border-[var(--ws-status-started-border)] bg-card px-3 py-2 shadow-md',
      )}
    >
      <div
        className={cn(
          'flex min-w-0 items-center',
          slot ? 'flex-1 flex-wrap gap-1.5 @max-[900px]:gap-0.5 @min-[1000px]:flex-nowrap' : 'flex-wrap gap-2',
        )}
      >
        <span
          className={cn(
            'ws-bulk-count shrink-0',
            slot &&
              'inline-flex h-7 items-center rounded-full bg-[var(--ws-primary)] px-2.5 text-xs font-semibold text-primary-foreground @max-[900px]:px-1.5',
          )}
        >
          {t('tbl.bulk.selected', { n: pickedCount })}
        </span>
        <StatusSelect
          compact
          statuses={statuses.filter((s) => s.enabled)}
          value=""
          ariaLabel={t('tbl.bulk.quickStatus')}
          placeholder={t('tbl.bulk.quickStatus')}
          disabled={pending}
          className={cn('w-auto min-w-[6.25rem]', control)}
          onValueChange={(statusId) => {
            if (!statusId) return;
            onQuickUpdate({ kind: 'status', statusId });
          }}
        />
        <MemberCombobox
          compact
          members={activeMembers}
          value={null}
          ariaLabel={t('tbl.bulk.quickAssignee')}
          placeholder={t('tbl.bulk.quickAssignee')}
          includeUnassigned={includeUnassigned}
          disabled={pending}
          className={cn('w-auto min-w-[6.75rem]', control)}
          onValueChange={(assigneeId) => onQuickUpdate({ kind: 'assignee', assigneeId })}
        />
        <PrioritySelect
          compact
          value=""
          ariaLabel={t('tbl.bulk.quickPriority')}
          placeholder={t('tbl.bulk.quickPriority')}
          disabled={pending}
          className={cn('w-auto min-w-[6.25rem]', control)}
          onValueChange={(priority) => onQuickUpdate({ kind: 'priority', priority })}
        />
        <BulkCustomFieldPopover
          customFields={customFields}
          selectedCount={pickedCount}
          disabled={pending}
          onApply={onQuickUpdate}
          triggerClassName={button}
        />
        <button type="button" className={button} disabled={pending} onClick={onOpenBulkEdit}>
          {t('tbl.bulk.edit')}
        </button>
        <button type="button" className={button} disabled={pending} onClick={onOpenBulkMove}>
          {t('tbl.bulk.move')}
        </button>
        <button
          type="button"
          className={cn(button, 'ws-bulk-archive')}
          disabled={pending}
          onClick={() => onQuickUpdate({ kind: 'archive' })}
        >
          {t('tbl.bulk.archive')}
        </button>
      </div>
      <button
        type="button"
        className={cn(button, 'ws-bulk-clear shrink-0')}
        disabled={pending}
        onClick={onClearSelection}
      >
        {t('tbl.bulk.clearSelection')}
      </button>
    </div>
  );

  return slot ? createPortal(bar, slot) : bar;
}

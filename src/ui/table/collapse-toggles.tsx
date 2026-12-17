'use client';

import { FoldVertical, ListCollapse, ListTree, UnfoldVertical } from 'lucide-react';
import { useLocale } from '@/ui/i18n/locale-context';

export type GroupCollapseToggleProps = {
  anyExpanded: boolean;
  onToggle: (expand: boolean) => void;
};

export function GroupCollapseToggle({ anyExpanded, onToggle }: GroupCollapseToggleProps) {
  const { t } = useLocale();
  const label = anyExpanded ? t('tbl.row.collapseAllGroups') : t('tbl.row.expandAllGroups');

  return (
    <button
      type="button"
      className="ws-btn h-9 w-9 shrink-0 justify-center px-0 @max-[1260px]:w-8 @max-[900px]:h-8 @max-[900px]:w-7"
      aria-label={label}
      title={label}
      data-state={anyExpanded ? 'expanded' : 'collapsed'}
      onClick={() => onToggle(!anyExpanded)}
    >
      {anyExpanded ? (
        <FoldVertical size={15} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <UnfoldVertical size={15} strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
  );
}

export type ParentCollapseToggleProps = {
  anyExpanded: boolean;
  disabled?: boolean;
  onToggle: (expand: boolean) => void;
};

export function ParentCollapseToggle({ anyExpanded, disabled = false, onToggle }: ParentCollapseToggleProps) {
  const { t } = useLocale();
  const label = anyExpanded ? t('tbl.row.collapseAll') : t('tbl.row.expandAll');

  return (
    <button
      type="button"
      className="ws-btn h-9 w-9 shrink-0 justify-center px-0 @max-[1260px]:w-8 @max-[900px]:h-8 @max-[900px]:w-7"
      aria-label={label}
      title={label}
      data-state={anyExpanded ? 'expanded' : 'collapsed'}
      disabled={anyExpanded && disabled}
      onClick={() => onToggle(!anyExpanded)}
    >
      {anyExpanded ? (
        <ListCollapse size={15} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <ListTree size={15} strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
  );
}

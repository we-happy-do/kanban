import type { Id, StatusColor } from '@/shared/contracts';
import type { ViewConfig } from '@/server/views/queries';
import { isCardOverdue, type BoardCard, type CardFieldPrefs } from '@/shared/board-model';
import type { QuickFilterKey } from '@/shared/quick-filters';
import { formatCustomFieldDisplay } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';

export type BoardSelectChip = {
  fieldId: Id;
  fieldName: string;
  optionId: Id;
  label: string;
  color: StatusColor | null;
};

export type BoardNumberChip = {
  fieldId: Id;
  fieldName: string;
  display: string;
};

export const emptyConfig: ViewConfig = {
  columns: [],
  filters: {},
  groupBy: [],
  sort: [],
  titlePinned: true,
};

export const boardFieldsChangeEvent = 'kanban-board-fields';

export function subscribeBoardFields(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  window.addEventListener(boardFieldsChangeEvent, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStoreChange);
    window.removeEventListener(boardFieldsChangeEvent, onStoreChange);
  };
}

export const getServerBoardFields = () => null;

export function detailHref(baseHref: string | undefined, projectId: Id, itemId: Id): string {
  if (!baseHref) return `/projects/${projectId}/items/${itemId}`;
  const [path, query] = baseHref.split('?');
  const next = new URLSearchParams(query);
  next.set('item', itemId);
  return `${path}?${next}`;
}

export function getCardBadgeInfo(
  item: BoardCard,
  statusCategory: Status['category'],
  todayIso: string,
  cardFields: CardFieldPrefs,
  customFields: CustomFieldDef[],
) {
  const overdue = isCardOverdue(item.dueDate, statusCategory, todayIso);
  const selectChips: BoardSelectChip[] = [];
  const numberChips: BoardNumberChip[] = [];

  for (const def of customFields) {
    if (!def.enabled || !def.showInBoard || !(cardFields.customFields[def.id] ?? true)) continue;
    const rawValue = item.customFields?.[def.id];
    if (def.fieldType === 'number') {
      const display = formatCustomFieldDisplay(def, rawValue);
      if (display.length > 0) {
        numberChips.push({ fieldId: def.id, fieldName: def.name, display });
      }
      continue;
    }
    const optionIds =
      def.fieldType === 'single_select'
        ? typeof rawValue === 'string' && rawValue.length > 0
          ? [rawValue]
          : []
        : Array.isArray(rawValue)
          ? rawValue
          : [];
    for (const optionId of optionIds) {
      const opt = def.options.find((itemOpt) => itemOpt.id === optionId);
      if (!opt) continue;
      selectChips.push({
        fieldId: def.id,
        fieldName: def.name,
        optionId: opt.id,
        label: opt.label,
        color: opt.color ?? null,
      });
    }
  }

  const showBadges =
    cardFields.type ||
    cardFields.priority ||
    (cardFields.estimateDays && item.estimateDays !== null) ||
    (cardFields.startDate && Boolean(item.startDate)) ||
    (cardFields.dueDate && Boolean(item.dueDate)) ||
    (cardFields.childProgress && Boolean(item.childProgress)) ||
    item.blockedByCount > 0 ||
    selectChips.length > 0 ||
    numberChips.length > 0;
  return { overdue, selectChips, numberChips, showBadges };
}

export function hasActiveBoardFilters(
  filters: ViewConfig['filters'],
  search: string,
  quickFilters: readonly QuickFilterKey[],
): boolean {
  if (search.trim().length > 0 || quickFilters.length > 0) return true;
  if (filters.assignees?.length || filters.types?.length || filters.priorities?.length) return true;
  return Object.values(filters.customFields ?? {}).some((values) => values.length > 0);
}

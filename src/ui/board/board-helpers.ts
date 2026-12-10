import type { Id } from '@/shared/contracts';
import type { ViewConfig } from '@/server/views/queries';
import { isCardOverdue, type BoardCard, type CardFieldPrefs } from '@/shared/board-model';
import { formatCustomFieldDisplay } from '@/shared/view-config';
import type { CustomFieldDef, Status } from '@/shared/work-item-types';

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
  const customChips = customFields
    .filter((def) => def.enabled && def.showInBoard && (cardFields.customFields[def.id] ?? true))
    .map((def) => ({ def, display: formatCustomFieldDisplay(def, item.customFields?.[def.id]) }))
    .filter((entry) => entry.display.length > 0);
  const showBadges =
    cardFields.type ||
    cardFields.priority ||
    (cardFields.estimateDays && item.estimateDays !== null) ||
    (cardFields.startDate && Boolean(item.startDate)) ||
    (cardFields.dueDate && Boolean(item.dueDate)) ||
    (cardFields.childProgress && Boolean(item.childProgress)) ||
    item.blockedByCount > 0 ||
    customChips.length > 0;
  return { overdue, customChips, showBadges };
}

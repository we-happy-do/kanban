import type { Id } from '@/shared/contracts';
import type { ViewConfig } from '@/server/views/queries';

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

import type { Id, ItemType } from './contracts';
import type { Filters, TableRow } from './view-config';
import type { Status } from './work-item-types';

export type Cell = { statusId: Id; laneId: string };
export const canDrop = (source: Cell, target: Cell) =>
  source.laneId === target.laneId && source.statusId !== target.statusId;
export function boardFilters(filters: Filters): Filters {
  return {
    assignees: filters.assignees,
    types: filters.types,
    priorities: filters.priorities,
    ...(filters.customFields ? { customFields: filters.customFields } : {}),
  };
}
export type BoardCard = Pick<
  TableRow,
  | 'id'
  | 'number'
  | 'title'
  | 'type'
  | 'statusId'
  | 'assigneeId'
  | 'assigneeName'
  | 'assigneeActive'
  | 'priority'
  | 'startDate'
  | 'dueDate'
  | 'estimateDays'
  | 'estimateRolledUp'
  | 'createdAt'
  | 'version'
  | 'childProgress'
  | 'blockedByCount'
  | 'customFields'
>;

export type CardFieldPrefs = {
  number: boolean;
  type: boolean;
  priority: boolean;
  assignee: boolean;
  startDate: boolean;
  dueDate: boolean;
  estimateDays: boolean;
  childProgress: boolean;
  customFields: Record<Id, boolean>;
};

export const defaultCardFields: CardFieldPrefs = {
  number: true,
  type: true,
  priority: true,
  assignee: true,
  startDate: false,
  dueDate: true,
  estimateDays: true,
  childProgress: true,
  customFields: {},
};

export function formatDays(days: number): string {
  return Number(days.toFixed(1)).toString();
}

export const boardFieldsStorageKey = (projectId: Id) => `kanban:board-fields:${projectId}`;

export function parseCardFieldPrefs(raw: string | null): CardFieldPrefs {
  if (!raw) return { ...defaultCardFields, customFields: {} };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof CardFieldPrefs, unknown>> | null;
    if (!parsed || typeof parsed !== 'object') return { ...defaultCardFields, customFields: {} };
    const customFields: Record<Id, boolean> = {};
    if (parsed.customFields && typeof parsed.customFields === 'object' && !Array.isArray(parsed.customFields)) {
      for (const [key, val] of Object.entries(parsed.customFields as Record<string, unknown>)) {
        if (typeof val === 'boolean') customFields[key] = val;
      }
    }
    return {
      number: typeof parsed.number === 'boolean' ? parsed.number : defaultCardFields.number,
      type: typeof parsed.type === 'boolean' ? parsed.type : defaultCardFields.type,
      priority: typeof parsed.priority === 'boolean' ? parsed.priority : defaultCardFields.priority,
      assignee: typeof parsed.assignee === 'boolean' ? parsed.assignee : defaultCardFields.assignee,
      startDate: typeof parsed.startDate === 'boolean' ? parsed.startDate : defaultCardFields.startDate,
      dueDate: typeof parsed.dueDate === 'boolean' ? parsed.dueDate : defaultCardFields.dueDate,
      estimateDays: typeof parsed.estimateDays === 'boolean' ? parsed.estimateDays : defaultCardFields.estimateDays,
      childProgress: typeof parsed.childProgress === 'boolean' ? parsed.childProgress : defaultCardFields.childProgress,
      customFields,
    };
  } catch {
    return { ...defaultCardFields, customFields: {} };
  }
}

export function isCardOverdue(dueDate: string | null, category: Status['category'], todayIso: string): boolean {
  return Boolean(dueDate && category !== 'completed' && dueDate < todayIso);
}
export type BoardColumn = { status: Status; items: BoardCard[] };
export type BoardLane = { id: string; label: string; columns: BoardColumn[] };
export type BoardResult = { lanes: BoardLane[] };
const ranking = { low: 1, normal: 2, high: 3, urgent: 4 };
const dateOrder = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b);
export function sortCards(rows: BoardCard[]) {
  return [...rows].sort(
    (a, b) =>
      ranking[b.priority] - ranking[a.priority] ||
      dateOrder(a.dueDate, b.dueDate) ||
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
export function buildBoard(
  statuses: Status[],
  items: BoardCard[],
  swimlanes: boolean,
  filteredTypes?: readonly ItemType[],
): BoardResult {
  const onlyType = filteredTypes?.length === 1 ? filteredTypes[0] : undefined;
  const order = statuses
    .filter((s) => s.enabled && (!onlyType || s.applicableTypes.includes(onlyType)))
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const laneMap = new Map<string, BoardLane>();
  const lane = (id: string, label: string) => {
    let current = laneMap.get(id);
    if (!current) {
      current = { id, label, columns: order.map((status) => ({ status, items: [] })) };
      laneMap.set(id, current);
    }
    return current;
  };
  if (!swimlanes || !items.length) lane('all', '工作项');
  for (const item of sortCards(items)) {
    const key = swimlanes ? (item.assigneeId ?? 'unassigned') : 'all';
    const label = !swimlanes
      ? '工作项'
      : (item.assigneeName ?? '未分配') + (item.assigneeActive === false ? '（已退出）' : '');
    lane(key, label)
      .columns.find((c) => c.status.id === item.statusId)
      ?.items.push(item);
  }
  return {
    lanes: [...laneMap.values()].sort(
      (a, b) =>
        Number(a.id === 'unassigned') - Number(b.id === 'unassigned') ||
        a.label.localeCompare(b.label, 'zh-CN') ||
        a.id.localeCompare(b.id),
    ),
  };
}

export function optimisticMove(board: BoardResult, item: BoardCard, target: Cell): BoardResult {
  return {
    lanes: board.lanes.map((lane) =>
      lane.id !== target.laneId
        ? lane
        : {
            ...lane,
            columns: lane.columns.map((c) => {
              if (c.status.id === item.statusId) return { ...c, items: c.items.filter((i) => i.id !== item.id) };
              if (c.status.id !== target.statusId) return c;
              return { ...c, items: sortCards([...c.items, { ...item, statusId: c.status.id }]) };
            }),
          },
    ),
  };
}

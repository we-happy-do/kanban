import type { Id, TypeFilter } from '@/shared/contracts';
import type { EventKind, ItemSnapshot } from '../work-items/events';
import { computeSuppressedParentIds, isWeekday, round2 } from './interpolation';
import { enumerateDates, timestampToLocalDate } from './timezone';

export type ReplayEvent = {
  id: Id;
  itemId: Id;
  kind: EventKind;
  occurredAt: string | Date;
  before: ItemSnapshot | null;
  after: ItemSnapshot;
};

export type BurndownItemMeta = {
  parentId: Id | null;
  estimateDays: number | null;
};

export type BurndownPoint = {
  date: string;
  idealDays: number;
  idealCount: number;
  remainingDays: number | null;
  totalDays: number | null;
  completedDays: number | null;
  remainingCount: number | null;
  totalCount: number | null;
  completedCount: number | null;
};

export type DailyTrendPoint = {
  date: string;
  completedDays: number;
  completedCount: number;
  createdDays: number;
  createdCount: number;
};

type IndexedEvent = {
  event: ReplayEvent;
  occurredMs: number;
  localDate: string;
};

function effectiveEstimate(estimateDays: number | null | undefined): number {
  if (estimateDays === null || estimateDays === undefined) return 0;
  return Number.isFinite(estimateDays) && estimateDays > 0 ? estimateDays : 0;
}

function indexAndSortEvents(events: readonly ReplayEvent[], tz: string): IndexedEvent[] {
  const indexed: IndexedEvent[] = events.map((event) => {
    const occurredMs = typeof event.occurredAt === 'string' ? Date.parse(event.occurredAt) : event.occurredAt.getTime();
    return {
      event,
      occurredMs,
      localDate: timestampToLocalDate(event.occurredAt, tz),
    };
  });
  indexed.sort((a, b) => {
    if (a.occurredMs !== b.occurredMs) return a.occurredMs - b.occurredMs;
    return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0;
  });
  return indexed;
}

function matchesType(snap: ItemSnapshot, type: TypeFilter): boolean {
  return type === 'all' || snap.type === type;
}

export function computeIterationBurndown(params: {
  startsOn: string;
  endsOn: string;
  today: string;
  tz: string;
  iterationId: Id;
  type: TypeFilter;
  events: readonly ReplayEvent[];
  itemMeta: ReadonlyMap<Id, BurndownItemMeta>;
}): BurndownPoint[] {
  const { startsOn, endsOn, today, tz, iterationId, type, events, itemMeta } = params;
  const dates = enumerateDates(startsOn, endsOn);
  if (dates.length === 0) return [];

  const sorted = indexAndSortEvents(events, tz);
  const eventsByDate = new Map<string, ReplayEvent[]>();
  const preStartEvents: ReplayEvent[] = [];

  for (const item of sorted) {
    if (item.localDate < startsOn) {
      preStartEvents.push(item.event);
    } else if (item.localDate <= endsOn) {
      const bucket = eventsByDate.get(item.localDate);
      if (bucket) {
        bucket.push(item.event);
      } else {
        eventsByDate.set(item.localDate, [item.event]);
      }
    }
  }

  const state = new Map<Id, ItemSnapshot>();
  for (const e of preStartEvents) {
    state.set(e.itemId, e.after);
  }

  type ObservedPoint = {
    date: string;
    remainingDays: number | null;
    totalDays: number | null;
    completedDays: number | null;
    remainingCount: number | null;
    totalCount: number | null;
    completedCount: number | null;
  };

  const observed: ObservedPoint[] = [];

  for (const d of dates) {
    if (d > today) {
      observed.push({
        date: d,
        remainingDays: null,
        totalDays: null,
        completedDays: null,
        remainingCount: null,
        totalCount: null,
        completedCount: null,
      });
      continue;
    }

    const dayEvents = eventsByDate.get(d);
    if (dayEvents) {
      for (const e of dayEvents) {
        state.set(e.itemId, e.after);
      }
    }

    const activeMatching: { id: Id; parentId: Id | null; snap: ItemSnapshot }[] = [];
    for (const [itemId, snap] of state) {
      if (
        snap.scope.kind === 'iteration' &&
        snap.scope.iterationId === iterationId &&
        snap.archivedAt === null &&
        matchesType(snap, type)
      ) {
        activeMatching.push({
          id: itemId,
          parentId: itemMeta.get(itemId)?.parentId ?? null,
          snap,
        });
      }
    }

    const suppressed = computeSuppressedParentIds(activeMatching);
    let totalDaysRaw = 0;
    let completedDaysRaw = 0;
    let completedCount = 0;

    for (const entry of activeMatching) {
      const isDone = entry.snap.statusCategory === 'completed';
      if (isDone) completedCount += 1;

      if (!suppressed.has(entry.id)) {
        const est = effectiveEstimate(itemMeta.get(entry.id)?.estimateDays);
        totalDaysRaw += est;
        if (isDone) completedDaysRaw += est;
      }
    }

    const totalCount = activeMatching.length;
    const remainingCount = totalCount - completedCount;
    const totalDays = round2(totalDaysRaw);
    const completedDays = round2(completedDaysRaw);
    const remainingDays = round2(totalDays - completedDays);

    observed.push({
      date: d,
      remainingDays,
      totalDays,
      completedDays,
      remainingCount,
      totalCount,
      completedCount,
    });
  }

  let initialDays = 0;
  let initialCount = 0;
  let lastObservedDays = 0;
  let lastObservedCount = 0;
  let foundNonZeroDays = false;
  let foundNonZeroCount = false;

  for (const pt of observed) {
    if (pt.totalDays !== null) {
      lastObservedDays = pt.totalDays;
      if (!foundNonZeroDays && pt.totalDays > 0) {
        initialDays = pt.totalDays;
        foundNonZeroDays = true;
      }
    }
    if (pt.totalCount !== null) {
      lastObservedCount = pt.totalCount;
      if (!foundNonZeroCount && pt.totalCount > 0) {
        initialCount = pt.totalCount;
        foundNonZeroCount = true;
      }
    }
  }

  if (!foundNonZeroDays) initialDays = lastObservedDays;
  if (!foundNonZeroCount) initialCount = lastObservedCount;

  const totalWeekdays = dates.filter(isWeekday).length;
  const weekdayStepsAfterStart = dates.slice(1).filter(isWeekday).length;
  const calendarSteps = dates.length - 1;

  let completedWeekdaySteps = 0;

  return observed.map((pt, index) => {
    let ratio: number;
    if (dates.length === 1) {
      ratio = 0;
    } else if (totalWeekdays === 0) {
      ratio = Math.max(0, 1 - index / calendarSteps);
    } else if (weekdayStepsAfterStart === 0) {
      ratio = index === 0 ? 1 : 0;
    } else {
      if (index > 0 && isWeekday(pt.date)) {
        completedWeekdaySteps += 1;
      }
      ratio = Math.max(0, 1 - completedWeekdaySteps / weekdayStepsAfterStart);
    }

    return {
      ...pt,
      idealDays: round2(initialDays * ratio),
      idealCount: round2(initialCount * ratio),
    };
  });
}

export function computePeriodDelivered(params: {
  startDate: string;
  endDate: string;
  today: string;
  tz: string;
  scopeMatcher: (snap: ItemSnapshot) => boolean;
  type: TypeFilter;
  events: readonly ReplayEvent[];
  itemMeta: ReadonlyMap<Id, BurndownItemMeta>;
  suppressedParentIds: ReadonlySet<Id>;
}): { deliveredDays: number; deliveredCount: number; daily: DailyTrendPoint[] } {
  const { startDate, endDate, today, tz, scopeMatcher, type, events, itemMeta, suppressedParentIds } = params;
  const dates = enumerateDates(startDate, endDate);
  const dailyMap = new Map<
    string,
    { completedDaysRaw: number; completedCount: number; createdDaysRaw: number; createdCount: number }
  >();
  for (const d of dates) {
    dailyMap.set(d, { completedDaysRaw: 0, completedCount: 0, createdDaysRaw: 0, createdCount: 0 });
  }

  const reconcileDate = today < endDate ? today : endDate;
  if (reconcileDate < startDate) {
    return {
      deliveredDays: 0,
      deliveredCount: 0,
      daily: dates.map((date) => ({
        date,
        completedDays: 0,
        completedCount: 0,
        createdDays: 0,
        createdCount: 0,
      })),
    };
  }

  const sorted = indexAndSortEvents(events, tz);
  const endState = new Map<Id, ItemSnapshot>();
  const latestCompletionDate = new Map<Id, string>();
  const createdItemsByDate = new Map<Id, string>();

  for (const { event, localDate } of sorted) {
    if (localDate > reconcileDate) continue;
    endState.set(event.itemId, event.after);

    if (localDate >= startDate) {
      const isCompletion =
        (event.kind === 'status' &&
          event.before?.statusCategory !== 'completed' &&
          event.after.statusCategory === 'completed') ||
        (event.kind === 'created' && event.after.statusCategory === 'completed');

      if (isCompletion && scopeMatcher(event.after)) {
        latestCompletionDate.set(event.itemId, localDate);
      }

      if (event.kind === 'created' && scopeMatcher(event.after) && matchesType(event.after, type)) {
        createdItemsByDate.set(event.itemId, localDate);
      }
    }
  }

  let deliveredDaysRaw = 0;
  let deliveredCount = 0;

  for (const [itemId, completionDate] of latestCompletionDate) {
    const endSnap = endState.get(itemId);
    if (!endSnap) continue;
    if (endSnap.statusCategory !== 'completed') continue;
    if (endSnap.archivedAt !== null) continue;
    if (!scopeMatcher(endSnap)) continue;
    if (!matchesType(endSnap, type)) continue;

    deliveredCount += 1;
    const est = suppressedParentIds.has(itemId) ? 0 : effectiveEstimate(itemMeta.get(itemId)?.estimateDays);
    deliveredDaysRaw += est;

    const bucket = dailyMap.get(completionDate);
    if (bucket) {
      bucket.completedCount += 1;
      bucket.completedDaysRaw += est;
    }
  }

  for (const [itemId, createdDate] of createdItemsByDate) {
    const bucket = dailyMap.get(createdDate);
    if (!bucket) continue;
    bucket.createdCount += 1;
    if (!suppressedParentIds.has(itemId)) {
      bucket.createdDaysRaw += effectiveEstimate(itemMeta.get(itemId)?.estimateDays);
    }
  }

  const daily: DailyTrendPoint[] = dates.map((date) => {
    const bucket = dailyMap.get(date)!;
    return {
      date,
      completedDays: round2(bucket.completedDaysRaw),
      completedCount: bucket.completedCount,
      createdDays: round2(bucket.createdDaysRaw),
      createdCount: bucket.createdCount,
    };
  });

  return {
    deliveredDays: round2(deliveredDaysRaw),
    deliveredCount,
    daily,
  };
}

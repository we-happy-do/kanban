export type DueBucket = 'overdue' | 'today' | 'soon' | 'later' | 'none';

export type AgendaDay = {
  date: string;
  dayOfMonth: number;
  month: number;
  weekdayLabel: string;
  isToday: boolean;
  count: number;
};

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

function parseUtcDayMs(isoDate: string): number | null {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const parsed = new Date(ms);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }
  return ms;
}

/** Returns true when `value` is a valid Gregorian `YYYY-MM-DD` date string. */
export function isIsoDate(value: string): boolean {
  return parseUtcDayMs(value) !== null;
}

/** Shifts a `YYYY-MM-DD` calendar date by `deltaDays` UTC calendar days. */
export function addIsoDays(isoDate: string, deltaDays: number): string {
  const ms = parseUtcDayMs(isoDate);
  if (ms === null) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }
  const shifted = new Date(ms + deltaDays * MS_PER_DAY);
  const year = String(shifted.getUTCFullYear()).padStart(4, '0');
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Classifies an ISO due date relative to the business `today` into five agenda buckets. */
export function dueBucket(due: string | null, today: string): DueBucket {
  if (due === null) return 'none';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  const soonEnd = addIsoDays(today, 6);
  return due <= soonEnd ? 'soon' : 'later';
}

/** Builds the 7-day agenda metadata strip starting from `today`. */
export function buildAgendaDays(today: string, dueByDay: readonly number[]): AgendaDay[] {
  const days: AgendaDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const date = addIsoDays(today, offset);
    const ms = parseUtcDayMs(date)!;
    const utcDate = new Date(ms);
    days.push({
      date,
      dayOfMonth: utcDate.getUTCDate(),
      month: utcDate.getUTCMonth() + 1,
      weekdayLabel: offset === 0 ? '今天' : WEEKDAY_ZH[utcDate.getUTCDay()]!,
      isToday: offset === 0,
      count: dueByDay[offset] ?? 0,
    });
  }
  return days;
}

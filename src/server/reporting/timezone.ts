import { DomainError } from '@/shared/contracts';

export const DEFAULT_APP_TIMEZONE = 'Asia/Shanghai';

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(requested?: string): string {
  if (requested !== undefined) {
    const trimmed = requested.trim();
    if (!isValidTimeZone(trimmed)) {
      throw new DomainError('invalid', '无效的时区参数');
    }
    return trimmed;
  }

  const envTz = process.env.APP_TIMEZONE?.trim();
  if (envTz && isValidTimeZone(envTz)) {
    return envTz;
  }
  return DEFAULT_APP_TIMEZONE;
}

export function parseIsoDateParts(dateStr: string): { year: number; month: number; day: number } {
  const match = ISO_DATE_RE.exec(dateStr);
  if (!match) {
    throw new DomainError('invalid', '无效的日期格式，应为 YYYY-MM-DD');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new DomainError('invalid', '无效的日历日期');
  }
  return { year, month, day };
}

export function parseIsoDateToUtcMs(dateStr: string): number {
  const { year, month, day } = parseIsoDateParts(dateStr);
  return Date.UTC(year, month - 1, day);
}

export function formatUtcMsAsIsoDate(utcMs: number): string {
  const date = new Date(utcMs);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addUtcDays(dateStr: string, deltaDays: number): string {
  return formatUtcMsAsIsoDate(parseIsoDateToUtcMs(dateStr) + deltaDays * MS_PER_DAY);
}

function formatDateInTimezone(date: Date, tz: string): string {
  const validTz = resolveTimezone(tz);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: validTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new DomainError('invalid', '无法解析时区日期');
  }
  return `${year.padStart(4, '0')}-${month}-${day}`;
}

export function todayInTimezone(tz: string, now: Date = new Date()): string {
  if (Number.isNaN(now.getTime())) {
    throw new DomainError('invalid', '无效的时间对象');
  }
  return formatDateInTimezone(now, tz);
}

export function timestampToLocalDate(isoOrDate: string | Date, tz: string): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) {
    throw new DomainError('invalid', '无效的时间戳');
  }
  return formatDateInTimezone(date, tz);
}

function getTimeZoneOffsetMs(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));

  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value);
  const second = Number(parts.find((p) => p.type === 'second')?.value);

  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - utcMs;
}

function localMidnightToUtc(dateStr: string, tz: string): Date {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const offset1 = getTimeZoneOffsetMs(utcGuess, tz);
  const candidate1 = utcGuess - offset1;
  const offset2 = getTimeZoneOffsetMs(candidate1, tz);
  const candidate2 = utcGuess - offset2;

  if (formatDateInTimezone(new Date(candidate2), tz) >= dateStr) {
    return new Date(candidate2);
  }
  if (formatDateInTimezone(new Date(candidate1), tz) >= dateStr) {
    return new Date(candidate1);
  }

  // Fallback for unusual multi-hour midnight spring-forward gaps.
  let adjusted = candidate2;
  for (let step = 0; step < 6; step += 1) {
    adjusted += 30 * 60 * 1000;
    if (formatDateInTimezone(new Date(adjusted), tz) >= dateStr) {
      return new Date(adjusted);
    }
  }
  return new Date(candidate1);
}

export function dateRangeToUtcBounds(startDate: string, endDate: string, tz: string): { fromUtc: Date; toUtc: Date } {
  const validTz = resolveTimezone(tz);
  const startMs = parseIsoDateToUtcMs(startDate);
  const endMs = parseIsoDateToUtcMs(endDate);
  if (startMs > endMs) {
    throw new DomainError('invalid', '开始日期不能晚于结束日期');
  }
  const nextDay = formatUtcMsAsIsoDate(endMs + MS_PER_DAY);
  return {
    fromUtc: localMidnightToUtc(startDate, validTz),
    toUtc: localMidnightToUtc(nextDay, validTz),
  };
}

export function isoWeekBounds(dateStr: string): { weekStart: string; weekEnd: string } {
  const ms = parseIsoDateToUtcMs(dateStr);
  const dayOfWeek = new Date(ms).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const mondayMs = ms - daysSinceMonday * MS_PER_DAY;
  return {
    weekStart: formatUtcMsAsIsoDate(mondayMs),
    weekEnd: formatUtcMsAsIsoDate(mondayMs + 6 * MS_PER_DAY),
  };
}

export function monthBounds(month: string): { monthStart: string; monthEnd: string } {
  const match = ISO_MONTH_RE.exec(month);
  if (!match) {
    throw new DomainError('invalid', '无效的月份格式，应为 YYYY-MM');
  }
  const year = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) {
    throw new DomainError('invalid', '无效的月份数值');
  }
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  const yyyy = String(year).padStart(4, '0');
  return {
    monthStart: `${yyyy}-${mm}-01`,
    monthEnd: `${yyyy}-${mm}-${dd}`,
  };
}

export function previousWeek(weekStart: string): { weekStart: string; weekEnd: string } {
  const { weekStart: normalized } = isoWeekBounds(weekStart);
  const prevStart = addUtcDays(normalized, -7);
  return {
    weekStart: prevStart,
    weekEnd: addUtcDays(prevStart, 6),
  };
}

export function previousMonth(month: string): { month: string; monthStart: string; monthEnd: string } {
  monthBounds(month);
  const [yearStr, monthStr] = month.split('-');
  const year = Number(yearStr);
  const m = Number(monthStr);
  const prevYear = m === 1 ? year - 1 : year;
  const prevM = m === 1 ? 12 : m - 1;
  const prevMonthStr = `${String(prevYear).padStart(4, '0')}-${String(prevM).padStart(2, '0')}`;
  return {
    month: prevMonthStr,
    ...monthBounds(prevMonthStr),
  };
}

export function enumerateDates(startDate: string, endDate: string): string[] {
  const startMs = parseIsoDateToUtcMs(startDate);
  const endMs = parseIsoDateToUtcMs(endDate);
  if (startMs > endMs) return [];

  const dates: string[] = [];
  for (let ms = startMs; ms <= endMs; ms += MS_PER_DAY) {
    dates.push(formatUtcMsAsIsoDate(ms));
  }
  return dates;
}

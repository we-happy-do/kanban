import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  isSameYear,
  isValid,
  parse,
  startOfWeek,
} from 'date-fns';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH_RE = /^\d{4}-\d{2}$/;
const DATETIME_DRAFT_RE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/i;

export function parseIsoDateStrict(raw: string): Date | null {
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const parsed = parse(trimmed, 'yyyy-MM-dd', new Date(2000, 0, 1));
  if (!isValid(parsed) || format(parsed, 'yyyy-MM-dd') !== trimmed) {
    return null;
  }
  return parsed;
}

export function formatTimezoneOffset(offsetMinutes: number): string {
  const totalMinutes = -offsetMinutes;
  const sign = totalMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(totalMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

export function formatLocalIsoDateTime(
  date: Date,
  hour: number,
  minute: number,
  offsetOrMinutes?: number | string,
): string {
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const offset =
    typeof offsetOrMinutes === 'string'
      ? offsetOrMinutes
      : formatTimezoneOffset(
          offsetOrMinutes ??
            new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute).getTimezoneOffset(),
        );
  return `${formatIsoDate(date)}T${hh}:${mm}:00${offset}`;
}

export function parseDateTimeDraft(raw: string): {
  date: Date | null;
  hour: string;
  minute: string;
  offset: string | null;
} {
  const match = DATETIME_DRAFT_RE.exec(raw.trim());
  if (!match) return { date: null, hour: '23', minute: '59', offset: null };
  const date = parseIsoDateStrict(match[1] ?? '');
  if (!date) return { date: null, hour: '23', minute: '59', offset: null };
  const hourNum = Number(match[2]);
  const minNum = Number(match[3]);
  const validTime =
    match[2] !== undefined &&
    match[3] !== undefined &&
    Number.isInteger(hourNum) &&
    hourNum >= 0 &&
    hourNum <= 23 &&
    Number.isInteger(minNum) &&
    minNum >= 0 &&
    minNum <= 59;
  let offset: string | null = null;
  if (validTime && match[4]) {
    const rawOffset = match[4].toUpperCase();
    if (rawOffset === 'Z') {
      offset = 'Z';
    } else {
      const [oh, om] = rawOffset.slice(1).split(':').map(Number);
      if (Number.isInteger(oh) && oh >= 0 && oh <= 23 && Number.isInteger(om) && om >= 0 && om <= 59) {
        offset = rawOffset;
      }
    }
  }
  return {
    date,
    hour: validTime ? String(hourNum).padStart(2, '0') : '23',
    minute: validTime ? String(minNum).padStart(2, '0') : '59',
    offset,
  };
}

export function formatIsoDate(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

export function stepIsoMonth(month: string, delta: -1 | 1): string {
  const trimmed = month.trim();
  if (!ISO_MONTH_RE.test(trimmed)) return month;
  const parsed = parseIsoDateStrict(`${trimmed}-01`);
  if (!parsed) return month;
  return format(addMonths(parsed, delta), 'yyyy-MM');
}

export function stepIsoDate(iso: string, deltaDays: number): string {
  const parsed = parseIsoDateStrict(iso);
  if (!parsed) return iso;
  return formatIsoDate(addDays(parsed, deltaDays));
}

export function formatShortWeekRange(startIso: string, endIso: string): string {
  const start = parseIsoDateStrict(startIso);
  const end = parseIsoDateStrict(endIso);
  const s = start ? format(start, 'M/dd') : startIso;
  const e = end ? format(end, 'M/dd') : endIso;
  return `${s}–${e}`;
}

export function formatItemDateRange(startDate: string | null, dueDate: string | null): string | null {
  const short = (d: string) => (d.length >= 10 ? d.slice(5) : d);
  if (startDate && dueDate) return `${short(startDate)} ~ ${short(dueDate)}`;
  if (dueDate) return `截止 ${short(dueDate)}`;
  if (startDate) return `开始 ${short(startDate)}`;
  return null;
}

export function formatRelativeZh(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (!isValid(date)) return value;

  const diffSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSeconds > -60 && diffSeconds < 60) {
    return '刚刚';
  }
  if (diffSeconds >= 60 && diffSeconds < 3600) {
    return `${Math.floor(diffSeconds / 60)} 分钟前`;
  }

  const calDays = differenceInCalendarDays(now, date);
  if (calDays === 0 && diffSeconds >= 0) {
    return `${Math.floor(diffSeconds / 3600)} 小时前`;
  }
  if (calDays === 1) {
    return `昨天 ${format(date, 'HH:mm')}`;
  }
  if (calDays === 2) {
    return `前天 ${format(date, 'HH:mm')}`;
  }
  if (isSameYear(date, now)) {
    return format(date, 'M月d日');
  }
  return format(date, 'yyyy-MM-dd');
}

export function quickDatePresets(now: Date = new Date()): readonly { label: string; value: string }[] {
  const weekMonday = startOfWeek(now, { weekStartsOn: 1 });
  const weekFriday = addDays(weekMonday, 4);
  return [
    { label: '今天', value: formatIsoDate(now) },
    { label: '本周五', value: formatIsoDate(weekFriday) },
    { label: '本月末', value: formatIsoDate(endOfMonth(now)) },
  ];
}

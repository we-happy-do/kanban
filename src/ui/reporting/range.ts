export type RangePreset = 'today' | '7d' | 'week' | 'iteration' | 'custom';

export type IterationBounds = {
  startsOn: string;
  endsOn: string;
};

function formatOffset(offsetMinutes: number): string {
  const totalMinutes = -offsetMinutes;
  const sign = totalMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(totalMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

export function localDatesToIsoRange(
  startDate: string,
  endDate: string,
  offsetMinutes: number,
): { from: string; to: string } {
  const offset = formatOffset(offsetMinutes);
  const nextDay = shiftIsoDate(endDate, 1);
  return {
    from: `${startDate}T00:00:00${offset}`,
    to: `${nextDay}T00:00:00${offset}`,
  };
}

export function presetToLocalDates(
  preset: Exclude<RangePreset, 'custom'>,
  now: Date,
  iteration?: IterationBounds,
): { startDate: string; endDate: string } {
  const today = formatLocalDate(now);
  if (preset === 'today') {
    return { startDate: today, endDate: today };
  }
  if (preset === '7d') {
    return { startDate: shiftIsoDate(today, -6), endDate: today };
  }
  if (preset === 'week') {
    const daysSinceMonday = (now.getDay() + 6) % 7;
    return { startDate: shiftIsoDate(today, -daysSinceMonday), endDate: today };
  }
  if (iteration) {
    return { startDate: iteration.startsOn, endDate: iteration.endsOn };
  }
  return { startDate: shiftIsoDate(today, -6), endDate: today };
}

export function isoToLocalDate(iso: string, offsetMinutes: number, exclusiveEnd = false): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const adjusted = exclusiveEnd ? ms - 1 : ms;
  const localMs = adjusted - offsetMinutes * 60_000;
  return new Date(localMs).toISOString().slice(0, 10);
}

export function detectRangePreset(
  from: string,
  to: string,
  now: Date,
  offsetMinutes: number,
  iteration?: IterationBounds,
): RangePreset {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 'custom';

  const candidates: Exclude<RangePreset, 'custom'>[] = iteration
    ? ['today', '7d', 'week', 'iteration']
    : ['today', '7d', 'week'];

  for (const preset of candidates) {
    const dates = presetToLocalDates(preset, now, iteration);
    const range = localDatesToIsoRange(dates.startDate, dates.endDate, offsetMinutes);
    if (Date.parse(range.from) === fromMs && Date.parse(range.to) === toMs) {
      return preset;
    }
  }
  return 'custom';
}

'use client';

import { Globe, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { TypeFilter } from '@/shared/contracts';
import { categories, type ChangeCategory } from '@/shared/reporting-types';
import { DateRangePicker, type DateRangePreset } from '@/ui/date/date-range-picker';
import { useLocale } from '@/ui/i18n/locale-context';
import { getCategoryLabels, getTypeLabels } from './labels';
import {
  detectRangePreset,
  isoToLocalDate,
  localDatesToIsoRange,
  presetToLocalDates,
  type IterationBounds,
  type RangePreset,
} from './range';

const subscribe = () => () => {};
const isClient = () => true;
const isServer = () => false;

type FilterDraft = {
  key: string;
  startDate: string;
  endDate: string;
  activePreset: RangePreset;
  type: TypeFilter;
  category: string;
};

export function ChangesFilterBar({
  projectId,
  scopeValue,
  from,
  to,
  type,
  category,
  iteration,
}: {
  projectId: string;
  scopeValue: string;
  from: string;
  to: string;
  type: TypeFilter;
  category?: ChangeCategory;
  iteration?: IterationBounds;
}) {
  const router = useRouter();
  const { t } = useLocale();
  const typeLabels = useMemo(() => getTypeLabels(t), [t]);
  const categoryLabels = useMemo(() => getCategoryLabels(t), [t]);
  const mounted = useSyncExternalStore(subscribe, isClient, isServer);
  const startDateRef = useRef<HTMLInputElement>(null);

  const propKey = `${from}|${to}|${type}|${category ?? ''}|${iteration?.startsOn ?? ''}|${iteration?.endsOn ?? ''}`;
  const [draft, setDraft] = useState<FilterDraft | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  const base = useMemo(() => {
    if (!mounted) {
      return {
        startDate: isoToLocalDate(from, 0, false) ?? '',
        endDate: isoToLocalDate(to, 0, true) ?? '',
        activePreset: 'custom' as RangePreset,
        timeZone: t('ins.rep.cfb.local'),
      };
    }
    const now = new Date();
    const offset = now.getTimezoneOffset();
    const fallback = presetToLocalDates('7d', now, iteration);
    return {
      startDate: isoToLocalDate(from, offset, false) ?? fallback.startDate,
      endDate: isoToLocalDate(to, offset, true) ?? fallback.endDate,
      activePreset: detectRangePreset(from, to, now, offset, iteration),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || t('ins.rep.cfb.local'),
    };
  }, [mounted, from, to, iteration, t]);

  const current =
    draft && draft.key === propKey
      ? draft
      : {
          key: propKey,
          startDate: base.startDate,
          endDate: base.endDate,
          activePreset: base.activePreset,
          type,
          category: category ?? '',
        };

  function patchDraft(partial: Partial<Omit<FilterDraft, 'key'>>) {
    setDateError(null);
    setDraft({ ...current, ...partial, key: propKey });
  }

  function validateDateRange(startDate: string, endDate: string): string | null {
    if (!startDate || !endDate) return t('ins.rep.cfb.pickBoth');
    if (startDate > endDate) return t('ins.rep.cfb.startAfterEnd');
    return null;
  }

  const presets: { key: RangePreset; label: string }[] = [
    { key: 'today', label: t('ins.rep.cfb.today') },
    { key: '7d', label: t('ins.rep.cfb.7d') },
    { key: 'week', label: t('ins.rep.cfb.week') },
    ...(iteration ? [{ key: 'iteration' as const, label: t('ins.rep.cfb.iteration') }] : []),
    { key: 'custom', label: t('ins.rep.cfb.custom') },
  ];

  const popoverPresets = useMemo<DateRangePreset[]>(() => {
    if (!mounted) return [];
    const now = new Date();
    const keys: Exclude<RangePreset, 'custom'>[] = iteration
      ? ['today', '7d', 'week', 'iteration']
      : ['today', '7d', 'week'];
    const labels: Record<Exclude<RangePreset, 'custom'>, string> = {
      today: t('ins.rep.cfb.today'),
      '7d': t('ins.rep.cfb.7d'),
      week: t('ins.rep.cfb.week'),
      iteration: t('ins.rep.cfb.iteration'),
    };
    return keys.map((key) => ({
      label: labels[key],
      ...presetToLocalDates(key, now, iteration),
    }));
  }, [mounted, iteration, t]);

  function navigateWithRange(nextFrom: string, nextTo: string) {
    const search = new URLSearchParams({
      scope: scopeValue,
      from: nextFrom,
      to: nextTo,
      type: current.type,
    });
    if (current.category) search.set('category', current.category);
    router.push(`/projects/${projectId}/changes?${search.toString()}`);
  }

  function handlePresetClick(preset: RangePreset) {
    if (preset === 'custom') {
      patchDraft({ activePreset: 'custom' });
      startDateRef.current?.focus();
      return;
    }
    const now = new Date();
    const dates = presetToLocalDates(preset, now, iteration);
    patchDraft({
      startDate: dates.startDate,
      endDate: dates.endDate,
      activePreset: preset,
    });
    const range = localDatesToIsoRange(dates.startDate, dates.endDate, now.getTimezoneOffset());
    navigateWithRange(range.from, range.to);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const err = validateDateRange(current.startDate, current.endDate);
    if (err) {
      setDateError(err);
      return;
    }
    setDateError(null);
    const range = localDatesToIsoRange(current.startDate, current.endDate, new Date().getTimezoneOffset());
    navigateWithRange(range.from, range.to);
  }

  return (
    <div role="region" aria-label={t('ins.rep.cfb.regionAria')}>
      <section className="app-card report-filter-bar">
        <div className="report-preset-row">
          <div className="report-segment" role="group" aria-label={t('ins.rep.cfb.quickAria')}>
            {presets.map((preset) => {
              const isActive = current.activePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  className="report-segment-btn"
                  data-active={isActive ? 'true' : undefined}
                  aria-pressed={isActive}
                  onClick={() => handlePresetClick(preset.key)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <span className="report-tz-badge gap-1.5">
            <Globe size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('ins.rep.cfb.tz', { tz: base.timeZone })}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="report-changes-form">
          <DateRangePicker
            startId="changes-start-date"
            endId="changes-end-date"
            startInputRef={startDateRef}
            startDate={current.startDate}
            endDate={current.endDate}
            presets={popoverPresets}
            onChange={({ startDate, endDate }) => patchDraft({ startDate, endDate, activePreset: 'custom' })}
            onApply={({ startDate, endDate }) => {
              const err = validateDateRange(startDate, endDate);
              if (err) {
                setDateError(err);
                return;
              }
              setDateError(null);
              const range = localDatesToIsoRange(startDate, endDate, new Date().getTimezoneOffset());
              navigateWithRange(range.from, range.to);
            }}
          />
          <div className="app-field">
            <label htmlFor="changes-type" className="app-label">
              {t('ins.rep.cfb.itemType')}
            </label>
            <select
              id="changes-type"
              name="type"
              value={current.type}
              onChange={(event) => patchDraft({ type: event.target.value as TypeFilter })}
              className="app-select"
            >
              {Object.entries(typeLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="app-field">
            <label htmlFor="changes-category" className="app-label">
              {t('ins.rep.cfb.category')}
            </label>
            <select
              id="changes-category"
              name="category"
              value={current.category}
              onChange={(event) => patchDraft({ category: event.target.value })}
              className="app-select"
            >
              <option value="">{t('ins.rep.cfb.allEvents')}</option>
              {categories.map((key) => (
                <option key={key} value={key}>
                  {categoryLabels[key]}
                </option>
              ))}
            </select>
          </div>
          <div className="report-filter-submit">
            <button type="submit" className="ws-btn ws-btn-primary h-9">
              <Search size={14} strokeWidth={1.75} aria-hidden="true" />
              {t('ins.rep.cfb.submit')}
            </button>
          </div>
        </form>
        {dateError && (
          <p role="alert" className="ws-alert mt-2">
            {dateError}
          </p>
        )}
      </section>
    </div>
  );
}

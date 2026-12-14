'use client';

import type { ProjectColor } from '@/shared/contracts';
import { useLocale } from '@/ui/i18n/locale-context';
import { statusColorLabelKeys, statusColorOptions } from '@/ui/workspace/status-colors';

const projectColorBgClasses: Record<ProjectColor, string> = {
  slate: 'bg-[var(--ws-slate-dot)]',
  blue: 'bg-[var(--ws-blue-dot)]',
  indigo: 'bg-[var(--ws-indigo-dot)]',
  violet: 'bg-[var(--ws-violet-dot)]',
  emerald: 'bg-[var(--ws-emerald-dot)]',
  amber: 'bg-[var(--ws-amber-dot)]',
  orange: 'bg-[var(--ws-orange-dot)]',
  rose: 'bg-[var(--ws-rose-dot)]',
};

export function resolveProjectColorBgClass(color: ProjectColor | null | undefined): string {
  return color ? projectColorBgClasses[color] : 'bg-[var(--ws-primary)]';
}

export type ProjectColorPickerProps = {
  value: ProjectColor | null;
  onChange: (color: ProjectColor | null) => void;
  disabled?: boolean;
  label?: string;
};

export function ProjectColorPicker({ value, onChange, disabled = false, label }: ProjectColorPickerProps) {
  const { t } = useLocale();
  const groupLabel = label ?? t('shl.pj.themeColor');
  return (
    <div className="flex flex-col gap-1.5">
      <span className="app-label">{groupLabel}</span>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={groupLabel}>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value === null}
          onClick={() => onChange(null)}
          className={`inline-flex items-center gap-1.5 rounded-[var(--ws-radius-sm)] border px-2.5 py-1 text-xs font-medium transition-colors ${
            value === null
              ? 'border-[var(--ws-primary)] bg-[var(--ws-primary-soft)] text-[var(--ws-primary)]'
              : 'border-[var(--ws-border)] bg-card text-[var(--ws-text-secondary)] hover:border-[var(--ws-border-strong)]'
          } disabled:cursor-not-allowed disabled:opacity-50`}
        >
          <span className="h-2.5 w-2.5 rounded-full bg-[var(--ws-primary)]" aria-hidden="true" />
          {t('shl.pj.defaultBlue')}
        </button>
        {statusColorOptions.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={`inline-flex items-center gap-1.5 rounded-[var(--ws-radius-sm)] border px-2.5 py-1 text-xs font-medium transition-colors ${
                selected
                  ? 'border-[var(--ws-primary)] bg-[var(--ws-primary-soft)] text-[var(--ws-primary)]'
                  : 'border-[var(--ws-border)] bg-card text-[var(--ws-text-secondary)] hover:border-[var(--ws-border-strong)]'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${projectColorBgClasses[option.value]}`} aria-hidden="true" />
              {t(statusColorLabelKeys[option.value])}
            </button>
          );
        })}
      </div>
    </div>
  );
}

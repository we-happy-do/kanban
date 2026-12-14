'use client';

import { AlignJustify, Rows2, Rows3 } from 'lucide-react';
import { useLocale } from '@/ui/i18n/locale-context';
import { TABLE_DENSITY_OPTIONS, type TableDensity } from './table-density';

export type DensitySwitcherProps = {
  value: TableDensity;
  onChange: (next: TableDensity) => void;
};

const densityIcons: Record<TableDensity, typeof Rows3> = {
  compact: AlignJustify,
  comfortable: Rows3,
  spacious: Rows2,
};

export function DensitySwitcher({ value, onChange }: DensitySwitcherProps) {
  const { t } = useLocale();
  return (
    <div
      className="inline-flex items-center gap-0.5 rounded-[var(--ws-radius-sm)] border border-border bg-secondary p-0.5"
      role="group"
      aria-label={t('tbl.tb.density')}
    >
      <span className="hidden px-2 text-xs font-medium text-muted-foreground min-[1760px]:inline">
        {t('tbl.tb.den.short')}
      </span>
      {TABLE_DENSITY_OPTIONS.map((option) => {
        const active = value === option.value;
        const Icon = densityIcons[option.value];
        return (
          <button
            key={option.value}
            type="button"
            aria-label={t(option.labelKey)}
            title={t(option.labelKey)}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-xs font-medium transition-colors min-[1760px]:px-2.5 ${
              active
                ? 'bg-card text-primary shadow-xs ring-1 ring-border'
                : 'text-[var(--ws-text-secondary)] hover:bg-card hover:text-foreground'
            }`}
          >
            <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden min-[1760px]:inline">{t(option.labelKey)}</span>
          </button>
        );
      })}
    </div>
  );
}

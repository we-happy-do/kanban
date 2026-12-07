'use client';

import type { ProjectColor } from '@/shared/contracts';
import { statusColorOptions } from '@/ui/workspace/status-colors';

const projectColorBgClasses: Record<ProjectColor, string> = {
  slate: 'bg-slate-500',
  blue: 'bg-blue-600',
  indigo: 'bg-indigo-600',
  violet: 'bg-violet-600',
  emerald: 'bg-emerald-600',
  amber: 'bg-amber-600',
  orange: 'bg-orange-600',
  rose: 'bg-rose-600',
};

export const projectColorTokens: Record<ProjectColor, { label: string; swatchClass: string }> = {
  slate: { label: '石板灰', swatchClass: projectColorBgClasses.slate },
  blue: { label: '晴空蓝', swatchClass: projectColorBgClasses.blue },
  indigo: { label: '靛蓝', swatchClass: projectColorBgClasses.indigo },
  violet: { label: '紫罗兰', swatchClass: projectColorBgClasses.violet },
  emerald: { label: '翠绿', swatchClass: projectColorBgClasses.emerald },
  amber: { label: '琥珀黄', swatchClass: projectColorBgClasses.amber },
  orange: { label: '暖橙', swatchClass: projectColorBgClasses.orange },
  rose: { label: '玫红', swatchClass: projectColorBgClasses.rose },
};

export function resolveProjectColorBgClass(color: ProjectColor | null | undefined): string {
  return color ? projectColorTokens[color].swatchClass : 'bg-[var(--ws-primary)]';
}

export type ProjectColorPickerProps = {
  value: ProjectColor | null;
  onChange: (color: ProjectColor | null) => void;
  disabled?: boolean;
  label?: string;
};

export function ProjectColorPicker({ value, onChange, disabled = false, label = '主题色' }: ProjectColorPickerProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="app-label">{label}</span>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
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
          默认蓝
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
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

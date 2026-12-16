import type { StatusColor } from '@/shared/contracts';

// 业务色只有标记、文字、底色、边框四种用途。颜色键与已保存的项目、状态和标签兼容。
export const accents = {
  slate: { dot: '#617c9b', fg: '#384e68', bg: '#edf2f7', border: '#9bafc4' },
  blue: { dot: '#3374b8', fg: '#245688', bg: '#dfedfc', border: '#b0cbe7' },
  indigo: { dot: '#227d9b', fg: '#206a83', bg: '#eaf5f8', border: '#b9dce7' },
  violet: { dot: '#964ac0', fg: '#803fa5', bg: '#f4eff9', border: '#d9c8eb' },
  emerald: { dot: '#1f845a', fg: '#216e4e', bg: '#e8f6ef', border: '#b5decb' },
  amber: { dot: '#946f00', fg: '#7f5f01', bg: '#fff6db', border: '#e6cf87' },
  orange: { dot: '#bd5b00', fg: '#9e4c00', bg: '#fff5db', border: '#fbd779' },
  rose: { dot: '#c9372c', fg: '#ae2e24', bg: '#ffeceb', border: '#ffb8b2' },
} as const satisfies Record<StatusColor, Record<'dot' | 'fg' | 'bg' | 'border', string>>;

const ink = '#20334b';

// ECharts 导出需要实际颜色值，透明层也必须从色板派生。
function tint(hex: string, alpha: number) {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(', ')}, ${alpha})`;
}

export const palette = {
  bg: '#eff4f9',
  surface: '#ffffff',
  'surface-subtle': '#f6f9fc',
  'surface-hover': '#e7eff7',
  border: '#d5e0eb',
  'border-strong': accents.slate.border,
  text: ink,
  'text-secondary': '#384e68',
  'text-muted': '#52667d',
  primary: accents.blue.fg,
  'primary-hover': '#193f68',
  'primary-soft': accents.blue.bg,
  'danger-bg': accents.rose.bg,
  'danger-fg': accents.rose.fg,
  'danger-border': accents.rose.border,
  'warn-bg': accents.amber.bg,
  'warn-fg': accents.amber.fg,
  'warn-border': accents.amber.border,
  overlay: tint(ink, 0.35),
  'shadow-light': tint(ink, 0.06),
  'shadow-dark': tint(ink, 0.12),
  'shadow-drawer': tint(ink, 0.16),
  'focus-tint': tint(accents.blue.dot, 0.2),
  'chart-highlight': tint(accents.blue.dot, 0.08),
  'chart-completed': tint(accents.emerald.dot, 0.08),
} as const;

export type AccentColor = (typeof accents)[StatusColor]['dot'];

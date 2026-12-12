import type { StatusColor } from '@/shared/contracts';

// 业务色只有标记、文字、底色、边框四种用途。颜色键与已保存的项目、状态和标签兼容。
export const accents = {
  slate: { dot: '#7d818a', fg: '#3b3d42', bg: '#f0f1f2', border: '#b7b9be' },
  blue: { dot: '#1868db', fg: '#1558bc', bg: '#e9f2fe', border: '#adcbfb' },
  indigo: { dot: '#227d9b', fg: '#206a83', bg: '#e7f9ff', border: '#b1e4f7' },
  violet: { dot: '#964ac0', fg: '#803fa5', bg: '#f8eefe', border: '#e3bdfa' },
  emerald: { dot: '#1f845a', fg: '#216e4e', bg: '#dcfff1', border: '#97edc9' },
  amber: { dot: '#946f00', fg: '#7f5f01', bg: '#fef7c8', border: '#efdd4e' },
  orange: { dot: '#bd5b00', fg: '#9e4c00', bg: '#fff5db', border: '#fbd779' },
  rose: { dot: '#c9372c', fg: '#ae2e24', bg: '#ffeceb', border: '#ffb8b2' },
} as const satisfies Record<StatusColor, Record<'dot' | 'fg' | 'bg' | 'border', string>>;

const ink = '#1e1f21';

// ECharts 导出需要实际颜色值，透明层也必须从色板派生。
function tint(hex: string, alpha: number) {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(', ')}, ${alpha})`;
}

export const palette = {
  bg: '#f8f8f8',
  surface: '#ffffff',
  'surface-subtle': '#f8f8f8',
  'surface-hover': accents.slate.bg,
  border: '#dddee1',
  'border-strong': accents.slate.border,
  text: ink,
  'text-secondary': '#3b3d42',
  'text-muted': '#505258',
  primary: accents.blue.fg,
  'primary-hover': '#144794',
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

import { accents, type AccentColor } from '../palette';
import type { ItemType, Priority, StatusCategory, StatusColor } from '@/shared/contracts';
import { translate, type MessageKey } from '@/shared/i18n';

export const categoryDefaultColors: Record<StatusCategory, StatusColor> = {
  unstarted: 'slate',
  started: 'blue',
  completed: 'emerald',
};

/** Message keys for the status color names; use with `t()` for locale-aware labels. */
export const statusColorLabelKeys: Record<StatusColor, MessageKey> = {
  slate: 'shl.wk.colorSlate',
  blue: 'shl.wk.colorBlue',
  indigo: 'shl.wk.colorIndigo',
  violet: 'shl.wk.colorViolet',
  emerald: 'shl.wk.colorEmerald',
  amber: 'shl.wk.colorAmber',
  orange: 'shl.wk.colorOrange',
  rose: 'shl.wk.colorRose',
};

const zhColorLabel = (color: StatusColor): string => translate('zh-CN', statusColorLabelKeys[color]);

/** `label` is the zh-CN default; prefer `statusColorLabelKeys[value]` with `t()` in components. */
export const statusColorOptions: readonly { value: StatusColor; label: string; swatch: AccentColor }[] = [
  { value: 'slate', label: zhColorLabel('slate'), swatch: accents.slate.dot },
  { value: 'blue', label: zhColorLabel('blue'), swatch: accents.blue.dot },
  { value: 'indigo', label: zhColorLabel('indigo'), swatch: accents.indigo.dot },
  { value: 'violet', label: zhColorLabel('violet'), swatch: accents.violet.dot },
  { value: 'emerald', label: zhColorLabel('emerald'), swatch: accents.emerald.dot },
  { value: 'amber', label: zhColorLabel('amber'), swatch: accents.amber.dot },
  { value: 'orange', label: zhColorLabel('orange'), swatch: accents.orange.dot },
  { value: 'rose', label: zhColorLabel('rose'), swatch: accents.rose.dot },
];

export function resolveStatusColor(color: StatusColor | null | undefined, category: StatusCategory): StatusColor {
  return color ?? categoryDefaultColors[category];
}

export const priorityDotClass: Record<Priority, string> = {
  low: 'bg-[var(--ws-slate-dot)]',
  normal: 'bg-[var(--ws-slate-fg)]',
  high: 'bg-[var(--ws-orange-dot)]',
  urgent: 'bg-[var(--ws-rose-dot)]',
};
export const itemTypeDotClass: Record<ItemType, string> = {
  task: 'bg-[var(--ws-slate-dot)]',
  requirement: 'bg-[var(--ws-violet-dot)]',
  defect: 'bg-[var(--ws-rose-dot)]',
};

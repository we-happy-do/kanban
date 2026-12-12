import { accents, type AccentColor } from '../palette';
import type { ItemType, Priority, StatusCategory, StatusColor } from '@/shared/contracts';

export const categoryDefaultColors: Record<StatusCategory, StatusColor> = {
  unstarted: 'slate',
  started: 'blue',
  completed: 'emerald',
};

export const statusColorOptions: readonly { value: StatusColor; label: string; swatch: AccentColor }[] = [
  { value: 'slate', label: '石板灰', swatch: accents.slate.dot },
  { value: 'blue', label: '晴空蓝', swatch: accents.blue.dot },
  { value: 'indigo', label: '青蓝', swatch: accents.indigo.dot },
  { value: 'violet', label: '罗兰紫', swatch: accents.violet.dot },
  { value: 'emerald', label: '翡翠绿', swatch: accents.emerald.dot },
  { value: 'amber', label: '琥珀黄', swatch: accents.amber.dot },
  { value: 'orange', label: '活力橙', swatch: accents.orange.dot },
  { value: 'rose', label: '珊瑚红', swatch: accents.rose.dot },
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

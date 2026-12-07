import type { StatusCategory, StatusColor } from '@/shared/contracts';

export const categoryDefaultColors: Record<StatusCategory, StatusColor> = {
  unstarted: 'slate',
  started: 'blue',
  completed: 'emerald',
};

export const statusColorOptions: readonly { value: StatusColor; label: string; swatch: string }[] = [
  { value: 'slate', label: '石板灰', swatch: '#64748b' },
  { value: 'blue', label: '晴空蓝', swatch: '#2563eb' },
  { value: 'indigo', label: '靛青蓝', swatch: '#4f46e5' },
  { value: 'violet', label: '罗兰紫', swatch: '#7c3aed' },
  { value: 'emerald', label: '翡翠绿', swatch: '#16a34a' },
  { value: 'amber', label: '琥珀黄', swatch: '#d97706' },
  { value: 'orange', label: '活力橙', swatch: '#ea580c' },
  { value: 'rose', label: '珊瑚红', swatch: '#e11d48' },
];

export function resolveStatusColor(color: StatusColor | null | undefined, category: StatusCategory): StatusColor {
  return color ?? categoryDefaultColors[category];
}

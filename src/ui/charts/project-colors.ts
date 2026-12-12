import type { Id, ProjectColor } from '@/shared/contracts';
import { accents, type AccentColor } from '../palette';

export const PROJECT_PALETTE = [
  accents.blue.dot,
  accents.emerald.dot,
  accents.amber.dot,
  accents.violet.dot,
  accents.rose.dot,
  accents.slate.dot,
  accents.orange.dot,
  accents.indigo.dot,
] as const;

// 先预留显式选色，避免排在前面的默认项目占用后续项目的颜色。
export function projectChartColors(projects: readonly { id: Id; color: ProjectColor | null }[]) {
  const colors = new Map<Id, AccentColor>();
  const available = new Set<AccentColor>(PROJECT_PALETTE);
  for (const { id, color } of projects) {
    if (color && available.delete(accents[color].dot)) colors.set(id, accents[color].dot);
  }
  const remaining = [...available];
  let next = 0;
  for (const { id } of projects) {
    if (colors.has(id)) continue;
    colors.set(id, remaining.shift() ?? PROJECT_PALETTE[next++ % PROJECT_PALETTE.length]!);
  }
  return colors;
}

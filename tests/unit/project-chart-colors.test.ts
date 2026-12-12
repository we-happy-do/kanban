import { expect, it } from 'vitest';
import { projectChartColors, PROJECT_PALETTE } from '../../src/ui/charts/project-colors';
import { accents } from '../../src/ui/palette';

it('为已选项目预留颜色，自动配色和重复选色使用剩余色阶', () => {
  const colors = projectChartColors([
    { id: 'auto', color: null },
    { id: 'first', color: 'blue' },
    { id: 'duplicate', color: 'blue' },
    { id: 'teal', color: 'indigo' },
  ]);
  expect(colors.get('first')).toBe(accents.blue.dot);
  expect(colors.get('teal')).toBe(accents.indigo.dot);
  expect(new Set(colors.values()).size).toBe(4);
});

it('八色用尽后才循环分配，所有图例颜色都来自统一色板', () => {
  const colors = projectChartColors(Array.from({ length: 10 }, (_, i) => ({ id: String(i), color: null })));
  expect([...colors.values()]).toEqual([...PROJECT_PALETTE, ...PROJECT_PALETTE.slice(0, 2)]);
});

import plugin from 'tailwindcss/plugin';
import { accents, palette } from './palette';

// 与图表和导出共用色板，构建时写入 CSS，首屏无需读取 DOM 或注入样式。
export default plugin(({ addBase }) => {
  const root: Record<string, string> = {};
  for (const [key, value] of Object.entries(palette)) root[`--ws-${key}`] = value;
  for (const [name, colors] of Object.entries(accents)) {
    for (const [role, value] of Object.entries(colors)) root[`--ws-${name}-${role}`] = value;
  }
  addBase({ ':root': root });
});

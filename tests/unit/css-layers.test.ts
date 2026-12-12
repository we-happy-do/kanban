import { accents, palette } from '../../src/ui/palette';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

const localTokens = new Set(
  ['src/ui/workspace/workspace.css', 'src/app/globals.css'].flatMap((file) =>
    Array.from(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').matchAll(/--ws-([\w-]+)\s*:/g), (m) => m[1]),
  ),
);

function usesUnapprovedColor(line: string) {
  const literal =
    /#[\da-f]{3,4}\b|#[\da-f]{6}(?:[\da-f]{2})?\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color(?:-mix)?|light-dark|device-cmyk)\(/i;
  const utility =
    /\b(?:bg|text|border|ring|outline|shadow|stroke|fill|accent|caret|decoration|divide|from|via|to|placeholder)(?:-[trblxy])?-(?:white|black|[a-z]+-(?:50|[1-9]00|950))\b/;
  const arbitrary =
    /\b(?:bg|text|border|ring|outline|shadow|stroke|fill|accent|caret|decoration|divide|from|via|to|placeholder)(?:-[trblxy])?-\[(?!length:var\(--ws-|var\(--ws-[\w-]+\)\]|[\d.]+(?:px|rem|em|%)\])/;
  const opacity =
    /\b(?:bg|text|border|ring|outline|stroke|fill|accent|divide|from|via|to)-(?:[\w-]+|\[var\(--ws-[\w-]+\)\])\/(?:\d|\[)/;
  const named =
    /(?<![\w-])(?:color|background|backgroundColor|borderColor|stroke|fill|accentColor)\s*[:=]\s*['"](?!(?:transparent|currentColor|none|inherit)['"])[a-z]+['"]/i;
  return literal.test(line) || utility.test(line) || arbitrary.test(line) || opacity.test(line) || named.test(line);
}

function invalidPaints(css: string) {
  const paint =
    /(?:^|[;{])\s*(?:[\w-]*color|background|border(?:-[\w-]+)?|outline|box-shadow|text-shadow|fill|stroke|--color-[\w-]+)\s*:\s*([^;}]+)/gm;
  const allowed =
    /^(?:var\(--ws-[\w-]+\)|transparent|currentColor|inherit|none|solid|dotted|dashed|double|collapse|separate|inset|auto|padding-box|[\d.-]+(?:px|rem|em|%)?)$/i;
  return Array.from(css.matchAll(paint), (m) => m[1]!.trim()).filter((value) =>
    value.split(/[\s,]+/).some((part) => !allowed.test(part)),
  );
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const linearize = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('CSS cascade layers, token elevation, and WCAG AA contrast', () => {
  it('centralizes_all_legacy_css_imports_in_globals_css', () => {
    const files = [...listTsFiles(path.join(REPO_ROOT, 'src/app')), ...listTsFiles(path.join(REPO_ROOT, 'src/ui'))];

    const cssImportRe = /^\s*import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+\.css)['"]\s*;?/gm;
    const violations: string[] = [];

    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      for (const match of content.matchAll(cssImportRe)) {
        const specifier = match[1];
        if (rel === 'src/app/layout.tsx' && specifier === './globals.css') {
          continue;
        }
        violations.push(`${rel}: ${specifier}`);
      }
    }

    expect(violations).toEqual([]);

    const layoutContent = fs.readFileSync(path.join(REPO_ROOT, 'src/app/layout.tsx'), 'utf8');
    expect(layoutContent).toMatch(/import\s+['"]@fontsource-variable\/inter['"]/);
    expect(layoutContent).toMatch(/import\s+['"]\.\/globals\.css['"]/);
  });

  it('declares_cascade_layers_and_maps_ws_tokens_in_globals_css', () => {
    const globalsPath = path.join(REPO_ROOT, 'src/app/globals.css');
    expect(fs.existsSync(globalsPath)).toBe(true);

    const css = fs.readFileSync(globalsPath, 'utf8');
    expect(css.trimStart().startsWith('@layer theme, base, legacy, components, utilities;')).toBe(true);
    expect(css).toMatch(/@import\s+['"]tailwindcss['"];/);
    expect(css).toMatch(/@import\s+['"]tw-animate-css['"];/);

    const expectedLegacySheets = [
      '../ui/workspace/workspace.css',
      '../ui/shell/app-shell.css',
      '../ui/table/table.css',
      '../ui/board/board.css',
      '../ui/item-detail/item-detail.css',
      '../ui/reporting/reporting.css',
      '../ui/management/management.css',
      '../ui/my-tasks/my-tasks.css',
      '../ui/charts/charts.css',
      '../ui/workload/workload.css',
    ];

    let lastIndex = -1;
    for (const sheet of expectedLegacySheets) {
      const escaped = sheet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = css.match(new RegExp(`@import\\s+['"]${escaped}['"]\\s+layer\\(legacy\\);`));
      const idx = match?.index ?? -1;
      expect(idx, `Missing legacy import: ${sheet}`).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }

    expect(css).toContain('@theme inline');
    expect(css).toContain('--color-primary: var(--ws-primary);');
    expect(css).toContain('--color-muted-foreground: var(--ws-text-muted);');
    expect(css).not.toContain('https://fonts.googleapis.com');

    const fontSansMatch = css.match(/--font-sans:\s*([\s\S]*?);/);
    expect(fontSansMatch, 'Expected --font-sans declaration in globals.css').not.toBeNull();
    const fontSans = fontSansMatch?.[1] ?? '';
    expect(fontSans.indexOf("'Inter Variable'")).toBeGreaterThanOrEqual(0);
    expect(fontSans.indexOf("'Inter Variable'")).toBeLessThan(fontSans.indexOf("'PingFang SC'"));
    expect(fontSans.indexOf("'Microsoft YaHei UI'")).toBeGreaterThanOrEqual(0);
    expect(fontSans.indexOf("'Microsoft YaHei UI'")).toBeLessThan(fontSans.indexOf("'Microsoft YaHei'"));
    expect(fontSans.indexOf("'Microsoft YaHei UI'")).toBeLessThan(fontSans.indexOf("'HarmonyOS Sans SC'"));
  });

  it('keeps the published palette and the application in sync', () => {
    const spec = fs.readFileSync(path.join(REPO_ROOT, 'DESIGN.md'), 'utf8');
    const rows = spec.split('\n').filter((line) => line.startsWith('|') && line.includes('#'));
    const published = new Set<string>();
    for (const row of rows) {
      const [, label, token] = row.split('|').map((cell) => cell.replaceAll('`', '').trim());
      const colors = row.match(/#[a-f0-9]{6}/g) ?? [];
      const key = label!.split(' ').at(-1)!;
      if (key in accents) {
        const tone = accents[key as keyof typeof accents];
        expect(colors, key).toEqual([tone.dot, tone.fg, tone.bg, tone.border]);
      } else {
        expect(colors, token).toEqual([palette[token!.replace('--ws-', '') as keyof typeof palette]]);
      }
      for (const color of colors) published.add(color);
    }
    const values = [...Object.values(palette), ...Object.values(accents).flatMap((tone) => Object.values(tone))];
    expect(new Set(values.filter((value) => value.startsWith('#')))).toEqual(published);
  });

  it('checks the approved text, button and status contrast pairs', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/workspace/workspace.css'), 'utf8');
    expect(css).toContain('font-family: var(--font-sans);');
    expect(css).not.toMatch(/\.ws-page\s+\[data-status-color=/);
    for (const bg of [
      palette.surface,
      palette.bg,
      palette['surface-hover'],
      palette['surface-subtle'],
      palette['primary-soft'],
    ]) {
      for (const fg of [
        palette.text,
        palette['text-secondary'],
        palette['text-muted'],
        palette.primary,
        palette['primary-hover'],
      ]) {
        expect(contrastRatio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const [name, tone] of Object.entries(accents)) {
      expect(css).toContain(`[data-status-color='${name}']`);
      expect(contrastRatio(tone.fg, tone.bg), name).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tone.dot, tone.bg), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('rejects literals, palette bypasses and ad hoc tints', () => {
    for (const value of [
      '#123',
      'rgb(1 2 3)',
      'oklch(50% 0.1 90)',
      'hover:bg-sky-400',
      'text-[red]',
      'ring-primary/20',
      'fill="gold"',
      "color: 'blue'",
    ]) {
      expect(usesUnapprovedColor(value), value).toBe(true);
    }
    expect(invalidPaints('.test { background: coral; border: 1px solid red; }')).toHaveLength(2);
  });

  it('limits application colors to the shared palette', () => {
    const globals = fs.readFileSync(path.join(REPO_ROOT, 'src/app/globals.css'), 'utf8');
    expect(globals).toContain("@plugin '../ui/palette-plugin.ts'");
    expect(globals).toContain('--color-*: initial;');
    const tokens = new Set(Object.keys(palette));
    for (const [name, tone] of Object.entries(accents)) {
      for (const key of Object.keys(tone)) tokens.add(`${name}-${key}`);
    }
    const violations: string[] = [];
    const sources = fs
      .readdirSync(path.join(REPO_ROOT, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(?:[cm]?[jt]sx?|css|svg|json)$/.test(file));
    for (const file of sources) {
      if (file === path.join('ui', 'palette.ts')) continue;
      const content = fs.readFileSync(path.join(REPO_ROOT, 'src', file), 'utf8');
      if (file.endsWith('.css')) {
        for (const paint of invalidPaints(content)) violations.push(`${file} 请引用配色令牌：${paint}`);
      }
      for (const [i, line] of content.split('\n').entries()) {
        if (line.trimStart().startsWith('* ')) continue;
        const at = `${file}:${i + 1}`;
        if (usesUnapprovedColor(line)) violations.push(`${at} 请引用配色令牌：${line.trim()}`);
        for (const [, name] of line.matchAll(/--ws-([\w-]+)\s*:/g)) {
          if (tokens.has(name!)) violations.push(`${at} 禁止覆盖 --ws-${name}`);
        }
        for (const [, name] of line.matchAll(/var\(--ws-([\w-]+)/g)) {
          if (name && !tokens.has(name) && !localTokens.has(name)) violations.push(`${at} 未定义 --ws-${name}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
  it('copies_postcss_config_in_dockerfile_before_build_and_restores_dialog_centering', () => {
    const dockerfile = fs.readFileSync(path.join(REPO_ROOT, 'Dockerfile'), 'utf8');
    const buildStageMatch = dockerfile.match(/FROM\s+dependencies\s+AS\s+build([\s\S]*?)RUN\s+npm\s+run\s+build/);
    expect(buildStageMatch, 'Expected build stage in Dockerfile').not.toBeNull();
    const beforeBuild = buildStageMatch?.[1] ?? '';
    expect(beforeBuild).toMatch(/COPY\s+[^\n]*postcss\.config\.mjs/);

    const globalsCss = fs.readFileSync(path.join(REPO_ROOT, 'src/app/globals.css'), 'utf8');
    expect(globalsCss).toMatch(/\bdialog\s*\{\s*margin:\s*auto;\s*\}/);
  });

  it('restores_pointer_cursor_baseline_for_enabled_buttons_and_selects', () => {
    const globalsCss = fs.readFileSync(path.join(REPO_ROOT, 'src/app/globals.css'), 'utf8');
    const baseBlockMatch = globalsCss.match(/@layer\s+base\s*\{([\s\S]*?)\n\}/);
    expect(baseBlockMatch, 'Expected @layer base block in globals.css').not.toBeNull();
    const baseBlock = baseBlockMatch?.[1] ?? '';

    expect(baseBlock).toContain("button:not(:disabled):not([aria-disabled='true'])");
    expect(baseBlock).toContain("[role='button']:not([aria-disabled='true'])");
    expect(baseBlock).toContain("select:not(:disabled):not([aria-disabled='true'])");
    expect(baseBlock).toMatch(/cursor:\s*pointer;/);

    const buttonSource = fs.readFileSync(path.join(REPO_ROOT, 'src/components/ui/button.tsx'), 'utf8');
    expect(buttonSource).toContain('cursor-pointer');
  });
});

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

  it('exposes_ws_tokens_on_root_with_wcag_aa_muted_contrast', () => {
    const workspaceCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/workspace/workspace.css'), 'utf8');

    const rootMatch = workspaceCss.match(/:root\s*\{([\s\S]*?)\}/);
    expect(rootMatch, 'Expected :root block in workspace.css').not.toBeNull();
    const rootBlock = rootMatch?.[1] ?? '';

    expect(rootBlock).toContain('--ws-bg: #f5f6f8;');
    expect(rootBlock).toContain('--ws-surface-hover: #f1f5f9;');
    expect(rootBlock).toContain('--ws-text: #0f172a;');
    expect(rootBlock).toContain('--ws-text-secondary: #374151;');
    expect(rootBlock).toContain('--ws-text-muted: #4b5563;');
    expect(workspaceCss).toContain('font-family: var(--font-sans);');

    expect(workspaceCss).not.toMatch(/\.ws-page\s+\[data-status-color=/);
    expect(workspaceCss).toContain("[data-status-color='blue']");

    const mutedOnHover = contrastRatio('#4b5563', '#f1f5f9');
    const mutedOnBg = contrastRatio('#4b5563', '#f5f6f8');
    expect(mutedOnHover).toBeGreaterThanOrEqual(4.5);
    expect(mutedOnBg).toBeGreaterThanOrEqual(4.5);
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

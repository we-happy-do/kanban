import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_ORDER,
  FORBIDDEN_FRONTMATTER_KEYS,
  parseWikiFrontmatter,
  renderWikiIndex,
  syncWikiIndex,
  type WikiPageEntry,
} from '../../scripts/wiki-index';

describe('wiki-index frontmatter 与目录生成', () => {
  it('parses_valid_frontmatter_with_crlf_and_quoted_colons', () => {
    const raw =
      '---\r\ntitle: "CLI 与 tb：本地与远程"\r\ncategory: 工程与运维\r\nsummary: \'管理 CLI：导入与远程令牌\'\r\n---\r\n\r\n# 正文\r\n';
    const res = parseWikiFrontmatter(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.title).toBe('CLI 与 tb：本地与远程');
      expect(res.data.category).toBe('工程与运维');
      expect(res.data.summary).toBe('管理 CLI：导入与远程令牌');
      expect(res.data.rawKeys).toEqual(['title', 'category', 'summary']);
      expect(res.data.extra).toEqual({});
      expect(res.data.body.trim()).toBe('# 正文');
    }
  });

  it('rejects_missing_or_unclosed_frontmatter_and_missing_required_fields', () => {
    expect(parseWikiFrontmatter('# no frontmatter').ok).toBe(false);
    expect(parseWikiFrontmatter('---\ntitle: 未闭合\n').ok).toBe(false);
    expect(parseWikiFrontmatter('---\ntitle: 缺字段\ncategory: 工程与运维\n---\n').ok).toBe(false);
    expect(parseWikiFrontmatter('---\ntitle: ""\ncategory: 工程与运维\nsummary: 摘要\n---\n').ok).toBe(false);
  });

  it('exposes_category_order_and_forbidden_keys_and_preserves_extra_fields', () => {
    expect(CATEGORY_ORDER).toEqual(['产品与领域', '工作台与视图', '分析与负荷', '工程与运维']);
    expect([...FORBIDDEN_FRONTMATTER_KEYS].sort()).toEqual(['commits', 'date', 'last_modified', 'sources', 'updated']);

    const raw = '---\ntitle: 示例\ncategory: 产品与领域\nsummary: 概述\ntags: domain\n---\n正文';
    const res = parseWikiFrontmatter(raw);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.rawKeys).toEqual(['title', 'category', 'summary', 'tags']);
      expect(res.data.extra).toEqual({ tags: 'domain' });
    }
  });

  it('renders_deterministic_index_regardless_of_input_order_without_dates', async () => {
    const a: WikiPageEntry[] = [
      { fileName: 'zeta.md', title: '自定义 Z', category: 'Z-自定义', summary: '自定义 Z 口径' },
      { fileName: 'alpha.md', title: '自定义 A', category: 'A-自定义', summary: '自定义 A 口径' },
      { fileName: 'cli-and-tb.md', title: 'CLI 与 tb', category: '工程与运维', summary: 'CLI 口径' },
      { fileName: 'table-view.md', title: '表格视图', category: '工作台与视图', summary: '表格口径' },
      { fileName: 'board-view.md', title: '看板视图', category: '工作台与视图', summary: '看板口径' },
      { fileName: 'domain.md', title: '领域与权限', category: '产品与领域', summary: '权限口径' },
    ];
    const out1 = renderWikiIndex(a);
    const out2 = renderWikiIndex([...a].reverse());
    expect(out1).toBe(out2);
    expect(out1.indexOf('## 产品与领域')).toBeLessThan(out1.indexOf('## 工作台与视图'));
    expect(out1.indexOf('## 工程与运维')).toBeLessThan(out1.indexOf('## A-自定义'));
    expect(out1.indexOf('## A-自定义')).toBeLessThan(out1.indexOf('## Z-自定义'));
    expect(out1.indexOf('board-view.md')).toBeLessThan(out1.indexOf('table-view.md'));
    expect(out1).toContain('## 常青契约与操作手册');
    expect(out1).toContain('../../DESIGN.md');
    expect(out1).toContain('../api/openapi.yaml');
    expect(out1).not.toMatch(/20\d\d-\d\d-\d\d/);

    const repoRoot = path.resolve(import.meta.dirname, '../..');
    const prettierConfig = await prettier.resolveConfig(path.join(repoRoot, 'docs/wiki/index.md'));
    const isFormatted = await prettier.check(out1, { ...prettierConfig, parser: 'markdown' });
    expect(isFormatted).toBe(true);
  });

  it('check_mode_detects_drift_and_write_mode_syncs_index_file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wiki-index-test-'));
    try {
      writeFileSync(
        path.join(dir, 'domain.md'),
        '---\ntitle: 领域与权限\ncategory: 产品与领域\nsummary: 角色与权限边界\n---\n\n# 领域与权限\n',
        'utf8',
      );
      writeFileSync(
        path.join(dir, 'cli-and-tb.md'),
        '---\ntitle: CLI 与 tb\ncategory: 工程与运维\nsummary: 管理与远程命令边界\n---\n\n# CLI 与 tb\n',
        'utf8',
      );
      writeFileSync(path.join(dir, 'log.md'), '# 维护日志\n', 'utf8');

      const initialCheck = syncWikiIndex(dir, { check: true });
      expect(initialCheck.ok).toBe(false);
      if (!initialCheck.ok) {
        expect(initialCheck.errors.some((err) => err.includes('npm run wiki:index'))).toBe(true);
      }

      const writeRes = syncWikiIndex(dir);
      expect(writeRes.ok).toBe(true);
      if (writeRes.ok) {
        expect(writeRes.changed).toBe(true);
        const onDisk = readFileSync(path.join(dir, 'index.md'), 'utf8');
        expect(onDisk).toBe(writeRes.content);
        expect(onDisk).not.toContain('log.md');
      }

      const secondCheck = syncWikiIndex(dir, { check: true });
      expect(secondCheck.ok).toBe(true);
      if (secondCheck.ok) {
        expect(secondCheck.changed).toBe(false);
      }

      const secondWrite = syncWikiIndex(dir);
      expect(secondWrite.ok).toBe(true);
      if (secondWrite.ok) {
        expect(secondWrite.changed).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects_non_directory_target_and_unknown_cli_flags_or_missing_dir_value', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wiki-index-cli-'));
    try {
      const filePath = path.join(dir, 'not-a-dir.md');
      writeFileSync(filePath, '# file\n', 'utf8');
      const nonDirRes = syncWikiIndex(filePath);
      expect(nonDirRes.ok).toBe(false);

      const repoRoot = path.resolve(import.meta.dirname, '../..');
      const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx');
      const scriptPath = path.join(repoRoot, 'scripts/wiki-index.ts');

      const helpRun = spawnSync(tsxBin, [scriptPath, '--help'], { cwd: dir, encoding: 'utf8' });
      expect(helpRun.status).toBe(0);
      expect(helpRun.stdout).toContain('用法：');

      const unknownFlagRun = spawnSync(tsxBin, [scriptPath, '--chekc'], { cwd: dir, encoding: 'utf8' });
      expect(unknownFlagRun.status).toBe(2);
      expect(unknownFlagRun.stderr).toContain('未知参数');

      const missingDirRun = spawnSync(tsxBin, [scriptPath, '--dir', '--check'], { cwd: dir, encoding: 'utf8' });
      expect(missingDirRun.status).toBe(2);
      expect(missingDirRun.stderr).toContain('--dir');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

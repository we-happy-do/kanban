import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { readInputs } from '../../src/server/integrations/read-model';
import { ACTION_PERMISSION_MATRIX, type ActionPermissionEntry } from '../support/action-permission-matrix';
import { listOpenApiOperationIds, validateOpenApiResponse } from '../support/openapi-validator';
import {
  REPO_ROOT,
  analyzeServerActionExports,
  classifyImportKind,
  collectExternalImports,
  collectInternalDependencyEdges,
  countCssPropertiesDeclarations,
  countFileLines,
  findCrossLayerCycles,
  findFileRuntimeCycles,
  findInlineUseServerDirectives,
  hasUseServerDirective,
  listFiles,
  scanForbiddenComments,
  scanRawTransactionUsage,
  scanReadModelSensitiveLeaks,
  scanTestHygiene,
  sha256File,
  type Layer,
} from '../support/ts-ast';

interface RatchetBaseline {
  migrations: Record<string, string>;
  legacyCssMaxLines: Record<string, number>;
  cssPropertiesMaxDeclarations: Record<string, number>;
  defaultMaxSourceLines: number;
  sourceFileMaxLines: Record<string, number>;
  bannedPackages: string[];
  serverActionActorWhitelist: Record<string, string[]>;
  rawTransactionWhitelist: string[];
}

function loadRatchetBaseline(): RatchetBaseline {
  const baselinePath = path.join(REPO_ROOT, 'tests/arch/ratchet-baseline.json');
  return JSON.parse(readFileSync(baselinePath, 'utf8')) as RatchetBaseline;
}

describe('ESLint 指导性架构禁令', () => {
  const eslint = new ESLint();

  async function lintSnippet(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages;
  }

  it('blocks_banned_ui_and_css_in_js_libraries_across_src', async () => {
    const msgs = await lintSnippet("import { Button } from 'antd';\nexport const x = Button;\n", 'src/ui/demo.tsx');
    expect(msgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/components/ui/*'))).toBe(
      true,
    );

    const styledMsgs = await lintSnippet(
      "import styled from 'styled-components';\nexport const s = styled;\n",
      'src/server/demo.ts',
    );
    expect(styledMsgs.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('blocks_db_and_pg_imports_in_app_ui_components_even_with_css_rule_active', async () => {
    const appMsgs = await lintSnippet("import { db } from '@/server/db';\nexport const q = db;\n", 'src/app/demo.ts');
    expect(appMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);

    const uiPgMsgs = await lintSnippet("import { Pool } from 'pg';\nexport const p = Pool;\n", 'src/ui/demo.ts');
    expect(uiPgMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);
  });

  it('blocks_scattered_css_imports_outside_app_layout', async () => {
    const uiCssMsgs = await lintSnippet("import './demo.css';\nexport const x = 1;\n", 'src/ui/demo.tsx');
    expect(uiCssMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('@layer legacy'))).toBe(
      true,
    );

    const layoutMsgs = await lintSnippet("import './globals.css';\nexport const x = 1;\n", 'src/app/layout.tsx');
    expect(layoutMsgs.filter((m) => m.ruleId === 'no-restricted-imports')).toEqual([]);
  });

  it('blocks_cross_layer_and_forbidden_external_imports_with_chinese_guidance', async () => {
    const cases: Array<{ filePath: string; code: string; expectedSubstring: string }> = [
      {
        filePath: 'src/shared/x.ts',
        code: "import { db } from '@/server/db';\nexport const x = db;\n",
        expectedSubstring: 'shared',
      },
      {
        filePath: 'src/server/x.ts',
        code: "import { redirect } from 'next/navigation';\nexport const x = redirect;\n",
        expectedSubstring: 'server',
      },
      {
        filePath: 'src/ui/x.tsx',
        code: "import Page from '@/app/page';\nexport const x = Page;\n",
        expectedSubstring: 'ui',
      },
      {
        filePath: 'src/components/ui/x.tsx',
        code: "import { Board } from '@/ui/board/board';\nexport const x = Board;\n",
        expectedSubstring: 'components',
      },
      {
        filePath: 'src/actions/x.ts',
        code: "import { Board } from '@/ui/board/board';\nexport const x = Board;\n",
        expectedSubstring: 'actions',
      },
      {
        filePath: 'src/lib/demo.ts',
        code: "import type { ReactNode } from 'react';\nexport type X = ReactNode;\n",
        expectedSubstring: 'src/lib',
      },
    ];

    for (const testCase of cases) {
      const msgs = await lintSnippet(testCase.code, testCase.filePath);
      const restricted = msgs.filter((m) => m.ruleId === 'no-restricted-imports');
      expect(restricted.length, `${testCase.filePath} 应触发 no-restricted-imports`).toBeGreaterThan(0);
      expect(
        restricted.some((m) => /[\u4e00-\u9fff]/.test(m.message) && m.message.includes(testCase.expectedSubstring)),
        `${testCase.filePath} 报错应包含中文指引与层级说明，实际为：${restricted.map((m) => m.message).join(' | ')}`,
      ).toBe(true);
    }
  });
});

describe('仓库架构守卫与存量棘轮', () => {
  it('locks_committed_migrations_sequence_and_sha256', () => {
    const baseline = loadRatchetBaseline();
    const migrationFiles = listFiles('db/migrations', (rel) => rel.endsWith('.sql'));
    const violations: string[] = [];

    const namePattern = /^(\d{3})_[a-z0-9_]+\.sql$/;
    const actualByName = new Map<string, string>();

    migrationFiles.forEach((relPath, index) => {
      const fileName = path.posix.basename(relPath);
      const match = namePattern.exec(fileName);
      if (!match) {
        violations.push(
          `${relPath}：迁移文件名不符合 ^\\d{3}_[a-z0-9_]+\\.sql$ 规范。请使用三位连续编号与小写蛇形命名（如 011_add_feature.sql）。`,
        );
        return;
      }

      const expectedSeq = String(index + 1).padStart(3, '0');
      if (match[1] !== expectedSeq) {
        violations.push(
          `${relPath}：迁移编号必须从 001 严格连续递增，期望编号 ${expectedSeq}，实际为 ${match[1]}。禁止跳号或删改历史迁移。`,
        );
      }

      actualByName.set(fileName, relPath);
    });

    for (const [fileName, expectedSha] of Object.entries(baseline.migrations)) {
      const relPath = actualByName.get(fileName);
      const absPath = path.join(REPO_ROOT, 'db/migrations', fileName);
      if (!relPath || !existsSync(absPath)) {
        violations.push(
          `db/migrations/${fileName}：已登记的历史迁移文件缺失。生产升级只增不改，禁止删除或重命名已提交迁移。`,
        );
        continue;
      }

      const actualSha = sha256File(absPath);
      if (actualSha !== expectedSha) {
        violations.push(
          `db/migrations/${fileName}：已提交迁移文件内容被篡改（期望 SHA-256 ${expectedSha}，实际 ${actualSha}）。请还原该文件，并通过新增下一序号迁移文件演进表结构。`,
        );
      }
    }

    for (const [fileName, relPath] of actualByName.entries()) {
      if (!(fileName in baseline.migrations)) {
        const actualSha = sha256File(path.join(REPO_ROOT, relPath));
        violations.push(
          `${relPath}：检测到未登记的新迁移文件。请确认其为只增迁移后，将 "${fileName}": "${actualSha}" 登记到 tests/arch/ratchet-baseline.json 的 migrations 字段中。`,
        );
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_legacy_css_file_allowlist_and_line_ratchet', () => {
    const baseline = loadRatchetBaseline();
    const cssFiles = listFiles('src', (rel) => rel.endsWith('.css'));
    const allowedLegacy = baseline.legacyCssMaxLines;
    const violations: string[] = [];

    for (const relPath of cssFiles) {
      if (relPath === 'src/app/globals.css') {
        continue;
      }
      if (!(relPath in allowedLegacy)) {
        violations.push(
          `${relPath}：禁止新增遗留全局 CSS 文件。请改用 Tailwind CSS v4 工具类与 src/components/ui/* 原语，并严格沿用 --ws-* 视觉令牌。`,
        );
        continue;
      }

      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const lineCount = countFileLines(content);
      const maxLines = allowedLegacy[relPath];
      if (lineCount > maxLines) {
        violations.push(
          `${relPath}：遗留 CSS 行数超出棘轮上限（当前 ${lineCount} 行 > 上限 ${maxLines} 行）。遗留样式只允许缩减不允许膨胀，新样式请改用 Tailwind v4 工具类或 src/components/ui/*。`,
        );
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_static_css_properties_declaration_ratchet', () => {
    const aliasAndAngleSample = [
      "import type { CSSProperties as StyleObj } from 'react';",
      'const a: StyleObj = { color: "red" };',
      'const b = <StyleObj>{ display: "flex" };',
      'export { a, b };',
    ].join('\n');
    expect(countCssPropertiesDeclarations('sample.ts', aliasAndAngleSample)).toBe(2);

    const baseline = loadRatchetBaseline();
    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of tsFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const count = countCssPropertiesDeclarations(relPath, content);
      const maxCount = baseline.cssPropertiesMaxDeclarations[relPath] ?? 0;
      if (count > maxCount) {
        violations.push(
          `${relPath}：CSSProperties 变量声明数量超出棘轮上限（当前 ${count} 处 > 上限 ${maxCount} 处）。请改用 Tailwind CSS v4 工具类、--ws-* 令牌或 src/components/ui/* 原语，禁止新增静态内联样式对象。`,
        );
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_source_file_line_ratchet', () => {
    const baseline = loadRatchetBaseline();
    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of tsFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const lineCount = countFileLines(content);
      const maxLines = baseline.sourceFileMaxLines[relPath] ?? baseline.defaultMaxSourceLines;
      if (lineCount > maxLines) {
        violations.push(
          `${relPath}：源码文件行数超出棘轮上限（当前 ${lineCount} 行 > 上限 ${maxLines} 行）。请按职责拆分为更小的模块或子组件，保持单文件不超过 ${baseline.defaultMaxSourceLines} 行。`,
        );
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('forbids_lint_and_type_suppression_comments_in_src', () => {
    // 纯函数自测：验证注释检出、多插值模板字符串/JSX 后注释不漏检、邮箱与字符串字面量不误报，以及 countFileLines 准确性
    const sample = [
      'const safe = "eslint-disable @ts-ignore";',
      '// contact foo@ts-ignore.com',
      '// eslint-disable-next-line @typescript-eslint/no-explicit-any',
      'const a = 1;',
      '/* @ts-ignore 临时绕过 */',
      'export const b = a + 1;',
    ].join('\n');
    expect(scanForbiddenComments('sample.ts', sample)).toEqual([
      { line: 3, token: 'eslint-disable-next-line' },
      { line: 5, token: '@ts-ignore' },
    ]);

    const tsxSample = [
      'export function Demo({ a, b }: { a: string; b: string }) {',
      '  const t = `${a} ${b}`;',
      "  const view = <div>It's // @ts-ignore {t}</div>;",
      '  // @ts-ignore',
      '  return view;',
      '}',
    ].join('\n');
    expect(scanForbiddenComments('sample.tsx', tsxSample)).toEqual([{ line: 4, token: '@ts-ignore' }]);

    const workTablePath = 'src/ui/table/work-table.tsx';
    const workTableContent = readFileSync(path.join(REPO_ROOT, workTablePath), 'utf8');
    const workTableWithIgnore = `${workTableContent}\n// @ts-ignore\n`;
    const workTableHits = scanForbiddenComments(workTablePath, workTableWithIgnore);
    expect(workTableHits).toEqual([{ line: countFileLines(workTableWithIgnore), token: '@ts-ignore' }]);

    expect(countFileLines('')).toBe(0);
    expect(countFileLines('a')).toBe(1);
    expect(countFileLines('a\n')).toBe(1);
    expect(countFileLines('a\nb')).toBe(2);
    expect(countFileLines('a\nb\n')).toBe(2);
    expect(countFileLines('a\r\nb\r\n')).toBe(2);

    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of tsFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const hits = scanForbiddenComments(relPath, content);
      for (const hit of hits) {
        violations.push(
          `${relPath}:${hit.line}：禁止在 src/ 中使用屏蔽注释 "${hit.token}"。请修复根本的类型或 Lint 问题，而非跳过静态检查。`,
        );
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('forbids_lint_and_type_suppression_comments_in_tests_and_scripts', () => {
    const violations: string[] = [];
    let checkedFiles = 0;

    for (const dir of ['tests', 'scripts'] as const) {
      const tsFiles = listFiles(dir, (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
      for (const relPath of tsFiles) {
        checkedFiles += 1;
        const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
        for (const hit of scanForbiddenComments(relPath, content)) {
          violations.push(
            `${relPath}:${hit.line}：禁止在 ${dir}/ 中使用屏蔽注释 "${hit.token}"。请修复根本的类型或 Lint 问题，而非跳过静态检查。`,
          );
        }
      }
    }

    expect(checkedFiles).toBeGreaterThan(0);
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_test_hygiene_across_tests', () => {
    const onlySample = [
      "import { describe, it, expect } from 'vitest';",
      "describe('demo', () => {",
      "  it.only('focused case', () => {",
      '    expect(1).toBe(1);',
      '  });',
      '});',
    ].join('\n');
    expect(scanTestHygiene('only.test.ts', onlySample)).toEqual([{ line: 3, kind: 'only', detail: 'it.only' }]);

    const unexplainedSkipSample = [
      "test.skip('no reason', () => { expect(1).toBe(1); });",
      'expect(1).toBe(1); // unrelated previous trailing comment',
      "test.skip('also unexplained', () => { expect(1).toBe(1); });",
      '//',
      "it.skip('empty comment', () => { expect(1).toBe(1); });",
    ].join('\n');
    expect(scanTestHygiene('skip-bad.test.ts', unexplainedSkipSample)).toEqual([
      { line: 1, kind: 'unexplained_skip', detail: 'test.skip' },
      { line: 3, kind: 'unexplained_skip', detail: 'test.skip' },
      { line: 5, kind: 'unexplained_skip', detail: 'it.skip' },
    ]);

    const explainedSkipSample = [
      '// 原因：等待依赖特性合入',
      "test.skip('preceding line comment', () => {});",
      "it.skip('same line comment', () => {}); // 原因：暂不支持",
      "describe.skip(/* 原因：环境限制 */ 'inline block comment', () => {});",
    ].join('\n');
    expect(scanTestHygiene('skip-ok.test.ts', explainedSkipSample)).toEqual([]);

    const noAssertionCaseSample = ["it('empty shell', () => {", '  const x = 1 + 1;', '  void x;', '});'].join('\n');
    const caseHits = scanTestHygiene('empty-case.test.ts', noAssertionCaseSample);
    expect(caseHits).toHaveLength(1);
    expect(caseHits[0]).toMatchObject({ line: 1, kind: 'no_assertions' });

    const emptyFileSample = 'export const helper = 1;\n';
    const fileHits = scanTestHygiene('empty-file.spec.ts', emptyFileSample);
    expect(fileHits).toHaveLength(1);
    expect(fileHits[0]).toMatchObject({ line: 1, kind: 'no_assertions' });

    const validTestsSample = [
      "it('uses expect', () => { expect(1).toBe(1); });",
      "it('uses fc.assert', () => { fc.assert(fc.property(fc.integer(), (n) => Number.isInteger(n))); });",
      "it('uses assert helper', async () => { await assertDatabaseInvariants(); });",
      "it('uses openapi helper', () => { assertMatchesOpenApi('list_projects', {}); });",
      'function verifyLocal() { expect(true).toBe(true); }',
      "it('uses local helper', () => { verifyLocal(); });",
    ].join('\n');
    expect(scanTestHygiene('valid.test.ts', validTestsSample)).toEqual([]);
    expect(scanTestHygiene('tests/support/helper.ts', 'export const x = 1;\n')).toEqual([]);

    const testFiles = listFiles('tests', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of testFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      for (const hit of scanTestHygiene(relPath, content)) {
        if (hit.kind === 'only') {
          violations.push(`${relPath}:${hit.line}：禁止提交 ${hit.detail}(...) 聚焦测试，请还原为完整测试执行。`);
        } else if (hit.kind === 'unexplained_skip') {
          violations.push(
            `${relPath}:${hit.line}：禁止提交未附带原因注释的 ${hit.detail}(...)，请在同/前一行补充明确原因注释。`,
          );
        } else {
          violations.push(
            `${relPath}:${hit.line}：测试缺少有效断言（${hit.detail}），请补充 expect(...)、fc.assert(...) 或领域断言调用。`,
          );
        }
      }
    }

    expect(testFiles.length).toBeGreaterThan(0);
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('blocks_banned_packages_in_package_json', () => {
    const baseline = loadRatchetBaseline();
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const bannedSet = new Set(baseline.bannedPackages);
    const bannedPrefixes = ['@mui/', '@chakra-ui/', '@arco-design/', '@emotion/'];
    const violations: string[] = [];

    const sections: Array<['dependencies' | 'devDependencies', Record<string, string> | undefined]> = [
      ['dependencies', pkg.dependencies],
      ['devDependencies', pkg.devDependencies],
    ];

    for (const [section, deps] of sections) {
      if (!deps) continue;
      for (const pkgName of Object.keys(deps)) {
        if (bannedSet.has(pkgName) || bannedPrefixes.some((prefix) => pkgName.startsWith(prefix))) {
          violations.push(
            `package.json (${section})：禁止引入受限依赖 "${pkgName}"。请使用项目既定底座（Tailwind v4、src/components/ui/*、pg、原语工具包），遵循 AGENTS.md 技术选型边界。`,
          );
        }
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('restricts_raw_transaction_usage_to_controlled_primitives_and_whitelist', () => {
    const directSample = [
      "import { db, transaction } from '../db';",
      'export async function run() {',
      '  void db;',
      '  return transaction(async (client) => client.query("select 1"));',
      '}',
    ].join('\n');
    expect(scanRawTransactionUsage('src/server/work-items/sample.ts', directSample)).toEqual([
      { line: 1, detail: "import { transaction } from '../db'" },
      { line: 4, detail: 'transaction()' },
    ]);

    const aliasSample = [
      "import { transaction as tx } from '@/server/db';",
      'export async function run() {',
      '  return tx(async (client) => client.query("select 1"));',
      '}',
    ].join('\n');
    expect(scanRawTransactionUsage('src/server/accounts/sample.ts', aliasSample)).toEqual([
      { line: 1, detail: "import { transaction as tx } from '@/server/db'" },
      { line: 3, detail: 'tx()' },
    ]);

    const namespaceSample = [
      "import * as dbMod from '../db';",
      'export async function run() {',
      '  return dbMod.transaction(async (client) => client.query("select 1"));',
      '}',
    ].join('\n');
    expect(scanRawTransactionUsage('src/server/work-items/ns.ts', namespaceSample)).toEqual([
      { line: 3, detail: 'dbMod.transaction()' },
    ]);

    const safeSample = [
      "import { db } from '../db';",
      "import { withProjectWriteTx } from '../projects/access';",
      'function transaction() { return 1; }',
      'const obj = { transaction: () => 2 };',
      'export async function run() {',
      '  void db;',
      '  void withProjectWriteTx;',
      '  return transaction() + obj.transaction();',
      '}',
    ].join('\n');
    expect(scanRawTransactionUsage('src/server/work-items/safe.ts', safeSample)).toEqual([]);

    function findStaleRawTransactionWhitelistEntries(
      whitelistEntries: readonly string[],
      readFileIfPresent: (relPath: string) => string | null,
    ): string[] {
      const staleViolations: string[] = [];
      for (const relPath of whitelistEntries) {
        const content = readFileIfPresent(relPath);
        if (content === null) {
          staleViolations.push(
            `${relPath}：tests/arch/ratchet-baseline.json 的 rawTransactionWhitelist 引用了不存在的文件。请移除该过期白名单条目以收紧棘轮。`,
          );
          continue;
        }
        const hits = scanRawTransactionUsage(relPath, content);
        if (hits.length === 0) {
          staleViolations.push(
            `${relPath}：tests/arch/ratchet-baseline.json 的 rawTransactionWhitelist 存在过期白名单条目（该文件已不再导入或调用裸 transaction）。请从白名单中移除以收紧棘轮。`,
          );
        }
      }
      return staleViolations;
    }

    const syntheticStaleViolations = findStaleRawTransactionWhitelistEntries(
      ['src/server/missing.ts', 'src/server/work-items/safe.ts', 'src/server/work-items/sample.ts'],
      (relPath) => {
        if (relPath === 'src/server/work-items/safe.ts') return safeSample;
        if (relPath === 'src/server/work-items/sample.ts') return directSample;
        return null;
      },
    );
    expect(syntheticStaleViolations).toHaveLength(2);
    expect(syntheticStaleViolations[0]).toContain('src/server/missing.ts');
    expect(syntheticStaleViolations[0]).toContain('不存在');
    expect(syntheticStaleViolations[1]).toContain('src/server/work-items/safe.ts');
    expect(syntheticStaleViolations[1]).toContain('过期白名单条目');

    const baseline = loadRatchetBaseline();
    const whitelist = new Set(baseline.rawTransactionWhitelist);
    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of tsFiles) {
      if (relPath === 'src/server/db.ts' || whitelist.has(relPath)) {
        continue;
      }
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const hits = scanRawTransactionUsage(relPath, content);
      for (const hit of hits) {
        violations.push(
          `${relPath}:${hit.line}：禁止在白名单之外直接使用裸 transaction（${hit.detail}）。请改用 withProjectWriteTx / withWorkspaceWriteTx / withWorkspaceAdminTx（定义于 src/server/projects/access.ts）。`,
        );
      }
    }

    violations.push(
      ...findStaleRawTransactionWhitelistEntries(baseline.rawTransactionWhitelist, (relPath) => {
        const absPath = path.join(REPO_ROOT, relPath);
        if (!existsSync(absPath) || !statSync(absPath).isFile()) {
          return null;
        }
        return readFileSync(absPath, 'utf8');
      }),
    );

    expect(tsFiles.length).toBeGreaterThan(0);
    expect(violations, violations.join('\n')).toEqual([]);
  });
});

describe("'use server' AST 安全守卫", () => {
  it('analyzes_server_action_direct_helper_and_missing_guards', () => {
    const serverActionSource = [
      "'use server';",
      '',
      'async function mutate() {',
      '  await requireSameOrigin();',
      '  await requireBusinessActor();',
      '}',
      '',
      'async function withActor() {',
      '  return mutate();',
      '}',
      '',
      'export async function directOk(id: string): Promise<void>;',
      'export async function directOk(id?: string): Promise<void> {',
      '  void id;',
      '  await requireSameOrigin();',
      '  await requirePageActor();',
      '}',
      '',
      'export async function wrappedOk() {',
      '  return withActor();',
      '}',
      '',
      'export const arrowMissingOrigin = async () => {',
      '  await requirePageActor();',
      '};',
      '',
      'export async function missingActor() {',
      '  await requireSameOrigin();',
      '}',
      '',
      'export async function uninvokedGuard() {',
      '  const neverCalled = async () => {',
      '    await requireSameOrigin();',
      '    await requirePageActor();',
      '  };',
      '  void neverCalled;',
      '}',
      '',
      'async function unguardedLocal() {',
      '  return 1;',
      '}',
      '',
      'export const aliasExport = unguardedLocal;',
      'export default unguardedLocal;',
    ].join('\n');

    const serverSourceFile = ts.createSourceFile(
      'synthetic-actions.ts',
      serverActionSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    expect(hasUseServerDirective(serverSourceFile)).toBe(true);

    const results = analyzeServerActionExports('synthetic-actions.ts', serverActionSource);
    const byName = new Map(results.map((item) => [item.name, item]));

    expect(byName.get('directOk')).toEqual({
      name: 'directOk',
      callsSameOrigin: true,
      callsActorGuard: true,
    });
    expect(byName.get('wrappedOk')).toEqual({
      name: 'wrappedOk',
      callsSameOrigin: true,
      callsActorGuard: true,
    });
    expect(byName.get('arrowMissingOrigin')).toEqual({
      name: 'arrowMissingOrigin',
      callsSameOrigin: false,
      callsActorGuard: true,
    });
    expect(byName.get('missingActor')).toEqual({
      name: 'missingActor',
      callsSameOrigin: true,
      callsActorGuard: false,
    });
    expect(byName.get('uninvokedGuard')).toEqual({
      name: 'uninvokedGuard',
      callsSameOrigin: false,
      callsActorGuard: false,
    });
    expect(byName.get('aliasExport')).toEqual({
      name: 'aliasExport',
      callsSameOrigin: false,
      callsActorGuard: false,
    });
    expect(byName.get('default')).toEqual({
      name: 'default',
      callsSameOrigin: false,
      callsActorGuard: false,
    });

    const defaultInlineSource = [
      "'use server';",
      'export default async () => {',
      '  await requireSameOrigin();',
      '  await requireBusinessActor();',
      '};',
    ].join('\n');
    expect(analyzeServerActionExports('default-inline.ts', defaultInlineSource)).toEqual([
      { name: 'default', callsSameOrigin: true, callsActorGuard: true },
    ]);

    const plainSourceFile = ts.createSourceFile(
      'plain.ts',
      'export async function helper() { return 1; }\n',
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    expect(hasUseServerDirective(plainSourceFile)).toBe(false);
  });

  it('enforces_same_origin_and_actor_guards_on_all_use_server_exports', () => {
    const baseline = loadRatchetBaseline();
    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];
    let checkedFiles = 0;

    for (const relPath of tsFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sourceFile = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKind);
      if (!hasUseServerDirective(sourceFile)) {
        continue;
      }

      checkedFiles += 1;
      const whitelistedActors = new Set(baseline.serverActionActorWhitelist[relPath] ?? []);
      const exportedActions = analyzeServerActionExports(relPath, content);

      for (const action of exportedActions) {
        if (!action.callsSameOrigin) {
          violations.push(
            `${relPath} -> ${action.name}()：'use server' 导出函数缺少同源校验。必须在函数体或其局部调用链（≤3 层）中调用 requireSameOrigin()，或通过 withProtectedAction / withProtectedForm 包装。`,
          );
        }
        if (!action.callsActorGuard && !whitelistedActors.has(action.name)) {
          violations.push(
            `${relPath} -> ${action.name}()：'use server' 导出函数缺少操作者鉴权。必须在函数体或其局部调用链（≤3 层）中调用 requireBusinessActor() / requirePageActor()，或通过 withProtectedAction / withProtectedForm 包装；若确属未登录/特殊认证入口，请经评审后登记到 tests/arch/ratchet-baseline.json 的 serverActionActorWhitelist。`,
          );
        }
      }
    }

    expect(checkedFiles).toBeGreaterThan(0);
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('restricts_use_server_directives_exclusively_to_src_actions', () => {
    const inlineSample = ts.createSourceFile(
      'src/app/inline-form.tsx',
      [
        'export function DemoForm() {',
        '  async function submit() {',
        "    'use server';",
        '    return 1;',
        '  }',
        '  return submit;',
        '}',
      ].join('\n'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    expect(findInlineUseServerDirectives(inlineSample)).toEqual([3]);

    const tsFiles = listFiles('src', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];
    let checkedFiles = 0;

    for (const relPath of tsFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sourceFile = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKind);

      for (const inlineLine of findInlineUseServerDirectives(sourceFile)) {
        violations.push(
          `${relPath}:${inlineLine}：禁止在函数体内使用内联 'use server' 指令。请将 Server Action 提取为 src/actions/*.ts 顶层导出，并通过 withProtectedAction / withProtectedForm 统一鉴权。`,
        );
      }

      if (!hasUseServerDirective(sourceFile)) {
        continue;
      }

      checkedFiles += 1;
      if (!relPath.startsWith('src/actions/')) {
        violations.push(
          `${relPath}：检测到 'use server' 指令位于 src/actions/ 之外。所有 Server Action 必须集中在 src/actions/ 目录下统一维护与鉴权。`,
        );
      }
    }

    expect(checkedFiles).toBeGreaterThan(0);
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_one_to_one_action_permission_matrix_registration', () => {
    const validAuthTiers = new Set([
      'public-auth',
      'self-user',
      'workspace-admin',
      'project-read',
      'project-write',
      'project-admin',
      'project-or-workspace-admin',
    ]);
    const validArchivedPolicies = new Set(['reject', 'allow', 'n/a']);

    function findRegistryViolations(
      actualExportsByFile: Record<string, readonly string[]>,
      registeredMatrix: Record<string, Record<string, ActionPermissionEntry>>,
    ): string[] {
      const violations: string[] = [];
      const actualFiles = Object.keys(actualExportsByFile).sort();
      const registeredFiles = Object.keys(registeredMatrix).sort();

      for (const relPath of actualFiles) {
        const registeredEntries = registeredMatrix[relPath];
        const actualActions = [...(actualExportsByFile[relPath] ?? [])].sort();
        if (!registeredEntries) {
          violations.push(
            `${relPath}：检测到新的 'use server' 动作文件，尚未登记到 tests/support/action-permission-matrix.ts。请为导出动作（${actualActions.join(', ')}）登记 authTier、archivedPolicy 与 domainTarget，并在 tests/integration/permission-matrix.test.ts 补充权限验证。`,
          );
          continue;
        }

        for (const actionName of actualActions) {
          const entry = registeredEntries[actionName];
          if (!entry) {
            violations.push(
              `${relPath} -> ${actionName}()：导出动作漏登记于 tests/support/action-permission-matrix.ts。请补充 { authTier, archivedPolicy, domainTarget } 声明并在 tests/integration/permission-matrix.test.ts 覆盖其权限档位。`,
            );
            continue;
          }
          if (
            !validAuthTiers.has(entry.authTier) ||
            !validArchivedPolicies.has(entry.archivedPolicy) ||
            !entry.domainTarget.trim()
          ) {
            violations.push(
              `${relPath} -> ${actionName}()：tests/support/action-permission-matrix.ts 中的登记字段无效（authTier=${String(entry.authTier)}，archivedPolicy=${String(entry.archivedPolicy)}，domainTarget=${String(entry.domainTarget)}）。`,
            );
          }
        }

        const actualSet = new Set(actualActions);
        for (const registeredName of Object.keys(registeredEntries).sort()) {
          if (!actualSet.has(registeredName)) {
            violations.push(
              `${relPath} -> ${registeredName}()：tests/support/action-permission-matrix.ts 存在已删除或未导出的过期动作键。请删除多余登记项以保持 1:1 对齐。`,
            );
          }
        }
      }

      const actualFileSet = new Set(actualFiles);
      for (const relPath of registeredFiles) {
        if (!actualFileSet.has(relPath)) {
          const staleActions = Object.keys(registeredMatrix[relPath] ?? {}).sort();
          violations.push(
            `${relPath}：tests/support/action-permission-matrix.ts 存在已删除或不含 'use server' 的过期文件键（${staleActions.join(', ')}）。请移除该过期条目。`,
          );
        }
      }

      return violations;
    }

    const syntheticActual: Record<string, string[]> = {
      'src/actions/demo.ts': ['keepAction', 'missingAction'],
      'src/actions/unregistered.ts': ['newAction'],
    };
    const syntheticRegistry: Record<string, Record<string, ActionPermissionEntry>> = {
      'src/actions/demo.ts': {
        keepAction: { authTier: 'project-read', archivedPolicy: 'allow', domainTarget: 'src/server/demo.ts#keep' },
        staleAction: { authTier: 'project-write', archivedPolicy: 'reject', domainTarget: 'src/server/demo.ts#stale' },
      },
      'src/actions/deleted.ts': {
        removedAction: {
          authTier: 'project-admin',
          archivedPolicy: 'reject',
          domainTarget: 'src/server/deleted.ts#rm',
        },
      },
    };
    const syntheticViolations = findRegistryViolations(syntheticActual, syntheticRegistry);
    expect(syntheticViolations.some((v) => v.includes('missingAction') && v.includes('漏登记'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('src/actions/unregistered.ts') && v.includes('尚未登记'))).toBe(
      true,
    );
    expect(syntheticViolations.some((v) => v.includes('staleAction') && v.includes('过期'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('src/actions/deleted.ts') && v.includes('过期'))).toBe(true);

    const actionFiles = listFiles('src/actions', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const actualExportsByFile: Record<string, string[]> = {};
    for (const relPath of actionFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      const scriptKind = relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sourceFile = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKind);
      if (!hasUseServerDirective(sourceFile)) {
        continue;
      }
      actualExportsByFile[relPath] = analyzeServerActionExports(relPath, content).map((item) => item.name);
    }

    expect(Object.keys(actualExportsByFile).length).toBeGreaterThan(0);
    const violations = findRegistryViolations(actualExportsByFile, ACTION_PERMISSION_MATRIX);
    expect(violations, violations.join('\n')).toEqual([]);
  });
});

describe('6 层单向依赖 DAG 与无环守卫', () => {
  it('classifies_type_only_vs_value_imports_accurately', () => {
    const sample = [
      "import type { A } from './x';",
      "import { type A, type B } from './x';",
      "import { type A, b } from './x';",
      "import A from './x';",
      "export type { A } from './x';",
      "export { a } from './x';",
    ].join('\n');

    const sourceFile = ts.createSourceFile('sample.ts', sample, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const decls = sourceFile.statements.filter(
      (stmt): stmt is ts.ImportDeclaration | ts.ExportDeclaration =>
        ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt),
    );

    expect(decls).toHaveLength(6);
    expect(decls.map((decl) => classifyImportKind(decl))).toEqual(['type', 'type', 'value', 'value', 'type', 'value']);
  });

  it('enforces_unidirectional_six_layer_dag_and_zero_cross_layer_cycles', () => {
    expect(
      findCrossLayerCycles([
        {
          from: 'src/ui/a.ts',
          to: 'src/server/b.ts',
          fromLayer: 'ui',
          toLayer: 'server',
          specifier: '@/server/b',
          isTypeOnly: false,
          line: 1,
        },
        {
          from: 'src/server/b.ts',
          to: 'src/ui/a.ts',
          fromLayer: 'server',
          toLayer: 'ui',
          specifier: '@/ui/a',
          isTypeOnly: false,
          line: 1,
        },
      ]),
    ).toEqual([['server', 'ui', 'server']]);

    const edges = collectInternalDependencyEdges(REPO_ROOT);
    expect(edges.length).toBeGreaterThan(0);

    const violations: string[] = [];

    const allowedValueTargets: Record<Layer, ReadonlySet<Layer>> = {
      lib: new Set<Layer>(),
      shared: new Set<Layer>(),
      components: new Set<Layer>(['lib']),
      server: new Set<Layer>(['shared']),
      actions: new Set<Layer>(['server', 'shared']),
      ui: new Set<Layer>(['actions', 'components', 'shared', 'lib']),
      app: new Set<Layer>(['lib', 'shared', 'components', 'server', 'actions', 'ui']),
    };

    for (const edge of edges) {
      if (edge.fromLayer === edge.toLayer) {
        continue;
      }

      if (edge.fromLayer === 'app' && edge.to === 'src/server/db.ts') {
        violations.push(
          `${edge.from}:${edge.line} -> ${edge.to}（${edge.specifier}）：禁止 app 层直接依赖 src/server/db.ts。请在 src/server/* 中封装领域查询或事务后调用。`,
        );
        continue;
      }

      if (edge.fromLayer === 'ui' && edge.toLayer === 'server') {
        if (!edge.isTypeOnly) {
          violations.push(
            `${edge.from}:${edge.line} -> ${edge.to}（${edge.specifier}）：禁止 ui 层运行时值导入 server 层模块。如需共享类型请改用 import type，或将纯契约迁至 src/shared/；如需服务端行为请经 src/actions/ 调用。`,
          );
        }
        continue;
      }

      const allowedTargets = allowedValueTargets[edge.fromLayer];
      if (!allowedTargets.has(edge.toLayer)) {
        const importKindLabel = edge.isTypeOnly ? '类型导入' : '值导入';
        violations.push(
          `${edge.from}:${edge.line} -> ${edge.to}（${edge.specifier}）：禁止跨层依赖 ${edge.fromLayer} -> ${edge.toLayer}（${importKindLabel}）。请遵守 6 层单向依赖矩阵，将共享纯逻辑下沉至 src/shared/ 或改走上层允许的调用链。`,
        );
      }
    }

    const forbiddenSharedExternal = (specifier: string) =>
      specifier === 'next' ||
      specifier.startsWith('next/') ||
      specifier === 'react' ||
      specifier.startsWith('react/') ||
      specifier === 'react-dom' ||
      specifier.startsWith('react-dom/') ||
      specifier === 'pg' ||
      specifier.startsWith('pg/');

    const forbiddenServerExternal = (specifier: string) =>
      specifier === 'next' ||
      specifier.startsWith('next/') ||
      specifier === 'react' ||
      specifier.startsWith('react/') ||
      specifier === 'react-dom' ||
      specifier.startsWith('react-dom/');

    for (const leafDir of ['src/shared', 'src/lib']) {
      for (const relPath of listFiles(leafDir, (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'))) {
        const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
        for (const ext of collectExternalImports(relPath, content)) {
          if (forbiddenSharedExternal(ext.specifier)) {
            violations.push(
              `${relPath}:${ext.line}：${leafDir} 必须保持框架与数据库无关，禁止导入外部包 "${ext.specifier}"。请移除该依赖或将框架相关逻辑移至上层目录。`,
            );
          }
        }
      }
    }

    for (const relPath of listFiles('src/server', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'))) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      for (const ext of collectExternalImports(relPath, content)) {
        if (forbiddenServerExternal(ext.specifier)) {
          violations.push(
            `${relPath}:${ext.line}：src/server 必须保持纯服务端领域层，禁止导入框架渲染/路由包 "${ext.specifier}"。请将 Next.js/React 相关调用保留在 src/actions/ 或 src/app/。`,
          );
        }
      }
    }

    expect(collectExternalImports('src/app/demo.ts', "export async function f() { return import('pg'); }")).toEqual([
      { specifier: 'pg', isTypeOnly: false, line: 1 },
    ]);

    const nonServerDbDirs = ['src/app', 'src/ui', 'src/actions', 'src/components'];
    for (const dir of nonServerDbDirs) {
      for (const relPath of listFiles(dir, (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'))) {
        const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
        for (const ext of collectExternalImports(relPath, content)) {
          if (ext.specifier === 'pg' || ext.specifier.startsWith('pg/')) {
            violations.push(
              `${relPath}:${ext.line}：禁止在 ${dir}/ 中直接导入数据库驱动 "${ext.specifier}"（含动态 import）。请在 src/server/* 中封装数据库访问。`,
            );
          }
        }
      }
    }

    const runtimeCycles = findCrossLayerCycles(edges.filter((edge) => !edge.isTypeOnly));
    for (const cycle of runtimeCycles) {
      violations.push(
        `检测到跨层运行时循环依赖：${cycle.join(' -> ')}。请拆分共享契约到 src/shared/ 或消除逆向引用以保持 6 层无环 DAG。`,
      );
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_zero_file_level_runtime_cycles_across_src', () => {
    expect(
      findFileRuntimeCycles([
        {
          from: 'src/server/a.ts',
          to: 'src/server/b.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './b',
          isTypeOnly: false,
          line: 1,
        },
        {
          from: 'src/server/b.ts',
          to: 'src/server/a.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './a',
          isTypeOnly: false,
          line: 1,
        },
      ]),
    ).toEqual([['src/server/a.ts', 'src/server/b.ts', 'src/server/a.ts']]);

    expect(
      findFileRuntimeCycles([
        {
          from: 'src/server/a.ts',
          to: 'src/server/b.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './b',
          isTypeOnly: false,
          line: 1,
        },
        {
          from: 'src/server/b.ts',
          to: 'src/server/c.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './c',
          isTypeOnly: false,
          line: 1,
        },
        {
          from: 'src/server/c.ts',
          to: 'src/server/a.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './a',
          isTypeOnly: false,
          line: 1,
        },
      ]),
    ).toEqual([['src/server/a.ts', 'src/server/b.ts', 'src/server/c.ts', 'src/server/a.ts']]);

    expect(
      findFileRuntimeCycles([
        {
          from: 'src/server/a.ts',
          to: 'src/server/b.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './b',
          isTypeOnly: true,
          line: 1,
        },
        {
          from: 'src/server/b.ts',
          to: 'src/server/a.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './a',
          isTypeOnly: true,
          line: 1,
        },
        {
          from: 'src/server/c.ts',
          to: 'src/server/d.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './d',
          isTypeOnly: false,
          line: 1,
        },
        {
          from: 'src/server/d.ts',
          to: 'src/server/c.ts',
          fromLayer: 'server',
          toLayer: 'server',
          specifier: './c',
          isTypeOnly: true,
          line: 1,
        },
      ]),
    ).toEqual([]);

    const edges = collectInternalDependencyEdges(REPO_ROOT);
    expect(edges.length).toBeGreaterThan(0);

    const fileCycles = findFileRuntimeCycles(edges);
    const violations = fileCycles.map(
      (cycle) =>
        `检测到文件级运行时循环依赖：${cycle.join(' -> ')}。请将共享契约、校验或无状态 helper 抽离到独立叶子模块，或改用 import type 以保持全仓文件级无环。`,
    );

    expect(violations, violations.join('\n')).toEqual([]);
  });
});

describe('OpenAPI 3.1 契约守卫与三方对齐', () => {
  it('aligns_openapi_operations_with_read_model_and_mcp_tools', () => {
    const openApiOps = [...listOpenApiOperationIds()].sort();
    const readModelOps = Object.keys(readInputs).sort();

    expect(
      openApiOps,
      `docs/api/openapi.yaml 的 operationId 集合必须与 src/server/integrations/read-model.ts 的 readInputs 严格一致`,
    ).toEqual(readModelOps);

    const mcpPath = path.join(REPO_ROOT, 'src/server/integrations/mcp.ts');
    const mcpContent = readFileSync(mcpPath, 'utf8');
    const mcpSourceFile = ts.createSourceFile(
      'src/server/integrations/mcp.ts',
      mcpContent,
      ts.ScriptTarget.Latest,
      true,
    );

    let importsReadInputs = false;
    let registersFromReadInputs = false;
    const descriptionKeys: string[] = [];

    const visit = (node: ts.Node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === './read-model' &&
        node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings)
      ) {
        for (const el of node.importClause.namedBindings.elements) {
          if (el.name.text === 'readInputs') {
            importsReadInputs = true;
          }
        }
      }

      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'descriptions' &&
        node.initializer &&
        ts.isObjectLiteralExpression(node.initializer)
      ) {
        for (const prop of node.initializer.properties) {
          if (ts.isPropertyAssignment(prop)) {
            if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
              descriptionKeys.push(prop.name.text);
            }
          }
        }
      }

      if (ts.isForOfStatement(node)) {
        const exprText = node.expression.getText(mcpSourceFile);
        const bodyText = node.statement.getText(mcpSourceFile);
        if (exprText.includes('Object.keys(readInputs)') && bodyText.includes('server.registerTool(')) {
          registersFromReadInputs = true;
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(mcpSourceFile);

    expect(importsReadInputs, 'src/server/integrations/mcp.ts 必须从 ./read-model 导入 readInputs').toBe(true);
    expect(
      registersFromReadInputs,
      'src/server/integrations/mcp.ts 必须基于 Object.keys(readInputs) 统一注册 MCP 工具',
    ).toBe(true);
    expect(
      [...descriptionKeys].sort(),
      'src/server/integrations/mcp.ts 的 descriptions 键集合必须与 readInputs 严格一致',
    ).toEqual(readModelOps);
  });

  it('rejects_undocumented_extra_fields_on_closed_openapi_schemas', () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const itemId = '22222222-2222-4222-8222-222222222222';
    const statusId = '33333333-3333-4333-8333-333333333333';

    const validProjectsPayload = {
      items: [
        {
          id: projectId,
          code: 'DEMO',
          name: '示例项目',
          url: `http://127.0.0.1:3000/projects/${projectId}`,
        },
      ],
    };
    expect(validateOpenApiResponse('list_projects', validProjectsPayload).valid).toBe(true);

    const leakedProjectRoot = {
      ...validProjectsPayload,
      email: 'leak@example.com',
    };
    const rootResult = validateOpenApiResponse('list_projects', leakedProjectRoot);
    expect(rootResult.valid).toBe(false);
    expect(rootResult.errors.length).toBeGreaterThan(0);

    const leakedProjectItem = {
      items: [
        {
          ...validProjectsPayload.items[0],
          email: 'leak@example.com',
        },
      ],
    };
    const projectItemResult = validateOpenApiResponse('list_projects', leakedProjectItem);
    expect(projectItemResult.valid).toBe(false);
    expect(projectItemResult.errors.length).toBeGreaterThan(0);

    const validItemsPayload = {
      projectId,
      scope: { kind: 'backlog' },
      items: [
        {
          id: itemId,
          projectId,
          number: 1,
          shortNumber: 'DEMO-1',
          title: '封闭契约测试工作项',
          type: 'task',
          statusId,
          statusCategory: 'unstarted',
          assignee: null,
          priority: 'normal',
          startDate: null,
          dueDate: null,
          estimateDays: null,
          scope: { kind: 'backlog' },
          parentId: null,
          childProgress: null,
          checklistProgress: { completed: 0, total: 0 },
          customFields: [],
          archivedAt: null,
          createdAt: '2026-12-07T00:00:00.000Z',
          url: `http://127.0.0.1:3000/projects/${projectId}/items/${itemId}`,
        },
      ],
      nextCursor: null,
    };
    expect(validateOpenApiResponse('list_items', validItemsPayload).valid).toBe(true);

    const leakedWorkItem = {
      ...validItemsPayload,
      items: [
        {
          ...validItemsPayload.items[0],
          description: 'secret',
        },
      ],
    };
    const workItemResult = validateOpenApiResponse('list_items', leakedWorkItem);
    expect(workItemResult.valid).toBe(false);
    expect(workItemResult.errors.length).toBeGreaterThan(0);
  });

  it('forbids_sensitive_fields_in_readonly_integration_layer', () => {
    const leakSample = [
      'export function projectUser(u: { email: string; login: string; passwordHash: string }) {',
      '  return {',
      '    email: u.email,',
      '    login: u.login,',
      '    passwordHash: u.passwordHash,',
      "    description: 'secret-desc',",
      '  };',
      '}',
      'export function shorthandLeak(email: string, tokenHash: string, secret: string) {',
      '  return { email, tokenHash, secret };',
      '}',
      'export async function queryLeak(db: { query: (sql: string) => Promise<unknown> }, id: string) {',
      '  await db.query("SELECT id, password_hash FROM users");',
      '  return db.query(`SELECT id, token_hash FROM api_tokens WHERE id = ${id}`);',
      '}',
    ].join('\n');
    expect(scanReadModelSensitiveLeaks('read-model-leak.ts', leakSample)).toEqual([
      { line: 3, kind: 'forbidden_key', token: 'email' },
      { line: 4, kind: 'forbidden_key', token: 'login' },
      { line: 5, kind: 'forbidden_key', token: 'passwordHash' },
      { line: 6, kind: 'forbidden_key', token: 'description' },
      { line: 10, kind: 'forbidden_key', token: 'email' },
      { line: 10, kind: 'forbidden_key', token: 'tokenHash' },
      { line: 10, kind: 'forbidden_key', token: 'secret' },
      { line: 13, kind: 'forbidden_sql_column', token: 'password_hash' },
      { line: 14, kind: 'forbidden_sql_column', token: 'token_hash' },
    ]);

    const mcpSample = [
      'server.registerTool(',
      '  name,',
      '  {',
      '    description: descriptions[name],',
      '    inputSchema: readInputs[name],',
      '  },',
      '  async () => ({',
      "    structuredContent: { description: 'leak-in-payload' },",
      '  }),',
      ');',
    ].join('\n');
    expect(scanReadModelSensitiveLeaks('src/server/integrations/mcp.ts', mcpSample)).toEqual([
      { line: 8, kind: 'forbidden_key', token: 'description' },
    ]);

    const targetFiles = [
      'src/server/integrations/read-model.ts',
      'src/server/integrations/mcp.ts',
      'src/app/api/mcp/route.ts',
      ...listFiles('src/app/api/v1', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx')),
    ];
    expect(targetFiles.length).toBeGreaterThanOrEqual(4);

    const violations: string[] = [];
    for (const relPath of targetFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      for (const hit of scanReadModelSensitiveLeaks(relPath, content)) {
        if (hit.kind === 'forbidden_key') {
          violations.push(
            `${relPath}:${hit.line}：只读集成层禁止返回或构造敏感/禁止字段 "${hit.token}"，请严格遵守脱敏与 OpenAPI 封闭契约。`,
          );
        } else {
          violations.push(`${relPath}:${hit.line}：只读集成层禁止出现直接查询敏感列 "${hit.token}" 的 SQL 片段。`);
        }
      }
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });
});

const REQUIRED_CAPABILITY_DOMAINS = [
  'auth-access',
  'project-lifecycle',
  'work-items-hierarchy',
  'table-views',
  'board-workflow',
  'collaboration-comments',
  'analytics-workload',
  'readonly-api-mcp',
  'cli-ops',
] as const;

const VALID_SEED_SCENARIOS = new Set(['default', 'complex-workspace', 'archived-project']);

interface CapabilityEntry {
  name: string;
  description: string;
  sourcePaths: string[];
  unitTests: string[];
  integrationTests: string[];
  e2eTests: string[];
  routes: string[];
  seedScenario: string;
}

interface CapabilityMapDocument {
  version?: number;
  capabilities: Record<string, CapabilityEntry>;
}

function validateCapabilityEntry(
  domain: string,
  entry: CapabilityEntry,
  pathExists: (relPath: string) => boolean,
  violations: string[],
): void {
  if (typeof entry.name !== 'string' || entry.name.trim().length === 0) {
    violations.push(`能力域 "${domain}" 的 name 必须是非空中文名称。`);
  }
  if (typeof entry.description !== 'string' || entry.description.trim().length === 0) {
    violations.push(`能力域 "${domain}" 的 description 必须是非空说明。`);
  }
  if (!VALID_SEED_SCENARIOS.has(entry.seedScenario)) {
    violations.push(
      `能力域 "${domain}" 的 seedScenario "${String(entry.seedScenario)}" 无效，仅支持 default / complex-workspace / archived-project。`,
    );
  }
  if (
    !Array.isArray(entry.routes) ||
    entry.routes.length === 0 ||
    entry.routes.some((r) => typeof r !== 'string' || !r.trim())
  ) {
    violations.push(`能力域 "${domain}" 的 routes 必须是非空路由字符串数组。`);
  }

  const pathLists = [
    ['sourcePaths', entry.sourcePaths, true],
    ['unitTests', entry.unitTests, false],
    ['integrationTests', entry.integrationTests, false],
    ['e2eTests', entry.e2eTests, false],
  ] as const;

  for (const [fieldName, list, requireNonEmpty] of pathLists) {
    if (!Array.isArray(list)) {
      violations.push(`能力域 "${domain}" 的 ${fieldName} 必须是数组。`);
      continue;
    }
    if (requireNonEmpty && list.length === 0) {
      violations.push(`能力域 "${domain}" 的 ${fieldName} 不能为空。`);
    }
    for (const relPath of list) {
      if (typeof relPath !== 'string' || !relPath.trim()) {
        violations.push(`能力域 "${domain}" 的 ${fieldName} 包含空路径。`);
        continue;
      }
      if (!pathExists(relPath)) {
        violations.push(`能力域 "${domain}" (${fieldName}) 引用了不存在的路径：${relPath}`);
      }
    }
  }

  const totalTests =
    (Array.isArray(entry.unitTests) ? entry.unitTests.length : 0) +
    (Array.isArray(entry.integrationTests) ? entry.integrationTests.length : 0) +
    (Array.isArray(entry.e2eTests) ? entry.e2eTests.length : 0);
  if (totalTests === 0) {
    violations.push(`能力域 "${domain}" 至少需要关联 1 个单测、集成测试或 E2E 测试文件。`);
  }
}

function validateCapabilityMapDocument(
  doc: unknown,
  actualIntegrationTests: readonly string[],
  actualE2eTests: readonly string[],
  pathExists: (relPath: string) => boolean,
): string[] {
  const violations: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return ['tests/capability-map.json 顶层必须是 JSON 对象。'];
  }
  const capabilities = (doc as Partial<CapabilityMapDocument>).capabilities;
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    return ['tests/capability-map.json 缺少 capabilities 对象字段。'];
  }

  const allowedDomains = new Set<string>(REQUIRED_CAPABILITY_DOMAINS);
  const ownedIntegration = new Set<string>();
  const ownedE2e = new Set<string>();

  for (const domain of REQUIRED_CAPABILITY_DOMAINS) {
    const entry = capabilities[domain];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      violations.push(`tests/capability-map.json 缺少必需能力域 "${domain}"。`);
      continue;
    }

    validateCapabilityEntry(domain, entry, pathExists, violations);

    if (Array.isArray(entry.integrationTests)) {
      for (const rel of entry.integrationTests) ownedIntegration.add(rel);
    }
    if (Array.isArray(entry.e2eTests)) {
      for (const rel of entry.e2eTests) ownedE2e.add(rel);
    }
  }

  for (const domain of Object.keys(capabilities).sort()) {
    if (allowedDomains.has(domain)) {
      continue;
    }
    violations.push(
      `tests/capability-map.json 存在未知能力域键 "${domain}"。仅允许 9 大标准能力域（${REQUIRED_CAPABILITY_DOMAINS.join(', ')}），请合并至既有能力域或同步更新 REQUIRED_CAPABILITY_DOMAINS。`,
    );
    const extraEntry = capabilities[domain];
    if (extraEntry && typeof extraEntry === 'object' && !Array.isArray(extraEntry)) {
      validateCapabilityEntry(domain, extraEntry, pathExists, violations);
    }
  }

  for (const relPath of actualIntegrationTests) {
    if (!ownedIntegration.has(relPath)) {
      violations.push(
        `${relPath}：未归属任何能力域。请在 tests/capability-map.json 对应能力域的 integrationTests 中登记。`,
      );
    }
  }
  for (const relPath of actualE2eTests) {
    if (!ownedE2e.has(relPath)) {
      violations.push(`${relPath}：未归属任何能力域。请在 tests/capability-map.json 对应能力域的 e2eTests 中登记。`);
    }
  }

  return violations;
}

describe('能力地图新鲜度与全测试归属守卫', () => {
  it('validates_capability_map_paths_and_complete_test_ownership', () => {
    const syntheticViolations = validateCapabilityMapDocument(
      {
        capabilities: {
          'auth-access': {
            name: '认证与权限',
            description: '登录与权限校验',
            sourcePaths: ['src/missing.ts'],
            unitTests: [],
            integrationTests: [],
            e2eTests: [],
            routes: ['/login'],
            seedScenario: 'default',
          },
          'unknown-extra-domain': {
            name: '额外未知域',
            description: '未登记能力域',
            sourcePaths: ['src/missing.ts'],
            unitTests: ['tests/unit/a.test.ts'],
            integrationTests: ['tests/integration/unowned.test.ts'],
            e2eTests: [],
            routes: ['/extra'],
            seedScenario: 'default',
          },
        },
      },
      ['tests/integration/unowned.test.ts'],
      ['tests/e2e/unowned.spec.ts'],
      () => false,
    );
    expect(syntheticViolations.some((v) => v.includes('缺少必需能力域'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('unknown-extra-domain') && v.includes('未知能力域'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('src/missing.ts'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('tests/integration/unowned.test.ts'))).toBe(true);
    expect(syntheticViolations.some((v) => v.includes('tests/e2e/unowned.spec.ts'))).toBe(true);

    const mapPath = path.join(REPO_ROOT, 'tests/capability-map.json');
    expect(existsSync(mapPath), '缺少 tests/capability-map.json，请建立 9 大能力域映射表。').toBe(true);

    const parsed = JSON.parse(readFileSync(mapPath, 'utf8')) as unknown;
    const integrationFiles = listFiles('tests/integration', (rel) => rel.endsWith('.test.ts'));
    const e2eFiles = listFiles('tests/e2e', (rel) => rel.endsWith('.spec.ts'));
    const isExistingFile = (relPath: string) => {
      const absPath = path.join(REPO_ROOT, relPath);
      return existsSync(absPath) && statSync(absPath).isFile();
    };

    const violations = validateCapabilityMapDocument(parsed, integrationFiles, e2eFiles, isExistingFile);
    expect(violations, violations.join('\n')).toEqual([]);
  });
});

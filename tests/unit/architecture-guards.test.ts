import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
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
  testTimeoutOverrides: Record<string, string[]>;
}

function loadRatchetBaseline(): RatchetBaseline {
  const baselinePath = path.join(REPO_ROOT, 'tests/arch/ratchet-baseline.json');
  return JSON.parse(readFileSync(baselinePath, 'utf8')) as RatchetBaseline;
}

// 单用例级超时覆盖与跳过/放慢标记：会绕过全局超时与用例覆盖，必须在 testTimeoutOverrides 中登记
const TEST_TIMEOUT_OVERRIDE_PATTERNS: readonly RegExp[] = [
  /^\s*\}\s*,\s*\d[\d_]{2,}\s*\)/g,
  /\b(?:test|testInfo)\.(?:setTimeout|slow)\s*\([^)]*\)/g,
  /\b(?:it|test|describe)(?:\.\w+)*\(\s*[^,]+,\s*\{[^}]*\btimeout\s*:\s*[\w.]+/g,
  /\b(?:it|test|describe)\.(?:skip|fixme|only|todo|skipIf|runIf)\b/g,
];

function scanTestTimeoutOverrides(content: string): string[] {
  const hits: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    for (const pattern of TEST_TIMEOUT_OVERRIDE_PATTERNS) {
      for (const match of line.matchAll(pattern)) hits.push(match[0].replace(/\s+/g, ' ').trim());
    }
  }
  return hits.sort();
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

  it('locks_per_test_timeout_overrides_and_skips_to_baseline', () => {
    expect(
      scanTestTimeoutOverrides(
        [
          "it('a', async () => {",
          '}, 60_000);',
          'test.setTimeout(120_000);',
          "it('b', { timeout: 9000 }, async () => {});",
          "test.skip('c', async () => {});",
          'await new Promise((r) => setTimeout(r, 40));',
          "await locator.waitFor({ state: 'visible', timeout: 15_000 });",
        ].join('\n'),
      ),
    ).toEqual(["it('b', { timeout: 9000", 'test.setTimeout(120_000)', 'test.skip', '}, 60_000)']);

    const baseline = loadRatchetBaseline().testTimeoutOverrides;
    const selfPath = 'tests/unit/architecture-guards.test.ts';
    const files = listFiles('tests', (rel) => /\.(?:ts|tsx)$/.test(rel) && rel !== selfPath);
    const violations: string[] = [];
    for (const relPath of files) {
      const actual = scanTestTimeoutOverrides(readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
      const expected = [...(baseline[relPath] ?? [])].sort();
      if (JSON.stringify(actual) === JSON.stringify(expected)) continue;
      violations.push(
        `${relPath}：单用例超时/跳过标记与基线不一致（实际 ${JSON.stringify(actual)}，基线 ${JSON.stringify(expected)}）。` +
          '新增或调大属于放宽基线：必须先征得用户同意，再登记到 tests/arch/ratchet-baseline.json 的 testTimeoutOverrides 并在 PR 正文列出；优先修复慢的根因。已删除的请同步移除登记以收紧棘轮。',
      );
    }
    for (const relPath of Object.keys(baseline)) {
      if (!files.includes(relPath))
        violations.push(`${relPath}：testTimeoutOverrides 引用了不存在的文件，请移除该过期条目。`);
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

describe('OpenAPI 3.1 契约守卫与只读模型对齐', () => {
  it('aligns_openapi_operations_with_read_model', () => {
    const openApiOps = [...listOpenApiOperationIds()].sort();
    const readModelOps = Object.keys(readInputs).sort();

    expect(
      openApiOps,
      `docs/api/openapi.yaml 的 operationId 集合必须与 src/server/integrations/read-model.ts 的 readInputs 严格一致`,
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
          blockedByCount: 0,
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

    const validLinksPayload = {
      projectId,
      itemId,
      items: [
        {
          id: statusId,
          linkType: 'blocks',
          direction: 'blocked_by',
          target: {
            id: statusId,
            number: 1,
            shortNumber: 'DEMO-1',
            title: '前置依赖项',
            type: 'task',
            statusId,
            statusCategory: 'unstarted',
            scope: { kind: 'backlog' },
            archivedAt: null,
            url: `http://127.0.0.1:3000/projects/${projectId}/items/${statusId}`,
          },
          createdAt: '2026-12-10T01:00:00.000Z',
        },
      ],
    };
    expect(validateOpenApiResponse('list_item_links', validLinksPayload).valid).toBe(true);

    const leakedLinkTarget = {
      ...validLinksPayload,
      items: [
        {
          ...validLinksPayload.items[0],
          target: {
            ...validLinksPayload.items[0].target,
            description: 'secret',
          },
        },
      ],
    };
    const linkTargetResult = validateOpenApiResponse('list_item_links', leakedLinkTarget);
    expect(linkTargetResult.valid).toBe(false);
    expect(linkTargetResult.errors.length).toBeGreaterThan(0);
  });

  it('enforces_non_modal_default_on_select_and_dropdown_menu_primitives', () => {
    const guardedPrimitives = [
      {
        rel: 'src/components/ui/select.tsx',
        exportName: 'Select',
        rawPrimitive: 'SelectPrimitive.Root',
      },
      {
        rel: 'src/components/ui/dropdown-menu.tsx',
        exportName: 'DropdownMenu',
        rawPrimitive: 'MenuPrimitive.Root',
      },
    ];

    for (const item of guardedPrimitives) {
      const source = readFileSync(path.join(REPO_ROOT, item.rel), 'utf8');
      expect(
        source,
        `${item.rel} 禁止裸透传 ${item.rawPrimitive}（Base UI 默认 modal=true 会阻塞外部控件点击）`,
      ).not.toMatch(
        new RegExp(`export\\s+const\\s+${item.exportName}\\s*=\\s*${item.rawPrimitive.replace('.', '\\.')}`),
      );
      expect(source, `${item.rel} 的 ${item.exportName} 必须默认设置 modal = false`).toMatch(/modal\s*=\s*false/);
    }
  });

  it('enforces_fixed_position_method_default_on_positioner_primitives', () => {
    const uiFiles = listFiles('src/components/ui', (rel) => rel.endsWith('.tsx'));
    const positionerFiles = uiFiles.filter((rel) =>
      readFileSync(path.join(REPO_ROOT, rel), 'utf8').includes('.Positioner'),
    );
    expect(positionerFiles.length).toBeGreaterThanOrEqual(5);

    for (const rel of positionerFiles) {
      const source = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(
        source,
        `${rel} 的 Positioner 必须默认设置 positionMethod = 'fixed'（Base UI 默认 absolute 在滚动容器内会撑出页面双滚动条）`,
      ).toMatch(/positionMethod\s*=\s*'fixed'/);
      expect(source, `${rel} 必须将 positionMethod 透传给 Positioner`).toMatch(/positionMethod=\{positionMethod\}/);
    }
  });

  it('enforces_immediate_close_release_on_positioner_primitives', () => {
    const uiFiles = listFiles('src/components/ui', (rel) => rel.endsWith('.tsx'));
    const positionerFiles = uiFiles.filter((rel) =>
      readFileSync(path.join(REPO_ROOT, rel), 'utf8').includes('.Positioner'),
    );
    expect(positionerFiles.length).toBeGreaterThanOrEqual(5);

    const requiredClasses = [
      'data-[closed]:pointer-events-none',
      'data-[ending-style]:opacity-0',
      'data-[ending-style]:transition-none',
    ];
    for (const rel of positionerFiles) {
      const source = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const cls of requiredClasses) {
        expect(source, `${rel} 必须包含关闭防残留类 ${cls}`).toContain(cls);
      }
    }
  });
});

describe('CI 速度与测试隔离棘轮守卫', () => {
  const PLAYWRIGHT_PKG_PATTERN = /^(?:@playwright\/|playwright(?:\/|$))/;

  it('forbids_playwright_in_integration_tests', () => {
    const integrationFiles = listFiles('tests/integration', (rel) => rel.endsWith('.ts') || rel.endsWith('.tsx'));
    const violations: string[] = [];

    for (const relPath of integrationFiles) {
      const content = readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      for (const imp of collectExternalImports(relPath, content)) {
        if (PLAYWRIGHT_PKG_PATTERN.test(imp.specifier)) {
          violations.push(
            `${relPath}:${imp.line}：集成测试禁止引入 ${imp.specifier}。浏览器相关用例请放在 tests/e2e/*.spec.ts，以保持 CI integration job 与 Playwright 彻底解耦。`,
          );
        }
      }

      const sourceFile = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.arguments.length >= 1) {
          const arg = node.arguments[0];
          const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
          const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
          if ((isDynamicImport || isRequire) && ts.isStringLiteral(arg) && PLAYWRIGHT_PKG_PATTERN.test(arg.text)) {
            const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
            violations.push(
              `${relPath}:${line}：集成测试禁止动态引入 ${arg.text}。浏览器相关用例请放在 tests/e2e/*.spec.ts。`,
            );
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('enforces_ci_playwright_isolation_and_zero_apt_on_cache_hit', () => {
    const ciPath = path.join(REPO_ROOT, '.github/workflows/ci.yml');
    const ciDoc = parseYaml(readFileSync(ciPath, 'utf8')) as {
      jobs?: Record<
        string,
        {
          steps?: Array<{
            name?: string;
            if?: string;
            uses?: string;
            run?: string;
            with?: Record<string, unknown>;
          }>;
        }
      >;
    };

    const integrationSteps = ciDoc.jobs?.integration?.steps ?? [];
    const integrationPlaywrightSteps = integrationSteps.filter((step) => {
      const blob = JSON.stringify(step).toLowerCase();
      return blob.includes('playwright');
    });
    expect(
      integrationPlaywrightSteps,
      '.github/workflows/ci.yml 的 integration job 禁止安装或缓存 Playwright（浏览器测试应归入 e2e job）',
    ).toEqual([]);

    const e2eSteps = ciDoc.jobs?.e2e?.steps ?? [];
    const cacheStep = e2eSteps.find(
      (step) =>
        typeof step.uses === 'string' &&
        step.uses.startsWith('actions/cache@') &&
        String(step.with?.path ?? '').includes('ms-playwright'),
    );
    expect(cacheStep, 'e2e job 必须通过 actions/cache 同时缓存 Playwright 浏览器与中文字体目录').toBeDefined();
    const cachedPaths = String(cacheStep?.with?.path ?? '');
    expect(cachedPaths).toContain('~/.cache/ms-playwright');
    expect(cachedPaths).toContain('~/.local/share/fonts');

    const cacheHitSteps = e2eSteps.filter(
      (step) => typeof step.if === 'string' && step.if.includes("cache-hit == 'true'"),
    );
    expect(cacheHitSteps.length, 'e2e job 必须显式配置缓存命中后的快速验证步骤').toBeGreaterThan(0);

    for (const step of cacheHitSteps) {
      const runScript = step.run ?? '';
      if (runScript.includes('install-deps')) {
        expect(
          runScript,
          'e2e 缓存命中分支禁止无条件运行 playwright install-deps（避免 apt 镜像限速抖动）；仅允许在 ldd 检测到缺失共享库或缺少缓存中文字体时回退安装',
        ).toContain('ldd');
        expect(runScript).toContain('not found');
        expect(runScript).toContain('wqy-zenhei.ttc');
        expect(runScript.trim()).not.toMatch(/^npx\s+playwright\s+install-deps\b/);
      }
    }
  });
});

describe('PR Commit 卫生三道卡点守卫', () => {
  it('enforces_pr_commit_hygiene_across_npm_pre_push_and_ci', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.['check:pr-commits'], 'package.json 必须保留 check:pr-commits 唯一校验入口').toBe(
      'tsx scripts/check-pr-commits.ts',
    );

    const prePushPath = path.join(REPO_ROOT, '.husky/pre-push');
    expect(existsSync(prePushPath), '.husky/pre-push 必须存在，在推送特性分支前拦截未整理的过程提交').toBe(true);
    const prePushContent = readFileSync(prePushPath, 'utf8');
    expect(prePushContent).toContain('npm run check:pr-commits');

    const ciDoc = parseYaml(readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')) as {
      jobs?: Record<
        string,
        {
          steps?: Array<{
            if?: string;
            run?: string;
          }>;
        }
      >;
    };
    const staticSteps = ciDoc.jobs?.['static-and-unit']?.steps ?? [];
    const prCommitStep = staticSteps.find(
      (step) =>
        typeof step.if === 'string' &&
        step.if.includes("github.event_name == 'pull_request'") &&
        typeof step.run === 'string' &&
        step.run.includes('npm run check:pr-commits'),
    );
    expect(
      prCommitStep,
      '.github/workflows/ci.yml 的 static-and-unit job 必须在 pull_request 事件执行 npm run check:pr-commits',
    ).toBeDefined();
  });
});

describe('Next.js 类型产物隔离与 tsconfig.json 忽略目录一致性守卫', () => {
  it('enforces_next_type_cache_isolation_and_tsconfig_exclude_sync', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const buildScript = pkg.scripts?.build ?? '';
    const typecheckScript = pkg.scripts?.typecheck ?? '';

    const buildMatch = buildScript.match(/^([\s\S]+?)\s*&&\s*next build\b/);
    expect(
      buildMatch,
      'package.json 的 build 脚本必须在 next build 前清理陈旧的 .next/dev/types，避免路由删除/迁移后触发 TS2307',
    ).not.toBeNull();
    expect(
      buildScript,
      'package.json 的 build 脚本不得依赖 scripts/ 文件（Dockerfile build 阶段仅拷贝 src/）',
    ).not.toMatch(/\bscripts\//);

    const typecheckMatch = typecheckScript.match(/^([\s\S]+?)\s*&&\s*next typegen\s*&&\s*tsc --noEmit\b/);
    expect(
      typecheckMatch,
      'package.json 的 typecheck 脚本必须在 next typegen && tsc --noEmit 前清理陈旧的 .next/dev/types',
    ).not.toBeNull();

    for (const [scriptName, cleanupPrefix] of [
      ['build', buildMatch![1]],
      ['typecheck', typecheckMatch![1]],
    ] as const) {
      const tmpDir = mkdtempSync(path.join(tmpdir(), `kanban-next-types-guard-${scriptName}-`));
      try {
        const staleDir = path.join(tmpDir, '.next', 'dev', 'types');
        mkdirSync(staleDir, { recursive: true });
        writeFileSync(path.join(staleDir, 'validator.ts'), 'export {};\n', 'utf8');

        execSync(cleanupPrefix, { cwd: tmpDir, stdio: 'pipe' });
        expect(
          existsSync(staleDir),
          `package.json 的 ${scriptName} 清理前缀必须实际删除非空的 .next/dev/types 目录`,
        ).toBe(false);

        // 幂等性校验：.next/dev/types 不存在时再次执行也不得报错
        expect(() => execSync(cleanupPrefix, { cwd: tmpDir, stdio: 'pipe' })).not.toThrow();
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    const eslintConfig = readFileSync(path.join(REPO_ROOT, 'eslint.config.mjs'), 'utf8');
    const ignoresMatch = eslintConfig.match(/globalIgnores\(\[([\s\S]*?)\]\)/);
    expect(ignoresMatch, 'eslint.config.mjs 应包含 globalIgnores([...]) 配置').not.toBeNull();

    const nonDotIgnoredDirs = Array.from(ignoresMatch![1].matchAll(/['"]([^'"]+)['"]/g))
      .map((match) => match[1])
      .filter((entry) => entry.endsWith('/') && !entry.startsWith('.'))
      .map((entry) => entry.slice(0, -1));
    expect(nonDotIgnoredDirs.length).toBeGreaterThan(0);

    const tsconfig = JSON.parse(readFileSync(path.join(REPO_ROOT, 'tsconfig.json'), 'utf8')) as {
      exclude?: string[];
    };
    const tsconfigExcludes = new Set(tsconfig.exclude ?? []);
    const missingFromTsconfig = nonDotIgnoredDirs.filter((dir) => !tsconfigExcludes.has(dir));
    expect(
      missingFromTsconfig,
      `tsconfig.json 的 exclude 缺少 eslint globalIgnores 中的非点号目录（易导致本地/产物 .ts 被 tsc 误扫）: ${missingFromTsconfig.join(', ')}`,
    ).toEqual([]);
  });
});

describe('SQL 参数类型推断与 Action 契约校验守卫', () => {
  it('blocks_untyped_case_parameter_branches_in_server_sql', () => {
    const serverFiles = listFiles('src/server', (file) => file.endsWith('.ts'));
    const pattern = /\bcase\b(?:\s+when\b[^`";]*?\bthen\s+\$\d+(?!::))+(?:\s+else\s+(?:\$\d+(?!::)|null))?\s+end\b/gi;
    const violations: string[] = [];

    // 校验正则本身可捕获单引号条件、无 ELSE / ELSE NULL 及多分支，且放行显式类型标注或具类型列兜底
    expect("case when kind='a' then $2 else $3 end".match(pattern)).toHaveLength(1);
    expect('case when $2 then $3 end'.match(pattern)).toHaveLength(1);
    expect('case when $2 then $3 else null end'.match(pattern)).toHaveLength(1);
    expect('case when id=$2 then $3::int else $4::int end'.match(pattern)).toBeNull();
    expect('case when $3 then $4 else description end'.match(pattern)).toBeNull();

    for (const rel of serverFiles) {
      const content = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const match of content.matchAll(pattern)) {
        const line = content.slice(0, match.index ?? 0).split(/\r?\n/).length;
        violations.push(`${rel}:${line} -> ${match[0].replace(/\s+/g, ' ').trim()}`);
      }
    }

    expect(
      violations,
      'PostgreSQL 会将全分支均为未标注类型占位符（或 NULL）的 CASE 推导为 text，赋值到非 text 列会抛 42804；请显式标注类型（如 $3::int / $4::int）',
    ).toEqual([]);
  });

  it('blocks_raw_zod_parse_in_server_actions', () => {
    const actionFiles = listFiles('src/actions', (file) => file.endsWith('.ts'));
    const pattern = /(?<![\w$])(?!(?:JSON|Date|URL)\b)[\w$)]+\.parse\(/g;
    const violations: string[] = [];

    // 校验正则覆盖 *Schema.parse、schema.parse、z.enum(...).parse，同时放行 JSON/Date/URL.parse
    expect("tokenScopeSchema.parse(raw) z.enum(['a']).parse(x) schema.parse(y)".match(pattern)).toHaveLength(3);
    expect('JSON.parse(a) Date.parse(b) URL.parse(c)'.match(pattern)).toBeNull();

    for (const rel of actionFiles) {
      const content = readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const match of content.matchAll(pattern)) {
        const line = content.slice(0, match.index ?? 0).split(/\r?\n/).length;
        violations.push(`${rel}:${line} -> ${match[0]}`);
      }
    }

    expect(
      violations,
      'src/actions/* 应使用 @/shared/contracts 的 parse(schema, value) 将校验失败转为 DomainError("invalid")，避免直接抛出原始 ZodError',
    ).toEqual([]);
  });
});

describe('CI 流水线并发与时长基线守卫', () => {
  interface WorkflowJobSpec {
    'timeout-minutes'?: number;
    strategy?: {
      matrix?: Record<string, unknown>;
    };
  }

  interface WorkflowSpec {
    on?: Record<string, unknown> | string[] | string;
    jobs?: Record<string, WorkflowJobSpec>;
  }

  function valuesEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function countExpandedJobs(job: WorkflowJobSpec): number {
    const matrix = job.strategy?.matrix;
    if (!matrix) return 1;

    const dimensionEntries = Object.entries(matrix).filter(
      (entry): entry is [string, unknown[]] =>
        entry[0] !== 'include' && entry[0] !== 'exclude' && Array.isArray(entry[1]),
    );
    const excludes = Array.isArray(matrix.exclude)
      ? (matrix.exclude.filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object'),
        ) as Array<Record<string, unknown>>)
      : [];
    const includes = Array.isArray(matrix.include)
      ? (matrix.include.filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object'),
        ) as Array<Record<string, unknown>>)
      : [];

    if (dimensionEntries.length === 0) {
      return Math.max(1, includes.length);
    }

    let combos: Array<Record<string, unknown>> = [{}];
    for (const [key, values] of dimensionEntries) {
      combos = combos.flatMap((combo) => values.map((value) => ({ ...combo, [key]: value })));
    }

    if (excludes.length > 0) {
      combos = combos.filter(
        (combo) =>
          !excludes.some((rule) => Object.entries(rule).every(([key, value]) => valuesEqual(combo[key], value))),
      );
    }

    const dimensionKeys = new Set(dimensionEntries.map(([key]) => key));
    for (const inc of includes) {
      const incDimensionEntries = Object.entries(inc).filter(([key]) => dimensionKeys.has(key));
      const matchedExisting =
        incDimensionEntries.length > 0 &&
        combos.some((combo) => incDimensionEntries.every(([key, value]) => valuesEqual(combo[key], value)));
      if (!matchedExisting) {
        combos.push({ ...inc });
      }
    }

    return combos.length;
  }

  function triggersOnPullRequest(onField: WorkflowSpec['on']): boolean {
    if (typeof onField === 'string') return onField === 'pull_request';
    if (Array.isArray(onField)) return onField.includes('pull_request');
    if (onField && typeof onField === 'object') return 'pull_request' in onField;
    return false;
  }

  it('counts_matrix_expansions_and_pr_triggers_accurately', () => {
    expect(countExpandedJobs({})).toBe(1);
    expect(
      countExpandedJobs({
        strategy: {
          matrix: {
            shard: [1, 2, 3],
            include: [
              { shard: 1, extra: 'tag' }, // 命中已有维度组合，不新增 Job
              { shard: 4, extra: 'new' }, // 新增组合，+1 Job
            ],
          },
        },
      }),
    ).toBe(4);
    expect(
      countExpandedJobs({
        strategy: {
          matrix: {
            os: ['ubuntu', 'macos'],
            node: [22, 24],
            exclude: [
              { os: 'macos' }, // 一次排除 2 个组合
              { os: 'windows', node: 20 }, // 命中 0 个组合
            ],
          },
        },
      }),
    ).toBe(2);
    expect(
      countExpandedJobs({
        strategy: {
          matrix: {
            include: [{ shard: 1 }, { shard: 2 }],
          },
        },
      }),
    ).toBe(2);

    expect(triggersOnPullRequest('pull_request')).toBe(true);
    expect(triggersOnPullRequest('push')).toBe(false);
    expect(triggersOnPullRequest(['push', 'pull_request'])).toBe(true);
    expect(triggersOnPullRequest(['push'])).toBe(false);
    expect(triggersOnPullRequest({ pull_request: { types: ['opened'] } })).toBe(true);
    expect(triggersOnPullRequest({ push: { branches: ['main'] } })).toBe(false);
  });

  it('enforces_ci_max_20_jobs_and_3_minute_per_job_timeout_baseline', () => {
    const MAX_CONCURRENT_JOBS = 20;
    const MAX_JOB_TIMEOUT_MINUTES = 3;

    const workflowFiles = listFiles('.github/workflows', (file) => file.endsWith('.yml') || file.endsWith('.yaml'));
    expect(workflowFiles.length).toBeGreaterThan(0);

    let prTotalJobs = 0;
    for (const rel of workflowFiles) {
      const parsed = parseYaml(readFileSync(path.join(REPO_ROOT, rel), 'utf8')) as WorkflowSpec;
      const jobs = parsed.jobs ?? {};
      const expandedCount = Object.values(jobs).reduce((sum, job) => sum + countExpandedJobs(job), 0);
      expect(
        expandedCount,
        `${rel} 展开 matrix 后的总 Job 数（${expandedCount}）不得超过基线上限 ${MAX_CONCURRENT_JOBS}`,
      ).toBeLessThanOrEqual(MAX_CONCURRENT_JOBS);

      for (const [jobId, job] of Object.entries(jobs)) {
        const timeoutMinutes = job['timeout-minutes'];
        expect(
          typeof timeoutMinutes === 'number' && Number.isFinite(timeoutMinutes) && timeoutMinutes > 0,
          `${rel} 的 Job "${jobId}" 必须显式配置正数 timeout-minutes`,
        ).toBe(true);
        expect(
          timeoutMinutes,
          `${rel} 的 Job "${jobId}" 的 timeout-minutes（${timeoutMinutes}）不得超过单个任务基线上限 ${MAX_JOB_TIMEOUT_MINUTES} 分钟`,
        ).toBeLessThanOrEqual(MAX_JOB_TIMEOUT_MINUTES);
      }

      if (triggersOnPullRequest(parsed.on)) {
        prTotalJobs += expandedCount;
      }
    }

    expect(
      prTotalJobs,
      `pull_request 触发的所有 workflow 合计总 Job 数（${prTotalJobs}）不得超过基线上限 ${MAX_CONCURRENT_JOBS}`,
    ).toBeLessThanOrEqual(MAX_CONCURRENT_JOBS);
  });
});

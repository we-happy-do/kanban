import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertIsolatedIntegrationTestDb,
  buildStrykerArgs,
  filterMutationReport,
  formatMutationSummary,
  parseMutateArgs,
  resolveChangedFiles,
  selectMutationTargets,
} from '../../scripts/mutate-diff';

describe('mutate-diff', () => {
  const tempRepos: string[] = [];

  afterEach(() => {
    while (tempRepos.length > 0) {
      const dir = tempRepos.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
  it('parses_cli_flags_and_defaults', () => {
    expect(parseMutateArgs([])).toEqual({
      scope: 'unit',
      threshold: 75,
    });

    expect(
      parseMutateArgs(['--since', 'main', '--files', 'a.ts,b.ts', '--scope', 'integration', '--threshold', '80']),
    ).toEqual({
      since: 'main',
      files: ['a.ts', 'b.ts'],
      scope: 'integration',
      threshold: 80,
    });

    expect(parseMutateArgs(['--since=origin/main', '--files=src/a.ts, src/b.ts', '--threshold=90'])).toEqual({
      since: 'origin/main',
      files: ['src/a.ts', 'src/b.ts'],
      scope: 'unit',
      threshold: 90,
    });

    expect(() => parseMutateArgs(['--scope', 'e2e'])).toThrow(/scope/);
    expect(() => parseMutateArgs(['--threshold', '105'])).toThrow(/threshold|阈值/);
    expect(() => parseMutateArgs(['--unknown'])).toThrow(/未知参数/);
  });

  it('filters_unit_vs_integration_mutation_targets', () => {
    const changedFiles = [
      './src/shared/quick-filters.ts',
      'src/shared/quick-filters.ts',
      'src/lib/dev-config.ts',
      'src/server/reporting/capacity-math.ts',
      'src/server/reporting/interpolation.ts',
      'src/server/reporting/timezone.ts',
      'src/server/work-items/template-definition.ts',
      'src/server/cursor.ts',
      'src/ui/reporting/summary.ts',
      'src/ui/board/board.tsx',
      'src/ui/workspace/toast.ts',
      'src/server/work-items/commands.ts',
      'src/server/projects/lifecycle.ts',
      'src/server/db.ts',
      'src/actions/project.ts',
      'src/app/projects/page.tsx',
      'docs/verification-workflow.md',
      'tests/unit/quick-filters.test.ts',
    ];

    expect(selectMutationTargets(changedFiles, 'unit')).toEqual([
      'src/shared/quick-filters.ts',
      'src/lib/dev-config.ts',
      'src/server/reporting/capacity-math.ts',
      'src/server/reporting/interpolation.ts',
      'src/server/reporting/timezone.ts',
      'src/server/work-items/template-definition.ts',
      'src/server/cursor.ts',
      'src/ui/reporting/summary.ts',
    ]);

    expect(selectMutationTargets(changedFiles, 'integration')).toEqual([
      'src/server/reporting/capacity-math.ts',
      'src/server/reporting/interpolation.ts',
      'src/server/reporting/timezone.ts',
      'src/server/work-items/template-definition.ts',
      'src/server/cursor.ts',
      'src/server/work-items/commands.ts',
      'src/server/projects/lifecycle.ts',
      'src/server/db.ts',
    ]);
  });

  it('handles_empty_target_list_gracefully', () => {
    expect(selectMutationTargets([], 'unit')).toEqual([]);
    expect(selectMutationTargets([], 'integration')).toEqual([]);
    expect(
      selectMutationTargets(['docs/README.md', 'src/ui/board/board.tsx', 'tests/unit/quick-filters.test.ts'], 'unit'),
    ).toEqual([]);
    expect(
      selectMutationTargets(['docs/README.md', 'src/shared/quick-filters.ts', 'src/ui/board/board.tsx'], 'integration'),
    ).toEqual([]);
  });

  it('formats_survived_mutants_in_chinese_and_evaluates_threshold', () => {
    const sampleReport = {
      schemaVersion: '2',
      files: {
        'src/shared/quick-filters.ts': {
          language: 'ts',
          source: [
            "import { z } from 'zod';",
            'export function parseQuickFilters(raw?: string) {',
            "  if (typeof raw !== 'string' || !raw) return [];",
            '  return raw.split(",");',
            '}',
          ].join('\n'),
          mutants: [
            {
              id: 'm1',
              mutatorName: 'BooleanLiteral',
              replacement: '[]',
              status: 'Killed',
              location: { start: { line: 3, column: 46 }, end: { line: 3, column: 48 } },
            },
            {
              id: 'm2',
              mutatorName: 'MethodExpression',
              replacement: 'raw',
              status: 'Killed',
              location: { start: { line: 4, column: 10 }, end: { line: 4, column: 24 } },
            },
            {
              id: 'm3',
              mutatorName: 'EqualityOperator',
              replacement: "typeof raw === 'string'",
              status: 'Timeout',
              location: { start: { line: 3, column: 7 }, end: { line: 3, column: 29 } },
            },
            {
              id: 'm4',
              mutatorName: 'ConditionalExpression',
              replacement: 'false',
              status: 'Survived',
              location: { start: { line: 3, column: 7 }, end: { line: 3, column: 38 } },
            },
          ],
        },
      },
    };

    const passResult = formatMutationSummary(sampleReport, 75);
    expect(passResult.score).toBe(75);
    expect(passResult.passed).toBe(true);
    expect(passResult.survivedCount).toBe(1);
    expect(passResult.markdown).toContain('变异测试汇总');
    expect(passResult.markdown).toContain('击杀率：75%');
    expect(passResult.markdown).toContain('src/shared/quick-filters.ts:3');
    expect(passResult.markdown).toContain('ConditionalExpression');
    expect(passResult.markdown).toContain('存活');

    const failResult = formatMutationSummary(sampleReport, 80);
    expect(failResult.score).toBe(75);
    expect(failResult.passed).toBe(false);
    expect(failResult.markdown).toContain('未达标');

    const uncoveredReport = {
      files: {
        'src/lib/demo.ts': {
          mutants: [
            { mutatorName: 'BlockStatement', status: 'Killed', location: { start: { line: 1, column: 1 } } },
            { mutatorName: 'UnaryOperator', status: 'NoCoverage', location: { start: { line: 9, column: 3 } } },
          ],
        },
      },
    };
    const uncoveredResult = formatMutationSummary(uncoveredReport, 75);
    expect(uncoveredResult.score).toBe(50);
    expect(uncoveredResult.passed).toBe(false);
    expect(uncoveredResult.survivedCount).toBe(1);
    expect(uncoveredResult.markdown).toContain('src/lib/demo.ts:9');
    expect(uncoveredResult.markdown).toContain('UnaryOperator');
    expect(uncoveredResult.markdown).toContain('未覆盖');
  });

  it('builds_stryker_args_with_project_filter_and_serial_integration', () => {
    const unitArgs = buildStrykerArgs(['src/shared/quick-filters.ts', 'src/lib/dev-config.ts'], 'unit');
    expect(unitArgs).toContain('run');
    expect(unitArgs).toContain('--mutate');
    expect(unitArgs).toContain('src/shared/quick-filters.ts,src/lib/dev-config.ts');
    expect(unitArgs).toContain('--testFiles');
    expect(unitArgs).toContain('tests/unit/**/*.test.ts');
    expect(unitArgs).toContain('--incrementalFile');
    expect(unitArgs).toContain('.stryker-tmp/incremental-unit.json');
    expect(unitArgs).not.toContain('--concurrency');

    const integrationArgs = buildStrykerArgs(['src/server/work-items/commands.ts'], 'integration');
    expect(integrationArgs).toContain('--mutate');
    expect(integrationArgs).toContain('src/server/work-items/commands.ts');
    expect(integrationArgs).toContain('--testFiles');
    expect(integrationArgs).toContain('tests/integration/**/*.test.ts');
    expect(integrationArgs).toContain('--incrementalFile');
    expect(integrationArgs).toContain('.stryker-tmp/incremental-integration.json');
    expect(integrationArgs).toContain('--concurrency');
    expect(integrationArgs).toContain('1');
  });

  it('filters_out_unrelated_historical_files_when_target_files_specified', () => {
    const incrementalPollutedReport = {
      schemaVersion: '2',
      files: {
        'src/shared/historical.ts': {
          language: 'ts',
          source: 'export const legacy = (x: number) => x + 1;\n',
          mutants: [
            {
              id: 'h1',
              mutatorName: 'ArithmeticOperator',
              replacement: 'x - 1',
              status: 'Survived',
              location: { start: { line: 1, column: 38 }, end: { line: 1, column: 43 } },
            },
            {
              id: 'h2',
              mutatorName: 'BlockStatement',
              replacement: '{}',
              status: 'NoCoverage',
              location: { start: { line: 1, column: 38 }, end: { line: 1, column: 43 } },
            },
          ],
        },
        'src/shared/current.ts': {
          language: 'ts',
          source: 'export const ok = (n: number) => n > 0;\n',
          mutants: [
            {
              id: 'c1',
              mutatorName: 'EqualityOperator',
              status: 'Killed',
              location: { start: { line: 1, column: 34 } },
            },
            { id: 'c2', mutatorName: 'BooleanLiteral', status: 'Killed', location: { start: { line: 1, column: 34 } } },
            { id: 'c3', mutatorName: 'BlockStatement', status: 'Killed', location: { start: { line: 1, column: 34 } } },
            {
              id: 'c4',
              mutatorName: 'ConditionalExpression',
              replacement: 'true',
              status: 'Survived',
              location: { start: { line: 1, column: 34 }, end: { line: 1, column: 39 } },
            },
          ],
        },
      },
    };

    // 兼容两参调用（未指定目标列表时保留全量报告统计）
    const unfiltered = formatMutationSummary(incrementalPollutedReport, 75);
    expect(unfiltered.score).toBe(50);
    expect(unfiltered.passed).toBe(false);
    expect(unfiltered.survivedCount).toBe(3);

    // 传入本次目标文件列表后，历史文件变异体不得污染评分、存活计数或明细输出
    const diffOnly = formatMutationSummary(incrementalPollutedReport, 75, ['./src/shared/current.ts']);
    expect(diffOnly.score).toBe(75);
    expect(diffOnly.passed).toBe(true);
    expect(diffOnly.survivedCount).toBe(1);
    expect(diffOnly.markdown).toContain('src/shared/current.ts:1');
    expect(diffOnly.markdown).toContain('ConditionalExpression');
    expect(diffOnly.markdown).not.toContain('src/shared/historical.ts');
    expect(diffOnly.markdown).not.toContain('ArithmeticOperator');

    const filteredReport = filterMutationReport(incrementalPollutedReport, ['src/shared/current.ts']);
    expect(Object.keys(filteredReport.files)).toEqual(['src/shared/current.ts']);
  });

  it('excludes_deleted_ts_files_from_git_diff', () => {
    const repoDir = mkdtempSync(path.join(tmpdir(), 'mutate-diff-git-'));
    tempRepos.push(repoDir);

    const git = (...args: string[]) => {
      const res = spawnSync('git', args, { cwd: repoDir, encoding: 'utf8' });
      if (res.status !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
      }
      return res.stdout.trim();
    };

    const writeRepoFile = (relPath: string, content: string) => {
      const absPath = path.join(repoDir, relPath);
      mkdirSync(path.dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, 'utf8');
    };

    git('init', '-b', 'main');
    git('config', 'user.name', 'Test User');
    git('config', 'user.email', 'test@example.com');

    writeRepoFile('src/shared/keep.ts', 'export const keep = 1;\n');
    writeRepoFile('src/shared/remove-later.ts', 'export const removeLater = 2;\n');
    writeRepoFile('src/shared/modified.ts', 'export const modified = 1;\n');
    git('add', '.');
    git('commit', '-m', 'init');
    git('branch', 'base');

    // Commit 2: 修改一个文件并删除另一个文件
    writeRepoFile('src/shared/modified.ts', 'export const modified = 2;\n');
    git('add', 'src/shared/modified.ts');
    git('rm', 'src/shared/remove-later.ts');
    git('commit', '-m', 'modify one and delete one');

    expect(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir)).toEqual(['src/shared/modified.ts']);
    expect(resolveChangedFiles({ since: 'base', scope: 'unit', threshold: 75 }, repoDir)).toEqual([
      'src/shared/modified.ts',
    ]);

    // 工作区仅删除一个已提交文件（未暂存或已暂存）时，不应返回已删除文件也不应回退到上一提交
    rmSync(path.join(repoDir, 'src/shared/keep.ts'));
    expect(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir)).toEqual([]);
    git('rm', 'src/shared/keep.ts');
    expect(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir)).toEqual([]);
    expect(selectMutationTargets(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir), 'unit')).toEqual([]);
    git('commit', '-m', 'delete keep only');

    // 最近一次提交（HEAD~1...HEAD）仅删除 .ts 文件且工作区干净时，应优雅跳过（返回空数组）
    expect(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir)).toEqual([]);
    expect(selectMutationTargets(resolveChangedFiles({ scope: 'unit', threshold: 75 }, repoDir), 'unit')).toEqual([]);
  });

  it('rejects_missing_explicit_files_and_formats_chinese_integration_db_error', () => {
    const repoDir = mkdtempSync(path.join(tmpdir(), 'mutate-missing-files-'));
    tempRepos.push(repoDir);
    mkdirSync(path.join(repoDir, 'src/shared'), { recursive: true });
    writeFileSync(path.join(repoDir, 'src/shared/exists.ts'), 'export const x = 1;\n', 'utf8');

    expect(resolveChangedFiles({ files: ['src/shared/exists.ts'], scope: 'unit', threshold: 75 }, repoDir)).toEqual([
      'src/shared/exists.ts',
    ]);
    expect(() =>
      resolveChangedFiles(
        { files: ['src/shared/exists.ts', 'src/shared/typo-missing.ts'], scope: 'unit', threshold: 75 },
        repoDir,
      ),
    ).toThrow(/目标文件不存在.*typo-missing\.ts/);

    const prevTestDb = process.env.TEST_DATABASE_URL;
    delete process.env.TEST_DATABASE_URL;
    try {
      expect(() => assertIsolatedIntegrationTestDb()).toThrow(/必须设置 TEST_DATABASE_URL/);
    } finally {
      if (prevTestDb === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = prevTestDb;
    }
  });
});

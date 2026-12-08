import { describe, expect, it } from 'vitest';
import {
  buildStrykerArgs,
  formatMutationSummary,
  parseMutateArgs,
  selectMutationTargets,
} from '../../scripts/mutate-diff';

describe('mutate-diff', () => {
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
    expect(unitArgs).not.toContain('--concurrency');

    const integrationArgs = buildStrykerArgs(['src/server/work-items/commands.ts'], 'integration');
    expect(integrationArgs).toContain('--mutate');
    expect(integrationArgs).toContain('src/server/work-items/commands.ts');
    expect(integrationArgs).toContain('--testFiles');
    expect(integrationArgs).toContain('tests/integration/**/*.test.ts');
    expect(integrationArgs).toContain('--concurrency');
    expect(integrationArgs).toContain('1');
  });
});

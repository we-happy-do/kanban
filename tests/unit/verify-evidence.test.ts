import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMutateCommandArgs,
  collectLiveDbAndSqlProbe,
  parseVerifyEvidenceArgs,
  parseVitestCheckCounts,
  renderEvidenceMarkdown,
  resolveImpactedCapabilities,
  runCoreIntegrationVerification,
  runVerifyEvidenceCli,
  type CapabilityMap,
  type EvidenceSummary,
} from '../../scripts/verify-evidence';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function loadRealCapabilityMap(): CapabilityMap {
  const raw = readFileSync(path.join(REPO_ROOT, 'tests/capability-map.json'), 'utf8');
  return JSON.parse(raw) as CapabilityMap;
}

describe('verify-evidence', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('maps_changed_files_to_impacted_capabilities', () => {
    const capabilityMap = loadRealCapabilityMap();

    const impacted = resolveImpactedCapabilities(
      ['src/server/reporting/workload.ts', './src/actions/project-lifecycle.ts'],
      capabilityMap,
    );

    expect([...impacted].sort()).toEqual(['analytics-workload', 'project-lifecycle']);

    expect(resolveImpactedCapabilities(['docs/verification-workflow.md'], capabilityMap)).toEqual([]);
    expect(resolveImpactedCapabilities(['tests/integration/mcp.test.ts'], capabilityMap)).toEqual(['readonly-api-mcp']);
  });

  it('renders_human_readable_chinese_evidence_markdown', () => {
    const summary: EvidenceSummary = {
      generatedAt: '2026-12-08T14:00:00.000Z',
      gitRef: 'feat/high-trust-verification (abc1234)',
      sinceRef: 'main',
      overallPassed: true,
      changedFiles: ['src/server/reporting/workload.ts', 'src/actions/project-lifecycle.ts'],
      impactedCapabilities: [
        {
          id: 'project-lifecycle',
          name: '项目全生命周期与配置',
          description: '项目创建、配置克隆、收藏置顶、归档与物理删除。',
          unitTests: ['tests/unit/workspace-header.test.ts'],
          integrationTests: ['tests/integration/project-lifecycle.test.ts'],
          e2eTests: ['tests/e2e/p6-phase-a.spec.ts'],
          routes: ['/projects', '/projects/[projectId]/settings'],
          seedScenario: 'archived-project',
        },
        {
          id: 'analytics-workload',
          name: '项目统计图表、变更历史与团队工作量',
          description: '迭代燃尽图、变更活动流与团队工时热力图。',
          unitTests: ['tests/unit/reporting-capacity.test.ts'],
          integrationTests: ['tests/integration/workload.test.ts'],
          e2eTests: ['tests/e2e/p4-phase-2.spec.ts'],
          routes: ['/projects/[projectId]/stats', '/workload'],
          seedScenario: 'complex-workspace',
        },
      ],
      check: {
        passed: true,
        durationMs: 4200,
        unitTestFiles: 28,
        unitTestsPassed: 120,
      },
      integrationSuites: [
        {
          file: 'tests/integration/permission-matrix.test.ts',
          passed: true,
          totalTests: 6,
          passedTests: 6,
          durationMs: 1800,
        },
        {
          file: 'tests/integration/query-budgets.test.ts',
          passed: true,
          totalTests: 1,
          passedTests: 1,
          durationMs: 900,
        },
        {
          file: 'tests/integration/stateful-model.property.test.ts',
          passed: true,
          totalTests: 1,
          passedTests: 1,
          durationMs: 2500,
        },
        {
          file: 'tests/integration/api.test.ts',
          passed: true,
          totalTests: 6,
          passedTests: 6,
          durationMs: 2100,
        },
        {
          file: 'tests/integration/mcp.test.ts',
          passed: true,
          totalTests: 4,
          passedTests: 4,
          durationMs: 1700,
        },
      ],
      dbInvariants: {
        passed: true,
        violationCount: 0,
        violations: [],
      },
      permissionMatrix: {
        passed: true,
        registeredActions: 57,
        actionFiles: 13,
        testCasesPassed: 6,
        testCasesTotal: 6,
      },
      openApi: {
        passed: true,
        validatedEndpoints: 8,
        totalEndpoints: 8,
        mcpPassed: true,
      },
      sqlBudgets: [
        { operation: 'listProjectCards', actualQueries: 1, maxQueries: 1, passed: true },
        { operation: 'queryTable', actualQueries: 8, maxQueries: 9, passed: true },
        { operation: 'queryBoard', actualQueries: 10, maxQueries: 11, passed: true },
        { operation: 'getIterationAnalytics', actualQueries: 9, maxQueries: 10, passed: true },
        { operation: 'getTeamWorkload', actualQueries: 10, maxQueries: 11, passed: true },
        { operation: 'readListItems', actualQueries: 7, maxQueries: 8, passed: true },
      ],
      mutation: {
        executed: true,
        passed: true,
        score: 88.5,
        threshold: 75,
        survivedCount: 2,
      },
      visual: {
        executed: true,
        passed: true,
        totalCaptures: 4,
        seriousA11yTotal: 0,
        maxOverflowPx: 0,
        pages: [
          {
            route: '/projects',
            label: '项目总览',
            viewport: '1280x800',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/02-projects-1280x800.png',
          },
          {
            route: '/projects',
            label: '项目总览',
            viewport: '390x844',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/02-projects-390x844.png',
          },
          {
            route: '/workload',
            label: '团队人力总览',
            viewport: '1280x800',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/07-workload-1280x800.png',
          },
          {
            route: '/workload',
            label: '团队人力总览',
            viewport: '390x844',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/07-workload-390x844.png',
          },
        ],
      },
    };

    const markdown = renderEvidenceMarkdown(summary);

    expect(markdown).toContain('状态总览');
    expect(markdown).toContain('通过');
    expect(markdown).toContain('analytics-workload');
    expect(markdown).toContain('project-lifecycle');
    expect(markdown).toContain('项目全生命周期与配置');
    expect(markdown).toContain('0 项违规');
    expect(markdown).toContain('57');
    expect(markdown).toContain('8/8');
    expect(markdown).toContain('listProjectCards');
    expect(markdown).toContain('queryTable');
    expect(markdown).toContain('readListItems');
    expect(markdown).toContain('1280x800');
    expect(markdown).toContain('390x844');
    expect(markdown).toContain('screenshots/02-projects-1280x800.png');
    expect(markdown).toContain('screenshots/07-workload-390x844.png');
    expect(markdown).toContain('88.5%');
  });

  it('parses_verify_evidence_cli_flags', () => {
    expect(parseVerifyEvidenceArgs([])).toEqual({
      skipScreenshots: false,
      withMutate: false,
    });
    expect(parseVerifyEvidenceArgs(['--since', 'main', '--skip-screenshots', '--with-mutate'])).toEqual({
      since: 'main',
      skipScreenshots: true,
      withMutate: true,
    });
    expect(parseVerifyEvidenceArgs(['--since=origin/main'])).toEqual({
      since: 'origin/main',
      skipScreenshots: false,
      withMutate: false,
    });
    expect(() => parseVerifyEvidenceArgs(['--since'])).toThrow(/--since/);
    expect(() => parseVerifyEvidenceArgs(['--bad-flag'])).toThrow(/未知参数/);
  });

  it('renders_failure_status_and_violation_details_when_gates_fail', () => {
    const failedSummary: EvidenceSummary = {
      generatedAt: '2026-12-08T14:00:00.000Z',
      gitRef: 'feat/demo (deadbeef)',
      overallPassed: false,
      changedFiles: ['src/server/work-items/commands.ts'],
      impactedCapabilities: [],
      check: { passed: true, durationMs: 1000 },
      integrationSuites: [
        {
          file: 'tests/integration/permission-matrix.test.ts',
          passed: false,
          totalTests: 6,
          passedTests: 5,
          durationMs: 1000,
        },
      ],
      dbInvariants: {
        passed: false,
        violationCount: 1,
        violations: [{ rule: 'workspace_admin_floor', detail: '缺少有效管理员', sampleIds: ['u1'] }],
      },
      permissionMatrix: {
        passed: false,
        registeredActions: 57,
        actionFiles: 13,
        testCasesPassed: 5,
        testCasesTotal: 6,
      },
      openApi: { passed: true, validatedEndpoints: 8, totalEndpoints: 8, mcpPassed: true },
      sqlBudgets: [{ operation: 'queryTable', actualQueries: 12, maxQueries: 9, passed: false }],
      mutation: { executed: false, passed: true },
      visual: {
        executed: true,
        passed: false,
        totalCaptures: 1,
        seriousA11yTotal: 2,
        maxOverflowPx: 14,
        pages: [
          {
            route: '/projects',
            label: '项目总览',
            viewport: '390x844',
            overflowPx: 14,
            seriousA11yViolations: 2,
            screenshotRelPath: 'screenshots/02-projects-390x844.png',
          },
        ],
      },
    };

    const markdown = renderEvidenceMarkdown(failedSummary);
    expect(markdown).toContain('失败');
    expect(markdown).toContain('workspace_admin_floor');
    expect(markdown).toContain('1 项违规');
    expect(markdown).toContain('-3');
    expect(markdown).toContain('WCAG 2 A/AA 严重/致命违规总计 **2** 项');
  });

  it('falls_back_cleanly_when_db_probe_throws_and_marks_invariants_and_budgets_failed', () => {
    const probe = collectLiveDbAndSqlProbe(REPO_ROOT, () => {
      throw new Error('test db unavailable');
    });

    expect(probe.violations).toEqual([
      {
        rule: 'probe_execution',
        detail: expect.stringContaining('test db unavailable'),
      },
    ]);
    expect(probe.sqlBudgets).toHaveLength(6);
    for (const budget of probe.sqlBudgets) {
      expect(budget.passed).toBe(false);
      expect(budget.actualQueries).toBe(-1);
      expect(budget.maxQueries).toBeGreaterThan(0);
    }
  });

  it('persists_summary_files_and_exits_1_when_db_probe_crashes_during_cli_run', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-probe-fail-'));
    tempDirs.push(tempDir);

    mkdirSync(path.join(tempDir, 'tests/arch'), { recursive: true });
    writeFileSync(
      path.join(tempDir, 'tests/capability-map.json'),
      readFileSync(path.join(REPO_ROOT, 'tests/capability-map.json'), 'utf8'),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'tests/arch/ratchet-baseline.json'),
      readFileSync(path.join(REPO_ROOT, 'tests/arch/ratchet-baseline.json'), 'utf8'),
      'utf8',
    );

    const prevTestDb = process.env.TEST_DATABASE_URL;
    const prevDb = process.env.DATABASE_URL;
    process.env.TEST_DATABASE_URL = 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test';
    delete process.env.DATABASE_URL;

    try {
      const exitCode = await runVerifyEvidenceCli(['--skip-screenshots'], tempDir, {
        resolveChanged: () => ['src/actions/project-lifecycle.ts'],
        runCheck: () => ({ passed: true, durationMs: 1200, unitTestFiles: 28, unitTestsPassed: 207 }),
        runIntegration: () => ({
          suites: [
            {
              file: 'tests/integration/permission-matrix.test.ts',
              passed: true,
              totalTests: 6,
              passedTests: 6,
              durationMs: 1000,
            },
          ],
          permissionMatrix: {
            passed: true,
            registeredActions: 57,
            actionFiles: 13,
            testCasesPassed: 6,
            testCasesTotal: 6,
          },
          openApi: { passed: true, validatedEndpoints: 8, totalEndpoints: 8, mcpPassed: true },
        }),
        runDbProbe: () => {
          throw new Error('ECONNREFUSED 127.0.0.1:55433');
        },
      });

      expect(exitCode).toBe(1);

      const summaryJson = JSON.parse(
        readFileSync(path.join(tempDir, 'test-results/evidence/summary.json'), 'utf8'),
      ) as EvidenceSummary;
      const summaryMd = readFileSync(path.join(tempDir, 'test-results/evidence/summary.md'), 'utf8');

      expect(summaryJson.overallPassed).toBe(false);
      expect(summaryJson.check.passed).toBe(true);
      expect(summaryJson.integrationSuites).toHaveLength(1);
      expect(summaryJson.dbInvariants.passed).toBe(false);
      expect(summaryJson.dbInvariants.violationCount).toBe(1);
      expect(summaryJson.dbInvariants.violations[0]).toMatchObject({
        rule: 'probe_execution',
        detail: expect.stringContaining('ECONNREFUSED 127.0.0.1:55433'),
      });
      expect(summaryJson.sqlBudgets).toHaveLength(6);
      expect(summaryJson.sqlBudgets.every((item) => !item.passed)).toBe(true);

      expect(summaryMd).toContain('失败');
      expect(summaryMd).toContain('probe_execution');
      expect(summaryMd).toContain('ECONNREFUSED 127.0.0.1:55433');
      expect(summaryMd).toContain('采集失败');
      expect(summaryMd).toContain('tests/integration/permission-matrix.test.ts');
    } finally {
      if (prevTestDb === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = prevTestDb;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it('parses_vitest_check_counts_from_plain_and_ansi_colored_output', () => {
    expect(parseVitestCheckCounts([' Test Files  28 passed (28)', '      Tests  211 passed (211)'].join('\n'))).toEqual(
      {
        unitTestFiles: 28,
        unitTestsPassed: 211,
      },
    );

    const esc = String.fromCharCode(27);
    const ansiOutput = [
      `${esc}[2m Test Files ${esc}[22m ${esc}[1m${esc}[32m29 passed${esc}[39m${esc}[22m ${esc}[90m(29)${esc}[39m`,
      `${esc}[2m      Tests ${esc}[22m ${esc}[1m${esc}[32m215 passed${esc}[39m${esc}[22m ${esc}[90m(215)${esc}[39m`,
      `${esc}[2m   Duration ${esc}[22m 3.42s`,
    ].join('\n');

    expect(parseVitestCheckCounts(ansiOutput)).toEqual({
      unitTestFiles: 29,
      unitTestsPassed: 215,
    });

    expect(parseVitestCheckCounts(`${esc}[31mESLint failed before Vitest${esc}[0m`)).toEqual({});
  });

  it('constructs_mutate_command_args_only_with_since_when_defined', () => {
    expect(buildMutateCommandArgs()).toEqual(['run', 'test:mutate']);
    expect(buildMutateCommandArgs(undefined)).toEqual(['run', 'test:mutate']);
    expect(buildMutateCommandArgs('HEAD~1')).toEqual(['run', 'test:mutate', '--', '--since', 'HEAD~1']);
  });

  it('marks_core_integration_failed_on_nonzero_vitest_exit_or_zero_test_count', async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-core-int-'));
    tempDirs.push(outDir);

    const coreSuiteFiles = [
      'tests/integration/permission-matrix.test.ts',
      'tests/integration/query-budgets.test.ts',
      'tests/integration/stateful-model.property.test.ts',
      'tests/integration/api.test.ts',
      'tests/integration/mcp.test.ts',
    ];

    const writeFakeReport = (args: readonly string[], emptySuiteFile?: string) => {
      const outputFlag = args.find((arg) => arg.startsWith('--outputFile='));
      expect(outputFlag).toBeDefined();
      const reportPath = (outputFlag ?? '').slice('--outputFile='.length);
      const testResults = coreSuiteFiles.map((relFile) => ({
        name: path.join(REPO_ROOT, relFile),
        status: 'passed',
        startTime: 100,
        endTime: 350,
        assertionResults:
          relFile === emptySuiteFile
            ? []
            : [
                {
                  title:
                    relFile === 'tests/integration/api.test.ts'
                      ? 'validates_all_8_v1_endpoints_against_openapi_schema'
                      : 'passes_core_case',
                  status: 'passed',
                },
              ],
      }));
      writeFileSync(reportPath, JSON.stringify({ success: true, testResults }), 'utf8');
    };

    const nonzeroExitResult = runCoreIntegrationVerification(REPO_ROOT, outDir, (_cmd, args) => {
      writeFakeReport(args);
      return { status: 1, durationMs: 900, output: 'Vitest teardown unhandled error' };
    });

    expect(nonzeroExitResult.exitCode).toBe(1);
    expect(nonzeroExitResult.suites).toHaveLength(5);
    expect(nonzeroExitResult.suites.every((suite) => suite.passed && suite.totalTests > 0)).toBe(true);
    expect(nonzeroExitResult.permissionMatrix.passed).toBe(false);
    expect(nonzeroExitResult.openApi.passed).toBe(false);
    expect(nonzeroExitResult.openApi.mcpPassed).toBe(false);
    expect(nonzeroExitResult.openApi.validatedEndpoints).toBe(0);

    const zeroTestsResult = runCoreIntegrationVerification(REPO_ROOT, outDir, (_cmd, args) => {
      writeFakeReport(args, 'tests/integration/query-budgets.test.ts');
      return { status: 0, durationMs: 800, output: 'ok' };
    });

    expect(zeroTestsResult.exitCode).toBe(0);
    expect(zeroTestsResult.suites.find((s) => s.file === 'tests/integration/query-budgets.test.ts')).toMatchObject({
      passed: false,
      totalTests: 0,
    });
    expect(
      zeroTestsResult.suites.filter((s) => s.file !== 'tests/integration/query-budgets.test.ts').every((s) => s.passed),
    ).toBe(true);

    const cleanResult = runCoreIntegrationVerification(REPO_ROOT, outDir, (_cmd, args) => {
      writeFakeReport(args);
      return { status: 0, durationMs: 800, output: 'ok' };
    });

    expect(cleanResult.exitCode).toBe(0);
    expect(cleanResult.suites.every((suite) => suite.passed && suite.totalTests > 0)).toBe(true);
    expect(cleanResult.permissionMatrix.passed).toBe(true);
    expect(cleanResult.openApi.passed).toBe(true);
    expect(cleanResult.openApi.validatedEndpoints).toBe(8);

    const cliTempDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-cli-exit-'));
    tempDirs.push(cliTempDir);
    mkdirSync(path.join(cliTempDir, 'tests/arch'), { recursive: true });
    writeFileSync(
      path.join(cliTempDir, 'tests/capability-map.json'),
      readFileSync(path.join(REPO_ROOT, 'tests/capability-map.json'), 'utf8'),
      'utf8',
    );
    writeFileSync(
      path.join(cliTempDir, 'tests/arch/ratchet-baseline.json'),
      readFileSync(path.join(REPO_ROOT, 'tests/arch/ratchet-baseline.json'), 'utf8'),
      'utf8',
    );

    const prevTestDb = process.env.TEST_DATABASE_URL;
    const prevDb = process.env.DATABASE_URL;
    process.env.TEST_DATABASE_URL = 'postgresql://kanban_test:local_test_only@127.0.0.1:55433/kanban_test';
    delete process.env.DATABASE_URL;

    try {
      const exitCode = await runVerifyEvidenceCli(['--skip-screenshots'], cliTempDir, {
        resolveChanged: () => ['scripts/verify-evidence.ts'],
        runCheck: () => ({ passed: true, durationMs: 500, unitTestFiles: 28, unitTestsPassed: 211 }),
        runIntegration: () => nonzeroExitResult,
        runDbProbe: () => ({
          violations: [],
          sqlBudgets: [{ operation: 'listProjectCards', actualQueries: 1, maxQueries: 1, passed: true }],
        }),
      });

      expect(exitCode).toBe(1);
      const summaryJson = JSON.parse(
        readFileSync(path.join(cliTempDir, 'test-results/evidence/summary.json'), 'utf8'),
      ) as EvidenceSummary;
      const summaryMd = readFileSync(path.join(cliTempDir, 'test-results/evidence/summary.md'), 'utf8');

      expect(summaryJson.overallPassed).toBe(false);
      expect(summaryJson.integrationExitCode).toBe(1);
      expect(summaryJson.integrationSuites.every((suite) => suite.passed)).toBe(true);
      expect(summaryMd).toContain('Vitest 退出码 1');
      expect(summaryMd).toContain('失败');
    } finally {
      if (prevTestDb === undefined) delete process.env.TEST_DATABASE_URL;
      else process.env.TEST_DATABASE_URL = prevTestDb;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it('renders_visual_error_a11y_details_and_skipped_mutation_without_fake_100_percent', () => {
    const markdown = renderEvidenceMarkdown({
      generatedAt: '2026-12-08T08:00:00.000Z',
      gitRef: 'feat/high-trust-verification (abc1234)',
      overallPassed: false,
      changedFiles: ['src/server/db.ts'],
      impactedCapabilities: [],
      check: { passed: true, durationMs: 1000, unitTestFiles: 28, unitTestsPassed: 214 },
      integrationSuites: [],
      dbInvariants: { passed: true, violationCount: 0, violations: [] },
      permissionMatrix: {
        passed: true,
        registeredActions: 57,
        actionFiles: 13,
        testCasesPassed: 6,
        testCasesTotal: 6,
      },
      openApi: { passed: true, validatedEndpoints: 8, totalEndpoints: 8, mcpPassed: true },
      sqlBudgets: [],
      mutation: {
        executed: true,
        passed: true,
        skipped: true,
        threshold: 75,
        markdown: '本次变更未命中可变异 unit 生产源码文件，已安全跳过增量变异测试。',
      },
      visual: {
        executed: true,
        passed: false,
        error: 'Chromium 启动失败：.next/dev/lock 被占用',
        totalCaptures: 1,
        seriousA11yTotal: 1,
        maxOverflowPx: 0,
        pages: [
          {
            route: '/projects',
            label: '项目列表',
            viewport: '1280x800',
            overflowPx: 0,
            seriousA11yViolations: 1,
            screenshotRelPath: 'screenshots/projects-1280x800.png',
            a11yViolationDetails: ['[serious] color-contrast: 对比度不足（节点：button.primary）'],
          },
        ],
      },
    });

    expect(markdown).toContain('结论：跳过（无适用 unit 生产目标，未执行变异评分）');
    expect(markdown).not.toContain('击杀率：100%');
    expect(markdown).toContain('失败原因：Chromium 启动失败：.next/dev/lock 被占用');
    expect(markdown).toContain('严重/致命无障碍违规明细');
    expect(markdown).toContain('color-contrast: 对比度不足（节点：button.primary）');
  });
});

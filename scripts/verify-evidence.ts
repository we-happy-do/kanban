import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PageEvidence } from '../tests/e2e/evidence.capture';
import { ACTION_PERMISSION_MATRIX } from '../tests/support/action-permission-matrix';
import type { InvariantViolation } from '../tests/support/db-invariants';
import { listOpenApiOperationIds } from '../tests/support/openapi-validator';
import { testDatabaseUrl } from '../tests/support/setup-db';
import { formatMutationSummary, resolveChangedFiles } from './mutate-diff';

export type CapabilityDefinition = {
  name: string;
  description: string;
  sourcePaths: string[];
  unitTests: string[];
  integrationTests: string[];
  e2eTests: string[];
  routes: string[];
  seedScenario: string;
};

export type CapabilityMap = {
  version: number;
  capabilities: Record<string, CapabilityDefinition>;
};

export type VerifyEvidenceOptions = {
  since?: string;
  skipScreenshots: boolean;
  withMutate: boolean;
};

export type CheckGateSummary = {
  passed: boolean;
  durationMs: number;
  unitTestFiles?: number;
  unitTestsPassed?: number;
};

export type IntegrationSuiteResult = {
  file: string;
  passed: boolean;
  totalTests: number;
  passedTests: number;
  durationMs: number;
};

export type SqlBudgetEntry = {
  operation: string;
  actualQueries: number;
  maxQueries: number;
  passed: boolean;
};

export type PermissionMatrixSummary = {
  passed: boolean;
  registeredActions: number;
  actionFiles: number;
  testCasesPassed: number;
  testCasesTotal: number;
};

export type OpenApiSummary = {
  passed: boolean;
  validatedEndpoints: number;
  totalEndpoints: number;
  mcpPassed: boolean;
};

export type DbInvariantsSummary = {
  passed: boolean;
  violationCount: number;
  violations: InvariantViolation[];
};

export type MutationEvidenceSummary = {
  executed: boolean;
  passed: boolean;
  skipped?: boolean;
  score?: number;
  threshold?: number;
  survivedCount?: number;
  markdown?: string;
};

export type VisualEvidenceSummary = {
  executed: boolean;
  passed: boolean;
  error?: string;
  totalCaptures: number;
  seriousA11yTotal: number;
  maxOverflowPx: number;
  pages: PageEvidence[];
};

export type EvidenceSummary = {
  generatedAt: string;
  gitRef: string;
  sinceRef?: string;
  overallPassed: boolean;
  integrationExitCode?: number;
  changedFiles: string[];
  impactedCapabilities: Array<{
    id: string;
    name: string;
    description: string;
    unitTests: string[];
    integrationTests: string[];
    e2eTests: string[];
    routes: string[];
    seedScenario: string;
  }>;
  check: CheckGateSummary;
  integrationSuites: IntegrationSuiteResult[];
  dbInvariants: DbInvariantsSummary;
  permissionMatrix: PermissionMatrixSummary;
  openApi: OpenApiSummary;
  sqlBudgets: SqlBudgetEntry[];
  mutation: MutationEvidenceSummary;
  visual: VisualEvidenceSummary;
};

export type ProbeOutput = {
  violations: InvariantViolation[];
  sqlBudgets: SqlBudgetEntry[];
};

export type CommandCaptureResult = {
  status: number;
  durationMs: number;
  output: string;
};

export type VerifyEvidenceRunners = {
  resolveChanged?: (since: string | undefined, repoRoot: string) => string[];
  runCheck?: (repoRoot: string) => CheckGateSummary;
  runIntegration?: (
    repoRoot: string,
    outDir: string,
  ) => {
    exitCode?: number;
    suites: IntegrationSuiteResult[];
    permissionMatrix: PermissionMatrixSummary;
    openApi: OpenApiSummary;
  };
  runDbProbe?: () => ProbeOutput;
  runMutate?: (repoRoot: string, since?: string) => MutationEvidenceSummary;
  captureVisual?: (outDir: string) => Promise<PageEvidence[]>;
};

type VitestJsonAssertion = {
  title?: string;
  fullName?: string;
  status?: string;
};

type VitestJsonFileResult = {
  name?: string;
  status?: string;
  startTime?: number;
  endTime?: number;
  assertionResults?: VitestJsonAssertion[];
};

type VitestJsonReport = {
  success?: boolean;
  testResults?: VitestJsonFileResult[];
};

const CORE_INTEGRATION_SUITES = [
  'tests/integration/permission-matrix.test.ts',
  'tests/integration/query-budgets.test.ts',
  'tests/integration/stateful-model.property.test.ts',
  'tests/integration/api.test.ts',
  'tests/integration/mcp.test.ts',
] as const;

const READ_PATH_KEYS = [
  'listProjectCards',
  'queryTable',
  'queryBoard',
  'getIterationAnalytics',
  'getTeamWorkload',
  'readListItems',
] as const;

type ReadPathKey = (typeof READ_PATH_KEYS)[number];

const PROBE_OUTPUT_PREFIX = '__EVIDENCE_PROBE_JSON__:';
const DEFAULT_MUTATION_THRESHOLD = 75;

const USAGE_TEXT = [
  '用法：npm run verify:evidence -- [options]',
  '  --since <ref>        指定对比基准 ref（默认优先读取工作区改动，干净时回退 HEAD~1...HEAD）',
  '  --skip-screenshots   跳过 Playwright 双视口截图与无障碍采集（仍执行静态检查、核心集成与不变量巡检）',
  '  --with-mutate        附加执行增量变异测试（npm run test:mutate）并写入击杀率摘要',
  '  -h, --help           显示此帮助信息',
].join('\n');

function takeFlagValue(argv: readonly string[], index: number, flag: string): { value: string; nextIndex: number } {
  const eqIndex = argv[index].indexOf('=');
  if (eqIndex !== -1) {
    const value = argv[index].slice(eqIndex + 1).trim();
    if (!value) {
      throw new Error(`参数 ${flag} 缺少取值`);
    }
    return { value, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`参数 ${flag} 缺少取值`);
  }
  return { value: next.trim(), nextIndex: index + 1 };
}

export function parseVerifyEvidenceArgs(argv: readonly string[]): VerifyEvidenceOptions {
  let since: string | undefined;
  let skipScreenshots = false;
  let withMutate = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      continue;
    }
    if (token === '--since' || token.startsWith('--since=')) {
      const { value, nextIndex } = takeFlagValue(argv, i, '--since');
      since = value;
      i = nextIndex;
      continue;
    }
    if (token === '--skip-screenshots') {
      skipScreenshots = true;
      continue;
    }
    if (token === '--with-mutate') {
      withMutate = true;
      continue;
    }
    throw new Error(`未知参数：${token}`);
  }

  return {
    skipScreenshots,
    withMutate,
    ...(since !== undefined ? { since } : {}),
  };
}

function normalizeRepoRelPath(filePath: string): string {
  return filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * 根据改动文件列表精确映射受影响的业务能力域 ID（按能力域 ID 升序去重）。
 */
export function resolveImpactedCapabilities(changedFiles: readonly string[], capabilityMap: CapabilityMap): string[] {
  const normalizedSet = new Set(changedFiles.map(normalizeRepoRelPath).filter(Boolean));
  if (normalizedSet.size === 0) {
    return [];
  }

  const impacted: string[] = [];
  for (const [id, entry] of Object.entries(capabilityMap.capabilities)) {
    const ownedPaths = [...entry.sourcePaths, ...entry.unitTests, ...entry.integrationTests, ...entry.e2eTests].map(
      normalizeRepoRelPath,
    );
    if (ownedPaths.some((ownedPath) => normalizedSet.has(ownedPath))) {
      impacted.push(id);
    }
  }

  return impacted.sort();
}

function statusBadge(passed: boolean): string {
  return passed ? '通过' : '失败';
}

function formatDurationSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

/**
 * 将结构化验证结果渲染为人类 2 分钟可读的中文 Markdown PR 验证证据报告。
 */
export function renderEvidenceMarkdown(summary: EvidenceSummary): string {
  const coreIntegrationPassed =
    summary.integrationSuites.length > 0 &&
    summary.integrationSuites.every((suite) => suite.passed && suite.totalTests > 0) &&
    (summary.integrationExitCode === undefined || summary.integrationExitCode === 0);
  const passedSuitesCount = summary.integrationSuites.filter((suite) => suite.passed && suite.totalTests > 0).length;
  const integrationExitNote =
    summary.integrationExitCode !== undefined && summary.integrationExitCode !== 0
      ? `（Vitest 退出码 ${summary.integrationExitCode}）`
      : '';

  const lines: string[] = [
    '# PR 结构化验证证据包',
    '',
    '## 状态总览',
    '',
    `- **总体结论**：${summary.overallPassed ? '通过（全部硬门禁达标）' : '失败（存在未通过门禁或违规项）'}`,
    `- **生成时间**：${summary.generatedAt}`,
    `- **Git 基线**：\`${summary.gitRef}\`${summary.sinceRef ? `（对比基准：\`${summary.sinceRef}\`）` : ''}`,
    '',
    '| 门禁维度 | 状态 | 关键指标 |',
    '| :--- | :---: | :--- |',
    `| 静态检查与单元测试 (\`npm run check\`) | ${statusBadge(summary.check.passed)} | 用时 ${formatDurationSeconds(summary.check.durationMs)}${
      summary.check.unitTestsPassed !== undefined
        ? `；单测 ${summary.check.unitTestsPassed} 用例（${summary.check.unitTestFiles ?? 0} 文件）`
        : ''
    } |`,
    `| 核心集成验证 (${summary.integrationSuites.length} 套件) | ${statusBadge(
      coreIntegrationPassed,
    )} | ${passedSuitesCount}/${summary.integrationSuites.length} 套件通过${integrationExitNote} |`,
    `| 数据库全局不变量巡检 | ${statusBadge(summary.dbInvariants.passed)} | ${summary.dbInvariants.violationCount} 项违规 |`,
    `| 权限矩阵与 OpenAPI / MCP 契约 | ${statusBadge(
      summary.permissionMatrix.passed && summary.openApi.passed,
    )} | ${summary.permissionMatrix.registeredActions} 个 Action（${summary.permissionMatrix.testCasesPassed}/${summary.permissionMatrix.testCasesTotal} 矩阵用例）；OpenAPI ${summary.openApi.validatedEndpoints}/${summary.openApi.totalEndpoints}；MCP ${statusBadge(summary.openApi.mcpPassed)} |`,
    `| 核心读路径 SQL 预算 | ${statusBadge(summary.sqlBudgets.every((item) => item.passed))} | ${
      summary.sqlBudgets.filter((item) => item.passed).length
    }/${summary.sqlBudgets.length} 路径达标 |`,
    `| 增量变异测试 (\`--with-mutate\`) | ${
      summary.mutation.executed ? statusBadge(summary.mutation.passed) : '已跳过'
    } | ${
      summary.mutation.executed
        ? `击杀率 ${summary.mutation.score ?? 100}%（阈值 ${summary.mutation.threshold ?? DEFAULT_MUTATION_THRESHOLD}%，存活/未覆盖 ${summary.mutation.survivedCount ?? 0}）`
        : '未传入 --with-mutate'
    } |`,
    `| 双视口视觉与 WCAG 2 AA 审计 | ${summary.visual.executed ? statusBadge(summary.visual.passed) : '已跳过'} | ${
      summary.visual.executed
        ? `${summary.visual.totalCaptures} 张截图；严重 a11y ${summary.visual.seriousA11yTotal} 项违规；最大横向溢出 ${summary.visual.maxOverflowPx} px`
        : '传入 --skip-screenshots 已跳过'
    } |`,
    '',
    '## 变更文件与命中能力域',
    '',
  ];

  if (summary.changedFiles.length === 0) {
    lines.push('- **识别到的改动文件**：无（以默认兜底门禁覆盖）');
  } else {
    lines.push(`- **识别到的改动文件（${summary.changedFiles.length} 个）**：`);
    for (const file of summary.changedFiles) {
      lines.push(`  - \`${file}\``);
    }
  }

  lines.push('');
  if (summary.impactedCapabilities.length === 0) {
    lines.push('- **命中能力域**：无直接命中的业务能力域（已执行完整兜底门禁）。');
  } else {
    lines.push('| 能力域 ID | 能力域名称 | 关联路由 | 造数场景 | 关联测试文件 |');
    lines.push('| :--- | :--- | :--- | :---: | :--- |');
    for (const cap of summary.impactedCapabilities) {
      const allTests = [...cap.unitTests, ...cap.integrationTests, ...cap.e2eTests];
      const testPreview = allTests.length > 0 ? allTests.map((file) => `\`${file}\``).join('、') : '无';
      const routesText = cap.routes.map((route) => `\`${route}\``).join('、');
      lines.push(`| \`${cap.id}\` | ${cap.name} | ${routesText} | \`${cap.seedScenario}\` | ${testPreview} |`);
    }
  }

  lines.push('', '## 核心集成验证明细', '');
  lines.push('| 测试文件 | 状态 | 通过 / 总用例数 | 用时 |');
  lines.push('| :--- | :---: | :---: | :---: |');
  for (const suite of summary.integrationSuites) {
    lines.push(
      `| \`${suite.file}\` | ${statusBadge(suite.passed)} | ${suite.passedTests} / ${suite.totalTests} | ${formatDurationSeconds(suite.durationMs)} |`,
    );
  }

  lines.push('', '## 数据库全局不变量', '');
  lines.push(
    `- **巡检结果**：${summary.dbInvariants.violationCount} 项违规（状态：${statusBadge(summary.dbInvariants.passed)}）`,
  );
  if (summary.dbInvariants.violations.length > 0) {
    for (const violation of summary.dbInvariants.violations) {
      const sampleText = violation.sampleIds?.length ? `（样本：${violation.sampleIds.slice(0, 5).join(', ')}）` : '';
      lines.push(`  - [${violation.rule}] ${violation.detail}${sampleText}`);
    }
  }

  lines.push('', '## 权限矩阵与 OpenAPI / MCP 只读契约', '');
  lines.push(
    `- **Server Action 权限矩阵**：已登记 ${summary.permissionMatrix.registeredActions} 个导出动作（${summary.permissionMatrix.actionFiles} 个动作文件），真实 DB 矩阵用例 ${summary.permissionMatrix.testCasesPassed}/${summary.permissionMatrix.testCasesTotal} 通过（${statusBadge(summary.permissionMatrix.passed)}）。`,
  );
  lines.push(
    `- **OpenAPI 3.1 与 MCP 只读端点**：OpenAPI 契约校验 ${summary.openApi.validatedEndpoints}/${summary.openApi.totalEndpoints} 通过；MCP 工具与脱敏校验：${statusBadge(summary.openApi.mcpPassed)}。`,
  );

  lines.push('', '## 核心读路径 SQL 次数 vs 上限对比表', '');
  lines.push('| 核心读路径 | 实测 SQL 次数 | 棘轮上限 (`queryCountMax`) | 余量 | 状态 |');
  lines.push('| :--- | :---: | :---: | :---: | :---: |');
  for (const entry of summary.sqlBudgets) {
    const unmeasured = entry.actualQueries < 0;
    const actualCell = unmeasured ? '采集失败' : String(entry.actualQueries);
    const margin = entry.maxQueries - entry.actualQueries;
    const marginCell = unmeasured ? '-' : margin >= 0 ? `+${margin}` : String(margin);
    lines.push(
      `| \`${entry.operation}\` | ${actualCell} | ${entry.maxQueries} | ${marginCell} | ${statusBadge(entry.passed)} |`,
    );
  }

  if (summary.mutation.executed) {
    lines.push('', '## 增量变异测试汇总', '');
    if (summary.mutation.skipped) {
      lines.push(
        `- 结论：跳过（无适用 unit 生产目标，未执行变异评分）；阈值配置：${summary.mutation.threshold ?? DEFAULT_MUTATION_THRESHOLD}%`,
      );
    } else {
      lines.push(
        `- 结论：${statusBadge(summary.mutation.passed)}；击杀率：${summary.mutation.score ?? 0}%（阈值：${summary.mutation.threshold ?? DEFAULT_MUTATION_THRESHOLD}%）；存活/未覆盖：${summary.mutation.survivedCount ?? 0} 个`,
      );
    }
    if (summary.mutation.markdown) {
      lines.push('', summary.mutation.markdown);
    }
  }

  lines.push('', '## 双视口截图与 WCAG 2 AA 无障碍汇总', '');
  if (!summary.visual.executed) {
    lines.push('- 本次执行传入 `--skip-screenshots`，已跳过浏览器截图与页面级无障碍巡检。');
  } else {
    lines.push(
      `- 采集结论：${statusBadge(summary.visual.passed)}；共 ${summary.visual.totalCaptures} 张双视口截图；WCAG 2 A/AA 严重/致命违规总计 **${summary.visual.seriousA11yTotal}** 项；最大横向溢出 **${summary.visual.maxOverflowPx} px**。`,
    );
    if (summary.visual.error) {
      lines.push(`- 失败原因：${summary.visual.error}`);
    }
    lines.push('');
    lines.push('| 页面 | 路由 | 视口 | 横向溢出 (px) | 严重 a11y 违规 | 截图文件 |');
    lines.push('| :--- | :--- | :---: | :---: | :---: | :--- |');
    for (const page of summary.visual.pages) {
      lines.push(
        `| ${page.label} | \`${page.route}\` | \`${page.viewport}\` | ${page.overflowPx} | ${page.seriousA11yViolations} | [${page.screenshotRelPath}](${page.screenshotRelPath}) |`,
      );
    }
    const pagesWithViolations = summary.visual.pages.filter((page) => (page.a11yViolationDetails?.length ?? 0) > 0);
    if (pagesWithViolations.length > 0) {
      lines.push('', '### 严重/致命无障碍违规明细', '');
      for (const page of pagesWithViolations) {
        for (const detail of page.a11yViolationDetails ?? []) {
          lines.push(`- ${page.label}（\`${page.viewport}\`）：${detail}`);
        }
      }
    }
  }

  return lines.join('\n');
}

function getGitRefSummary(repoRoot: string): string {
  const branchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  const shaRes = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  const branch = branchRes.status === 0 ? branchRes.stdout.trim() : 'unknown';
  const sha = shaRes.status === 0 ? shaRes.stdout.trim() : 'unknown';
  return `${branch} (${sha})`;
}

function countRegisteredActions(): { actionFiles: number; registeredActions: number } {
  const files = Object.keys(ACTION_PERMISSION_MATRIX);
  const actions = files.reduce((sum, file) => sum + Object.keys(ACTION_PERMISSION_MATRIX[file] ?? {}).length, 0);
  return { actionFiles: files.length, registeredActions: actions };
}

function runCommandCapturing(command: string, args: readonly string[], repoRoot: string): CommandCaptureResult {
  const start = performance.now();
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: process.env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const durationMs = Math.round(performance.now() - start);
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  return {
    status: result.status ?? 1,
    durationMs,
    output: `${stdout}\n${stderr}`,
  };
}

const ANSI_SGR_PATTERN = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g');

export function parseVitestCheckCounts(output: string): { unitTestFiles?: number; unitTestsPassed?: number } {
  const cleanOutput = output.replace(ANSI_SGR_PATTERN, '');
  const filesMatch = /Test Files\s+(\d+)\s+passed/.exec(cleanOutput);
  const testsMatch = /Tests\s+(\d+)\s+passed/.exec(cleanOutput);
  return {
    ...(filesMatch ? { unitTestFiles: Number(filesMatch[1]) } : {}),
    ...(testsMatch ? { unitTestsPassed: Number(testsMatch[1]) } : {}),
  };
}

function runCheckGate(repoRoot: string): CheckGateSummary {
  console.log('==> [1/4] 执行静态检查与单元测试 (npm run check)');
  const res = runCommandCapturing('npm', ['run', 'check'], repoRoot);
  const counts = parseVitestCheckCounts(res.output);
  return {
    passed: res.status === 0,
    durationMs: res.durationMs,
    ...counts,
  };
}

export function runCoreIntegrationVerification(
  repoRoot: string,
  outDir: string,
  runCommand: (command: string, args: readonly string[], cwd: string) => CommandCaptureResult = runCommandCapturing,
): {
  exitCode: number;
  suites: IntegrationSuiteResult[];
  permissionMatrix: PermissionMatrixSummary;
  openApi: OpenApiSummary;
} {
  console.log('==> [2/4] 执行核心集成验证套件（权限矩阵 / SQL 预算 / 状态模型 / OpenAPI / MCP）');
  const jsonReportPath = path.join(outDir, '.vitest-integration.json');
  rmSync(jsonReportPath, { force: true });

  const vitestBin = path.resolve(repoRoot, 'node_modules/vitest/vitest.mjs');
  const run = runCommand(
    process.execPath,
    [
      vitestBin,
      'run',
      '--project',
      'integration',
      '--reporter=default',
      '--reporter=json',
      `--outputFile=${jsonReportPath}`,
      ...CORE_INTEGRATION_SUITES,
    ],
    repoRoot,
  );

  let report: VitestJsonReport = {};
  if (existsSync(jsonReportPath)) {
    report = JSON.parse(readFileSync(jsonReportPath, 'utf8')) as VitestJsonReport;
    rmSync(jsonReportPath, { force: true });
  }

  const byRelFile = new Map<string, VitestJsonFileResult>();
  for (const fileResult of report.testResults ?? []) {
    if (fileResult.name) {
      const rel = path.relative(repoRoot, fileResult.name).split(path.sep).join('/');
      byRelFile.set(rel, fileResult);
    }
  }

  const suites: IntegrationSuiteResult[] = CORE_INTEGRATION_SUITES.map((relFile) => {
    const fileResult = byRelFile.get(relFile);
    const assertions = fileResult?.assertionResults ?? [];
    const passedTests = assertions.filter((item) => item.status === 'passed').length;
    const totalTests = assertions.length;
    const durationMs =
      typeof fileResult?.startTime === 'number' && typeof fileResult?.endTime === 'number'
        ? Math.max(0, Math.round(fileResult.endTime - fileResult.startTime))
        : 0;
    const passed = fileResult?.status === 'passed' && totalTests > 0 && passedTests === totalTests;
    return {
      file: relFile,
      passed,
      totalTests,
      passedTests,
      durationMs,
    };
  });

  const processOk = run.status === 0;
  const actionCounts = countRegisteredActions();
  const matrixSuite = suites.find((s) => s.file === 'tests/integration/permission-matrix.test.ts');
  const permissionMatrix: PermissionMatrixSummary = {
    passed: processOk && Boolean(matrixSuite?.passed),
    registeredActions: actionCounts.registeredActions,
    actionFiles: actionCounts.actionFiles,
    testCasesPassed: matrixSuite?.passedTests ?? 0,
    testCasesTotal: matrixSuite?.totalTests ?? 0,
  };

  const totalEndpoints = listOpenApiOperationIds().length;
  const apiSuite = suites.find((s) => s.file === 'tests/integration/api.test.ts');
  const apiResult = byRelFile.get('tests/integration/api.test.ts');
  const openApiTest = apiResult?.assertionResults?.find(
    (item) => item.title === 'validates_all_8_v1_endpoints_against_openapi_schema',
  );
  const openApiTestPassed = processOk && Boolean(apiSuite?.passed) && openApiTest?.status === 'passed';
  const mcpSuite = suites.find((s) => s.file === 'tests/integration/mcp.test.ts');
  const mcpPassed = processOk && Boolean(mcpSuite?.passed);

  const openApi: OpenApiSummary = {
    passed: openApiTestPassed && mcpPassed,
    validatedEndpoints: openApiTestPassed ? totalEndpoints : 0,
    totalEndpoints,
    mcpPassed,
  };

  return { exitCode: run.status, suites, permissionMatrix, openApi };
}

async function runInternalDbProbe(repoRoot: string): Promise<ProbeOutput> {
  process.env.KANBAN_QUERY_METRICS = '1';

  const [
    { requireBusinessActor, login },
    { withQueryCounter },
    { read },
    { authenticateToken, issueToken },
    { listProjectCards },
    { getIterationAnalytics },
    { DEFAULT_APP_TIMEZONE, todayInTimezone },
    { getTeamWorkload },
    { queryBoard },
    { defaultView, queryTable },
    { checkDatabaseInvariants },
    { seedScenario },
    { withTestDatabase },
  ] = await Promise.all([
    import('../src/server/accounts/auth'),
    import('../src/server/db'),
    import('../src/server/integrations/read-model'),
    import('../src/server/integrations/tokens'),
    import('../src/server/projects/favorites'),
    import('../src/server/reporting/analytics'),
    import('../src/server/reporting/timezone'),
    import('../src/server/reporting/workload'),
    import('../src/server/views/board'),
    import('../src/server/views/queries'),
    import('../tests/support/db-invariants'),
    import('../tests/support/seed-scenarios'),
    import('../tests/support/setup-db'),
  ]);

  const baseline = JSON.parse(readFileSync(path.join(repoRoot, 'tests/arch/ratchet-baseline.json'), 'utf8')) as {
    queryCountMax: Record<(typeof READ_PATH_KEYS)[number], number>;
  };

  const clean = await withTestDatabase();
  try {
    const seeded = await seedScenario('complex-workspace');
    const session = await login(seeded.adminLogin, seeded.adminPassword);
    const adminActor = await requireBusinessActor(session.secret);
    const issued = await issueToken(adminActor, seeded.projectId, {
      name: '证据包 SQL 采样令牌',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const tokenActor = await authenticateToken(issued.secret);
    if (!tokenActor) {
      throw new Error('证据包 SQL 采样只读令牌鉴权失败');
    }

    const violations = await checkDatabaseInvariants();
    const activeScope = { kind: 'iteration' as const, iterationId: seeded.activeIterationId };
    const currentMonth = todayInTimezone(DEFAULT_APP_TIMEZONE).slice(0, 7);

    const cards = await withQueryCounter(() => listProjectCards(adminActor));
    const table = await withQueryCounter(() =>
      queryTable(adminActor, seeded.projectId, activeScope, { config: defaultView }),
    );
    const board = await withQueryCounter(() =>
      queryBoard(adminActor, seeded.projectId, activeScope, { filters: {}, swimlanes: true }),
    );
    const analytics = await withQueryCounter(() =>
      getIterationAnalytics(adminActor, seeded.projectId, seeded.activeIterationId, { period: 'iteration' }),
    );
    const workload = await withQueryCounter(() =>
      getTeamWorkload(adminActor, { period: 'month', month: currentMonth }),
    );
    const readonlyList = await withQueryCounter(() =>
      read('list_items', tokenActor, { projectId: seeded.projectId, scope: activeScope }),
    );

    const counts: Record<(typeof READ_PATH_KEYS)[number], number> = {
      listProjectCards: cards.queries.length,
      queryTable: table.queries.length,
      queryBoard: board.queries.length,
      getIterationAnalytics: analytics.queries.length,
      getTeamWorkload: workload.queries.length,
      readListItems: readonlyList.queries.length,
    };

    const sqlBudgets: SqlBudgetEntry[] = READ_PATH_KEYS.map((operation) => {
      const actualQueries = counts[operation];
      const maxQueries = baseline.queryCountMax[operation];
      return {
        operation,
        actualQueries,
        maxQueries,
        passed: actualQueries <= maxQueries,
      };
    });

    return { violations, sqlBudgets };
  } finally {
    await clean();
  }
}

function loadQueryCountMaxBaseline(repoRoot: string): Partial<Record<ReadPathKey, number>> {
  try {
    const raw = readFileSync(path.join(repoRoot, 'tests/arch/ratchet-baseline.json'), 'utf8');
    const parsed = JSON.parse(raw) as { queryCountMax?: Partial<Record<ReadPathKey, number>> };
    return parsed.queryCountMax ?? {};
  } catch {
    return {};
  }
}

export function buildDbProbeFailureFallback(
  error: unknown,
  queryCountMax: Partial<Record<ReadPathKey, number>> = {},
): ProbeOutput {
  const detail = error instanceof Error ? error.message : String(error);
  const violations: InvariantViolation[] = [
    {
      rule: 'probe_execution',
      detail: `DB 不变量与 SQL 预算探针执行失败：${detail}`,
    },
  ];
  const sqlBudgets: SqlBudgetEntry[] = READ_PATH_KEYS.map((operation) => ({
    operation,
    actualQueries: -1,
    maxQueries: typeof queryCountMax[operation] === 'number' ? queryCountMax[operation] : 0,
    passed: false,
  }));
  return { violations, sqlBudgets };
}

function invokeInternalDbProbeSubprocess(repoRoot: string): ProbeOutput {
  const tsxBin = path.resolve(repoRoot, 'node_modules/tsx/dist/cli.mjs');
  const selfScript = path.resolve(repoRoot, 'scripts/verify-evidence.ts');
  const res = spawnSync(process.execPath, [tsxBin, selfScript, '--internal-db-probe'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      KANBAN_QUERY_METRICS: '1',
    },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });

  if (res.status !== 0) {
    throw new Error(
      `DB 不变量与 SQL 预算采集失败：${res.error?.message || res.stderr?.trim() || res.stdout?.trim() || '未知错误'}`,
    );
  }

  const probeLine = res.stdout.split(/\r?\n/).find((line) => line.startsWith(PROBE_OUTPUT_PREFIX));
  if (!probeLine) {
    throw new Error('DB 不变量与 SQL 预算采集未输出结构化 JSON 结果');
  }

  return JSON.parse(probeLine.slice(PROBE_OUTPUT_PREFIX.length)) as ProbeOutput;
}

export function collectLiveDbAndSqlProbe(
  repoRoot: string,
  invokeProbe: () => ProbeOutput = () => invokeInternalDbProbeSubprocess(repoRoot),
): ProbeOutput {
  console.log('==> [3/4] 采集隔离测试库 DB 不变量与 6 条核心读路径 SQL 预算');
  try {
    return invokeProbe();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`DB 不变量与 SQL 预算采集失败：${message}`);
    return buildDbProbeFailureFallback(error, loadQueryCountMaxBaseline(repoRoot));
  }
}

export function buildMutateCommandArgs(since?: string): string[] {
  const args = ['run', 'test:mutate'];
  if (since !== undefined) {
    args.push('--', '--since', since);
  }
  return args;
}

function runOptionalMutationGate(repoRoot: string, since?: string): MutationEvidenceSummary {
  console.log('==> [附加] 执行增量变异测试 (npm run test:mutate)');
  const reportAbsPath = path.join(repoRoot, 'test-results/mutation-report.json');
  rmSync(reportAbsPath, { force: true });

  const mutateArgs = buildMutateCommandArgs(since);
  const run = runCommandCapturing('npm', mutateArgs, repoRoot);

  if (run.status === 0 && !existsSync(reportAbsPath)) {
    return {
      executed: true,
      passed: true,
      skipped: true,
      threshold: DEFAULT_MUTATION_THRESHOLD,
      markdown: '本次变更未命中可变异 unit 生产源码文件，已安全跳过增量变异测试。',
    };
  }

  if (!existsSync(reportAbsPath)) {
    return {
      executed: true,
      passed: false,
      threshold: DEFAULT_MUTATION_THRESHOLD,
      markdown: '增量变异测试执行失败且未产出 mutation-report.json。',
    };
  }

  const rawReport = JSON.parse(readFileSync(reportAbsPath, 'utf8')) as unknown;
  const formatted = formatMutationSummary(rawReport, DEFAULT_MUTATION_THRESHOLD);
  return {
    executed: true,
    passed: run.status === 0 && formatted.passed,
    score: formatted.score,
    threshold: DEFAULT_MUTATION_THRESHOLD,
    survivedCount: formatted.survivedCount,
    markdown: formatted.markdown,
  };
}

export async function runVerifyEvidenceCli(
  argv: readonly string[],
  repoRoot = process.cwd(),
  runners: VerifyEvidenceRunners = {},
): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE_TEXT);
    return 0;
  }

  if (argv.includes('--internal-db-probe')) {
    const probe = await runInternalDbProbe(repoRoot);
    console.log(`${PROBE_OUTPUT_PREFIX}${JSON.stringify(probe)}`);
    return 0;
  }

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor !== 24) {
    throw new Error(`需要 Node.js 24 LTS（当前为 ${process.versions.node}），请切换版本后重试。`);
  }

  try {
    testDatabaseUrl();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `隔离测试库校验失败（${detail}）。请先执行 set -a; . ./.env.example; set +a 并确认 postgres-test 已启动。`,
    );
  }

  const options = parseVerifyEvidenceArgs(argv);
  const outDir = path.join(repoRoot, 'test-results/evidence');
  mkdirSync(outDir, { recursive: true });

  const capabilityMap = JSON.parse(
    readFileSync(path.join(repoRoot, 'tests/capability-map.json'), 'utf8'),
  ) as CapabilityMap;
  const changedFiles = runners.resolveChanged
    ? runners.resolveChanged(options.since, repoRoot)
    : resolveChangedFiles(
        {
          scope: 'unit',
          threshold: DEFAULT_MUTATION_THRESHOLD,
          ...(options.since ? { since: options.since } : {}),
        },
        repoRoot,
      );
  const impactedIds = resolveImpactedCapabilities(changedFiles, capabilityMap);
  const impactedCapabilities = impactedIds.map((id) => ({
    id,
    ...capabilityMap.capabilities[id],
  }));

  const check = runners.runCheck ? runners.runCheck(repoRoot) : runCheckGate(repoRoot);
  const integration = runners.runIntegration
    ? runners.runIntegration(repoRoot, outDir)
    : runCoreIntegrationVerification(repoRoot, outDir);
  const probe = collectLiveDbAndSqlProbe(repoRoot, runners.runDbProbe);
  const dbInvariants: DbInvariantsSummary = {
    passed: probe.violations.length === 0,
    violationCount: probe.violations.length,
    violations: probe.violations,
  };

  const mutation: MutationEvidenceSummary = options.withMutate
    ? runners.runMutate
      ? runners.runMutate(repoRoot, options.since)
      : runOptionalMutationGate(repoRoot, options.since)
    : { executed: false, passed: true };

  let visual: VisualEvidenceSummary = {
    executed: false,
    passed: true,
    totalCaptures: 0,
    seriousA11yTotal: 0,
    maxOverflowPx: 0,
    pages: [],
  };

  if (!options.skipScreenshots) {
    console.log('==> [4/4] 执行双视口视觉截图与 WCAG 2 A/AA 无障碍采集');
    try {
      const captureVisual =
        runners.captureVisual ?? (await import('../tests/e2e/evidence.capture')).captureVisualEvidence;
      const pages = await captureVisual(outDir);
      const seriousA11yTotal = pages.reduce((sum, page) => sum + page.seriousA11yViolations, 0);
      const maxOverflowPx = pages.reduce((max, page) => Math.max(max, page.overflowPx), 0);
      visual = {
        executed: true,
        passed: pages.length > 0 && seriousA11yTotal === 0 && maxOverflowPx <= 0,
        totalCaptures: pages.length,
        seriousA11yTotal,
        maxOverflowPx,
        pages,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`双视口视觉与无障碍采集失败：${message}`);
      visual = {
        executed: true,
        passed: false,
        error: message,
        totalCaptures: 0,
        seriousA11yTotal: 0,
        maxOverflowPx: 0,
        pages: [],
      };
    }
  } else {
    console.log('==> [4/4] 已传入 --skip-screenshots，跳过双视口截图与无障碍采集');
  }

  const overallPassed =
    check.passed &&
    (integration.exitCode === undefined || integration.exitCode === 0) &&
    integration.suites.length > 0 &&
    integration.suites.every((suite) => suite.passed && suite.totalTests > 0) &&
    dbInvariants.passed &&
    integration.permissionMatrix.passed &&
    integration.openApi.passed &&
    probe.sqlBudgets.length > 0 &&
    probe.sqlBudgets.every((budget) => budget.passed) &&
    (!mutation.executed || mutation.passed) &&
    (!visual.executed || visual.passed);

  const summary: EvidenceSummary = {
    generatedAt: new Date().toISOString(),
    gitRef: getGitRefSummary(repoRoot),
    ...(options.since ? { sinceRef: options.since } : {}),
    overallPassed,
    ...(integration.exitCode !== undefined ? { integrationExitCode: integration.exitCode } : {}),
    changedFiles,
    impactedCapabilities,
    check,
    integrationSuites: integration.suites,
    dbInvariants,
    permissionMatrix: integration.permissionMatrix,
    openApi: integration.openApi,
    sqlBudgets: probe.sqlBudgets,
    mutation,
    visual,
  };

  const summaryJsonPath = path.join(outDir, 'summary.json');
  const summaryMdPath = path.join(outDir, 'summary.md');
  writeFileSync(summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  writeFileSync(summaryMdPath, `${renderEvidenceMarkdown(summary)}\n`, 'utf8');

  console.log(`\n==> 验证证据包已生成：`);
  console.log(`  - Markdown 摘要：test-results/evidence/summary.md`);
  console.log(`  - JSON 结构化证据：test-results/evidence/summary.json`);
  if (visual.executed) {
    console.log(
      `  - 双视口截图：test-results/evidence/screenshots/（共 ${visual.totalCaptures} 张，严重 a11y 违规 ${visual.seriousA11yTotal} 项）`,
    );
  }
  console.log(`  - 总体结论：${overallPassed ? '通过' : '失败'}`);

  return overallPassed ? 0 : 1;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  (() => {
    try {
      return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
    } catch {
      return false;
    }
  })();

if (isEntrypoint) {
  runVerifyEvidenceCli(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}

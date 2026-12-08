import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { testDatabaseUrl } from '../tests/support/setup-db';

export type MutateScope = 'unit' | 'integration';

export type MutateOptions = {
  since?: string;
  files?: string[];
  scope: MutateScope;
  threshold: number;
};

export type MutationSummaryResult = {
  score: number;
  passed: boolean;
  survivedCount: number;
  markdown: string;
};

const DEFAULT_SCOPE: MutateScope = 'unit';
const DEFAULT_THRESHOLD = 75;
const REPORT_RELATIVE_PATH = 'test-results/mutation-report.json';

const UNIT_PURE_SERVER_FILES = new Set([
  'src/server/accounts/passwords.ts',
  'src/server/cursor.ts',
  'src/server/reporting/capacity-math.ts',
  'src/server/reporting/interpolation.ts',
  'src/server/reporting/timezone.ts',
  'src/server/views/quick-filters.ts',
  'src/server/work-items/template-definition.ts',
]);

const UNIT_EXCLUDED_UI_FILES = new Set(['src/ui/workspace/toast.ts', 'src/ui/charts/echarts-setup.ts']);

const USAGE_TEXT = [
  '用法：npm run test:mutate -- [options]',
  '  --since <ref>             指定对比基准 ref（默认优先读取工作区改动，干净时回退 HEAD~1...HEAD）',
  '  --files <csv>             显式指定要进行变异测试的文件列表（逗号分隔）',
  '  --scope <unit|integration> 变异作用域，默认 unit（integration 强制串行并校验 TEST_DATABASE_URL）',
  '  --threshold <0-100>       最低击杀率阈值百分比，默认 75',
  '  -h, --help                显示此帮助信息',
].join('\n');

function takeFlagValue(argv: readonly string[], index: number, flag: string): { value: string; nextIndex: number } {
  const eqIndex = argv[index].indexOf('=');
  if (eqIndex !== -1) {
    const value = argv[index].slice(eqIndex + 1);
    if (!value) {
      throw new Error(`参数 ${flag} 缺少取值`);
    }
    return { value, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`参数 ${flag} 缺少取值`);
  }
  return { value: next, nextIndex: index + 1 };
}

function parseScopeValue(raw: string): MutateScope {
  if (raw === 'unit' || raw === 'integration') {
    return raw;
  }
  throw new Error(`参数 --scope 仅支持 unit 或 integration，实际为：${raw}`);
}

function parseThresholdValue(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`参数 --threshold 必须为 0 到 100 之间的数字，实际为：${raw}`);
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new Error(`参数 --threshold 必须为 0 到 100 之间的数字，实际为：${raw}`);
  }
  return parsed;
}

function parseFilesCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function parseMutateArgs(argv: readonly string[]): MutateOptions {
  let since: string | undefined;
  let files: string[] | undefined;
  let scope: MutateScope = DEFAULT_SCOPE;
  let threshold = DEFAULT_THRESHOLD;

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
    if (token === '--files' || token.startsWith('--files=')) {
      const { value, nextIndex } = takeFlagValue(argv, i, '--files');
      files = parseFilesCsv(value);
      i = nextIndex;
      continue;
    }
    if (token === '--scope' || token.startsWith('--scope=')) {
      const { value, nextIndex } = takeFlagValue(argv, i, '--scope');
      scope = parseScopeValue(value);
      i = nextIndex;
      continue;
    }
    if (token === '--threshold' || token.startsWith('--threshold=')) {
      const { value, nextIndex } = takeFlagValue(argv, i, '--threshold');
      threshold = parseThresholdValue(value);
      i = nextIndex;
      continue;
    }
    throw new Error(`未知参数：${token}`);
  }

  return {
    scope,
    threshold,
    ...(since !== undefined ? { since } : {}),
    ...(files !== undefined ? { files } : {}),
  };
}

function normalizeRepoRelPath(filePath: string): string {
  return filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function isMutableProductionTsFile(relPath: string): boolean {
  if (!relPath.endsWith('.ts') || relPath.endsWith('.d.ts')) {
    return false;
  }
  if (relPath.endsWith('.test.ts') || relPath.endsWith('.spec.ts')) {
    return false;
  }
  return relPath.startsWith('src/');
}

function matchesUnitScope(relPath: string): boolean {
  if (!isMutableProductionTsFile(relPath)) {
    return false;
  }
  if (relPath.startsWith('src/shared/') || relPath.startsWith('src/lib/')) {
    return true;
  }
  if (relPath.startsWith('src/server/')) {
    return UNIT_PURE_SERVER_FILES.has(relPath);
  }
  if (relPath.startsWith('src/ui/')) {
    return !UNIT_EXCLUDED_UI_FILES.has(relPath);
  }
  return false;
}

function matchesIntegrationScope(relPath: string): boolean {
  return isMutableProductionTsFile(relPath) && relPath.startsWith('src/server/');
}

export function selectMutationTargets(changedFiles: readonly string[], scope: MutateScope): string[] {
  const seen = new Set<string>();
  const targets: string[] = [];
  const matcher = scope === 'unit' ? matchesUnitScope : matchesIntegrationScope;

  for (const rawPath of changedFiles) {
    const normalized = normalizeRepoRelPath(rawPath);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    if (matcher(normalized)) {
      seen.add(normalized);
      targets.push(normalized);
    }
  }

  return targets;
}

export function buildStrykerArgs(targets: readonly string[], scope: MutateScope): string[] {
  const testFilesPattern = scope === 'unit' ? 'tests/unit/**/*.test.ts' : 'tests/integration/**/*.test.ts';
  const args = [
    'run',
    '--mutate',
    targets.join(','),
    '--testFiles',
    testFilesPattern,
    '--incrementalFile',
    `.stryker-tmp/incremental-${scope}.json`,
  ];
  if (scope === 'integration') {
    args.push('--concurrency', '1');
  }
  return args;
}

export function assertIsolatedIntegrationTestDb(): string {
  try {
    return testDatabaseUrl();
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    if (rawMessage === 'TEST_DATABASE_URL is required') {
      throw new Error(
        '执行 integration 作用域变异测试必须设置 TEST_DATABASE_URL（指向本地隔离测试库 kanban_test），请先执行 set -a; . ./.env.example; set +a。',
      );
    }
    if (rawMessage === 'TEST_DATABASE_URL must target the dedicated local kanban_test database and role') {
      throw new Error(
        'TEST_DATABASE_URL 必须指向本地隔离测试库 kanban_test 与角色 kanban_test（如 127.0.0.1:55433/kanban_test），严禁指向业务库。',
      );
    }
    if (rawMessage === 'DATABASE_URL and TEST_DATABASE_URL must use distinct database names') {
      throw new Error('DATABASE_URL 与 TEST_DATABASE_URL 不能指向同名数据库，请先隔离测试库环境变量后再试。');
    }
    throw new Error(`TEST_DATABASE_URL 校验失败，无法安全执行 integration 变异测试：${rawMessage}`);
  }
}

type RawReportPosition = { line?: number; column?: number };
type RawReportLocation = { start?: RawReportPosition; end?: RawReportPosition };
type RawReportMutant = {
  id?: string;
  mutatorName?: string;
  replacement?: string;
  status?: string;
  location?: RawReportLocation;
};
type RawReportFile = {
  source?: string;
  mutants?: RawReportMutant[];
};

type SurvivedMutantEntry = {
  filePath: string;
  line: number;
  column: number;
  mutatorName: string;
  statusLabel: '存活' | '未覆盖';
  originalCode?: string;
  replacementCode?: string;
};

function normalizeCodeSnippet(snippet: string): string {
  const collapsed = snippet.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= 120) {
    return collapsed;
  }
  return `${collapsed.slice(0, 117)}...`;
}

function extractSourceSlice(source: string | undefined, location: RawReportLocation | undefined): string | undefined {
  if (!source || !location?.start?.line || !location.start.column || !location.end?.line || !location.end.column) {
    return undefined;
  }
  const lines = source.split(/\r?\n/);
  const startLineIdx = location.start.line - 1;
  const endLineIdx = location.end.line - 1;
  if (startLineIdx < 0 || endLineIdx >= lines.length || startLineIdx > endLineIdx) {
    return undefined;
  }
  const startColIdx = Math.max(0, location.start.column - 1);
  const endColIdx = Math.max(0, location.end.column - 1);

  if (startLineIdx === endLineIdx) {
    const raw = lines[startLineIdx].slice(startColIdx, endColIdx);
    return raw ? normalizeCodeSnippet(raw) : undefined;
  }

  const parts: string[] = [lines[startLineIdx].slice(startColIdx)];
  for (let lineIdx = startLineIdx + 1; lineIdx < endLineIdx; lineIdx += 1) {
    parts.push(lines[lineIdx]);
  }
  parts.push(lines[endLineIdx].slice(0, endColIdx));
  const raw = parts.join('\n');
  return raw ? normalizeCodeSnippet(raw) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function filterMutationReport(
  report: unknown,
  targetFiles?: readonly string[],
): Record<string, unknown> & { files: Record<string, unknown> } {
  if (!isRecord(report) || !isRecord(report.files)) {
    throw new Error('变异测试报告格式无效：缺少 files 字段');
  }

  if (targetFiles === undefined) {
    return { ...report, files: report.files };
  }

  const allowedTargets = new Set(targetFiles.map(normalizeRepoRelPath).filter(Boolean));
  const filteredFiles: Record<string, unknown> = {};
  for (const filePath of Object.keys(report.files).sort()) {
    if (allowedTargets.has(normalizeRepoRelPath(filePath))) {
      filteredFiles[filePath] = report.files[filePath];
    }
  }

  return {
    ...report,
    files: filteredFiles,
  };
}

export function formatMutationSummary(
  report: unknown,
  threshold: number,
  targetFiles?: readonly string[],
): MutationSummaryResult {
  const scopedReport = filterMutationReport(report, targetFiles);

  let killed = 0;
  let timeout = 0;
  let survived = 0;
  let noCoverage = 0;
  let compileError = 0;
  let runtimeError = 0;
  let ignored = 0;
  const survivedEntries: SurvivedMutantEntry[] = [];

  for (const filePath of Object.keys(scopedReport.files).sort()) {
    const fileEntry = scopedReport.files[filePath];
    if (!isRecord(fileEntry)) {
      continue;
    }
    const rawFile = fileEntry as RawReportFile;
    const mutants = Array.isArray(rawFile.mutants) ? rawFile.mutants : [];
    const source = typeof rawFile.source === 'string' ? rawFile.source : undefined;

    for (const mutant of mutants) {
      if (!isRecord(mutant)) {
        continue;
      }
      const status = mutant.status;
      switch (status) {
        case 'Killed':
          killed += 1;
          break;
        case 'Timeout':
          timeout += 1;
          break;
        case 'Survived':
        case 'NoCoverage': {
          if (status === 'Survived') {
            survived += 1;
          } else {
            noCoverage += 1;
          }
          const line = typeof mutant.location?.start?.line === 'number' ? mutant.location.start.line : 1;
          const column = typeof mutant.location?.start?.column === 'number' ? mutant.location.start.column : 1;
          const mutatorName = typeof mutant.mutatorName === 'string' ? mutant.mutatorName : 'UnknownMutator';
          const replacementCode =
            typeof mutant.replacement === 'string' && mutant.replacement.trim()
              ? normalizeCodeSnippet(mutant.replacement)
              : undefined;
          const originalCode = extractSourceSlice(source, mutant.location);
          survivedEntries.push({
            filePath,
            line,
            column,
            mutatorName,
            statusLabel: status === 'Survived' ? '存活' : '未覆盖',
            originalCode,
            replacementCode,
          });
          break;
        }
        case 'CompileError':
          compileError += 1;
          break;
        case 'RuntimeError':
          runtimeError += 1;
          break;
        case 'Ignored':
          ignored += 1;
          break;
        default:
          break;
      }
    }
  }

  survivedEntries.sort((a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line || a.column - b.column);

  const detected = killed + timeout;
  const survivedCount = survived + noCoverage;
  const totalValid = detected + survivedCount;
  const score = totalValid > 0 ? Number(((detected / totalValid) * 100).toFixed(2)) : 100;
  const passed = score >= threshold;

  const lines: string[] = [
    '## 变异测试汇总',
    `- 有效变异体总计：${totalValid}（击杀 ${killed} / 超时 ${timeout} / 存活 ${survived} / 未覆盖 ${noCoverage}）`,
  ];

  const otherCount = compileError + runtimeError + ignored;
  if (otherCount > 0) {
    lines.push(`- 其余变异体：编译失败 ${compileError} / 运行错误 ${runtimeError} / 已忽略 ${ignored}`);
  }

  lines.push(`- 击杀率：${score}%（阈值：${threshold}%，结论：${passed ? '通过' : '未达标'}）`);

  if (survivedEntries.length === 0) {
    lines.push('- 存活与未覆盖变异体：0 个');
  } else {
    lines.push('', '### 存活与未覆盖变异体明细');
    for (const entry of survivedEntries) {
      const codeDetailParts: string[] = [];
      if (entry.originalCode) {
        codeDetailParts.push(`原代码：\`${entry.originalCode}\``);
      }
      if (entry.replacementCode) {
        codeDetailParts.push(`变异：\`${entry.replacementCode}\``);
      }
      const codeSuffix = codeDetailParts.length > 0 ? ` — ${codeDetailParts.join(' -> ')}` : '';
      lines.push(`- [${entry.statusLabel}] ${entry.filePath}:${entry.line} (${entry.mutatorName})${codeSuffix}`);
    }
  }

  return {
    score,
    passed,
    survivedCount,
    markdown: lines.join('\n'),
  };
}

function runGitLines(args: readonly string[], repoRoot: string, ignoreFailure = false): string[] {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) {
    if (ignoreFailure) {
      return [];
    }
    const stderr = result.stderr?.trim() || '未知 git 错误';
    throw new Error(`执行 git ${args.join(' ')} 失败：${stderr}`);
  }
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function gitRefExists(ref: string, repoRoot: string): boolean {
  const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: repoRoot, encoding: 'utf8' });
  return result.status === 0;
}

function collectWorkingTreeChanges(repoRoot: string): string[] {
  const trackedChanges = gitRefExists('HEAD', repoRoot)
    ? runGitLines(['diff', '--name-only', '--diff-filter=d', 'HEAD'], repoRoot)
    : [
        ...runGitLines(['diff', '--name-only', '--diff-filter=d'], repoRoot, true),
        ...runGitLines(['diff', '--name-only', '--cached', '--diff-filter=d'], repoRoot, true),
      ];
  const untracked = runGitLines(['ls-files', '--others', '--exclude-standard'], repoRoot, true);
  return Array.from(new Set([...trackedChanges, ...untracked]));
}

function hasWorkingTreeActivity(repoRoot: string): boolean {
  return runGitLines(['status', '--porcelain'], repoRoot, true).length > 0;
}

export function resolveChangedFiles(options: MutateOptions, repoRoot = process.cwd()): string[] {
  if (options.files !== undefined) {
    const normalizedFiles = options.files.map((filePath) => normalizeRepoRelPath(filePath)).filter(Boolean);
    const missingFiles = normalizedFiles.filter((relPath) => !existsSync(path.resolve(repoRoot, relPath)));
    if (missingFiles.length > 0) {
      throw new Error(`参数 --files 指定的目标文件不存在，已中止变异测试以防误报通过：${missingFiles.join('、')}`);
    }
    return normalizedFiles;
  }

  const workingTreeChanges = collectWorkingTreeChanges(repoRoot);
  if (options.since) {
    const sinceChanges = runGitLines(['diff', '--name-only', '--diff-filter=d', `${options.since}...HEAD`], repoRoot);
    return Array.from(new Set([...sinceChanges, ...workingTreeChanges])).filter((relPath) =>
      existsSync(path.resolve(repoRoot, relPath)),
    );
  }

  if (workingTreeChanges.length > 0 || hasWorkingTreeActivity(repoRoot)) {
    return workingTreeChanges;
  }

  if (gitRefExists('HEAD~1', repoRoot)) {
    return runGitLines(['diff', '--name-only', '--diff-filter=d', 'HEAD~1...HEAD'], repoRoot);
  }

  return [];
}

function runMutateCli(argv: readonly string[], repoRoot = process.cwd()): number {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE_TEXT);
    return 0;
  }

  const options = parseMutateArgs(argv);
  const changedFiles = resolveChangedFiles(options, repoRoot);
  const targets = selectMutationTargets(changedFiles, options.scope);

  if (targets.length === 0) {
    console.log(`未检测到符合 ${options.scope} 作用域的可变异源码文件，跳过本次变异测试。`);
    return 0;
  }

  if (options.scope === 'integration') {
    assertIsolatedIntegrationTestDb();
  }

  const reportAbsPath = path.resolve(repoRoot, REPORT_RELATIVE_PATH);
  mkdirSync(path.dirname(reportAbsPath), { recursive: true });
  rmSync(reportAbsPath, { force: true });

  const strykerBin = path.resolve(repoRoot, 'node_modules/@stryker-mutator/core/bin/stryker.js');
  if (!existsSync(strykerBin)) {
    throw new Error(`未找到 StrykerJS 可执行入口：${strykerBin}，请先执行 npm install。`);
  }

  const strykerArgs = buildStrykerArgs(targets, options.scope);
  console.log(`正在执行 StrykerJS 增量变异测试（作用域：${options.scope}，目标文件 ${targets.length} 个）：`);
  console.log(targets.map((target) => `  - ${target}`).join('\n'));

  const strykerRun = spawnSync(process.execPath, [strykerBin, ...strykerArgs], {
    cwd: repoRoot,
    env: process.env,
    stdio: 'inherit',
  });

  if (strykerRun.status !== 0) {
    console.error(`StrykerJS 变异测试执行失败（退出码：${strykerRun.status ?? '未知'}）。`);
    return strykerRun.status ?? 1;
  }

  if (!existsSync(reportAbsPath)) {
    console.error(`未生成变异测试报告文件：${REPORT_RELATIVE_PATH}`);
    return 1;
  }

  const rawReport = JSON.parse(readFileSync(reportAbsPath, 'utf8')) as unknown;
  const filteredReport = filterMutationReport(rawReport, targets);
  writeFileSync(reportAbsPath, `${JSON.stringify(filteredReport)}\n`, 'utf8');
  const summary = formatMutationSummary(filteredReport, options.threshold, targets);
  console.log(`\n${summary.markdown}`);

  return summary.passed ? 0 : 1;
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
  try {
    process.exitCode = runMutateCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

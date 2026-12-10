import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EVIDENCE_ROUTES, validateEvidenceRouteSlugs, type PageEvidence } from '../tests/e2e/evidence-routes';
import { testDatabaseUrl } from '../tests/support/setup-db';

export type VerifyEvidenceOptions = {
  skipScreenshots: boolean;
  screenshotsOnly: boolean;
  routes?: string[];
};

export type GateResult = {
  name: string;
  passed: boolean;
  detail: string;
};

export type SimpleEvidenceSummary = {
  generatedAt: string;
  overallPassed: boolean;
  gates: GateResult[];
  visual: {
    executed: boolean;
    passed: boolean;
    error?: string;
    pages: PageEvidence[];
  };
};

export type VerifyEvidenceRunners = {
  runCommand?: (command: string, args: readonly string[], cwd: string) => number;
  captureVisual?: (outDir: string, options?: { slugs?: readonly string[] }) => Promise<PageEvidence[]>;
  assertTestDb?: () => void;
};

const CORE_INTEGRATION_SUITES = [
  'tests/integration/permission-matrix.test.ts',
  'tests/integration/query-budgets.test.ts',
  'tests/integration/stateful-model.property.test.ts',
  'tests/integration/api.test.ts',
  'tests/integration/mcp.test.ts',
] as const;

const USAGE_TEXT = [
  '用法：npm run verify:evidence -- [options]',
  '  --skip-screenshots        仅跑关键验证门禁，跳过双视口截图与无障碍采集',
  '  --screenshots-only        跳过门禁，仅采集双视口截图与无障碍结果',
  `  --routes <slug1,slug2>    仅采集指定路由（可选：${EVIDENCE_ROUTES.map((r) => r.slug).join(', ')}）`,
  '  -h, --help                显示此帮助信息',
].join('\n');

function takeRoutesValue(argv: readonly string[], index: number): { raw: string; nextIndex: number } {
  const token = argv[index];
  const eqIndex = token.indexOf('=');
  if (eqIndex !== -1) {
    const raw = token.slice(eqIndex + 1).trim();
    if (!raw) throw new Error('参数 --routes 缺少取值');
    return { raw, nextIndex: index };
  }
  const next = argv[index + 1];
  if (!next || next.startsWith('--') || !next.trim()) {
    throw new Error('参数 --routes 缺少取值');
  }
  return { raw: next.trim(), nextIndex: index + 1 };
}

export function parseVerifyEvidenceArgs(argv: readonly string[]): VerifyEvidenceOptions {
  let skipScreenshots = false;
  let screenshotsOnly = false;
  let routes: string[] | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') continue;
    if (token === '--skip-screenshots') {
      skipScreenshots = true;
      continue;
    }
    if (token === '--screenshots-only') {
      screenshotsOnly = true;
      continue;
    }
    if (token === '--routes' || token.startsWith('--routes=')) {
      const { raw, nextIndex } = takeRoutesValue(argv, i);
      const slugs = Array.from(
        new Set(
          raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      );
      if (slugs.length === 0) {
        throw new Error('参数 --routes 至少需要指定一个有效路由 slug');
      }
      validateEvidenceRouteSlugs(slugs);
      routes = slugs;
      i = nextIndex;
      continue;
    }
    throw new Error(`未知参数：${token}`);
  }

  if (skipScreenshots && screenshotsOnly) {
    throw new Error('--skip-screenshots 与 --screenshots-only 不能同时使用');
  }
  if (skipScreenshots && routes) {
    throw new Error('--skip-screenshots 与 --routes 不能同时使用');
  }

  return {
    skipScreenshots,
    screenshotsOnly,
    ...(routes ? { routes } : {}),
  };
}

export function renderSimpleEvidenceMarkdown(summary: SimpleEvidenceSummary): string {
  const lines: string[] = [
    `# 验证摘要（${summary.overallPassed ? '通过' : '失败'}）`,
    '',
    `生成时间：${summary.generatedAt}`,
  ];

  if (summary.gates.length > 0) {
    lines.push('', '## 关键门禁', '', '| 检查项 | 状态 | 说明 |', '| :--- | :---: | :--- |');
    for (const gate of summary.gates) {
      lines.push(`| ${gate.name} | ${gate.passed ? '通过' : '失败'} | ${gate.detail} |`);
    }
  }

  lines.push('', '## 双视口视觉与无障碍');
  if (!summary.visual.executed) {
    lines.push('', '已跳过浏览器截图采集。');
  } else if (summary.visual.error) {
    lines.push('', `采集失败：${summary.visual.error}`);
  } else {
    lines.push('', '| 页面 | 视口 | 横向溢出 | 严重 a11y | 截图 |', '| :--- | :---: | :---: | :---: | :--- |');
    for (const page of summary.visual.pages) {
      lines.push(
        `| ${page.label} | ${page.viewport} | ${page.overflowPx}px | ${page.seriousA11yViolations} | ${page.screenshotRelPath} |`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

function defaultRunCommand(command: string, args: readonly string[], cwd: string): number {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: 'inherit' });
  return result.status ?? 1;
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

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor !== 24) {
    throw new Error(`需要 Node.js 24 LTS（当前为 ${process.versions.node}），请先运行 fnm use 24 切换版本后重试。`);
  }

  const options = parseVerifyEvidenceArgs(argv);
  const assertTestDb =
    runners.assertTestDb ??
    (() => {
      try {
        testDatabaseUrl();
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `隔离测试库校验失败（${detail}）。请先执行 set -a; . ./.env.example; set +a 并确认 postgres-test 已启动。`,
        );
      }
    });
  assertTestDb();

  const outDir = path.join(repoRoot, 'test-results/evidence');
  mkdirSync(outDir, { recursive: true });

  const runCommand = runners.runCommand ?? defaultRunCommand;
  const gates: GateResult[] = [];

  if (!options.screenshotsOnly) {
    const checkStatus = runCommand('npm', ['run', 'check'], repoRoot);
    gates.push({
      name: '静态检查与单测',
      passed: checkStatus === 0,
      detail: checkStatus === 0 ? 'npm run check 通过' : `退出码 ${checkStatus}`,
    });

    const intStatus = runCommand('npm', ['run', 'test:integration', '--', ...CORE_INTEGRATION_SUITES], repoRoot);
    gates.push({
      name: '核心集成不变量',
      passed: intStatus === 0,
      detail: intStatus === 0 ? '权限/SQL预算/状态机/OpenAPI/MCP 通过' : `退出码 ${intStatus}`,
    });

    const seedStatus = runCommand(
      'npm',
      ['run', 'cli', '--', 'test', 'seed', '--scenario', 'complex-workspace'],
      repoRoot,
    );
    const invStatus =
      seedStatus === 0 ? runCommand('npm', ['run', 'cli', '--', 'test', 'check-invariants'], repoRoot) : 1;
    gates.push({
      name: 'DB 全局不变量',
      passed: seedStatus === 0 && invStatus === 0,
      detail:
        seedStatus !== 0
          ? `complex-workspace 造数失败（退出码 ${seedStatus}）`
          : invStatus === 0
            ? 'complex-workspace 造数与巡检 0 违规'
            : `巡检失败（退出码 ${invStatus}）`,
    });
  }

  const visual: SimpleEvidenceSummary['visual'] = {
    executed: false,
    passed: true,
    pages: [],
  };

  if (!options.skipScreenshots) {
    visual.executed = true;
    try {
      const captureVisual =
        runners.captureVisual ?? (await import('../tests/e2e/evidence.capture')).captureVisualEvidence;
      const pages = await captureVisual(outDir, options.routes ? { slugs: options.routes } : undefined);
      visual.pages = pages;
      visual.passed = pages.length > 0 && pages.every((p) => p.seriousA11yViolations === 0 && p.overflowPx <= 0);
    } catch (error) {
      visual.passed = false;
      visual.error = error instanceof Error ? error.message : String(error);
    }
  }

  const overallPassed = gates.every((g) => g.passed) && (!visual.executed || visual.passed);
  const summary: SimpleEvidenceSummary = {
    generatedAt: new Date().toISOString(),
    overallPassed,
    gates,
    visual,
  };

  const summaryMdPath = path.join(outDir, 'summary.md');
  writeFileSync(summaryMdPath, renderSimpleEvidenceMarkdown(summary), 'utf8');

  console.log(`\n==> 验证摘要已生成：test-results/evidence/summary.md（结论：${overallPassed ? '通过' : '失败'}）`);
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

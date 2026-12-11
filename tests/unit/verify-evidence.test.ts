import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseVerifyEvidenceArgs,
  renderSimpleEvidenceMarkdown,
  runVerifyEvidenceCli,
  type SimpleEvidenceSummary,
} from '../../scripts/verify-evidence';

describe('verify-evidence', () => {
  it('parses_flags_and_validates_route_slugs', () => {
    expect(parseVerifyEvidenceArgs([])).toEqual({
      skipScreenshots: false,
      screenshotsOnly: false,
    });
    expect(parseVerifyEvidenceArgs(['--skip-screenshots'])).toEqual({
      skipScreenshots: true,
      screenshotsOnly: false,
    });
    expect(parseVerifyEvidenceArgs(['--screenshots-only', '--routes', '01-login,05-project-board'])).toEqual({
      skipScreenshots: false,
      screenshotsOnly: true,
      routes: ['01-login', '05-project-board'],
    });
    expect(parseVerifyEvidenceArgs(['--routes=03-project-table,03-project-table-bulk,09-project-timeline'])).toEqual({
      skipScreenshots: false,
      screenshotsOnly: false,
      routes: ['03-project-table', '03-project-table-bulk', '09-project-timeline'],
    });

    expect(() => parseVerifyEvidenceArgs(['--skip-screenshots', '--screenshots-only'])).toThrow(/不能同时使用/);
    expect(() => parseVerifyEvidenceArgs(['--skip-screenshots', '--routes', '01-login'])).toThrow(/不能同时使用/);
    expect(() => parseVerifyEvidenceArgs(['--routes', 'unknown-route'])).toThrow(/未知路由/);
    expect(() => parseVerifyEvidenceArgs(['--routes'])).toThrow(/缺少取值/);
    expect(() => parseVerifyEvidenceArgs(['--bad-flag'])).toThrow(/未知参数/);
  });

  it('renders_concise_markdown_summary', () => {
    const passing: SimpleEvidenceSummary = {
      generatedAt: '2026-12-09T00:00:00.000Z',
      overallPassed: true,
      gates: [{ name: '静态检查与单测', passed: true, detail: 'npm run check 通过' }],
      visual: {
        executed: true,
        passed: true,
        pages: [
          {
            route: '/login',
            label: '登录页',
            viewport: '1920x1080',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/01-login-1920x1080.png',
          },
          {
            route: '/login',
            label: '登录页',
            viewport: '1280x800',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/01-login-1280x800.png',
          },
        ],
      },
    };
    const md = renderSimpleEvidenceMarkdown(passing);
    expect(md).toContain('# 验证摘要（通过）');
    expect(md).toContain('| 静态检查与单测 | 通过 |');
    expect(md).toContain('| 登录页 | 1280x800 | 0px | 0 | screenshots/01-login-1280x800.png |');

    const skippedMd = renderSimpleEvidenceMarkdown({
      generatedAt: '2026-12-09T00:00:00.000Z',
      overallPassed: false,
      gates: [{ name: 'DB 全局不变量', passed: false, detail: '巡检失败（退出码 1）' }],
      visual: { executed: false, passed: true, pages: [] },
    });
    expect(skippedMd).toContain('# 验证摘要（失败）');
    expect(skippedMd).toContain('已跳过浏览器截图采集。');
  });

  it('enforces_default_test_database_isolation_guard', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-db-guard-'));
    const prevTestDb = process.env.TEST_DATABASE_URL;
    const prevDb = process.env.DATABASE_URL;
    try {
      delete process.env.TEST_DATABASE_URL;
      await expect(runVerifyEvidenceCli(['--skip-screenshots'], tempDir)).rejects.toThrow(/隔离测试库校验失败/);

      process.env.TEST_DATABASE_URL = 'postgresql://kanban:kanban@127.0.0.1:55432/kanban';
      await expect(runVerifyEvidenceCli(['--skip-screenshots'], tempDir)).rejects.toThrow(/隔离测试库校验失败/);
    } finally {
      if (prevTestDb === undefined) {
        delete process.env.TEST_DATABASE_URL;
      } else {
        process.env.TEST_DATABASE_URL = prevTestDb;
      }
      if (prevDb === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDb;
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('orchestrates_gates_and_screenshots_via_injected_runners', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-lean-'));
    const okPage = {
      route: '/login',
      label: '登录页',
      viewport: '1280x800' as const,
      overflowPx: 0,
      seriousA11yViolations: 0,
      screenshotRelPath: 'screenshots/01-login-1280x800.png',
    };
    try {
      expect(await runVerifyEvidenceCli(['--help'], tempDir)).toBe(0);

      const commands: string[] = [];
      const capturedSlugs: Array<readonly string[] | undefined> = [];

      const okCode = await runVerifyEvidenceCli(['--routes', '01-login'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: (cmd, args) => {
          commands.push(`${cmd} ${args.join(' ')}`);
          return 0;
        },
        captureVisual: async (_outDir, options) => {
          capturedSlugs.push(options?.slugs);
          return [okPage];
        },
      });
      expect(okCode).toBe(0);
      expect(commands).toEqual([
        'npm run check',
        'npm run test:integration -- tests/integration/permission-matrix.test.ts tests/integration/query-budgets.test.ts tests/integration/stateful-model.property.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts',
        'npm run cli -- test seed --scenario complex-workspace',
        'npm run cli -- test check-invariants',
      ]);
      expect(capturedSlugs).toEqual([['01-login']]);
      expect(readFileSync(path.join(tempDir, 'test-results/evidence/summary.md'), 'utf8')).toContain(
        '# 验证摘要（通过）',
      );

      const seedFailCommands: string[] = [];
      const seedFailCode = await runVerifyEvidenceCli(['--skip-screenshots'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: (cmd, args) => {
          const full = `${cmd} ${args.join(' ')}`;
          seedFailCommands.push(full);
          return args.includes('seed') ? 1 : 0;
        },
      });
      expect(seedFailCode).toBe(1);
      expect(seedFailCommands.some((c) => c.includes('check-invariants'))).toBe(false);

      let gateCalled = false;
      const screenshotsOnlyCode = await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: () => {
          gateCalled = true;
          return 0;
        },
        captureVisual: async () => [okPage],
      });
      expect(screenshotsOnlyCode).toBe(0);
      expect(gateCalled).toBe(false);

      let captureCalled = false;
      const failCode = await runVerifyEvidenceCli(['--skip-screenshots'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: (_cmd, args) => (args.includes('check') ? 1 : 0),
        captureVisual: async () => {
          captureCalled = true;
          return [okPage];
        },
      });
      expect(failCode).toBe(1);
      expect(captureCalled).toBe(false);

      const throwCode = await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
        assertTestDb: () => undefined,
        captureVisual: async () => {
          throw new Error('chromium 启动失败');
        },
      });
      expect(throwCode).toBe(1);
      expect(readFileSync(path.join(tempDir, 'test-results/evidence/summary.md'), 'utf8')).toContain(
        '采集失败：chromium 启动失败',
      );

      expect(
        await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
          assertTestDb: () => undefined,
          captureVisual: async () => [{ ...okPage, overflowPx: 12 }],
        }),
      ).toBe(1);

      expect(
        await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
          assertTestDb: () => undefined,
          captureVisual: async () => [{ ...okPage, seriousA11yViolations: 1 }],
        }),
      ).toBe(1);

      expect(
        await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
          assertTestDb: () => undefined,
          captureVisual: async () => [],
        }),
      ).toBe(1);

      const { captureVisualEvidence } = await import('../e2e/evidence.capture');
      await expect(captureVisualEvidence(tempDir, { slugs: ['unknown-slug'] })).rejects.toThrow(/未知路由/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

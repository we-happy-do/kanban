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
    expect(parseVerifyEvidenceArgs(['--routes=03-project-table'])).toEqual({
      skipScreenshots: false,
      screenshotsOnly: false,
      routes: ['03-project-table'],
    });

    expect(() => parseVerifyEvidenceArgs(['--skip-screenshots', '--screenshots-only'])).toThrow(/不能同时使用/);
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
      gates: [{ name: 'DB 全局不变量', passed: false, detail: '退出码 1' }],
      visual: { executed: false, passed: true, pages: [] },
    });
    expect(skippedMd).toContain('# 验证摘要（失败）');
    expect(skippedMd).toContain('已跳过浏览器截图采集。');
  });

  it('orchestrates_gates_and_screenshots_via_injected_runners', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'verify-evidence-lean-'));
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
          return [
            {
              route: '/login',
              label: '登录页',
              viewport: '1280x800',
              overflowPx: 0,
              seriousA11yViolations: 0,
              screenshotRelPath: 'screenshots/01-login-1280x800.png',
            },
          ];
        },
      });
      expect(okCode).toBe(0);
      expect(commands).toHaveLength(3);
      expect(capturedSlugs).toEqual([['01-login']]);
      const written = readFileSync(path.join(tempDir, 'test-results/evidence/summary.md'), 'utf8');
      expect(written).toContain('# 验证摘要（通过）');

      let gateCalled = false;
      const screenshotsOnlyCode = await runVerifyEvidenceCli(['--screenshots-only'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: () => {
          gateCalled = true;
          return 0;
        },
        captureVisual: async () => [
          {
            route: '/login',
            label: '登录页',
            viewport: '1280x800',
            overflowPx: 0,
            seriousA11yViolations: 0,
            screenshotRelPath: 'screenshots/01-login-1280x800.png',
          },
        ],
      });
      expect(screenshotsOnlyCode).toBe(0);
      expect(gateCalled).toBe(false);

      const failCode = await runVerifyEvidenceCli(['--skip-screenshots'], tempDir, {
        assertTestDb: () => undefined,
        runCommand: (_cmd, args) => (args.includes('check') ? 1 : 0),
      });
      expect(failCode).toBe(1);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

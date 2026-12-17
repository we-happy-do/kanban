import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const PACKAGE_JSON_PATH = path.join(REPO_ROOT, 'package.json');
const VERIFY_SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'verify.sh');

describe('worktree test lock wiring', () => {
  it('wraps_db_and_e2e_package_scripts_while_leaving_check_unit_and_build_unlocked', () => {
    const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
      scripts: Record<string, string>;
    };

    expect(pkg.scripts['check:perf']).toBe('bash scripts/with-test-lock.sh tsx scripts/check-perf-budget.ts');
    expect(pkg.scripts['test:integration']).toBe('bash scripts/with-test-lock.sh vitest run --project integration');
    expect(pkg.scripts['test:e2e']).toBe('bash scripts/with-test-lock.sh playwright test');
    expect(pkg.scripts['verify:evidence']).toBe('bash scripts/with-test-lock.sh tsx scripts/verify-evidence.ts');

    expect(pkg.scripts.check).not.toContain('with-test-lock.sh');
    expect(pkg.scripts['test:unit']).not.toContain('with-test-lock.sh');
    expect(pkg.scripts.build).not.toContain('with-test-lock.sh');
  });

  it('verify_sh_runs_check_and_build_before_acquiring_lock_for_db_and_tests', () => {
    const content = readFileSync(VERIFY_SCRIPT_PATH, 'utf8');
    const lockIndex = content.indexOf('bash scripts/with-test-lock.sh');
    expect(lockIndex).toBeGreaterThan(-1);

    const beforeLock = content.slice(0, lockIndex);
    const afterLock = content.slice(lockIndex);

    expect(beforeLock).toContain('npm run check');
    expect(beforeLock).toContain('npm run build');
    expect(beforeLock).not.toContain('postgres-test');
    expect(beforeLock).not.toContain('npm run test:integration');
    expect(beforeLock).not.toContain('npm run test:e2e');

    expect(afterLock).toContain('docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test');
    expect(afterLock).toContain('TEST_WEB_MODE=prod npm run test:integration');
    expect(afterLock).toContain('TEST_WEB_MODE=prod npm run test:e2e');
    expect(afterLock).toContain('npm run test:integration');
    expect(afterLock).toContain('npm run test:e2e');
  });

  it('verify_sh_passes_syntax_check_and_help', () => {
    execFileSync('bash', ['-n', VERIFY_SCRIPT_PATH], { stdio: 'pipe' });
    const helpOutput = execFileSync('bash', [VERIFY_SCRIPT_PATH, '--help'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(helpOutput).toContain('--skip-build');
  });
});

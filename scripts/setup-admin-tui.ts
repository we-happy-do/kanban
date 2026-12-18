import path from 'node:path';
import { cancel, confirm, intro, isCancel, note, outro } from '@clack/prompts';
import { runInteractiveAdminInit, runInteractiveAdminReset } from './cli/tui';

type Mode = 'init' | 'prompt' | 'reset';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function parseMode(argv: string[]): Mode | null {
  const idx = argv.indexOf('--mode');
  const raw = idx >= 0 ? argv[idx + 1] : 'prompt';
  if (raw === 'init' || raw === 'prompt' || raw === 'reset') return raw;
  return null;
}

async function main(): Promise<number> {
  const mode = parseMode(process.argv.slice(2));
  if (!mode) {
    process.stderr.write('Usage: npm run admin:tui -- --mode init|prompt|reset\n');
    return 2;
  }
  if (!process.stdin.isTTY) {
    process.stderr.write('需要在交互终端中运行管理员密码配置向导。\n');
    return 1;
  }

  intro(' TraceBoard · 管理员密码配置 ');

  if (mode === 'init') {
    note('首次初始化本地开发库，将创建工作区管理员账户：admin（本地管理员）。', '首次配置');
    const created = await runInteractiveAdminInit(REPO_ROOT);
    if (!created) return 1;
    outro('初始化完成，即将启动本地开发服务器。');
    return 0;
  }

  if (mode === 'prompt') {
    const shouldReset = await confirm({
      message: '本地开发库已存在管理员账户 (admin)，是否重设密码？',
      active: '是，重设密码',
      inactive: '否，直接启动',
      initialValue: false,
    });
    if (isCancel(shouldReset)) {
      cancel('已取消启动。');
      return 1;
    }
    if (!shouldReset) {
      outro('保留现有管理员密码，即将启动本地开发服务器。');
      return 0;
    }
  }

  const resetOk = await runInteractiveAdminReset(REPO_ROOT);
  if (!resetOk) return 1;
  outro('配置完成，即将启动本地开发服务器。');
  return 0;
}

// The CLI owns the process and all outstanding work is committed before it exits.
process.exit(await main());

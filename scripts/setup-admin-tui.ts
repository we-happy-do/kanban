import { cancel, confirm, intro, isCancel, note, outro, password, spinner } from '@clack/prompts';
import { bootstrapAdmin } from '../src/server/accounts/admin';
import { hashPassword, loginSchema, passwordSchema } from '../src/server/accounts/passwords';
import { transaction } from '../src/server/db';

type Mode = 'init' | 'prompt' | 'reset';

function parseMode(argv: string[]): Mode | null {
  const idx = argv.indexOf('--mode');
  const raw = idx >= 0 ? argv[idx + 1] : 'prompt';
  if (raw === 'init' || raw === 'prompt' || raw === 'reset') return raw;
  return null;
}

async function promptPasswordPair(title: string): Promise<string | null> {
  const first = await password({
    message: title,
    mask: '•',
    validate(value) {
      if (!value || value.length < 6) return '密码至少需要 6 位字符或数字';
      if (value.length > 256) return '密码长度不能超过 256 个字符';
    },
  });
  if (isCancel(first)) {
    cancel('已取消管理员密码配置。');
    return null;
  }

  const second = await password({
    message: '请再次输入管理员密码以确认',
    mask: '•',
    validate(value) {
      if (value !== first) return '两次输入的密码不一致';
    },
  });
  if (isCancel(second)) {
    cancel('已取消管理员密码配置。');
    return null;
  }

  return first;
}

async function resetAdminPassword(rawLogin: string, rawPassword: string): Promise<boolean> {
  const login = loginSchema.parse(rawLogin);
  const validPassword = passwordSchema.parse(rawPassword);
  const hash = await hashPassword(validPassword);
  return transaction(async (client) => {
    const res = await client.query<{ id: string }>(
      `update accounts
         set password_hash = $1,
             temp_digest = null,
             temp_expires = null,
             failed_logins = 0,
             first_failure_at = null
       where login = $2 and workspace_admin = true and disabled_at is null
       returning id`,
      [hash, login],
    );
    if (!res.rowCount) return false;
    await client.query('delete from user_sessions where user_id = $1', [res.rows[0].id]);
    return true;
  });
}

async function main() {
  const mode = parseMode(process.argv.slice(2));
  if (!mode) {
    process.stderr.write('Usage: npm run admin:tui -- --mode init|prompt|reset\n');
    return 2;
  }
  if (!process.stdin.isTTY) {
    process.stderr.write('需要在交互终端中运行管理员密码配置向导。\n');
    return 1;
  }

  intro(' 团队项目管理 · 管理员密码配置 ');

  if (mode === 'init') {
    note('首次初始化本地开发库，将创建工作区管理员账户：admin（本地管理员）。', '首次配置');
    const secret = await promptPasswordPair('设置管理员密码（至少 6 位，支持 6 位数字）');
    if (!secret) return 1;

    const s = spinner();
    s.start('正在创建管理员账户 admin...');
    try {
      await bootstrapAdmin({ login: 'admin', displayName: '本地管理员', password: secret });
      s.stop('管理员账户 admin 已创建');
    } catch {
      s.stop('管理员账户创建失败');
      cancel('请检查数据库连接或确认工作区尚未初始化。');
      return 1;
    }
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

  const secret = await promptPasswordPair('输入新的管理员 (admin) 密码（至少 6 位，支持 6 位数字）');
  if (!secret) return 1;

  const s = spinner();
  s.start('正在更新管理员密码并清理旧会话...');
  try {
    const updated = await resetAdminPassword('admin', secret);
    if (!updated) {
      s.stop('未找到活跃的工作区管理员 admin');
      cancel('请确认账户 admin 未被停用。');
      return 1;
    }
    s.stop('管理员账户 admin 密码已更新，旧会话已清理');
  } catch {
    s.stop('密码更新失败');
    cancel('请检查数据库连接后重试。');
    return 1;
  }
  outro('配置完成，即将启动本地开发服务器。');
  return 0;
}

// The CLI owns the process and all outstanding work is committed before it exits.
process.exit(await main());

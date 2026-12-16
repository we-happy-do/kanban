import { createAccount, listWorkspaceAccounts } from '@/server/accounts/admin';
import {
  assertAllowedFlags,
  getStringFlag,
  requireStringFlag,
  TbError,
  type TbCommandContext,
  type TbCommandResult,
} from './types';

export async function runAccountsCommand(action: string | undefined, ctx: TbCommandContext): Promise<TbCommandResult> {
  switch (action) {
    case 'list': {
      assertAllowedFlags(ctx.flags, []);
      const accounts = await listWorkspaceAccounts(ctx.actor);
      return {
        command: 'accounts list',
        data: { accounts },
        summary: `共 ${accounts.length} 个账号`,
      };
    }
    case 'create': {
      assertAllowedFlags(ctx.flags, ['login', 'name', 'email']);
      const login = requireStringFlag(ctx.flags, 'login');
      const displayName = requireStringFlag(ctx.flags, 'name');
      const email = getStringFlag(ctx.flags, 'email');
      const created = await createAccount(ctx.actor, { login, displayName, ...(email ? { email } : {}) });
      return {
        command: 'accounts create',
        data: {
          account: { id: created.userId, login, displayName, email: email ?? null },
          credential: created.credential,
        },
        summary: `已创建账号 ${login} (${displayName})，初始一次性凭据：${created.credential}`,
      };
    }
    default:
      throw new TbError('INVALID_INPUT', `不支持的 accounts 子命令：${action ?? '(空)'}（支持 list | create）`);
  }
}

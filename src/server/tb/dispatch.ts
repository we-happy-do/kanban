import { DomainError } from '@/shared/contracts';
import { withTbRemoteTxContext, type TbRemoteTxContext } from '@/server/projects/access';
import { runAccountsCommand } from './cmd-accounts';
import { runItemsCommand } from './cmd-items';
import { runLinksCommand, runViewsCommand } from './cmd-links-views';
import { runProjectsCommand } from './cmd-projects';
import { runReportsCommand } from './cmd-reports';
import { runSettingsFields, runSettingsTemplates, runSettingsWorkflow } from './cmd-settings-advanced';
import {
  runSettingsIterations,
  runSettingsMembers,
  runSettingsShow,
  runSettingsStatuses,
  runSettingsTokens,
} from './cmd-settings-core';
import { runTokensCommand } from './cmd-tokens';
import { enforceRemotePolicy } from './remote-policy';
import { mapDomainError, TbError, type TbCommandContext, type TbCommandResult, type TbParsedArgs } from './types';

export function toTbError(error: unknown): TbError {
  if (error instanceof TbError) return error;
  if (error instanceof DomainError) return mapDomainError(error);
  if (error instanceof Error) return new TbError('INTERNAL', error.message);
  return new TbError('INTERNAL', String(error));
}

async function executeTbCommand(parsed: TbParsedArgs, ctx: TbCommandContext): Promise<TbCommandResult> {
  const [resource, action, ...rest] = parsed.positionals;
  switch (resource) {
    case 'accounts':
      return runAccountsCommand(action, ctx);
    case 'projects':
      return runProjectsCommand(action, ctx);
    case 'items':
      return runItemsCommand(action, ctx, rest);
    case 'links':
      return runLinksCommand(action, ctx);
    case 'views':
      return runViewsCommand(action, ctx);
    case 'reports':
      return runReportsCommand(action, ctx);
    case 'tokens':
      return runTokensCommand(action, ctx);
    case 'settings':
      switch (action) {
        case 'show':
          return runSettingsShow(ctx);
        case 'iterations':
          return runSettingsIterations(rest[0], ctx);
        case 'statuses':
          return runSettingsStatuses(rest[0], ctx);
        case 'members':
          return runSettingsMembers(rest[0], ctx);
        case 'tokens':
          return runSettingsTokens(rest[0], ctx);
        case 'workflow':
          return runSettingsWorkflow(rest, ctx);
        case 'fields':
          return runSettingsFields(rest[0], ctx);
        case 'templates':
          return runSettingsTemplates(rest[0], ctx);
        default:
          throw new TbError(
            'INVALID_INPUT',
            `不支持的 settings 子命令：${action ?? '(空)'}（支持 show | iterations | statuses | members | workflow | fields | templates | tokens）`,
          );
      }
    default:
      throw new TbError('INVALID_INPUT', `不支持的资源命令：${resource ?? '(空)'}`);
  }
}

export async function dispatchTbCommand(parsed: TbParsedArgs, ctx: TbCommandContext): Promise<TbCommandResult> {
  if (ctx.remote) {
    enforceRemotePolicy(parsed, ctx.remote);
    const txCtx: TbRemoteTxContext =
      ctx.remote.kind === 'workspace'
        ? {
            kind: 'workspace',
            tokenId: ctx.remote.tokenId,
            scope: ctx.remote.scope,
            issuerUserId: ctx.actor.userId,
          }
        : {
            kind: 'project',
            tokenId: ctx.remote.tokenId,
            projectId: ctx.remote.projectId,
            issuerUserId: ctx.actor.userId,
          };
    return withTbRemoteTxContext(txCtx, () => executeTbCommand(parsed, ctx));
  }
  return executeTbCommand(parsed, ctx);
}

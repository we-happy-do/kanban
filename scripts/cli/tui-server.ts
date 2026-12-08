import { confirm, isCancel, log, select, spinner } from '@clack/prompts';
import type { ResolvedServerConfig } from '../../src/lib/dev-config';
import {
  cleanStaleDevLock,
  findConflictingWorkspaceServers,
  formatServerInstanceSummary,
  inspectWorkspaceServers,
  stopWorkspaceServers,
} from './process';
import type { ServerModeSelector, WorkspaceServerStatus } from './types';

/**
 * 在 TUI 启动服务前检查外部端口冲突与本工作区冲突服务，并按用户确认安全停旧启新。
 */
export async function resolveLaunchConflicts(repoRoot: string, resolved: ResolvedServerConfig): Promise<boolean> {
  const status = inspectWorkspaceServers(repoRoot, { port: resolved.port });
  if (status.portConflict) {
    const { port, pid, command } = status.portConflict;
    log.error(
      `目标端口 ${port} 已被非当前工作区的外部进程占用（${pid ? `PID ${pid}, ` : ''}${command}）。请先在「修改端口与访问方式」中更换端口，或手动停止该外部进程。`,
    );
    return false;
  }

  const conflicts = findConflictingWorkspaceServers(status, resolved.mode, resolved.port);
  if (conflicts.length > 0) {
    const summary = conflicts.map(formatServerInstanceSummary).join('；');
    const confirmed = await confirm({
      message: `检测到当前工作区已有冲突服务在运行（${summary}），是否先停止旧服务再继续启动？`,
      active: '是，停止旧服务并启动',
      inactive: '否，返回主菜单',
      initialValue: true,
    });
    if (isCancel(confirmed) || !confirmed) return false;

    const s = spinner();
    s.start('正在停止冲突服务...');
    const remaining = [];
    try {
      if (resolved.mode === 'dev') {
        if (conflicts.some((c) => c.mode === 'dev')) {
          remaining.push(...(await stopWorkspaceServers(repoRoot, { mode: 'dev' })).remaining);
        }
        if (conflicts.some((c) => c.mode === 'prod' && c.ports.includes(resolved.port))) {
          remaining.push(...(await stopWorkspaceServers(repoRoot, { mode: 'prod', port: resolved.port })).remaining);
        }
      } else {
        remaining.push(...(await stopWorkspaceServers(repoRoot, { mode: 'all', port: resolved.port })).remaining);
      }
    } catch (error) {
      s.stop('停止旧服务失败');
      log.error(error instanceof Error ? error.message : String(error));
      return false;
    }
    if (remaining.length > 0) {
      s.stop('停止旧服务失败');
      log.error(`以下服务未能停止：${remaining.map(formatServerInstanceSummary).join('；')}`);
      return false;
    }
    s.stop('旧服务已停止');
  } else if (resolved.mode === 'dev' && status.devLock.stale) {
    cleanStaleDevLock(repoRoot);
  }
  return true;
}

/**
 * 交互式停止当前工作区运行中的 dev/prod 服务，或清理无主残留 .next/dev/lock。
 */
export async function handleStopServer(repoRoot: string, serverStatus: WorkspaceServerStatus): Promise<void> {
  if (!serverStatus.running && serverStatus.devLock.stale) {
    if (cleanStaleDevLock(repoRoot)) {
      log.success('已清理残留的 .next/dev/lock 锁文件。');
    } else {
      log.warn('未能清理 .next/dev/lock（可能已被新启动的 dev 服务占用，或无权删除），请查看最新状态。');
    }
    return;
  }

  const hasDev = serverStatus.instances.some((i) => i.mode === 'dev');
  const hasProd = serverStatus.instances.some((i) => i.mode === 'prod');
  let targetMode: ServerModeSelector;
  if (hasDev && hasProd) {
    const choice = await select<ServerModeSelector | 'back'>({
      message: '检测到 dev 与 prod 服务均在运行，请选择要停止的目标',
      options: [
        { value: 'all', label: '全部停止（dev + prod）' },
        { value: 'dev', label: '仅停止 dev 服务' },
        { value: 'prod', label: '仅停止 prod 服务' },
        { value: 'back', label: '返回主菜单' },
      ],
    });
    if (isCancel(choice) || choice === 'back') return;
    targetMode = choice;
  } else {
    targetMode = hasDev ? 'dev' : 'prod';
    const summary = serverStatus.instances.map(formatServerInstanceSummary).join('；');
    const confirmed = await confirm({
      message: `确认停止当前工作区的运行中服务（${summary}）？`,
      active: '是，停止服务',
      inactive: '否，返回',
      initialValue: true,
    });
    if (isCancel(confirmed) || !confirmed) return;
  }

  const s = spinner();
  s.start('正在停止服务...');
  let res;
  try {
    res = await stopWorkspaceServers(repoRoot, { mode: targetMode });
  } catch (error) {
    s.stop('服务停止失败');
    log.error(error instanceof Error ? error.message : String(error));
    return;
  }
  if (res.remaining.length > 0) {
    s.stop('服务停止失败');
    log.error(`以下服务未能停止：${res.remaining.map(formatServerInstanceSummary).join('；')}`);
    return;
  }
  s.stop('服务已停止');
  const stoppedSummary = res.stopped.map(formatServerInstanceSummary).join('；');
  log.success(
    stoppedSummary
      ? `已停止服务：${stoppedSummary}${res.cleanedStaleLock ? '（已清理 .next/dev/lock）' : ''}`
      : '未发现需要停止的服务。',
  );
}

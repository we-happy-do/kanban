# 工作区 dev/prod 服务实时探测、安全停止与 TUI 控制台接入设计

日期：2026-12-08  
基线：`main`（`d7d9ca4`，已完成 P0–P6、统一运维 CLI/TUI 与高信任验证基建）  
定位：单机工作区 `dev` / `prod` 服务实时状态感知、安全停服、`.next/dev/lock` 冲突自愈与终端断线防残留

---

## 1. 背景、目标与取舍（Intent & Why）

在另一台主机通过 TUI（`setup.sh` / `setup.fish` / `npm run cli`）启动服务时，若已有另一终端、旧会话或 SSH 断开残留的 `next dev` 仍在占用 `.next/dev/lock`，当前会直接报错退回主菜单，用户只能切到命令行手工查找并查杀进程；同时 TUI 也无法查看当前工作区 `dev` / `prod` 服务的运行状态或直接停止旧服务。

### Goals（本轮达成目标）

1. **独立核心进程管理模块（`scripts/cli/process.ts`）**：
   - 实时探测当前工作区（精确匹配 `realpath(repoRoot)`）正在运行的 `dev`（`.next/dev/lock` 持有者、`next dev`、`next-server`）与 `prod`（`.next/standalone/server.js`、`next start`）服务及监听端口，兼容 Linux（`/proc`、`fuser`、`lsof`、`ss`、`ps`）与 macOS（`lsof`、`ps`）；
   - 区分活跃锁与无主残留锁（`stale`），提供「`SIGTERM` 优雅退出 → 超时 `SIGKILL` 兜底 → 核验无活跃持有者后清理残留 `.next/dev/lock`」的安全停服能力；
   - 修复现行 `hasActiveNextDevLock` 中 `procCwd.startsWith(realCwd + sep)` 可能误匹配 `.worktrees/*` 子工作树的隐患，同时探测目标配置端口是否被外部无关进程占用（只读告警、绝不查杀）。
2. **启动器冲突检测与断线防残留（`scripts/cli/server.ts`）**：
   - 复用 `scripts/cli/process.ts`，在报错信息中明确列出占锁/占端口的 PID、端口与 CLI 停服指引；
   - 在 `startTrackedChild` 中补齐 `SIGHUP` 监听并向子进程转发 `SIGTERM`，使 SSH/终端断开时 Next.js 优雅释放 `.next/dev/lock` 并退出。
3. **统一非交互 CLI 扩展（`scripts/cli.ts`）**：
   - 新增 `npm run cli -- server status [--mode dev|prod|all] [--port <n>] [--config <path>] [--json]`；
   - 新增 `npm run cli -- server stop [--mode dev|prod|all] [--port <n>] [--json]`（无匹配服务时幂等返回 `0`）；
   - 在 `npm run cli -- status [--json]` 中向后兼容补充 `server` 状态字段与文本行。
4. **交互式 TUI 薄壳升级（`scripts/cli/tui.ts`）**：
   - 顶部状态面板新增「应用服务」状态行（以及必要时的外部「端口冲突」只读告警）；
   - 当检测到本工作区有服务运行或存在残留 `.next/dev/lock` 时，在主菜单动态提供「停止运行中的服务」（或「清理残留 `.next/dev/lock` 锁文件」）入口；无服务且无残留锁时隐藏该项；
   - 点击「立即启动服务」撞到本工作区冲突服务时，弹窗展示冲突详情并询问「是否先停止旧服务再继续启动？」（确认后自动停止并继续启动）；若遇外部进程占端口则提示改端口或手动处理，绝不误杀。

### Non-Goals（明确不做）

- 不改为后台常驻/守护进程模式（保留现有前台启动、直看日志、`Ctrl+C` 停止的运行习惯）；
- 不引入自建 PID 文件追踪机制（避免状态漂移与 PID 复用误杀）；
- 绝不查杀非当前工作区的任何外部进程或 `.worktrees/*` 子工作树进程；
- 不新增任何第三方 npm 依赖，不修改数据库迁移、业务代码与 Docker 生产栈（`compose.yaml` / `Dockerfile`）。

### Anti-Goals（绝对要避免的失败形态）

- 误杀当前 CLI/TUI 进程自身、父 shell 祖先进程、`.worktrees/*` 子工作树服务或系统上的其他项目进程；
- 阻塞自动化测试在随机空闲端口并发启动 `--target test` 服务（例如开发者在 `:3000` 运行 `dev` 时，`prod --target test --port <free>` 不得被误判冲突）；
- 无服务运行时把 TUI 主菜单塞满无用选项，破坏“打开 TUI 回车即启”的日常体验。

---

## 2. 方案对比与选定（Approaches）

| 方案                                                            | 核心思路                                                                                                                                           | 权衡                                                                                                                                | 结论     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **方案 A（选定）**：实时进程探测 + 前台运行 + 三层 CLI/TUI 接入 | 新增 `scripts/cli/process.ts` 实时探测本工作区 `dev`/`prod` 进程与 `.next/dev/lock`，保持前台启动，并通过 CLI + TUI 薄壳暴露状态、停服与冲突自愈。 | 覆盖任意方式启动或残留的本工作区服务，零 PID 文件漂移风险，改动克制且完全符合既有三层架构；需要细致处理进程树归并与跨平台降级测试。 | **采纳** |
| **方案 B**：PID 文件记账 + 后台常驻启动                         | 启动服务时写 PID 文件并后台运行，TUI 根据 PID 文件管理启停。                                                                                       | 无法发现另一终端通过 `npm run dev` / `next dev` 启动的占锁进程，且引入后台日志管理、PID 复用防误杀及前台契约破坏。                  | 放弃     |

---

## 3. 详细设计

### 3.1 数据契约（`scripts/cli/types.ts`）

```ts
export type ServerModeSelector = ServerRunMode | 'all';
export type WorkspaceServerKind = 'next-dev' | 'standalone' | 'next-start';

export type WorkspaceServerInstance = {
  mode: ServerRunMode;
  kind: WorkspaceServerKind;
  pid: number;
  childPids: number[];
  ports: number[];
  holdsDevLock: boolean;
  command: string;
};

export type DevLockStatus = {
  path: string;
  exists: boolean;
  active: boolean;
  stale: boolean;
  holderPids: number[];
};

export type ExternalPortConflict = {
  port: number;
  pid: number | null;
  command: string;
};

export type WorkspaceServerStatus = {
  running: boolean;
  instances: WorkspaceServerInstance[];
  devLock: DevLockStatus;
  portConflict: ExternalPortConflict | null;
};

export type StopWorkspaceServersResult = {
  mode: ServerModeSelector;
  stopped: WorkspaceServerInstance[];
  forcedKillPids: number[];
  remaining: WorkspaceServerInstance[];
  cleanedStaleLock: boolean;
};
```

### 3.2 实时进程探测与安全停止（`scripts/cli/process.ts`）

1. **严格工作区边界与防误杀集合**：
   - 以 `realCwd = realpathSync(cwd)` 为基准，构造 `excludedPids`（包含 `process.pid` 及其沿 `ppid` 向上回溯至 `1` 的全部祖先 PID），同时排除命令行含 `vitest` / `playwright` / `jest` 的测试进程；
   - **禁止子工作树越界**：验证进程工作目录时严格要求 `procCwd === realCwd`（`prod` standalone 额外允许 `procCwd === path.join(realCwd, '.next', 'standalone')`），校验命令行路径时明确拒绝 `<realCwd>/.worktrees/` 前缀。
2. **进程识别与父子归并**：
   - 读取系统进程表（`ps -eo pid=,ppid=,args=`）；
   - 若 `.next/dev/lock` 存在，优先经 `lsof -t <lockPath>` 与 `fuser <lockPath>` 获取活跃持有者 PID 集合（过滤 `excludedPids`）；
   - **`dev` 识别**：持有本工作区 `.next/dev/lock` 的进程，或归属 `realCwd` 的 `next dev` / `next-server`（父进程为本工作区 `next dev` 或持锁）进程；将 `next dev` 父进程与其 `next-server` 子进程归并为单条 `WorkspaceServerInstance`（孤儿 `next-server` 独立成条）；
   - **`prod` 识别**：命令行精准匹配 `<realCwd>/.next/standalone/server.js`（或 `cwd` 归属当前工作区且参数含 `.next/standalone/server.js`）的 `standalone` 实例，以及 `cwd === realCwd` 的 `next start` 实例（归并其子 `next-server`）；
   - **监听端口与外部冲突**：通过 `lsof -nP -iTCP -sTCP:LISTEN -Fpn`（降级 `ss -tlnp`）建立 `pid -> ports[]` 映射；若指定了探测 `port`，且该端口由非本工作区 PID 监听，填入只读 `portConflict`。
   - **残留锁判定**：`devLock.exists && devLock.holderPids.length === 0 && !instances.some((i) => i.mode === 'dev')` 时置 `devLock.stale = true`。
3. **冲突判定矩阵（`findConflictingWorkspaceServers`）**：
   - 启动 `dev`：冲突集合 = 本工作区全部 `dev` 实例 ∪ 监听 `targetPort` 的本工作区 `prod` 实例；
   - 启动 `prod`：冲突集合 = 监听 `targetPort` 的本工作区 `dev`/`prod` 实例（不同端口不冲突）。
4. **安全停服（`stopWorkspaceServers`）**：
   - 按 `mode`（默认 `'all'`）与可选 `port` 筛选待停本工作区实例，绝不向 `excludedPids` 或 `portConflict` 外部进程发信号；
   - 对每个实例的顶层 `pid`（以及父进程不在待停集合中的 `childPids`）发送 `SIGTERM`，每 100ms 轮询存活状态直至退出或达到 `timeoutMs`（默认 `5000`）；
   - 超时仍存活的 PID（含残留 `childPids`）发送 `SIGKILL` 并再次确认退出，记录 `forcedKillPids` 与 `remaining`；
   - 若 `mode !== 'prod'` 且停服后复查确认 `.next/dev/lock` 存在且无活跃持有者、无剩余 `dev` 实例，安全删除该残留锁文件并置 `cleanedStaleLock = true`。

### 3.3 启动器与信号处理（`scripts/cli/server.ts`）

- 删除内联 `tryReadProc` 与 `hasActiveNextDevLock`，改调 `scripts/cli/process.ts`；
- `startTrackedChild` 新增 `process.on('SIGHUP', onSighup)`，收到 `SIGHUP` 时记录 `receivedSignal = 'SIGHUP'` 并向子进程转发 `SIGTERM`（确保 Next.js 优雅清理 `.next/dev/lock`），退出码映射 `SIGHUP -> 129`，并在 `cleanup()` 中解绑；
- `startCliServer` 在 `dbStart` / `dbMigrate` 之后、`runProductionBuild` / `spawnServerProcess` 之前执行冲突预检：
  - 外部进程占用 `launch.resolved.port` → `CliError(1, 'port_in_use_external', ...)`；
  - `launch.mode === 'dev'` 且存在本工作区 `dev` 实例或活跃 `.next/dev/lock` → `CliError(1, 'dev_lock_active', ...)`（附 PID、端口与 `npm run cli -- server stop --mode dev` 提示）；
  - 存在其他同端口本工作区冲突实例 → `CliError(1, 'server_port_in_use', ...)`（附模式、PID、端口与 `npm run cli -- server stop --port <port>` 提示）；
  - `launch.mode === 'dev'` 且仅存在无主残留锁 `devLock.stale` → 自动静默清理残留锁后继续启动。

### 3.4 非交互 CLI 契约（`scripts/cli.ts`）

- `--mode` 在参数解析层支持 `dev | prod | all`，并在 `config set`、`launch`、`server start` 中通过 `resolveSingleMode` 拒绝 `all`（退出码 `2`、`invalid_arguments`）；
- `server status [--mode dev|prod|all] [--port <n>] [--config <path>] [--json]`：输出 `{ ok: true, server }` 与中文可读状态；
- `server stop [--mode dev|prod|all] [--port <n>] [--json]`：无匹配服务时幂等退出 `0`；若 `remaining.length > 0` 则以退出码 `1`、`code: 'server_stop_failed'` 报错；
- `status [--target dev|test|all] [--config <path>] [--json]`：保留原有全部字段，向后兼容新增 `server` 字段与文本行。

### 3.5 交互式 TUI（`scripts/cli/tui.ts`）

- `renderStatusPanel`：在数据库行之后展示 `formatWorkspaceServerStatusLine(serverStatus)`；若 `serverStatus.portConflict` 非空，追加一行外部端口冲突提示；
- 主菜单动态项：仅当 `serverStatus.running || serverStatus.devLock.stale` 时，在「立即启动服务」下方展示「停止运行中的服务」（或「清理残留 `.next/dev/lock` 锁文件」）；点击后单模式直接确认停止，同时有 `dev` 与 `prod` 时提供选择（全部停止 / 仅停 `dev` / 仅停 `prod` / 返回）；
- `handleLaunch` 冲突自愈：在执行 `dbStart` / `build` / `outro` 之前先探测冲突：
  - 遇外部端口冲突 → `log.error(...)` 建议改端口或手动停止外部进程并返回主菜单；
  - 遇本工作区冲突服务 → 展示冲突详情并弹出确认「是否先停止旧服务再继续启动？」（默认是）；确认后仅停止实际冲突的本工作区服务（`dev` 启动停本工作区 `dev` 及同端口 `prod`；`prod` 启动仅停同端口本工作区服务），成功后继续正常启动流程，取消或失败则返回主菜单；
  - 仅存在无主残留锁且启动 `dev` → 自动清理残留锁后继续启动。

---

## 4. 约束与边界（Constraints & What's Left to the Builder）

- 严格遵守 `AGENTS.md` 6 层架构边界、`tsconfig.json` `noImplicitReturns: true` 及单文件 `<= 500` 行约束（`scripts/cli/process.ts` 独立拆分并承载状态文案格式化函数，使 `server.ts` 与 `tui.ts` 均保持 `<= 500` 行）；
- 留给实施层决定：`ProcessProbeDeps` 内部注入细节与单测 mock 构造辅助函数。

---

## 5. 验证与验收标准（Verification Criteria）

1. 单元测试覆盖：`scripts/cli/process.ts`（活跃锁/残留锁、`.worktrees/` 隔离、祖先/自身 PID 防误杀、Linux/macOS 命令降级、父子归并、孤儿 `next-server`、外部端口冲突只报不杀、`SIGTERM` 优雅退出与 `SIGKILL` 兜底）、`scripts/cli/server.ts`（`SIGHUP -> SIGTERM`、冲突错误码与文案）、`scripts/cli.ts`（`server status/stop`、`status` 扩展、`--mode all` 校验）、`scripts/cli/tui.ts`（状态行、动态停服菜单、多模式选择、外部冲突拒绝、启动冲突停旧启新）；
2. 集成测试（`tests/integration/cli.test.ts`）：以 `--target test` + 随机空闲端口真实启动服务，黑盒验收 `server status --json` 检出与 `server stop --port <p> --json` 干净停服；
3. 全量通过 `npm run check`、CLI 集成测试及 `README.md` 文档同步。

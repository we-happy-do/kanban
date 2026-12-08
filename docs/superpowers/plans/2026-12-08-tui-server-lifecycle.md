# 工作区 dev/prod 服务实时探测、安全停止与 TUI 控制台接入 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `scripts/cli/` 核心层实现当前工作区 `dev` / `prod` 服务的实时进程探测、安全优雅停服与 `.next/dev/lock` 冲突/残留处理，并同步接入非交互 CLI（`server status` / `server stop` / `status`）与 `@clack/prompts` TUI 控制台。

**Architecture:** 新增纯核心模块 `scripts/cli/process.ts`（零 TUI 依赖、支持 `ProcessProbeDeps` 注入，兼容 Linux 与 macOS 系统命令），统一接管工作区进程识别、端口解析、外部冲突只读告警与 `SIGTERM -> SIGKILL` 停服；`scripts/cli/server.ts` 复用该模块执行启动前冲突预检并补齐 `SIGHUP -> SIGTERM` 转发；`scripts/cli.ts` 与 `scripts/cli/tui.ts` 作为薄壳暴露非交互子命令与 TUI 状态/停服/冲突自愈交互。

**Tech Stack:** Node.js 24 LTS, TypeScript (`strict`, `noImplicitReturns`), `@clack/prompts`, Vitest, Linux/macOS 标准进程工具（`ps`, `lsof`, `fuser`, `ss`, `/proc`）。

**Spec:** `docs/superpowers/specs/2026-12-08-tui-server-lifecycle-design.md`

## Global Constraints

- Node.js 24（`engines.node: 24.x`），零新增第三方 npm 依赖。
- 严格遵守 `AGENTS.md` 6 层架构约束与 `tsconfig.json` `noImplicitReturns: true`（所有函数与 `@clack/prompts` 校验回调在每个分支显式 `return`）。
- 严禁修改 `db/migrations/*`、`tests/arch/ratchet-baseline.json`、`Dockerfile`、`compose.yaml`，禁止提交 `config.json` 或 `.next*/`。
- 保持 `scripts/cli/process.ts`、`scripts/cli/server.ts`、`scripts/cli/tui.ts`、`scripts/cli/types.ts` 各自 `<= 500` 行；所有 CLI/TUI 文案使用中文。
- 严禁查杀非当前工作区进程、`.worktrees/*` 子工作树进程、当前 CLI 进程自身及其祖先进程；前台启动模式与既有 `setup.sh`/`setup.fish` 兼容行为不变。

## Review Focus

1. **`.worktrees/*` 子工作树隔离防误伤**：当 `<repoRoot>/.worktrees/<name>` 中正在运行 `next dev` 或 `.next/standalone/server.js` 时，主工作区的 `inspectWorkspaceServers` 不得将其识别为主工作区服务，`stopWorkspaceServers` 绝不得向其发信号。（由 Task 1 与 Task 2 测试固定）
2. **当前进程自身及祖先 PID 保护**：即使当前 CLI 进程自身或父 shell/包装器进程命令行包含 `next dev` 或工作区路径，`inspectWorkspaceServers` 与 `stopWorkspaceServers` 绝不得匹配或向自身及任何祖先 PID 发信号。（由 Task 1 测试固定）
3. **父子进程树归并、孤儿 `next-server` 与 `SIGKILL` 兜底**：`next dev` + 子 `next-server` 归并为单条实例；父进程已死的孤儿 `next-server` 仍可独立识别与停止；对忽略 `SIGTERM` 的顽固进程在超时后必须升级 `SIGKILL` 并在确认无活跃持有者后清理残留 `.next/dev/lock`。（由 Task 1 测试固定）
4. **外部进程占端口只报不杀**：当目标配置端口被非本工作区进程占用时，`portConflict` 必须准确上报 PID/命令，`server stop` 绝不向其发信号，`server start` 抛 `port_in_use_external`，TUI 拒绝启动并引导修改端口或手动处理。（由 Task 1、Task 2、Task 4 测试固定）
5. **多端口隔离（保障测试与并行 `prod`）**：在端口 A 运行本工作区 `dev` 或 `prod` 时，向端口 B 启动 `prod` 不得报端口冲突；在端口 B 触发 TUI 启动冲突停旧或执行 `server stop --port B` 不得误停端口 A 上的本工作区服务。（由 Task 1、Task 2、Task 4、Task 5 测试固定）

---

### Task 1: 进程状态类型契约与核心探测/停服模块（`scripts/cli/types.ts` + `scripts/cli/process.ts`）

**Files:**

- Modify: `scripts/cli/types.ts:1-65`
- Create: `scripts/cli/process.ts`
- Test: `tests/unit/cli-process.test.ts`

**Interfaces:**

- Consumes: `ServerRunMode` (`src/lib/dev-config.ts`)。
- Produces:
  - `scripts/cli/types.ts`:
    - `export type ServerModeSelector = ServerRunMode | 'all'`
    - `export type WorkspaceServerKind = 'next-dev' | 'standalone' | 'next-start'`
    - `export type WorkspaceServerInstance = { mode: ServerRunMode; kind: WorkspaceServerKind; pid: number; childPids: number[]; ports: number[]; holdsDevLock: boolean; command: string }`
    - `export type DevLockStatus = { path: string; exists: boolean; active: boolean; stale: boolean; holderPids: number[] }`
    - `export type ExternalPortConflict = { port: number; pid: number | null; command: string }`
    - `export type WorkspaceServerStatus = { running: boolean; instances: WorkspaceServerInstance[]; devLock: DevLockStatus; portConflict: ExternalPortConflict | null }`
    - `export type StopWorkspaceServersResult = { mode: ServerModeSelector; stopped: WorkspaceServerInstance[]; forcedKillPids: number[]; remaining: WorkspaceServerInstance[]; cleanedStaleLock: boolean }`
  - `scripts/cli/process.ts`:
    - `export type ProcessProbeDeps`（可注入 `spawnSync`、`readProcCwd`、`readProcCmdline`、`existsSync`、`rmSync`、`realpathSync`、`kill`、`delay`、`selfPid`、`platform`）
    - `export function inspectWorkspaceServers(cwd: string, options?: { port?: number; mode?: ServerModeSelector; deps?: Partial<ProcessProbeDeps> }): WorkspaceServerStatus`
    - `export function hasActiveNextDevLock(cwd: string, deps?: Partial<ProcessProbeDeps>): boolean`
    - `export function findConflictingWorkspaceServers(status: WorkspaceServerStatus, targetMode: ServerRunMode, targetPort: number): WorkspaceServerInstance[]`
    - `export async function stopWorkspaceServers(cwd: string, options?: { mode?: ServerModeSelector; port?: number; timeoutMs?: number; deps?: Partial<ProcessProbeDeps> }): Promise<StopWorkspaceServersResult>`
    - `export function formatServerInstanceSummary(instance: WorkspaceServerInstance): string`
    - `export function formatWorkspaceServerStatusLine(status: WorkspaceServerStatus): string`

- [ ] **Step 1: 编写失败单元测试 `tests/unit/cli-process.test.ts`**

覆盖以下 7 组断言：

1. **父子进程树归并与孤儿 `next-server`**：mock `ps` 输出 `next dev` (PID 2001) + 子 `next-server (v16.4.6)` (PID 2002, PPID 2001, 持有 `.next/dev/lock` 并监听 `:3000`) → `inspectWorkspaceServers` 归并为 1 条 `{ mode: 'dev', kind: 'next-dev', pid: 2001, childPids: [2002], ports: [3000], holdsDevLock: true }`；当 PID 2001 不存在仅剩 PPID=1 的 PID 2002 时，独立产出 `{ mode: 'dev', pid: 2002, childPids: [], holdsDevLock: true }`。
2. **`prod` 服务识别（`standalone` 与 `next start`）及 macOS 无 `/proc` 降级**：mock `platform: 'darwin'`、`readProcCwd` 返回 `''`，通过 `lsof -a -d cwd -Fn` 与 `lsof -nP -iTCP -sTCP:LISTEN -Fpn` 准确识别 `<repo>/.next/standalone/server.js` 与 `next start` 并解析监听端口。
3. **`.worktrees/*` 子工作树严格隔离 + 测试进程过滤**：mock `<repo>/.worktrees/feat-x` 下的 `next dev` 与 `.next/standalone/server.js` 以及含 `vitest` 的进程 → 主工作区 `inspectWorkspaceServers` 返回 `running: false, instances: []`，且即使主工作区存在残留 `.next/dev/lock` 也不误报 `active: true`（而是 `stale: true`）。
4. **自身与祖先 PID 防误杀**：mock 进程树 `1 -> 100 (bash -c "next dev") -> 101 (tsx scripts/cli.ts)` 且 `selfPid: 101` → PID 100 与 101 均不得出现在 `instances` 中，且 `stopWorkspaceServers` 绝不调用 `kill(100)` 或 `kill(101)`。
5. **外部端口冲突只读告警 + 多端口冲突矩阵**：mock 外部进程 PID 9001 (`python -m http.server 3000`) 占用 `:3000` → `inspectWorkspaceServers(cwd, { port: 3000 })` 返回 `portConflict: { port: 3000, pid: 9001, command: ... }` 且 `stopWorkspaceServers` 绝不向 9001 发信号；同时验证 `findConflictingWorkspaceServers`：启动 `dev` 冲突全部 `dev` + 同端口 `prod`，启动 `prod` 仅冲突同端口 `dev`/`prod`（不同端口返回 `[]`）。
6. **真实子进程锁与停服（优雅 `SIGTERM` + 顽固进程 `SIGKILL` 兜底 + 残留锁清理）**：
   - 在临时目录创建无主 `.next/dev/lock` → `inspectWorkspaceServers` 返回 `devLock.stale === true, active === false`；调用 `stopWorkspaceServers(dir, { mode: 'dev' })` 返回 `cleanedStaleLock: true` 且锁文件已删；
   - 启动真实子进程持锁并响应 `SIGTERM` → `stopWorkspaceServers` 优雅停服（`stopped` 含该 PID、`forcedKillPids: []`、`remaining: []`）；
   - 启动忽略 `SIGTERM` 的真实子进程持锁 → `stopWorkspaceServers(dir, { mode: 'dev', timeoutMs: 300 })` 升级 `SIGKILL` 强制结束（`forcedKillPids` 含该 PID、`remaining: []`、`cleanedStaleLock: true`）。
7. **文案格式化**：`formatWorkspaceServerStatusLine` 正确输出未运行、残留锁提示、单/多实例运行汇总。

- [ ] **Step 2: 运行单测确认失败**

Run: `npm run test:unit -- tests/unit/cli-process.test.ts`  
Expected: FAIL（`scripts/cli/process.ts` 尚不存在）。

- [ ] **Step 3: 实现 `scripts/cli/types.ts` 与 `scripts/cli/process.ts`**

1. 在 `scripts/cli/types.ts` 追加上述 7 个导出类型。
2. 新建 `scripts/cli/process.ts`（控制 `<= 400` 行，零 `@clack/prompts` 依赖，满足 `noImplicitReturns: true`）：
   - `collectAncestorPids(selfPid, procMap)` 构造不可触碰 PID 集；
   - `readLockHolderPids(lockPath, deps)` 依次使用 `lsof -t` 与 `fuser` 解析纯数字 PID 并排除 `excludedPids`；
   - `readListeningPortsByPid(deps)` 优先解析 `lsof -nP -iTCP -sTCP:LISTEN -Fpn`，在 `lsof` 失败/不可用时降级解析 Linux `ss -tlnp`；
   - `resolveProcCwd(pid, deps)` 在 Linux 优先 `/proc/<pid>/cwd`，缺失时批量降级 `lsof -a -d cwd -Fn -p <pids>`（支持 macOS）；
   - `classifyWorkspaceProcess(...)` 严格校验 `realCwd`（拒绝 `.worktrees/` 与测试进程），识别 `next-dev`、`standalone`、`next-start` 及 `next-server` 子进程并按父子归并；
   - `stopWorkspaceServers(...)` 仅对筛选出的本工作区实例发 `SIGTERM` → 轮询（100ms）→ 超时 `SIGKILL` → 复查并清理确认无主的 `.next/dev/lock`。

- [ ] **Step 4: 运行单测并确认通过**

Run: `npm run test:unit -- tests/unit/cli-process.test.ts`  
Expected: PASS（全部用例通过）。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli/types.ts scripts/cli/process.ts tests/unit/cli-process.test.ts
git commit -m "feat(cli): 新增工作区 dev/prod 服务实时探测与安全停止核心模块"
```

---

### Task 2: 启动器接入冲突预检与 `SIGHUP` 防残留（`scripts/cli/server.ts`）

**Files:**

- Modify: `scripts/cli/server.ts:1-65,238-315,455-494`
- Test: `tests/unit/cli-server.test.ts`

**Interfaces:**

- Consumes: `inspectWorkspaceServers`、`findConflictingWorkspaceServers`、`stopWorkspaceServers`、`formatServerInstanceSummary`（`scripts/cli/process.ts`）。
- Produces:
  - `scripts/cli/server.ts` 保持既有全部导出签名不变；
  - `startCliServer` 新增确定错误码：`'dev_lock_active'`（附 PID/停服命令提示）、`'server_port_in_use'`、`'port_in_use_external'`；
  - `startTrackedChild` 支持 `SIGHUP` → 子进程 `SIGTERM` 转发并在 `cleanup()` 清理监听器。

- [ ] **Step 1: 在 `tests/unit/cli-server.test.ts` 追加失败测试**

追加 4 个用例（保留现有全部用例不动）：

1. 活跃 `.next/dev/lock` 冲突报错消息包含占用 PID 与 `npm run cli -- server stop --mode dev` 指引，错误码仍为 `dev_lock_active`；残留无主 `.next/dev/lock` 在启动 `dev` 时被自动清理而不误报；
2. 当本工作区已有服务占用目标端口（如 `prod` 占 `:4100`）时，启动同端口 `prod` 或 `dev` 在 `npm run build` / `spawn` 之前即抛出 `CliError(1, 'server_port_in_use', ...)`；而向另一空闲端口启动 `prod` 不被阻断；
3. 当目标端口被外部无关进程占用（mock `inspectWorkspaceServers` 返回 `portConflict`）时，抛出 `CliError(1, 'port_in_use_external', ...)` 且不触发 `stopWorkspaceServers`；
4. `startCliServer` 启动测试 stub standalone 服务并收到 `process.emit('SIGHUP', 'SIGHUP')` 后，子进程收到 `SIGTERM` 干净退出且 `SIGHUP` 监听器计数恢复原值。

- [ ] **Step 2: 运行单测确认新用例失败**

Run: `npm run test:unit -- tests/unit/cli-server.test.ts`  
Expected: 新追加用例 FAIL。

- [ ] **Step 3: 改造 `scripts/cli/server.ts`**

1. 删除内联 `tryReadProc` 与 `hasActiveNextDevLock`，从 `./process` 导入所需函数；
2. 在 `startTrackedChild` 增加 `const onSighup = () => { state.receivedSignal = 'SIGHUP'; if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); };`，监听与清理 `SIGHUP`，退出码映射 `SIGHUP -> 129`（注意 `child.once('exit')` 结合 `state.receivedSignal === 'SIGHUP'` 返回 `129` 或保持子进程优雅 `0`：当 `signal` 为 null 且子进程因转发优雅退出码为 `0` 时保持返回 `0`，与现有 `SIGTERM` 用例 `expect(await serverPromise).toBe(0)` 一致）；
3. 在 `startCliServer` 中 `dbStart`/`dbMigrate` 之后、`runProductionBuild`/`spawnServerProcess` 之前调用 `inspectWorkspaceServers(cwd, { port: launch.resolved.port })` 执行预检（外部冲突 → `port_in_use_external`；`dev` 冲突或活跃锁 → `dev_lock_active`；其他同端口工作区冲突 → `server_port_in_use`；仅 `dev` 无主残留锁 → 自动清理后继续）。确认 `scripts/cli/server.ts <= 500` 行。

- [ ] **Step 4: 运行单测确认全部通过**

Run: `npm run test:unit -- tests/unit/cli-server.test.ts`  
Expected: PASS（新旧用例全绿）。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli/server.ts tests/unit/cli-server.test.ts
git commit -m "feat(cli): 启动器接入工作区冲突预检、残留锁清理与 SIGHUP 转发"
```

---

### Task 3: 统一非交互 CLI 接入 `server status` / `server stop` 与 `status` 扩展（`scripts/cli.ts`）

**Files:**

- Modify: `scripts/cli.ts:15-165,205-295,465-519`
- Test: `tests/unit/cli-parser.test.ts`

**Interfaces:**

- Consumes: `inspectWorkspaceServers`、`stopWorkspaceServers`、`formatWorkspaceServerStatusLine`（`scripts/cli/process.ts`）；`ServerModeSelector`（`scripts/cli/types.ts`）。
- Produces:
  - `npm run cli -- server status [--mode dev|prod|all] [--port <n>] [--config <path>] [--json]`
  - `npm run cli -- server stop [--mode dev|prod|all] [--port <n>] [--json]`
  - `npm run cli -- status [--target dev|test|all] [--config <path>] [--json]`（JSON 新增 `server` 字段，文本新增 `应用服务：` 行）。

- [ ] **Step 1: 在 `tests/unit/cli-parser.test.ts` 追加失败测试**

追加 4 组断言：

1. `server status --json`（含 `--mode dev` / `--mode prod` / `--mode all` / `--port 3100`）返回退出码 `0` 与单行 `{ ok: true, server: ... }`；文本模式输出中文服务状态；
2. `server stop --json`（无运行服务时幂等退出 `0`、`stopped: []`；有运行服务时透传 `mode`/`port` 并返回 `{ ok: true, mode, stopped, forcedKillPids, remaining: [], cleanedStaleLock }`；当 `remaining.length > 0` 返回退出码 `1`、`{ ok: false, code: 'server_stop_failed', ... }`）；
3. `status --json` 保留既有字段（`databases`、`admins`、`config`、`build`、`detectedLanIps`）并新增 `server` 字段；
4. `--mode all` 仅允许用于 `server status` / `server stop`，传给 `config set --mode all`、`server start --mode all`、`launch --mode all` 时均返回退出码 `2` 与 `code: 'invalid_arguments'`；未知 `server foo` 返回退出码 `2` 与 `code: 'unknown_command'`。

- [ ] **Step 2: 运行单测确认新用例失败**

Run: `npm run test:unit -- tests/unit/cli-parser.test.ts`  
Expected: 新用例 FAIL。

- [ ] **Step 3: 改造 `scripts/cli.ts`**

1. 将 `ParsedCliOptions.mode` 类型改为 `ServerModeSelector`，`parseCliArgs` 支持 `--mode` 解析 `['dev', 'prod', 'all']`，新增 `resolveSingleMode(mode, label)` 在 `handleConfig`、`toServerOptions`（`launch` / `server start`）中拒绝 `'all'`；
2. 更新 `USAGE_TEXT` 增加 `server status` 与 `server stop` 说明；
3. 更新 `handleStatus` 调用 `inspectWorkspaceServers(ctx.repoRoot, { port: resolved.port })`，写入 JSON `server` 字段与文本状态行（存在 `portConflict` 时附加冲突行）；
4. 抽取 `handleServer(sub, ctx)` 实现 `start` / `status` / `stop`（在 `server status` 中若未传 `--port` 则尝试从 `loadConfigState` 读取端口，否则直接使用 `--port`）。

- [ ] **Step 4: 运行单测确认全部通过**

Run: `npm run test:unit -- tests/unit/cli-parser.test.ts`  
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli.ts tests/unit/cli-parser.test.ts
git commit -m "feat(cli): 新增 server status/stop 非交互子命令并扩展 status 输出"
```

---

### Task 4: TUI 状态面板、动态停服入口与启动冲突自愈（`scripts/cli/tui.ts`）

**Files:**

- Modify: `scripts/cli/tui.ts:1-230,375-443`
- Test: `tests/unit/cli-tui.test.ts`

**Interfaces:**

- Consumes: `inspectWorkspaceServers`、`findConflictingWorkspaceServers`、`stopWorkspaceServers`、`formatServerInstanceSummary`、`formatWorkspaceServerStatusLine`（`scripts/cli/process.ts`）；`WorkspaceServerStatus`（`scripts/cli/types.ts`）。
- Produces: `runTui` 签名不变，新增内部交互流程（状态行、动态 `stop_server` 菜单、启动冲突交互确认）。

- [ ] **Step 1: 创建失败单元测试 `tests/unit/cli-tui.test.ts`**

通过 `vi.doMock('@clack/prompts', ...)` 与 mock `./db`、`./admin`、`./server`、`./process` 覆盖 6 个核心场景：

1. **空闲状态**：`running: false, devLock.stale: false` → 状态面板包含 `应用服务：未运行`，主菜单选项中**不含** `stop_server`；
2. **单模式运行中（`dev`）**：状态面板展示 `dev`、PID、端口与 dev 锁标记；主菜单在 `start` 后包含 `stop_server`；选择 `stop_server` 并确认 → 调用 `stopWorkspaceServers(repoRoot, { mode: 'dev' })` 并提示成功；
3. **双模式同时运行（`dev` + `prod`）**：选择 `stop_server` → 弹出 `select`（`all`/`dev`/`prod`/`back`）；选 `prod` 时仅调用 `stopWorkspaceServers(repoRoot, { mode: 'prod' })`；
4. **仅残留无主 `.next/dev/lock`**：主菜单展示「清理残留 `.next/dev/lock` 锁文件」；点击直接调用 `stopWorkspaceServers(repoRoot, { mode: 'dev' })`；
5. **点击「立即启动服务」撞到本工作区冲突**：
   - `dev` 模式遇已有 `dev` 实例 → 弹窗 `confirm`，确认后调用 `stopWorkspaceServers` 停掉旧服务，随后正常进入 `dbStart` / `dbMigrate` / `startCliServer`；取消则直接返回主菜单且**不调用** `dbStart` / `startCliServer`；
   - `prod` 模式在 `:3100` 遇同端口冲突 → 确认后仅传 `{ mode: 'all', port: 3100 }` 停掉冲突端口实例，不误停其他端口服务；
6. **点击「立即启动服务」遇外部进程占端口**：状态面板显示端口冲突告警；点击启动时调用 `log.error` 提示外部 PID 并返回主菜单，**绝不调用** `stopWorkspaceServers` 或 `startCliServer`。

- [ ] **Step 2: 运行单测确认失败**

Run: `npm run test:unit -- tests/unit/cli-tui.test.ts`  
Expected: FAIL（`tui.ts` 尚未接入服务状态与停止逻辑）。

- [ ] **Step 3: 改造 `scripts/cli/tui.ts`**

1. `TuiMainAction` 新增 `'stop_server'`；
2. `renderStatusPanel` 调用 `inspectWorkspaceServers(repoRoot, { port: resolved.port })`，加入 `formatWorkspaceServerStatusLine(serverStatus)` 与可选外部端口冲突告警行，并返回 `{ file, resolved, built, serverStatus }`；
3. `runTui` 主菜单仅在 `serverStatus.running || serverStatus.devLock.stale` 时于 `start` 后插入 `stop_server` 菜单项；
4. 实现 `handleStopServer(repoRoot, serverStatus)`（覆盖残留锁、单模式确认、双模式选择与停服失败报错）；
5. 在 `handleLaunch` 开头（`dbStart` 之前）实时复查 `inspectWorkspaceServers(repoRoot, { port: resolved.port })`：
   - 外部端口冲突 → `log.error(...)` 并 `return null`；
   - `conflicts = findConflictingWorkspaceServers(serverStatus, resolved.mode, resolved.port)` 非空 → 展示冲突摘要、`confirm` 询问「是否先停止旧服务再继续启动？」→ 确认后按精确冲突范围调用 `stopWorkspaceServers`（启动 `dev`：有 `dev` 冲突则停 `mode: 'dev'`，有同端口 `prod` 冲突则停 `mode: 'prod', port: resolved.port`；启动 `prod`：停 `mode: 'all', port: resolved.port`）→ 若 `remaining.length > 0` 报错返回 `null`，否则继续原启动流程；
   - `resolved.mode === 'dev' && serverStatus.devLock.stale` → 自动清理残留锁。
6. 检查 `wc -l scripts/cli/tui.ts <= 500` 且所有 `validate` / 函数分支显式返回。

- [ ] **Step 4: 运行单测确认全部通过**

Run: `npm run test:unit -- tests/unit/cli-tui.test.ts`  
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli/tui.ts tests/unit/cli-tui.test.ts
git commit -m "feat(tui): 在运维控制台接入 dev/prod 服务状态、停止入口与启动冲突自愈"
```

---

### Task 5: 黑盒集成验收、`README.md` 同步与全量质量门禁

**Files:**

- Modify: `tests/integration/cli.test.ts:350-415`
- Modify: `README.md:19-67`

**Interfaces:**

- Consumes: `npm run cli -- server start`、`server status --json`、`server stop --json`（`scripts/cli.ts`）。
- Produces: 真实黑盒集成验收用例与更新后的运维文档。

- [ ] **Step 1: 在 `tests/integration/cli.test.ts` 增加黑盒服务状态与停服集成用例**

在隔离测试库 `kanban_test` + 随机空闲端口 `freePort` 上：

1. 使用 `spawn` 拉起 `npm run cli -- server start --mode prod --target test --port <freePort> --allow-lan-http true --no-db --no-migrate --ready-file <tmp>`（复用已构建 standalone 或必要时 `--build`）；
2. 等待 `readyFile` 就绪后，黑盒执行 `runCliCommand(['server', 'status', '--mode', 'prod', '--port', String(freePort), '--json'])`，断言退出码 `0`、`ok: true`、`server.running === true`、存在 `pid === readyJson.pid` 且 `ports` 包含 `freePort` 的 `prod` 实例；
3. 黑盒执行 `runCliCommand(['server', 'stop', '--mode', 'prod', '--port', String(freePort), '--json'])`，断言退出码 `0`、`ok: true`、`remaining: []`、`stopped` 包含 `readyJson.pid`，且 `child` 进程退出；
4. 再次执行 `runCliCommand(['server', 'status', '--mode', 'prod', '--port', String(freePort), '--json'])`，断言 `server.instances` 不再包含 `readyJson.pid`（幂等再跑一次 `server stop --mode prod --port <freePort> --json` 仍返回退出码 `0`）。

- [ ] **Step 2: 同步更新 `README.md`**

在「方式一：交互式 TUI 控制台」补充“实时查看工作区 `dev`/`prod` 服务运行状态、一键停止旧服务及启动遇锁/端口冲突自动提示停旧启新”，并在「统一非交互 CLI」命令示例中补充 `server status --json` 与 `server stop --json`。

- [ ] **Step 3: 运行完整校验与集成测试**

Run:

1. `npm run check`（`format:check` + `lint` + `typecheck` + 全部 `test:unit`，含 `architecture-guards.test.ts`）
2. `docker compose -f compose.dev.yaml up -d --wait postgres-test`
3. `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/cli.test.ts`

Expected: 全部 PASS，零 ESLint 警告、零 TypeScript 错误、所有 CLI 单元与集成用例全绿。

- [ ] **Step 4: Commit**

```bash
git add tests/integration/cli.test.ts README.md
git commit -m "test(cli): 补充 server status/stop 黑盒集成验收并更新 README 说明"
```

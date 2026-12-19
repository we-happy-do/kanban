---
title: CLI、TUI 与远程 tb 执行
category: 工程与运维
summary: 运维 CLI/TUI 与业务 tb 分工、内网私有 HTTP 安全开关、测试/业务库隔离、进程探测自愈、双令牌 POST /api/tb 策略、幂等导入及独立客户端
---

# CLI、TUI 与远程 tb 执行

## 三入口职责分工与内网 HTTP 安全边界

| 入口工具                       | 源码位置                                           | 定位与运行模式                                                                       |
| ------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `npm run cli`（含交互 TUI）    | `scripts/cli.ts`、`scripts/cli/*`                  | 本地服务启停（`dev`/`prod`）、DB 启停迁移、`config.json`、管理员初始化与测试库探针   |
| `npm run tb`                   | `scripts/tb.ts`、`scripts/tb/*`、`src/server/tb/*` | 仓库内双模式业务 CLI：默认本地直连数据库，配置远程地址与令牌后经 `POST /api/tb` 执行 |
| `skills/traceboard-cli/tb.mjs` | `skills/traceboard-cli/tb.mjs`（配 `SKILL.md`）    | 零依赖单文件 Node 24 ESM 远程客户端，随 Skill 分发至任意 OpenCode 本机（仅支持远程） |

- **开发与端口配置**（`src/lib/dev-config.ts`、`scripts/dev-server.ts`、`config.example.json`）：按 `CLI 参数 > 环境变量 > 根目录 config.json（已 gitignore）> 默认值` 解析 `mode`、`hostname`、`port`、`appBaseUrl`、`allowInsecureDevOrigin`、`allowInsecureLanHttp`、`allowedDevOrigins`；`src/server/accounts/auth.ts` 与 `next.config.ts` 仅读取环境变量，杜绝本机 `config.json` 污染自动化测试与 Docker 构建（[2026-12-08 @2432878]）。
- **私有内网 HTTP 显式开关**（`src/server/accounts/auth.ts` 的 `isPrivateLanOrLoopbackHost` 与 `configuredAppUrl`）：
  - `APP_BASE_URL` 必须为纯 origin；生产态默认 100% 强制 `https://`（Docker `compose.yaml` + Caddy 生产栈永不注入该开关，见 [生产部署与恢复手册](../deployment.md)）；
  - 仅在 `NODE_ENV=production` 且显式设置 `ALLOW_INSECURE_LAN_HTTP=1`（对应 `config.json` 的 `allowInsecureLanHttp: true`）时，允许环回（`localhost`、`127.0.0.0/8`、`::1`）、RFC 1918 私有 IPv4（`10/8`、`172.16/12`、`192.168/16`）、IPv6 ULA（`fc00::/7`）与 `.local` mDNS 地址使用 `http://`；公网 IP 与公网域名一律拒绝，且仍严格保持 `HttpOnly`、`SameSite=Lax` 与 `Origin === APP_BASE_URL` 同源校验；
  - `ALLOW_INSECURE_DEV_ORIGIN=1` 与 `ALLOWED_DEV_ORIGINS` 仅在 `NODE_ENV=development` 生效（[2026-12-08 @2432878]）。

## 运维 CLI、交互式 TUI 与服务生命周期

- **三层解耦**：核心操作层（`scripts/cli/{db,admin,server,process,process-probe,network,test-probe,types}.ts`）零 TUI 依赖 → 统一非交互 CLI（`scripts/cli.ts`，支持 `status`、`config`、`db`、`admin`、`server`、`deps`、`test`、`launch`；`--json` 输出单行合法 JSON，诊断走 stderr；退出码 `0` 成功 / `1` 运行故障 / `2` 参数或隔离策略拦截 / `130` 取消；自动化子命令严禁弹交互）→ `@clack/prompts` 薄壳 TUI（`scripts/cli/tui.ts`、`scripts/cli/tui-server.ts`，无参数且 TTY 自动进入）。`setup.sh` / `setup.fish` 仅探测 Node 24、缺少 `node_modules/.bin/tsx` 时按需 `npm ci`，并透传子命令或旧参数至 `launch`（[2026-12-08 @2432878]）。
- **业务库与测试库双隔离**（`compose.dev.yaml`、`scripts/cli/db.ts`）：
  - `postgres`（`127.0.0.1:55432/kanban_dev`，持久化卷）与 `postgres-test`（`127.0.0.1:55433/kanban_test`，`tmpfs`）完全解除依赖并各自配备 healthcheck；
  - 测试环境（`NODE_ENV=test` / `VITEST` / `PLAYWRIGHT_TEST`）默认 `--target test` 并拦截未带 `--allow-dev-db` 的 `--target dev` 写/停操作；严禁 `docker compose down -v`；`test seed|check-invariants` 硬编码仅作用于 `kanban_test` 并拒绝 `--target dev` / `--allow-dev-db`；
  - 管理员密码初始化/重置（`npm run admin:bootstrap`、`admin:reset-password`、`cli admin init|reset-password`）禁止命令行传明文密码，仅经 stdin 传入（[2026-12-08 @2432878]、[2026-12-08 @d7d9ca4]）。
- **轻量 `prod` 模式与实时进程探测**（`scripts/cli/server.ts`、`scripts/cli/process.ts`、`scripts/cli/process-probe.ts`）：
  - `prod` 模式直接运行 `.next/standalone/server.js`（同步 `.next/static` 与可选 `public/`），零 HMR 开销；`--target test` 默认忽略工作区 `./config.json`（除非显式 `--config`）；监听 `SIGHUP` 并向子进程转发 `SIGTERM`，防止 SSH 断线残留 `.next/dev/lock`；
  - 进程探测严格匹配 `realpath(cwd)`，排除自身/祖先 PID、测试运行器与 `.worktrees/*` 子工作树；区分活跃锁与无主残留锁（`stale` 自动静默清理），对外部无关进程占端口仅只读告警、绝不误杀；支持 `server status|stop` 及 TUI 启动撞锁时一键停旧启新（[2026-12-08 @3e43152]）。

## 业务 `tb` CLI、双模式远程执行与安全策略

- **复用于 `src/server/` 与优雅退出**：业务命令引擎全部收敛于 `src/server/tb/`（`dispatch.ts`、`resolve.ts`、`cmd-*.ts`、`import-*.ts`），100% 复用既有 `src/server/` 领域函数与受控事务锁（禁止绕过手写业务写 SQL）；`src/server/db.ts` 导出 `closeDb()` 确保 CLI 完毕即退；本地模式由 `scripts/tb/runtime.ts` 解析 `--target test`（严格白名单）或 `DATABASE_URL` / `.env` / `.env.example`，并按 `--as` → `TB_ACTOR` → 活跃 `admin` / 唯一活跃工作区管理员解析 `Actor`（[2026-12-16 @c14515a]）。
- **可读名解析器**（`src/server/tb/resolve.ts`）：支持 UUID、项目代号 `code`、工作项编号 `PROJ-12` / `ext:<externalKey>`、范围（`backlog` / 迭代名）、状态名、负责人（`login` / 显示名 / `unassigned`）与自定义字段 key/名；遇重名一律报 `AMBIGUOUS` 并列出候选，严禁静默猜测（[2026-12-16 @c14515a]、[2026-12-18 @85322f1]）。
- **`POST /api/tb` 协议与双令牌实时锁鉴权**（`src/app/api/tb/route.ts`、`src/server/integrations/workspace-tokens.ts`、`src/server/integrations/tokens.ts`、`src/server/projects/access.ts`）：
  - 接受 `Authorization: Bearer <token>` 与 `{ argv, stdin? }`（请求体 ≤ 5 MiB），响应 `Cache-Control: no-store` 且与本地 `--json` 错误码契约一致；
  - `authenticateTbToken` 优先查 `workspace_tokens`（须签发者仍为活跃工作区管理员；经 `TbRemoteTxContext` 覆盖全部项目且不要求加入 `project_members`），未命中再查 `project_tokens`（强绑定单项目且须签发者仍为该项目活跃管理员）；所有远程写操作在 `lockProject` / `lockWorkspace` 事务内对令牌行加 `FOR SHARE` 锁实时复核未吊销、未过期、`scope = 'read_write'` 及签发者状态，审计事件记在签发者名下（[2026-12-16 @c14515a]、[2026-12-18 @85322f1]）。
- **远程命令白名单与参数拦截**（`src/server/tb/remote-policy.ts`）：
  - 统一拒绝服务端本地参数（`--target`、`--as`、`--url`、`--token`、`--out`、非 `-` 的 `--file` 及非内联 JSON 文件路径）；
  - 全局令牌 `read_only` 额外开放 `accounts list` 与跨项目 `reports workload`，`read_write` 额外开放 `projects create` 与共享工作流模板；旧单项目令牌严格锁定单项目并支持单项目 `reports changes|analytics` 与 `items comments list`；
  - **远程模式一律禁止（含全局 `read_write`）**：`accounts create`、`projects delete`、`projects set-admin`、`settings members supplement-admin`、`settings tokens create|revoke`、`tokens *`（全局令牌签发/吊销仅限本地 `tb tokens` 或 Web `/admin`）（[2026-12-16 @c14515a]、[2026-12-18 @85322f1]）。
- **独立客户端与配置桥接**（`scripts/tb/config.ts`、`skills/traceboard-cli/tb.mjs`）：档案配置存于 `~/.config/traceboard/tb.json`（`0600` 权限，支持 `TB_CONFIG` / `XDG_CONFIG_HOME` / `TB_URL` / `TB_TOKEN` / `TB_PROFILE`，输出自动脱敏）；远程客户端透明桥接本机 `--file` / `--input` / `--op` / `--clone-options` / `--fields` 上传与 `items export --out` 本地落盘，并由双客户端契约单测与集成测试防漂移（[2026-12-18 @85322f1]）。

## 批量幂等导入与 OpenCode 巡检范式

- **表格批量幂等导入**（`src/server/tb/csv.ts`、`import-parse.ts`、`import-preflight.ts`、`import-items.ts`）：
  - 支持 JSON 与零依赖 RFC 4180 CSV（兼容 UTF-8 BOM、引号内换行、中英文列头及与 `src/server/views/csv.ts` 对称的防公式注入前导单引号剥离）；
  - Upsert 判定顺序：行内内部标识（`id` / `key` / `number`）→ 外部单号 `externalKey`（批次内重复在预检拦截；命中活跃项则按显式字段增量 `update` 保留未传字段；命中已归档项报 `CONFLICT` 防止静默重单；未命中则 `create`）；
  - 支持同批 `ref` / `parentRef` 拓扑排序建父子层级与环检测；默认「两阶段预检 + 单 `withProjectWriteTx` 原子写入」（经 `createItemInTx` / `editItemInTx` / `moveItemsInTx` 任一行失败整批回滚），支持 `--dry-run` 与显式 `--continue-on-error`（[2026-12-16 @c14515a]、[2026-12-18 @85322f1]）。
- **OpenCode 跨项目巡检与 TM 通知就绪**（`src/server/tb/items-query.ts`、`items-query-filters.ts`、`cmd-reports.ts`）：
  - `items list` 在全局令牌或本地模式下省略 `--project` 时默认跨全部未归档项目及未归档作用域查询，在 SQL 层下推 `--open`、`--status-category`、`--due-in-days`、`--include-overdue`、`--overdue`、`--due-before/after`、`--blocked`、`--unassigned`、`--unscheduled`、`--unestimated`、`--external-key`（支持前缀 `*`）与单项目 `--field`；
  - 列表、详情与报表结果直接透出 `assigneeLogin`（对应内网 TM 域账号/工号）、`projectCode`、`shortNumber`、`externalKey` / `externalUrl` 与任务 Web 直达 `url`；`settings members list` 仅在 `tb` 层补齐 `login` / `email`，不改变公共服务签名以严守 [领域模型、权限边界与只读契约](./domain-and-permissions.md) 的 `/api/v1/*` 脱敏边界；
  - 只读 `items comments list` 严格遵循令牌 `allowComments` 开关；`reports changes`（支持单项目具体作用域的 `moved_in`/`moved_out` 以及跨项目/全作用域统一事件流）、`reports analytics`、`reports workload` 直接复用 `src/server/reporting/*`（[2026-12-18 @85322f1]）。

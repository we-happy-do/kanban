# 统一运维 CLI、交互式 TUI 控制台与测试/业务库强隔离 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建「纯核心操作层 (`scripts/cli/*`) → 非交互 CLI (`scripts/cli.ts`) → `@clack/prompts` TUI 薄壳 (`scripts/cli/tui.ts`)」三层架构，提供宿主机轻量高性能 `prod`（standalone）模式与私有内网 HTTP 显式开关、业务库与测试库物理/逻辑双隔离，以及极简向后兼容的 `setup.fish` / `setup.sh` 入口。

**Architecture:** 在 `src/server/accounts/auth.ts` 内聚实现 `isPrivateLanOrLoopbackHost` 与 `ALLOW_INSECURE_LAN_HTTP=1` 私有内网开关（零跨层依赖、零 `Dockerfile` 改动）；在 `src/lib/dev-config.ts` 扩展 `mode` / `allowInsecureLanHttp` 与原子读写；在 `compose.dev.yaml` 解耦 `postgres` 与 `postgres-test`；在 `scripts/cli/` 分模块实现 DB、Admin、Server、Network 与 TUI，并由 `scripts/cli.ts` 统一暴露 `--json` 非交互子命令与无参 TTY 控制台。

**Tech Stack:** Node.js 24 LTS, TypeScript, Next.js 16 (`output: 'standalone'`), Zod, `pg`, `@clack/prompts`, Docker Compose, Vitest, Bash/Fish。

**Spec:** `docs/superpowers/specs/2026-12-08-cli-tui-launcher-design.md`

## Global Constraints

- Node 24（`engines.node: 24.x`），所有命令在必要时经 `fnm exec --using=v24.22.3 ...` 运行；零新增第三方 npm 依赖。
- 严守 6 层单向依赖 DAG（`src/server/` 仅可依赖 `src/shared/`，禁止 `server -> lib`）；`isPrivateLanOrLoopbackHost` 必须定义并导出在 `src/server/accounts/auth.ts`。
- 严禁修改 `db/migrations/*`、`tests/arch/ratchet-baseline.json`、`Dockerfile`、`compose.yaml`，禁止提交 `config.json` 或 `.next*/`。
- 默认生产模式（未显式开启 `ALLOW_INSECURE_LAN_HTTP=1`）100% 保持强制 `https://`，公网域名/公网 IP 即使开启开关也一律拒绝。
- 严禁在 CLI/TUI 中调用 `docker compose down -v` 或任何删卷命令；严禁 CLI 参数接收明文密码（密码仅经 stdin 或 TUI 掩码输入）。
- 所有新增或修改的源码文件严格控制 `<= 500` 行；UI/TUI 与 CLI 提示文案均使用中文。

## Review Focus

1. **畸形或边界地址试图绕过私有内网判定**：`172.15.255.255`、`172.32.0.1`、`10.0.0.256`、`192.168.1.1.evil.com`、`evil.local.com`、`[::ffff:8.8.8.8]`、`8.8.8.8` 在 `ALLOW_INSECURE_LAN_HTTP=1` 下必须全部被 `isPrivateLanOrLoopbackHost` 与 `configuredAppUrl` 拒绝。（由 Task 1 测试固定）
2. **本机存在 `./config.json` 时跑隔离测试**：根目录存在 TUI 写入的局域网 `./config.json` 时，`cli server start --mode prod --target test --port <free>` 必须忽略默认 `./config.json`（除非显式传 `--config`），按 `http://127.0.0.1:<free>` 启动，避免 403 同源错配。（由 Task 3 与 Task 5 测试固定）
3. **测试进程误触业务库**：`NODE_ENV=test` / `VITEST` / `PLAYWRIGHT_TEST` 环境下不传 `--target` 必须默认 `test`（`127.0.0.1:55433/kanban_test`）；显式传 `--target dev` 且未传 `--allow-dev-db` 必须以退出码 `2` 拒绝。（由 Task 2 与 Task 5 测试固定）
4. **`--json` 模式 stdout 纯净性**：当底层 `docker compose` / `db:migrate` / `npm ci` 产出过程日志时，`--json` 模式下所有子进程输出必须重定向至 stderr，保证 stdout 仅有一行合法 JSON。（由 Task 4 与 Task 5 测试固定）
5. **非 TTY 调用交互入口防挂起**：非 TTY 下执行无参 `npm run cli` 或 `npm run cli -- launch --reset-password` 必须立即返回退出码 `2` 并在 stderr 提示，不可阻塞等待输入。（由 Task 4 测试固定）

---

### Task 1: 私有内网 HTTP 显式开关与 `config.json` 读写模型扩展

**Files:**

- Modify: `src/server/accounts/auth.ts:12-45`
- Modify: `src/lib/dev-config.ts:1-286`
- Modify: `scripts/dev-server.ts:34-55`
- Modify: `config.example.json`
- Modify: `AGENTS.md`
- Test: `tests/unit/dev-config.test.ts`
- Test: `tests/integration/access.test.ts`

**Interfaces:**

- Consumes: 现有 `configuredAppUrl`、`sessionCookieOptions`、`resolveServerConfig`、`buildServerChildEnv`。
- Produces:
  - `src/server/accounts/auth.ts`:
    - `export function isPrivateLanOrLoopbackHost(rawHostname: string): boolean`
    - `export function configuredAppUrl(value?: string, environment?: string, allowInsecureDevOrigin?: boolean, allowInsecureLanHttp?: boolean): URL`
    - `export function sessionCookieOptions(value?: string, environment?: string, allowInsecureDevOrigin?: boolean, allowInsecureLanHttp?: boolean): { httpOnly: true; sameSite: 'lax'; path: '/'; secure: boolean }`
  - `src/lib/dev-config.ts`:
    - `export type ServerRunMode = 'dev' | 'prod'`
    - `ServerConfigFile` 与 `ResolvedServerConfig` 新增 `mode?: ServerRunMode` / `mode: ServerRunMode` 与 `allowInsecureLanHttp?: boolean` / `allowInsecureLanHttp: boolean`
    - `export type ConfigSetPatch = { mode?: ServerRunMode; hostname?: string; port?: number; appBaseUrl?: string | null; lan?: boolean; lanIp?: string; allowInsecureDevOrigin?: boolean; allowInsecureLanHttp?: boolean; allowedDevOrigins?: string[] }`
    - `export function updateServerConfigPatch(current: ServerConfigFile, patch: ConfigSetPatch): ServerConfigFile`
    - `export function saveServerConfigFile(configPath: string, nextConfig: ServerConfigFile): ServerConfigFile`

- [ ] **Step 1: Write failing unit & integration tests**

1. 在 `tests/unit/dev-config.test.ts` 新增用例：
   - 覆盖 `isPrivateLanOrLoopbackHost`（从 `@/server/accounts/auth` 导入）：允许 `localhost`、`127.0.0.1`、`127.1.2.3`、`::1`、`[::1]`、`10.0.0.1`、`10.65.77.123`、`172.16.0.1`、`172.31.255.254`、`192.168.1.10`、`fc00::1`、`fd12:3456::1`、`kanban.local`；拒绝 `""`、`8.8.8.8`、`172.15.255.255`、`172.32.0.1`、`192.169.0.1`、`10.0.0.256`、`192.168.1.1.evil.com`、`evil.local.com`、`[::ffff:8.8.8.8]`、`kanban.example.com`。
   - 覆盖 `resolveServerConfig` 解析 `mode`（`CLI > APP_MODE > config.json > 'dev'`）与 `allowInsecureLanHttp`（`CLI > ALLOW_INSECURE_LAN_HTTP > config.json > false`），同时确认既有 `cli.port` 不改写 `file.appBaseUrl` 断言继续成立。
   - 覆盖 `updateServerConfigPatch`：
     - 局域网模式（`lan: true, lanIp: '10.65.77.123', port: 3001`）生成 `hostname: '0.0.0.0'`、`port: 3001`、`appBaseUrl: 'http://10.65.77.123:3001'`、`allowInsecureDevOrigin: true`、`allowInsecureLanHttp: true`、`allowedDevOrigins: ['10.65.77.123']`；
     - 仅改端口（`port: 4000`）时，若原 `appBaseUrl` 端口与原 `port`（或 3000）一致，自动将 `appBaseUrl` 同步为 `http://10.65.77.123:4000`；
     - 切回本机模式（`lan: false`）设置 `hostname: '127.0.0.1'`、删除 `appBaseUrl`、`allowInsecureDevOrigin: false`、`allowInsecureLanHttp: true`、`allowedDevOrigins: []`。
   - 覆盖 `saveServerConfigFile`：原子写入临时目录 `config.json` 并校验非法字段抛错。
   - 覆盖 `buildServerChildEnv('start', ...)`: `allowInsecureLanHttp: false` 时不注入 `ALLOW_INSECURE_LAN_HTTP`（且剥离可能残留的 `ALLOW_INSECURE_DEV_ORIGIN`/`ALLOWED_DEV_ORIGINS`）；`allowInsecureLanHttp: true` 时注入 `ALLOW_INSECURE_LAN_HTTP: '1'`。
2. 在 `tests/integration/access.test.ts` 的 `session_cookie_uses_configured_transport` 中追加断言：
   - `auth.sessionCookieOptions('http://10.65.77.123:3000', 'production', false, true)` 返回 `{ httpOnly: true, sameSite: 'lax', path: '/', secure: false }`；
   - `auth.sessionCookieOptions('http://127.0.0.1:3030', 'production', false, true).secure` 为 `false`；
   - `auth.sessionCookieOptions('http://kanban.example.test', 'production', false, true)` 与 `auth.sessionCookieOptions('http://8.8.8.8:3000', 'production', false, true)` 依然抛错；
   - `auth.sessionCookieOptions('http://127.0.0.1:3030', 'production')`（默认关闭）依然抛错。

- [ ] **Step 2: Run tests to verify failure**

Run: `fnm exec --using=v24.22.3 npm run test:unit -- tests/unit/dev-config.test.ts`
Expected: FAIL（缺少 `isPrivateLanOrLoopbackHost`、`saveServerConfigFile`、`updateServerConfigPatch` 与 `mode`/`allowInsecureLanHttp` 字段）。

- [ ] **Step 3: Implement auth switch, config persistence, `dev-server.ts`, `config.example.json`, and `AGENTS.md`**

1. `src/server/accounts/auth.ts`：实现并导出 `isPrivateLanOrLoopbackHost(rawHostname: string): boolean`（使用严格 IPv4 四段 0–255 校验、`net.isIPv6` 或标准十六进制冒号段校验确保 `[::ffff:8.8.8.8]` 与畸形 IP 被拒绝、RFC 1123 标签校验确保 `*.local` 不匹配 `evil.local.com`）；为 `configuredAppUrl` 与 `sessionCookieOptions` 增加第 4 可选参数 `allowInsecureLanHttp = process.env.ALLOW_INSECURE_LAN_HTTP === '1'`。
2. `src/lib/dev-config.ts`：扩展 `serverConfigFileSchema`、新增 `ServerRunMode`、`ConfigSetPatch`、`updateServerConfigPatch`、`saveServerConfigFile`（同目录临时文件 + `renameSync` 原子落盘）；更新 `resolveServerConfig` 支持 `mode` 与 `allowInsecureLanHttp`（保持 `src/lib/dev-config.ts <= 500` 行）。
3. `scripts/dev-server.ts`：更新 `buildServerChildEnv('start', ...)`，仅在 `resolved.allowInsecureLanHttp` 为 `true` 时写入 `ALLOW_INSECURE_LAN_HTTP = '1'`，否则删除该环境变量（同时继续删除 `ALLOW_INSECURE_DEV_ORIGIN` 与 `ALLOWED_DEV_ORIGINS`）。
4. `config.example.json`：补充 `"mode": "dev"` 与 `"allowInsecureLanHttp": true`。
5. `AGENTS.md`：在「安全与产物」条款补充说明 `ALLOW_INSECURE_LAN_HTTP=1` 仅限私有内网/环回纯 origin 显式开启、公网与 Docker `compose.yaml` 仍强制 `https://`。

- [ ] **Step 4: Run unit, integration, and full check**

Run:

- `fnm exec --using=v24.22.3 npm run check`
- `set -a; . ./.env.example; set +a; fnm exec --using=v24.22.3 npm run test:integration -- tests/integration/access.test.ts`
  Expected: PASS（含 `architecture-guards.test.ts` 零违规）。

- [ ] **Step 5: Commit**

```bash
git add src/server/accounts/auth.ts src/lib/dev-config.ts scripts/dev-server.ts config.example.json AGENTS.md tests/unit/dev-config.test.ts tests/integration/access.test.ts
fnm exec --using=v24.22.3 git commit -m "feat(cli): 支持私有内网生产态 HTTP 显式开关与 config.json 原子读写"
```

---

### Task 2: 测试库与业务库双隔离核心层（`compose.dev.yaml` + `scripts/cli/{types,network,db,admin}.ts`）

**Files:**

- Modify: `compose.dev.yaml`
- Create: `scripts/cli/types.ts`
- Create: `scripts/cli/network.ts`
- Create: `scripts/cli/db.ts`
- Create: `scripts/cli/admin.ts`
- Test: `tests/unit/cli-isolation.test.ts`

**Interfaces:**

- Consumes: `src/server/accounts/auth.ts` (`isPrivateLanOrLoopbackHost`), `scripts/bootstrap-admin.ts`, `scripts/reset-admin-password.ts`, `.env.example`, `compose.dev.yaml`。
- Produces:
  - `scripts/cli/types.ts`:
    - `export type DbTarget = 'dev' | 'test'`
    - `export type DbTargetSelector = DbTarget | 'all'`
    - `export type TargetDatabaseSpec = { target: DbTarget; service: 'postgres' | 'postgres-test'; databaseUrl: string; host: '127.0.0.1'; port: 55432 | 55433; database: 'kanban_dev' | 'kanban_test'; user: 'kanban_dev' | 'kanban_test'; persistent: boolean }`
    - `export class CliError extends Error { constructor(readonly exitCode: 1 | 2 | 130, readonly code: string, message: string) }`
  - `scripts/cli/network.ts`:
    - `export function detectLanIpv4Addresses(): string[]`
  - `scripts/cli/db.ts`:
    - `export function isTestProcessEnv(env?: Record<string, string | undefined>): boolean`
    - `export function resolveDefaultDbTarget(explicitTarget: DbTarget | undefined, env?: Record<string, string | undefined>): DbTarget`
    - `export function assertDbMutationAllowed(target: DbTarget, options: { allowDevDb?: boolean; env?: Record<string, string | undefined> }): void`
    - `export function resolveTargetDatabase(target: DbTarget, repoRoot: string): TargetDatabaseSpec`
    - `export function dbStatus(repoRoot: string, selector?: DbTargetSelector): DbStatusEntry[]`
    - `export function dbStart(repoRoot: string, target: DbTarget, options?: { allowDevDb?: boolean; env?: Record<string, string | undefined>; quiet?: boolean }): DbStatusEntry`
    - `export function dbStop(repoRoot: string, selector: DbTargetSelector, options?: { allowDevDb?: boolean; env?: Record<string, string | undefined>; quiet?: boolean }): DbStatusEntry[]`
    - `export function dbMigrate(repoRoot: string, target: DbTarget, options?: { allowDevDb?: boolean; env?: Record<string, string | undefined>; quiet?: boolean }): { target: DbTarget; database: string; port: number }`
  - `scripts/cli/admin.ts`:
    - `export async function adminStatus(repoRoot: string, target: DbTarget): Promise<{ target: DbTarget; reachable: boolean; hasAccounts: boolean; hasDefaultAdmin: boolean }>`
    - `export async function adminInit(repoRoot: string, target: DbTarget, input: { login: string; displayName: string; password: string; allowDevDb?: boolean; env?: Record<string, string | undefined> }): Promise<{ target: DbTarget; login: string; displayName: string }>`
    - `export async function adminResetPassword(repoRoot: string, target: DbTarget, input: { login: string; password: string; allowDevDb?: boolean; env?: Record<string, string | undefined> }): Promise<{ target: DbTarget; login: string }>`

- [ ] **Step 1: Write failing unit tests in `tests/unit/cli-isolation.test.ts`**

测试覆盖：

1. `resolveTargetDatabase('dev', repoRoot)` 严格校验 `.env.example` 中的 `DATABASE_URL` 指向 `127.0.0.1:55432/kanban_dev`（user `kanban_dev`）；`resolveTargetDatabase('test', repoRoot)` 严格校验 `TEST_DATABASE_URL` 指向 `127.0.0.1:55433/kanban_test`（user `kanban_test`）；构造篡改 `.env.example` 的临时目录断言抛 `CliError`（`exitCode: 2`）。
2. `resolveDefaultDbTarget` 在 `NODE_ENV=test`、`VITEST=true`、`PLAYWRIGHT_TEST=1` 下均返回 `'test'`，常规环境返回 `'dev'`。
3. `assertDbMutationAllowed('dev', { env: { VITEST: 'true' } })` 抛 `CliError`（`exitCode: 2`）；传入 `{ allowDevDb: true, env: { VITEST: 'true' } }` 放行；`'test'` 在任何环境放行。
4. `detectLanIpv4Addresses()` 返回去重、RFC 1918 优先的合法 IPv4 列表。
5. 读取 `compose.dev.yaml` 断言 `postgres` 不再包含 `depends_on` 且具备 `healthcheck`。

- [ ] **Step 2: Run test to verify failure**

Run: `fnm exec --using=v24.22.3 npm run test:unit -- tests/unit/cli-isolation.test.ts`
Expected: FAIL。

- [ ] **Step 3: Update `compose.dev.yaml` and implement `scripts/cli/{types,network,db,admin}.ts`**

1. `compose.dev.yaml`：移除 `postgres.depends_on`，为 `postgres` 增加与 `postgres-test` 同口径的 `healthcheck`（`pg_isready -h 127.0.0.1 -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"`）。
2. `scripts/cli/types.ts` 与 `scripts/cli/network.ts`：定义错误类与 `os.networkInterfaces()` 私有 IPv4 探测器（RFC 1918 优先排序）。
3. `scripts/cli/db.ts`：
   - 仅从 `.env.example` 读取并硬校验两个目标连接串（绝不采信环境里任意外部生产 `DATABASE_URL`）；
   - `dbStart` 调用 `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 <service>`；
   - `dbStop` 调用 `docker compose -f compose.dev.yaml stop <service>`（绝不调用 `down -v`）；
   - `dbMigrate` 调用 `npm run db:migrate`，向子进程仅注入目标 `DATABASE_URL`，当 `quiet: true`（`--json` 模式）时子进程 stdout 重定向至 stderr；
   - `dbStatus` 结合 `docker compose -f compose.dev.yaml ps --format json`（兼容多行 NDJSON 与 JSON 数组格式）与 `pg_isready` 返回独立健康状态。
4. `scripts/cli/admin.ts`：
   - `adminStatus` 使用短生命周期 `pg.Client({ connectionString: spec.databaseUrl, connectionTimeoutMillis: 2500 })` 查询 `accounts` 是否存在记录及 `admin` 是否活跃，并在 `finally` 中 `client.end()`；
   - `adminInit` 与 `adminResetPassword` 先执行 `assertDbMutationAllowed`，再以 `execFileSync` 子进程方式调用 `tsx scripts/bootstrap-admin.ts` / `tsx scripts/reset-admin-password.ts`，经 stdin 传入密码、经子进程 env 精确注入目标 `DATABASE_URL`（保证 100% 进程级库隔离与零密码泄漏）。

- [ ] **Step 4: Run unit tests & check**

Run: `fnm exec --using=v24.22.3 npm run check`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add compose.dev.yaml scripts/cli/types.ts scripts/cli/network.ts scripts/cli/db.ts scripts/cli/admin.ts tests/unit/cli-isolation.test.ts
fnm exec --using=v24.22.3 git commit -m "feat(cli): 解耦业务库与测试库并实现 DB 与管理员隔离核心层"
```

---

### Task 3: 轻量高性能 `prod`（standalone）与 `dev` 统一服务启动层（`scripts/cli/server.ts`）

**Files:**

- Create: `scripts/cli/server.ts`
- Test: `tests/unit/cli-server.test.ts`

**Interfaces:**

- Consumes: `src/lib/dev-config.ts` (`loadServerConfigFile`, `resolveServerConfig`), `src/server/accounts/auth.ts` (`configuredAppUrl`, `isPrivateLanOrLoopbackHost`), `scripts/cli/types.ts`, `scripts/cli/db.ts` (`resolveTargetDatabase`, `dbStart`, `dbMigrate`, `assertDbMutationAllowed`)。
- Produces:
  - `scripts/cli/server.ts`:
    - `export type CliServerStartOptions = { mode?: ServerRunMode; port?: number; hostname?: string; appBaseUrl?: string; allowInsecureLanHttp?: boolean; target?: DbTarget; allowDevDb?: boolean; configPath?: string; build?: boolean; noMigrate?: boolean; noDb?: boolean; readyFile?: string; quiet?: boolean; cwd?: string; env?: Record<string, string | undefined> }`
    - `export type PreparedCliServerLaunch = { mode: ServerRunMode; target: TargetDatabaseSpec; resolved: ResolvedServerConfig; command: string; args: string[]; env: Record<string, string | undefined>; needsBuild: boolean; standaloneEntry: string }`
    - `export function hasStandaloneBuild(cwd: string): boolean`
    - `export function syncStandaloneAssets(cwd: string): void`
    - `export function prepareCliServerLaunch(options: CliServerStartOptions): PreparedCliServerLaunch`
    - `export async function startCliServer(options: CliServerStartOptions): Promise<number>`

- [ ] **Step 1: Write failing unit tests in `tests/unit/cli-server.test.ts`**

测试覆盖：

1. `--target test` 在临时目录存在 `./config.json`（含 `hostname: '0.0.0.0'`, `port: 3000`, `appBaseUrl: 'http://10.65.77.123:3000'`, `mode: 'dev'`）时，不传 `--config` 必须完全忽略 `./config.json`，`resolved.hostname === '127.0.0.1'`、`resolved.appBaseUrl === 'http://127.0.0.1:3456'`（当传 `port: 3456` 时）；显式传 `--config` 才加载该文件。
2. 局域网 `./config.json`（`port: 3000`, `appBaseUrl: 'http://10.65.77.123:3000'`）在 `--target dev` 下覆盖 `--port 4200`（且无显式 `appBaseUrl` / `APP_BASE_URL`）时，`prepareCliServerLaunch` 将运行期 `resolved.appBaseUrl` 同步为 `'http://10.65.77.123:4200'`；若显式传入 `appBaseUrl: 'https://kanban.example.com'` 或环境变量 `APP_BASE_URL`，原样保留。
3. `mode: 'prod'` 预检：
   - `http://10.65.77.123:3000` 未开 `allowInsecureLanHttp` → 抛 `CliError`（`exitCode: 2`，提示如何开启内网 HTTP）；
   - `http://10.65.77.123:3000` 开启 `allowInsecureLanHttp: true` → 通过，子进程 `env` 含 `NODE_ENV: 'production'`、`ALLOW_INSECURE_LAN_HTTP: '1'`、`HOSTNAME`、`PORT`、`DATABASE_URL`、`APP_BASE_URL`，且不含 `ALLOW_INSECURE_DEV_ORIGIN` / `ALLOWED_DEV_ORIGINS`，`args` 指向 `.next/standalone/server.js`；
   - `http://kanban.example.com` 即使开启 `allowInsecureLanHttp: true` → 仍抛 `CliError`（`exitCode: 2`）。
4. `syncStandaloneAssets` 在临时目录验证 `.next/static` 与可选 `public/` 被同步到 `.next/standalone/.next/static` 与 `.next/standalone/public`。

- [ ] **Step 2: Run test to verify failure**

Run: `fnm exec --using=v24.22.3 npm run test:unit -- tests/unit/cli-server.test.ts`
Expected: FAIL。

- [ ] **Step 3: Implement `scripts/cli/server.ts`**

实现要点：

1. `prepareCliServerLaunch`：
   - 按 `options.target` 走 `resolveDefaultDbTarget` + `resolveTargetDatabase`；
   - 加载配置：`configPath` 显式存在时加载；否则仅当 `target.target === 'dev'` 且 `./config.json` 存在时加载；
   - 计算运行期 `appBaseUrl` 端口联动（仅当命令行显式传 `port`、未显式传 `appBaseUrl`、环境无 `APP_BASE_URL`，且 `config.json` 的 `appBaseUrl` 端口与 `config.json` 自身 `port` 或默认 `3000` 一致时替换端口）；
   - `prod` 模式：调用 `configuredAppUrl(effectiveUrl, 'production', false, resolved.allowInsecureLanHttp)` 预检，失败抛 `CliError(2, 'invalid_origin', ...)`；构建子进程 env（强制 `NODE_ENV: 'production'`、`HOSTNAME`、`PORT`、`DATABASE_URL`、`APP_BASE_URL`、`ALLOW_INSECURE_LAN_HTTP`、`NEXT_TELEMETRY_DISABLED: '1'`，删除 `ALLOW_INSECURE_DEV_ORIGIN`、`ALLOWED_DEV_ORIGINS`）；
   - `dev` 模式：调用 `configuredAppUrl(effectiveUrl, 'development', resolved.allowInsecureDevOrigin, false)` 预检；构建子进程 env（强制 `NODE_ENV: 'development'`、`DATABASE_URL`、`APP_BASE_URL`、`ALLOW_INSECURE_DEV_ORIGIN`、`ALLOWED_DEV_ORIGINS`、`NEXT_TELEMETRY_DISABLED: '1'`）。
2. `startCliServer`：
   - 若未传 `noDb`：执行 `dbStart`；若未传 `noMigrate`：执行 `dbMigrate`（均遵守 `allowDevDb` 隔离护栏）；
   - 若 `mode === 'prod'`：当 `launch.needsBuild || options.build` 时执行 `npm run build`（`NODE_ENV: 'production'`，`quiet` 时重定向 stdout 至 stderr），随后 `syncStandaloneAssets(cwd)`；
   - 若 `mode === 'dev'`：检测活动 `.next/dev/lock` 冲突，冲突时抛 `CliError(1, 'dev_lock_active', ...)`；
   - `spawn(launch.command, launch.args, { cwd, env, stdio })`，转发 `SIGINT`/`SIGTERM`；
   - 若传入 `readyFile`：轮询 `http://127.0.0.1:${port}/api/health`（超时 30s），返回 `200` 后原子写入 `{ ok: true, pid, url: launch.resolved.appBaseUrl, listenUrl, mode: launch.mode, target: launch.target.target }`。

- [ ] **Step 4: Run unit tests & check**

Run: `fnm exec --using=v24.22.3 npm run check`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli/server.ts tests/unit/cli-server.test.ts
fnm exec --using=v24.22.3 git commit -m "feat(cli): 实现轻量 standalone 生产模式与隔离服务启动器"
```

---

### Task 4: 统一非交互 CLI 入口、交互式 TUI 面板与 Shell 薄壳

**Files:**

- Create: `scripts/cli/tui.ts`
- Create: `scripts/cli.ts`
- Modify: `scripts/setup-admin-tui.ts`（保持向后兼容，复用 `scripts/cli/admin.ts`）
- Modify: `setup.fish`
- Modify: `setup.sh`
- Modify: `package.json`
- Modify: `README.md`
- Test: `tests/unit/cli-parser.test.ts`

**Interfaces:**

- Consumes: `src/lib/dev-config.ts`, `scripts/cli/{types,network,db,admin,server}.ts`, `@clack/prompts`。
- Produces:
  - `scripts/cli/tui.ts`:
    - `export async function runInteractiveAdminInit(repoRoot: string): Promise<boolean>`
    - `export async function runInteractiveAdminReset(repoRoot: string): Promise<boolean>`
    - `export async function runTui(options: { repoRoot: string; configPath?: string }): Promise<number>`
  - `scripts/cli.ts`:
    - `export async function runCli(argv: readonly string[], context?: { repoRoot?: string; env?: Record<string, string | undefined>; isTTY?: boolean; stdinText?: () => Promise<string>; stdout?: (line: string) => void; stderr?: (line: string) => void }): Promise<number>`
  - `package.json`: `"cli": "tsx scripts/cli.ts"`
  - `setup.fish` & `setup.sh`: 薄壳入口（先处理 `-h`/`--help`，探测 Node 24，仅缺 `node_modules/.bin/tsx` 时执行 `npm ci`，无参进 TUI、子命令直传、旧标志映射到 `launch`）。

- [ ] **Step 1: Write failing unit tests in `tests/unit/cli-parser.test.ts`**

测试覆盖：

1. 非 TTY 下无参数调用 `runCli([], { isTTY: false })` → 返回退出码 `2` 且 stderr 输出用法、绝不阻塞。
2. 非 TTY 下调用 `runCli(['launch', '--reset-password'], { isTTY: false })` → 返回退出码 `2` 且 stderr 提示需要交互终端。
3. `runCli(['config', 'set', '--mode', 'prod', '--port', '3100', '--lan', 'true', '--lan-ip', '10.65.77.123', '--config', tmpPath, '--json'])` → 退出码 `0`，stdout 严格为单行可 `JSON.parse` 的 `{ ok: true, config: { mode: 'prod', hostname: '0.0.0.0', port: 3100, appBaseUrl: 'http://10.65.77.123:3100', allowInsecureDevOrigin: true, allowInsecureLanHttp: true, allowedDevOrigins: ['10.65.77.123'] } }`。
4. `runCli(['config', 'show', '--config', tmpPath, '--json'])` → 退出码 `0`，stdout 单行 JSON 返回生效配置与 `detectedLanIps`。
5. `runCli(['--help'])` 返回 `0`；未知子命令或非法 `--port abc` 返回 `2`（带 `--json` 时 stdout 输出单行 `{ ok: false, code, message }`）。
6. 校验 `bash setup.sh --help` 与 `fish setup.fish --help`（若系统存在 `fish`）返回 `0` 且不触发 `npm ci`。

- [ ] **Step 2: Run test to verify failure**

Run: `fnm exec --using=v24.22.3 npm run test:unit -- tests/unit/cli-parser.test.ts`
Expected: FAIL。

- [ ] **Step 3: Implement `scripts/cli/tui.ts`, `scripts/cli.ts`, update `setup-admin-tui.ts`, `setup.fish`, `setup.sh`, `package.json`, `README.md`**

1. `scripts/cli/tui.ts`（`<= 450` 行）：
   - 实现 `runInteractiveAdminInit`、`runInteractiveAdminReset`（掩码二次确认，复用 `scripts/cli/admin.ts`）；
   - 实现 `runTui` 主循环：顶部刷新状态卡片（业务库 `55432`、测试库 `55433`、管理员 `admin`、当前模式/监听/URL/构建状态），主菜单支持：
     - `立即启动服务（<mode> · <url>）`（默认首项；确保业务库启动+迁移；未初始化管理员时自动引导；`prod` 模式下未构建自动构建，已有构建默认「直接启动」并可选「重新构建后启动」）；
     - `切换运行模式（当前：dev / prod）`（切 `prod` 且使用私有内网 HTTP 时自动同步开启 `allowInsecureLanHttp: true` 并写回 `config.json`）；
     - `修改端口与访问方式`（端口输入 + 仅本机 `127.0.0.1` / 局域网 `0.0.0.0` + `detectLanIpv4Addresses()` 列表选择或手填 IP）；
     - `数据库管理`（启动/停止/迁移业务库 `55432`，启动/停止测试库 `55433`）；
     - `管理员密码管理`（初始化或重设 `admin` 密码）；
     - `安装 / 更新依赖（npm ci）`；
     - `退出`。
2. `scripts/cli.ts`（`<= 450` 行）：
   - 实现全部子命令分发：`status`、`config show|set`、`db status|start|stop|migrate`、`admin status|init|reset-password`、`server start`、`deps install`、`launch`；
   - 所有 `--json` 子命令严格向 stdout 仅输出一行 JSON，任何错误统一捕获 `CliError` 输出错误 JSON 并返回对应退出码；
   - `admin init` / `admin reset-password` 在非 TTY 下从 stdin 读取密码，在 TTY 下报错退出码 `2`（防明文回显与挂起）；
   - 无参数且 `isTTY === true` 进入 `runTui`。
3. `scripts/setup-admin-tui.ts`：保持 `npm run admin:tui -- --mode init|prompt|reset` 兼容。
4. `setup.fish` & `setup.sh`：
   - 先处理 `-h`/`--help` 并退出 `0`（不触碰 `npm ci`）；
   - 探测 Node 24（`NODE24_BIN` / `fnm`）；
   - 仅当 `! -x ./node_modules/.bin/tsx` 时执行 `npm ci`；
   - 参数路由：无参 → `exec ./node_modules/.bin/tsx scripts/cli.ts`；首参为已知子命令（`status`/`config`/`db`/`admin`/`server`/`deps`/`launch`）→ 原样透传；其余旧标志（`--port`/`-p`、`--hostname`/`-H`、`--reset-password`）→ `exec ./node_modules/.bin/tsx scripts/cli.ts launch ...`。
5. `package.json`：新增 `"cli": "tsx scripts/cli.ts"`。
6. `README.md`：更新本地开发、轻量内网生产模式、TUI 控制台与测试 CLI 用法说明。

- [ ] **Step 4: Run unit tests & check**

Run: `fnm exec --using=v24.22.3 npm run check`
Expected: PASS（确认所有新增文件 `<= 500` 行）。

- [ ] **Step 5: Commit**

```bash
git add scripts/cli.ts scripts/cli/tui.ts scripts/setup-admin-tui.ts setup.fish setup.sh package.json README.md tests/unit/cli-parser.test.ts
fnm exec --using=v24.22.3 git commit -m "feat(cli): 新增统一非交互 CLI、交互式 TUI 控制台并瘦身 setup 脚本"
```

---

### Task 5: 端到端 CLI 隔离集成测试、轻量 `prod` 启动验收与全量门禁

**Files:**

- Create: `tests/integration/cli.test.ts`

**Interfaces:**

- Consumes: `scripts/cli.ts`, `tests/support/setup-db.ts` (`withTestDatabase`), `postgres-test` (`127.0.0.1:55433/kanban_test`)。
- Produces: 覆盖 CLI 黑盒调用、业务/测试库隔离与轻量 `prod` standalone 完整登录/写操作链路的集成测试套件。

- [ ] **Step 1: Write `tests/integration/cli.test.ts`**

覆盖以下场景（在 `withTestDatabase()` 内针对 `postgres-test` 运行，绝不触碰业务库）：

1. **测试库/业务库强隔离黑盒校验**：
   - 调用 `tsx scripts/cli.ts db status --target test --json` → 退出码 `0`，stdout 单行 JSON 且 `test` 目标健康、端口为 `55433`；
   - 调用 `tsx scripts/cli.ts db stop --target dev --json`（在 `VITEST` 测试进程环境中，未传 `--allow-dev-db`）→ 退出码 `2`，stdout 单行 JSON `{ ok: false, code: 'dev_db_blocked_in_test' }`，业务库不受任何影响。
2. **非交互管理员初始化与重置黑盒校验**：
   - 调用 `tsx scripts/cli.ts admin status --target test --json` → `hasAccounts: false`；
   - 经 stdin 传入密码调用 `tsx scripts/cli.ts admin init --target test --login cli_admin --name CLI管理员 --json` → 退出码 `0`；
   - 再次调用 `admin status --target test --json` → `hasAccounts: true`；
   - 经 stdin 传入新密码调用 `tsx scripts/cli.ts admin reset-password --target test --login cli_admin --json` → 退出码 `0`。
3. **轻量 `prod` standalone 内网 HTTP 全链路验收**：
   - 若 `.next/standalone/server.js` 尚未构建则带 `--build`；
   - 分配随机本机空闲端口，执行 `tsx scripts/cli.ts server start --mode prod --target test --port <free> --allow-lan-http true --no-db --no-migrate --ready-file <tmpReady>`；
   - 等待 `tmpReady` 文件写入并校验 JSON 包含 `ok: true`、`mode: 'prod'`、`target: 'test'`；
   - `GET http://127.0.0.1:<free>/api/health` 返回 `200` 且 `{ status: 'ok' }`；
   - `GET http://127.0.0.1:<free>/login` 返回 `200` 且包含正常加载的 `/_next/static/...` 静态资源（拉取其中一个 CSS/JS 断言 `200`）；
   - 验证在 `NODE_ENV=production` + `ALLOW_INSECURE_LAN_HTTP=1` 下，用 `cli_admin` 与重置后的密码能通过登录端点获取会话 Cookie（`Secure` 未设置、`HttpOnly` 存在）并访问 `/projects` 返回 `200`；
   - 发送 `SIGTERM` 断言子进程干净退出（退出码 `0` 或 `143`）。

- [ ] **Step 2: Run CLI integration test**

Run: `set -a; . ./.env.example; set +a; fnm exec --using=v24.22.3 npm run test:integration -- tests/integration/cli.test.ts`
Expected: PASS。

- [ ] **Step 3: Commit integration test**

```bash
git add tests/integration/cli.test.ts
fnm exec --using=v24.22.3 git commit -m "test(cli): 补充 CLI 测试库隔离与轻量 prod 启动集成验收"
```

- [ ] **Step 4: Run full verification gate**

Run: `fnm exec --using=v24.22.3 npm run verify`
Expected: 全量 `check`、全部集成测试（含 `access.test.ts` 与 `cli.test.ts`）、全部 E2E 与 `npm run build` 全部通过。

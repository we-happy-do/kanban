# 本地/局域网开发服务配置与自定义端口 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 支持通过 `config.json`、环境变量与 CLI 参数配置开发/本地启动端口与局域网 HTTP 开发访问，并同步适配 `APP_BASE_URL` 同源校验与 Next.js 16 `allowedDevOrigins`。

**Architecture:** 新增纯函数配置解析模块 `src/lib/dev-config.ts`（Zod 校验 + 优先级合并）与薄启动器 `scripts/dev-server.ts`（被 `npm run dev`、`npm run start`、`setup.sh`、`setup.fish` 共用）；`src/server/accounts/auth.ts` 仅在 `NODE_ENV === 'development'` 且 `ALLOW_INSECURE_DEV_ORIGIN === '1'` 时放行非环回 HTTP 纯 origin；`next.config.ts` 仅在非生产态从环境变量计算 `allowedDevOrigins`，确保 `startTestWeb` 与 Docker 生产构建不受本地 `config.json` 污染。

**Tech Stack:** Node.js 24, TypeScript, Zod, Next.js 16 (`next.config.ts`), Vitest, Bash / Fish。

**Spec:** `docs/superpowers/specs/2026-12-07-dev-server-config-design.md`

## Global Constraints

- `src/lib/` 仅依赖 Node 标准库、`zod` 或无框架纯模块；不依赖 `react`、`next/*`、`pg`。
- `APP_BASE_URL` 须纯 origin（无用户名、密码、非根路径、查询串或 hash）；`production`、`test` 及默认 `development` 下非环回仍强制要求 `https://`。
- 本地 `config.json` 须在 `.gitignore` 中忽略，仓库仅提交 `config.example.json`；任何自动化测试不得被本地 `config.json` 污染。
- 源文件遵守 `<= 500` 行上限；完成后通过 `npm run check` 与相关集成测试。

## Review Focus

- `PORT=abc` 或 `port: 70000`（非法端口）在启动器/配置解析中直接报清晰中文错误并退出，绝不静默回退到 `3000`。
- `ALLOW_INSECURE_DEV_ORIGIN=1` 即使在 `NODE_ENV=production` 或 `NODE_ENV=test` 下设置，也必须仍拒绝 `http://10.65.77.123:3000`（仅 `development` 生效）。
- `config.json` 指定 `hostname: "0.0.0.0"` 与 `port: 4000` 但省略 `appBaseUrl` 时，若 CLI/env 也未传 `APP_BASE_URL`，启动器显式报错或推导出合法值而不把 `http://0.0.0.0:4000` 当作浏览器可用 origin（推导为 `http://127.0.0.1:4000` 并在监听 `0.0.0.0` 时打印局域网提示，或当显式配置 `appBaseUrl` 时校验其端口与监听端口一致提示）。
- `APP_BASE_URL=http://10.65.77.123:4000` 经 `deriveAllowedDevOrigins` 提取出的 Next.js `allowedDevOrigins` 项应为纯 hostname `'10.65.77.123'`（不含协议和端口），并兼容 IPv6/逗号分隔 `ALLOWED_DEV_ORIGINS`。
- `setup.sh --port 4000` 与 `setup.sh --reset-password` 组合参数均可正确解析，不破坏既有 `--reset-password` / `--help` 行为。

---

### Task 1: 纯函数配置解析 + `configuredAppUrl` 局域网开发开关 + `next.config.ts`

**Files:**

- Create: `src/lib/dev-config.ts`
- Modify: `src/server/accounts/auth.ts:12-35`
- Modify: `next.config.ts:1-4`
- Test: `tests/unit/dev-config.test.ts`

**Interfaces:**

- Consumes: `zod`, `node:fs`（仅 `loadConfigFile` 辅助，核心解析函数纯无副作用）
- Produces:
  - `src/lib/dev-config.ts`:
    - `export type ServerConfigFile = { hostname?: string; port?: number; appBaseUrl?: string; allowInsecureDevOrigin?: boolean; allowedDevOrigins?: string[] }`
    - `export type ResolvedServerConfig = { hostname: string; port: number; appBaseUrl: string; allowInsecureDevOrigin: boolean; allowedDevOrigins: string[]; hasExplicitAppBaseUrl: boolean }`
    - `export function parseCliServerArgs(argv: readonly string[]): { hostname?: string; port?: number; passthrough: string[] }`
    - `export function resolveServerConfig(input: { file?: unknown; env?: Record<string, string | undefined>; cli?: { hostname?: string; port?: number } }): ResolvedServerConfig`
    - `export function deriveAllowedDevOrigins(appBaseUrl?: string, extraOrigins?: string | readonly string[]): string[]`
    - `export function loadServerConfigFile(configPath: string): unknown`
  - `src/server/accounts/auth.ts`:
    - `export function configuredAppUrl(value?: string, environment?: string, allowInsecureDevOrigin?: boolean): URL`
    - `export function sessionCookieOptions(value?: string, environment?: string, allowInsecureDevOrigin?: boolean): { httpOnly: true; sameSite: 'lax'; path: '/'; secure: boolean }`

- [ ] **Step 1: Write failing unit tests in `tests/unit/dev-config.test.ts`**

覆盖断言：

1. `resolveServerConfig` 默认值：`hostname: '127.0.0.1'`, `port: 3000`, `appBaseUrl: 'http://127.0.0.1:3000'`, `allowInsecureDevOrigin: false`, `allowedDevOrigins: []`。
2. 优先级 `CLI > env > file > defaults`：如 `file` 配 `{ hostname: '0.0.0.0', port: 3000, appBaseUrl: 'http://10.65.77.123:3000', allowInsecureDevOrigin: true }`，传入 `cli: { port: 4100 }` 时 `port === 4100`；仅改 `port: 4100` 且未显式提供 `appBaseUrl` 时推导为 `http://127.0.0.1:4100`。
3. 非法端口（`port: 0`, `port: 70000`, `PORT=abc`）、非法 JSON schema、非纯 origin `appBaseUrl` 均抛出错误。
4. `parseCliServerArgs(['--port', '4000', '-H', '0.0.0.0', '--turbopack'])` 与 `['-p', '4001', '--hostname=127.0.0.1']` 正确解析并保留 `passthrough`。
5. `deriveAllowedDevOrigins('http://10.65.77.123:4000', '10.65.77.124, http://10.65.77.125:3000')` 返回 `['10.65.77.123', '10.65.77.124', '10.65.77.125']`（纯 hostname、去重、忽略环回）。
6. `configuredAppUrl` 与 `sessionCookieOptions`：
   - `configuredAppUrl('http://10.65.77.123:3000', 'development', true)` 返回合法 `URL` 且 `sessionCookieOptions(..., true).secure === false`；
   - `configuredAppUrl('http://10.65.77.123:3000', 'development', false)` 抛错；
   - `configuredAppUrl('http://10.65.77.123:3000', 'production', true)` 仍抛错（生产绝不放行）；
   - `configuredAppUrl('http://10.65.77.123:3000', 'test', true)` 仍抛错（测试仍仅限环回）；
   - `configuredAppUrl('http://10.65.77.123:3000/sub', 'development', true)` 仍抛错（须纯 origin）。

- [ ] **Step 2: Run unit test to verify it fails**

Run: `npm run test:unit -- tests/unit/dev-config.test.ts`
Expected: FAIL (`Cannot find module '@/lib/dev-config'`).

- [ ] **Step 3: Implement `src/lib/dev-config.ts`, update `src/server/accounts/auth.ts` and `next.config.ts`**

1. 在 `src/lib/dev-config.ts` 用 `zod` 实现 `serverConfigFileSchema`、`parseCliServerArgs`、`resolveServerConfig`、`deriveAllowedDevOrigins`、`loadServerConfigFile`。
   - 端口号严格校验整数 `1..65535`；`appBaseUrl` 校验可解析为纯 origin（无 `username`/`password`/`search`/`hash` 且 `pathname === '/'`）。
   - `deriveAllowedDevOrigins` 从 `appBaseUrl`（若为非环回主机名）与 `extraOrigins`（数组或逗号分隔字符串，若含协议/端口则用 `new URL` 或去端口归一化为小写 hostname）收集并去重。
2. 在 `src/server/accounts/auth.ts` 更新 `configuredAppUrl` 与 `sessionCookieOptions`：
   - 第三参数 `allowInsecureDevOrigin = process.env.ALLOW_INSECURE_DEV_ORIGIN === '1'`；
   - 仅当 `url.protocol === 'http:' && environment === 'development' && allowInsecureDevOrigin` 时放行非环回纯 origin。
3. 在 `next.config.ts` 中：仅当 `process.env.NODE_ENV !== 'production'` 时调用 `deriveAllowedDevOrigins(process.env.APP_BASE_URL, process.env.ALLOWED_DEV_ORIGINS)`，若非空则设置 `allowedDevOrigins`；保持 `output: 'standalone', agentRules: false`。

- [ ] **Step 4: Run tests to verify pass**

Run: `npm run test:unit -- tests/unit/dev-config.test.ts && npm run check`
Expected: PASS（含架构守卫与类型检查通过）。

- [ ] **Step 5: Commit**

```bash
git add src/lib/dev-config.ts src/server/accounts/auth.ts next.config.ts tests/unit/dev-config.test.ts
git commit -m "feat(dev): 支持开发态局域网 origin 开关与配置解析模块"
```

---

### Task 2: 统一启动脚本 `scripts/dev-server.ts`、`config.example.json`、`.gitignore` 与 `setup.sh` / `setup.fish`

**Files:**

- Create: `scripts/dev-server.ts`
- Create: `config.example.json`
- Modify: `.gitignore`
- Modify: `package.json:9-13`
- Modify: `setup.sh:1-87`
- Modify: `setup.fish:1-77`
- Modify: `README.md`（补充 `config.json` 与自定义端口用法）

**Interfaces:**

- Consumes: `src/lib/dev-config.ts` (`loadServerConfigFile`, `parseCliServerArgs`, `resolveServerConfig`)
- Produces:
  - `npm run dev [-- --port <port> --hostname <host>]`：读取 `config.json` + env + CLI，校验并设置 `APP_BASE_URL`、`ALLOW_INSECURE_DEV_ORIGIN`、`ALLOWED_DEV_ORIGINS`，执行 `next dev --hostname <host> --port <port>`；
  - `npm run start [-- --port <port> --hostname <host>]`：读取 `config.json` + env + CLI，仅透传 `--hostname` 与 `--port` 启动 `next start`（不设置 `ALLOW_INSECURE_DEV_ORIGIN`）；
  - `bash setup.sh [--reset-password] [--port <port>] [--hostname <host>]` 与 `fish setup.fish` 同参。

- [ ] **Step 1: Write `config.example.json` and update `.gitignore`**

1. 创建 `config.example.json`（含 `hostname`, `port`, `appBaseUrl`, `allowInsecureDevOrigin`, `allowedDevOrigins` 示例）。
2. 在 `.gitignore` 的本地配置区新增 `/config.json`（紧邻 `.env` 规则，不忽略 `config.example.json`）。

- [ ] **Step 2: Implement `scripts/dev-server.ts` and wire `package.json`**

1. `scripts/dev-server.ts` 支持子命令 `dev | start`（首参），解析其余 CLI 参数（`--port` / `-p`、`--hostname` / `-H`、`--config <path>`，默认 `./config.json`），调用 `loadServerConfigFile` + `resolveServerConfig`。
2. 在 `dev` 模式下：
   - 组合子进程 `env`：`APP_BASE_URL`（按解析结果）、`ALLOW_INSECURE_DEV_ORIGIN`（`resolved.allowInsecureDevOrigin ? '1' : '0'`）、`ALLOWED_DEV_ORIGINS`（`resolved.allowedDevOrigins.join(',')`）；
   - 若监听 `0.0.0.0` 且未显式配置 `appBaseUrl`（`!resolved.hasExplicitAppBaseUrl`），输出中文提示建议在 `config.json` 或 `APP_BASE_URL` 中配置局域网访问地址并开启 `allowInsecureDevOrigin`；
   - 启动 `next dev --hostname <hostname> --port <port> ...passthrough`，继承 `stdio: 'inherit'` 并正确转发 `SIGINT` / `SIGTERM` 及子进程退出码。
3. 在 `start` 模式下：仅将 `hostname` / `port` 传给 `next start --hostname <hostname> --port <port> ...passthrough`，绝不注入 `ALLOW_INSECURE_DEV_ORIGIN=1`。
4. 更新 `package.json`：
   - `"dev": "tsx scripts/dev-server.ts dev"`
   - `"start": "tsx scripts/dev-server.ts start"`

- [ ] **Step 3: Update `setup.sh`, `setup.fish`, and `README.md`**

1. `setup.sh` 与 `setup.fish`：
   - 新增支持 `--port <port>` / `-p <port>`、`--hostname <host>` / `-H <host>` 参数（与 `--reset-password` 兼容），更新 `--help` 说明；
   - `DATABASE_URL` 保持从 `.env.example` 读取本地开发默认值；**不再强制覆盖**用户在 `config.json` 或环境中配置的 `APP_BASE_URL`（仅当 `config.json` 不存在且环境无 `APP_BASE_URL` 时由 `dev-server.ts` 推导默认 `http://127.0.0.1:<port>`）；
   - 最后调用 `exec npm run dev -- ...` 透传解析到的 `--port` / `--hostname` 参数（`dev-server.ts` 启动前打印真实访问地址 `打开 <APP_BASE_URL>/login 登录。`）。
2. 在 `README.md` 简洁补充 `config.json` 示例与自定义端口/局域网开发启动说明。

- [ ] **Step 4: Run verification**

Run:

- `npm run check`
- `bash -n setup.sh`
- `npx tsx scripts/dev-server.ts dev --help`（或通过单测验证 `scripts/dev-server.ts` 解析逻辑与 `tests/integration/access.test.ts`）
- `docker compose -f compose.dev.yaml up -d --wait postgres-test && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/access.test.ts`

Expected: 所有单测、架构守卫与 `access.test.ts` 通过，零回归。

- [ ] **Step 5: Commit**

```bash
git add config.example.json .gitignore package.json scripts/dev-server.ts setup.sh setup.fish README.md
git commit -m "feat(dev): 支持 config.json 与命令行指定端口号及局域网访问"
```

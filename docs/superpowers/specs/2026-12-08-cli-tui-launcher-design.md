# 统一运维 CLI、交互式 TUI 控制台与测试/业务库强隔离设计

日期：2026-12-08  
基线：`main`（`ed10b64`，已完成 P0–P6 与 `config.json` 自定义端口支持）  
定位：单机内网高性能运行 + 日常交互式启动控制 + 面向测试框架的统一非交互 CLI

---

## 1. 背景、目标与取舍（Intent & Why）

当前仓库的本地启动与运维脚本存在四类痛点：

1. **启动链路偏重且固定**：`setup.fish` / `setup.sh` 每次运行都会无条件执行 `npm ci`、强行拉起 PostgreSQL 并运行迁移，然后仅进入只管密码的 `setup-admin-tui.ts`；日常重启时无法按需快速切换端口、切换 `dev` / `prod` 模式或启停本地数据库。
2. **缺少轻量高性能生产运行模式**：用户在实际团队使用中运行在单台内网主机上，希望在无需重型 Docker 镜像反复构建、无需公网 HTTPS 反代的前提下，通过生产构建产物（关闭调试、热重载与按需编译开销）获得接近原生性能的网页与数据库体验，同时保持公网/Docker 生产部署的默认强制 HTTPS 安全基线不被削弱。
3. **测试库与业务库耦合风险**：`compose.dev.yaml` 中 `postgres`（持久化业务库 `kanban_dev:55432`）声明了 `depends_on: [postgres-test]`，且缺乏统一的 CLI 隔离入口；需要确保测试框架在自动化调用启停库、迁移、建管理员或拉起服务时，只能作用于隔离测试库（`postgres-test` / `kanban_test:55433`），绝不会误触或篡改正在迭代的真实业务库数据。
4. **交互界面与自动化调用未分层**：现有 TUI 仅面向人机交互，测试框架（Vitest / Playwright / 自动化脚本）只能各自拼接 `docker compose` / `next` / `psql` 命令，缺乏统一、非交互、支持 `--json` 与确定退出码的 CLI 抽象层。

### Goals（本轮达成目标）

1. **三层解耦架构**：
   - **纯核心操作层（`scripts/cli/`）**：零 TUI 依赖、可被测试框架直接 `import` 单测或集成调用。
   - **统一非交互 CLI（`scripts/cli.ts`，入口 `npm run cli -- <子命令>`）**：覆盖 `status`、`config`、`db`、`admin`、`server`、`deps`，全部支持 `--json`、稳定退出码与非 TTY 执行。
   - **交互式 TUI 薄壳（`scripts/cli/tui.ts`）**：基于仓库已有 `@clack/prompts`，无子命令且在 TTY 下运行时自动进入，支持日常一键启动、切换 `dev` / `prod`、切换端口与本机/局域网访问、启停数据库、执行迁移、初始化/重置管理员密码、按需更新依赖。
2. **轻量高性能 `prod` 模式 + 内网私有地址 HTTP 显式开关**：
   - `prod` 模式使用 `npm run build` 产出的 `.next/standalone/server.js`（自动同步 `.next/static` 与可选 `public/`），`NODE_ENV=production`，零开发调试/HMR/按需编译开销。
   - 新增严格受限于**环回与 RFC 1918 / ULA / `.local` 私有内网地址**的显式开关 `ALLOW_INSECURE_LAN_HTTP=1`（对应 `config.json` 中的 `allowInsecureLanHttp: true`）：
     - 未显式开启时，`NODE_ENV=production` 依然 100% 强制要求 `https://`（所有现有安全测试与 Docker `compose.yaml` 生产栈零回归）；
     - 即使显式开启，公网域名与公网 IP 仍一律被拒绝，必须使用 `https://`；
     - 开启后允许内网纯 HTTP origin 登录与写操作，仍严格保持 `HttpOnly`、`SameSite=Lax` 与 `Origin === APP_BASE_URL` 同源校验。
3. **测试库与业务库物理与逻辑双隔离**：
   - 解除 `compose.dev.yaml` 中 `postgres` 对 `postgres-test` 的 `depends_on`，并为 `postgres` 补齐 `healthcheck`，让业务库（`127.0.0.1:55432/kanban_dev`，持久化卷）与测试库（`127.0.0.1:55433/kanban_test`，`tmpfs`）完全独立启停。
   - CLI 所有数据库与管理员操作通过显式目标 `--target dev | test`（常规环境默认 `dev`，在 `NODE_ENV=test` / `VITEST` / `PLAYWRIGHT_TEST` 下强制默认 `test` 且拦截对 `dev` 库的误操作）做强白名单校验，绝不读取环境里任意外部生产 `DATABASE_URL`。
4. **Shell 入口瘦身与完全兼容**：
   - `setup.fish` 与 `setup.sh` 瘦身为「探测 Node 24 → 仅当缺少 `node_modules`（或 `node_modules/.bin/tsx`）时执行 `npm ci` → 透传参数给 `scripts/cli.ts`」的极简入口；
   - 原有 `--port` / `-p`、`--hostname` / `-H`、`--reset-password`、`-h` / `--help` 参数语义保持 100% 兼容。

### Non-Goals（明确不做）

- 不接管或改造 Docker 生产部署栈（`compose.yaml` + Caddy HTTPS 保持原样，且绝不注入 `ALLOW_INSECURE_LAN_HTTP`）。
- 不提供任何会删除持久化数据卷的危险命令（严禁在 CLI/TUI 中调用 `docker compose down -v` 或 `DROP DATABASE`）。
- 不允许通过命令行参数传递明文密码（CLI 模式密码仅经 stdin 传入；TUI 模式仅经掩码输入）。
- 不改造 `tests/support/setup-db.ts` 既有的 advisory lock `821445` 与隔离机制（保持兼容并复用同样规则）。

### Anti-Goals（绝对要避免的失败形态）

- 日常打开 `fish setup.fish` 时强迫连答 4–5 步向导，或每次无条件执行耗时的 `npm ci`。
- 放宽生产态 HTTPS 时误让公网 HTTP 绕过，或破坏 `tests/integration/access.test.ts` 的默认安全断言。
- 测试框架调用 CLI 时因为环境变量遗漏而连上 `127.0.0.1:55432/kanban_dev`，污染真实项目/迭代数据。
- 在 `setup.fish` 与 `setup.sh` 中重复维护两套交互逻辑。

---

## 2. 方案对比（Approaches）

| 方案                                                                                | 核心思路                                                                                                                                                                                                                       | 权衡                                                                                                    | 结论     |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | -------- |
| **方案 A（选定）**：核心操作层 + 统一非交互 CLI + TUI 薄壳（宿主机 `dev` / `prod`） | 业务能力沉淀到 `scripts/cli/*`，`scripts/cli.ts` 提供全量非交互子命令与 `--json`，无参数 TTY 进 `@clack/prompts` TUI；`prod` 直接运行宿主机 `.next/standalone/server.js` + 本地持久化 `postgres`，配合私有内网 HTTP 显式开关。 | 启动轻量、性能高、零 Docker 重复构建；测试框架可 `spawn` CLI 或直接 `import`；公网 HTTPS 红线保持完整。 | **采纳** |
| **方案 B**：CLI + TUI 编排 `compose.yaml` 全套 Docker 生产栈                        | `prod` 模式拉起 `compose.yaml`（含 Caddy HTTPS、Web 镜像与独立生产卷）。                                                                                                                                                       | 开箱带 HTTPS，但每次构建镜像较重，且与用户「单机内网轻量高性能、HTTP 即可、共用单机业务库」的诉求不符。 | 放弃     |
| **方案 C**：仅把 `setup-admin-tui.ts` 扩成大号交互脚本                              | 不抽 CLI 子命令，交互逻辑直接耦合在 TUI 与 shell 脚本中。                                                                                                                                                                      | 测试框架无法复用，后续维护易与脚本漂移。                                                                | 放弃     |

---

## 3. 详细设计

### 3.1 私有内网 HTTP 显式开关与安全边界

#### 私有地址判定（`src/server/accounts/auth.ts`）

在 `src/server/accounts/auth.ts` 直接定义并导出纯函数 `isPrivateLanOrLoopbackHost(rawHostname: string): boolean`（原因：`tests/unit/architecture-guards.test.ts` 限制 `src/server/` 仅能导入 `src/shared/`、禁止 `server -> lib`，且 `Dockerfile` 的 `ops` 阶段仅复制 `src/server` 而不复制 `src/lib`；将其直接放在 `src/server/accounts/auth.ts` 既不触碰 6 层架构守卫与 `Dockerfile`/`compose.yaml`，又能让 `scripts/cli/*` 与测试共享单一实现）：

- 规范化：去除首尾空白、转小写、剥离 IPv6 方括号 `[...]` 与末尾点 `.`；
- **允许集合**（满足其一即返回 `true`）：
  1. 环回：`localhost`、`127.0.0.0/8`（合法四段 0–255 IPv4 且首段为 `127`）、`::1`；
  2. RFC 1918 私有 IPv4：`10.0.0.0/8`、`172.16.0.0/12`（`172.16.*.*`–`172.31.*.*`）、`192.168.0.0/16`；
  3. RFC 4193 IPv6 唯一本地地址（ULA `fc00::/7`，规范化后以 `fc` 或 `fd` 开头且为合法 IPv6）；
  4. mDNS 局域网主机名：以 `.local` 结尾且符合 RFC 1123 标签字符集的域名（如 `kanban-host.local`）。
- **明确拒绝**：所有公网 IPv4/IPv6（如 `8.8.8.8`、`172.32.0.1`、`192.169.0.1`）、公网域名（如 `kanban.example.com`）、空字符串、含非法字符或畸形 IP（如 `10.999.0.1`）。

#### 鉴权 origin 校验更新（`src/server/accounts/auth.ts`）

向后兼容扩展 `configuredAppUrl` 与 `sessionCookieOptions`（新增第 4 个可选参数）：

```ts
export function configuredAppUrl(
  value = process.env.APP_BASE_URL,
  environment = process.env.NODE_ENV,
  allowInsecureDevOrigin = process.env.ALLOW_INSECURE_DEV_ORIGIN === '1',
  allowInsecureLanHttp = process.env.ALLOW_INSECURE_LAN_HTTP === '1',
): URL;
```

校验逻辑：

1. `value` 缺失或非纯 origin（含账号、非 `/` 路径、query、hash）→ 抛错（不变）；
2. `url.protocol === 'https:'` → 放行（不变）；
3. `url.protocol === 'http:'`：
   - `(environment === 'development' || environment === 'test') && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)` → 放行（不变）；
   - `environment === 'development' && allowInsecureDevOrigin` → 放行（不变）；
   - `environment === 'production' && allowInsecureLanHttp && isPrivateLanOrLoopbackHost(url.hostname)` → **放行**；
4. 其余一律抛错。

`sessionCookieOptions` 透传第 4 参数：

- `secure` 仍严格由 `configuredAppUrl(...).protocol === 'https:'` 推导：HTTPS 下 `secure: true`，显式开启内网 HTTP 下 `secure: false`；
- `httpOnly: true`、`sameSite: 'lax'`、`path: '/'` 及 `src/actions/session.ts` 中的 `requireSameOrigin()`（严格校验请求头 `Origin === configuredAppUrl().origin`）均不受影响。
- 同步在 `AGENTS.md` 的「安全与产物」条款中补充说明该显式私有内网开关与边界。

---

### 3.2 `config.json` 配置模型与读写（`src/lib/dev-config.ts`）

#### Schema 扩展（严格向后兼容）

在 `serverConfigFileSchema`（`.strict()`）新增两个可选字段：

```ts
export type ServerRunMode = 'dev' | 'prod';

export type ServerConfigFile = {
  mode?: ServerRunMode; // 默认 'dev'
  hostname?: string; // 默认 '127.0.0.1'
  port?: number; // 默认 3000
  appBaseUrl?: string;
  allowInsecureDevOrigin?: boolean; // dev 模式局域网 HTTP 放行，默认 false
  allowInsecureLanHttp?: boolean; // prod 模式私有内网 HTTP 放行，默认 false
  allowedDevOrigins?: string[]; // 仅 dev 模式生效
};
```

- **解析优先级**：`CLI 参数 > 环境变量 (APP_MODE / HOSTNAME / PORT / APP_BASE_URL / ALLOW_INSECURE_DEV_ORIGIN / ALLOW_INSECURE_LAN_HTTP / ALLOWED_DEV_ORIGINS) > config.json > 默认值`。
- `resolveServerConfig` 返回的 `ResolvedServerConfig` 增加 `mode: ServerRunMode`（默认 `'dev'`）与 `allowInsecureLanHttp: boolean`（默认 `false`），同时**保持既有 `cli.port` 不改写 `file.appBaseUrl` 的纯函数语义不变**（确保 `tests/unit/dev-config.test.ts` 中反向代理端口映射断言零回归）。
- 新增 `saveServerConfigFile(configPath: string, nextConfig: ServerConfigFile): ServerConfigFile`：
  - 使用 `serverConfigFileSchema` 严格校验（过滤 `undefined` 字段）；
  - 经同目录临时文件 + `renameSync` 原子写入，2 空格缩进 + 末尾换行。
- 新增 `updateServerConfigPatch(current: ServerConfigFile, patch: ConfigSetPatch): ServerConfigFile`：
  - 当仅修改 `port` 而未显式传 `appBaseUrl` 时：若原 `appBaseUrl` 存在且端口与原配置端口一致（含默认 3000），自动同步更新 `appBaseUrl` 的端口号；
  - 当开启局域网模式（`lan: true`，配合自动探测或指定内网 IP）：设置 `hostname: '0.0.0.0'`、`appBaseUrl: 'http://<lanIp>:<port>'`、`allowInsecureDevOrigin: true`、`allowInsecureLanHttp: true`、`allowedDevOrigins: [lanIp]`；
  - 当切回仅本机模式（`lan: false`）：设置 `hostname: '127.0.0.1'`、**省略/删除 `appBaseUrl`**（由 `resolveServerConfig` 按生效端口动态推导 `http://127.0.0.1:<port>`，避免改端口后残留旧端口）、`allowInsecureDevOrigin: false`、`allowInsecureLanHttp: true`、`allowedDevOrigins: []`。
- 更新 `config.example.json` 展示 `mode` 与 `allowInsecureLanHttp` 合法 JSON 字段。

---

### 3.3 测试库与业务库强隔离（`compose.dev.yaml` & `scripts/cli/db.ts`）

#### 解除 Compose 耦合

修改 `compose.dev.yaml`：

- 从 `services.postgres` 中移除 `depends_on: [postgres-test]`；
- 为 `services.postgres` 增加与 `postgres-test` 一致的 `healthcheck`（`pg_isready -h 127.0.0.1 -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"`），使 `docker compose -f compose.dev.yaml up -d --wait postgres` 原生等待健康就绪。

#### 目标库强白名单与防误操作护栏

定义 `DbTarget = 'dev' | 'test'`，固定映射且硬性校验（不接受任何外部生产数据库连接串）：

| Target | 含义             | Docker Service  | 强制校验端点（读自 `.env.example`）    | 角色 / 持久化                                 |
| ------ | ---------------- | --------------- | -------------------------------------- | --------------------------------------------- |
| `dev`  | 本地/内网业务库  | `postgres`      | `127.0.0.1:55432` · 库名 `kanban_dev`  | `kanban_dev` · 命名卷 `development`（持久化） |
| `test` | 自动化测试隔离库 | `postgres-test` | `127.0.0.1:55433` · 库名 `kanban_test` | `kanban_test` · `tmpfs`（内存临时库）         |

强制护栏（`resolveTargetDatabase(target, repoRoot, env)`）：

1. **严格解析 `.env.example` 并断言 host/port/db/user**：
   - `dev` 必须匹配 `127.0.0.1:55432/kanban_dev`（user `kanban_dev`）；
   - `test` 必须匹配 `127.0.0.1:55433/kanban_test`（user `kanban_test`）；
   - 任何不匹配直接拒绝执行（退出码 2）。
2. **测试进程防误触业务库**：
   - 当检测到测试环境（`NODE_ENV === 'test'` 或 `VITEST` / `PLAYWRIGHT_TEST` 存在）时：
     - 未显式传 `--target` 时，自动默认 `--target test`；
     - 若测试进程显式传 `--target dev` 执行写/停/迁移/重置动作，除非额外传 `--allow-dev-db` 否则直接拒绝（退出码 2）。
3. **只启停不删卷**：
   - `db start`：`docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 <service>`；
   - `db stop`：`docker compose -f compose.dev.yaml stop <service>`（绝不调用 `down -v` 或 `rm`）；
   - `db migrate`：向 `npm run db:migrate` 子进程精确注入目标 `DATABASE_URL`（屏蔽宿主环境可能残留的其他 `DATABASE_URL`）；
   - `db status`：通过 `docker compose -f compose.dev.yaml ps --format json` 与 `pg_isready` 返回 `dev` 与 `test` 两个目标的独立状态（`running` / `healthy` / `port` / `database`）。

---

### 3.4 轻量高性能 `prod` 模式与服务启动（`scripts/cli/server.ts` & `scripts/dev-server.ts`）

#### 模式行为矩阵

| 维度                 | `dev` 模式                                                                                                                             | `prod` 模式（轻量内网高性能）                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 运行进程             | `node node_modules/next/dist/bin/next dev --hostname <h> --port <p>`                                                                   | `node .next/standalone/server.js`（环境变量 `HOSTNAME=<h>` `PORT=<p>`）                                                                                                                                                        |
| 构建前置             | 无需构建；检查 `.next/dev/lock` 冲突                                                                                                   | 若 `.next/standalone/server.js` 或 `.next/BUILD_ID` 不存在，或传入 `--build`，先执行 `npm run build`；每次启动前同步 `.next/static` → `.next/standalone/.next/static`（以及存在 `public/` 时同步到 `.next/standalone/public`） |
| 调试开销             | 开启 Next.js dev / HMR / Fast Refresh                                                                                                  | `NODE_ENV=production`，零 HMR/热编译/调试浮层，静态资源强缓存，启动即服务                                                                                                                                                      |
| Origin / Cookie 策略 | 注入 `APP_BASE_URL`、`ALLOW_INSECURE_DEV_ORIGIN`、`ALLOWED_DEV_ORIGINS`                                                                | 剥离 `ALLOW_INSECURE_DEV_ORIGIN` 与 `ALLOWED_DEV_ORIGINS`；注入 `APP_BASE_URL`、`ALLOW_INSECURE_LAN_HTTP=1\|0`；启动前调用 `configuredAppUrl` 预检，失败即以退出码 2 退出并给出修复指引                                        |
| 数据库绑定           | 绑定所选 `--target`（默认 `dev` 业务库；测试框架可传 `--target test` 隔离启动）                                                        | 同左；启动前默认自动确保目标库已启动并跑完 `db:migrate`（传 `--no-db` / `--no-migrate` 可跳过）                                                                                                                                |
| 进程信号与就绪检测   | 转发 `SIGINT`/`SIGTERM`；可选 `--ready-file <path>` 探测 `/api/health` 后原子写入 JSON（含 `pid`/`url`/`mode`/`target`）供测试框架等待 | 同左                                                                                                                                                                                                                           |

- **测试目标配置隔离与运行期 `--port` 联动**：
  - 当 `server start` 指定 `--target test` 时，**默认忽略工作区根目录的 `./config.json`**（仅当调用方显式传入 `--config <path>` 时才加载配置文件），杜绝开发者本机 TUI 保存的局域网 IP / 模式 / 端口泄露进隔离测试进程导致 `Origin` 403 错配；
  - 当 `server start`（或 `launch`）在未显式传 `--app-base-url` 且无环境变量 `APP_BASE_URL` 的情况下收到命令行 `--port <N>`，且所加载 `config.json` 中的 `appBaseUrl` 端口与 `config.json` 自身 `port`（或默认 3000）一致时，`scripts/cli/server.ts` 自动将运行期 `APP_BASE_URL` 的端口同步为 `<N>`（若显式传入了 `--app-base-url` 或环境变量 `APP_BASE_URL`，则原样保留，兼容反向代理场景）。
- **向后兼容 `npm run dev` / `npm run start`**：
  - `npm run dev` 保持 `tsx scripts/dev-server.ts dev`；
  - `npm run start` 保持 `tsx scripts/dev-server.ts start`（保留 `buildServerChildEnv('start', ...)` 既有行为，并透传 `ALLOW_INSECURE_LAN_HTTP` 仅当 `allowInsecureLanHttp === true` 时）。

---

### 3.5 统一 CLI 接口契约（`scripts/cli.ts`，`npm run cli -- ...`）

#### 退出码与输出约定

- 退出码：`0` 成功；`1` 运行期故障（Docker 未启动、端口占用、迁移/构建失败、数据库不可达等）；`2` 用法错误、参数非法或隔离/安全策略拦截；`130` 用户取消（Ctrl+C）。
- `--json`：任何非交互子命令传入 `--json` 时，stdout **仅输出单行合法 JSON**（`{ ok: true, ... }` 或 `{ ok: false, code, message }`），诊断/构建过程日志走 stderr。
- 非 TTY 保护：所有自动化子命令（`status`、`config`、`db`、`admin`、`server`、`deps`）一律**严禁弹出任何交互提示**；无子命令且非 TTY 时，向 stderr 输出简洁用法并以退出码 `2` 退出。
- 面向人工快捷启动的显式子命令 `launch`：供 `setup.fish` / `setup.sh` 的旧参数快捷调用，按需在 TTY 中执行首次管理员初始化或 `--reset-password` 交互重置，与自动化子命令严格分界。

#### 子命令清单

```text
npm run cli -- [command] [options]

无参数（仅 TTY）                 进入交互式 TUI 控制台

launch [--mode dev|prod] [--port <n>] [--hostname <h>]
       [--reset-password] [--config <path>]
                                 人工快捷启动：拉起并迁移业务库，按需首次初始化或重置管理员
                                 密码（--reset-password 需 TTY，否则退出码 2），按配置模式启动服务

status [--target dev|test|all] [--config <path>] [--json]
                                 查看 DB(dev/test)、管理员、配置与构建产物状态

config show [--config <path>] [--json]
                                 查看合并后的生效配置与探测到的本机局域网 IP
config set [--mode dev|prod] [--port <n>] [--hostname <h>]
           [--app-base-url <url>] [--lan <true|false>] [--lan-ip <ip>]
           [--allow-lan-http <true|false>] [--config <path>] [--json]
                                 校验并原子写入 config.json

db status  [--target dev|test|all] [--json]
db start   [--target dev|test] [--json]
db stop    [--target dev|test|all] [--json]
db migrate [--target dev|test] [--json]
                                 独立管理业务库 (postgres:55432) 与测试库 (postgres-test:55433)

admin status [--target dev|test] [--json]
admin init --login <l> --name <n> [--target dev|test] [--json]          # 密码经 stdin
admin reset-password --login <l> [--target dev|test] [--json]           # 密码经 stdin

server start [--mode dev|prod] [--port <n>] [--hostname <h>]
             [--app-base-url <url>] [--allow-lan-http <true|false>]
             [--target dev|test] [--config <path>]
             [--build] [--no-migrate] [--no-db]
             [--ready-file <path>]
                                 启动 dev 或轻量 prod(standalone) 服务

deps install [--json]            执行 npm ci 更新依赖
```

---

### 3.6 交互式 TUI 流程（`scripts/cli/tui.ts`）

复用仓库已有 `@clack/prompts`（零新增第三方依赖），作为 CLI 核心层的薄壳：

1. **顶部状态面板（进入与每次动作返回后自动刷新）**：
   - 业务库 `postgres`（`127.0.0.1:55432`）：运行中（健康） / 已停止
   - 测试库 `postgres-test`（`127.0.0.1:55433`）：运行中 / 已停止
   - 管理员 `admin`：已初始化 / 未初始化（仅当业务库运行时查询，否则显示「需先启动业务库」）
   - 当前配置：模式（`dev` / `prod`）、监听地址与端口、对外访问 URL、生产构建产物状态（已构建 / 需构建）
2. **主菜单（循环，启动服务或选退出时离开）**：
   - `立即启动服务（<mode> · <url>）`（**默认首项，回车直达**：自动确保业务库运行 + 执行迁移；若未初始化管理员则自动引导设置密码；若为 `prod` 且尚未构建则自动构建，若已有构建产物则在二级选择中默认「直接启动（复用已有构建）」并附带「重新构建后启动」选项；随后启动服务）
   - `切换运行模式（当前：dev / prod）`：一键在 `dev` 与 `prod` 间切换并写回 `config.json`（切到 `prod` 且使用私有内网 HTTP 地址时自动启用 `allowInsecureLanHttp: true`）
   - `修改端口与访问方式`：输入端口（默认当前端口）+ 选择「仅本机 (`127.0.0.1`)」或「局域网访问 (`0.0.0.0` + 自动列出探测到的本机内网 IP 供单选，也支持手填 IP)」，自动更新 `config.json`
   - `数据库管理`：子菜单支持启动业务库、停止业务库、执行业务库迁移、启动/停止测试库（明确区分端口 `55432` 持久化业务库 vs `55433` 内存测试库）
   - `管理员密码管理`：若业务库未启动先提示启动并迁移；支持首次初始化 `admin` 或重设 `admin` 密码（掩码二次确认）
   - `安装 / 更新依赖（npm ci）`：按需手动触发
   - `退出`
3. **`setup.fish` / `setup.sh` 行为**：
   - **`-h` / `--help` 在检查依赖与 `npm ci` 之前直接输出帮助并退出 `0`**，零副作用；
   - 探测 Node 24（支持 `NODE24_BIN` 与 `fnm` 自动切换，保持不变）；
   - **仅在缺少 `node_modules` 或 `node_modules/.bin/tsx` 时自动执行 `npm ci`**，日常启动零多余等待；
   - 参数映射（保持 100% 兼容）：
     - 无参数（TTY）→ `exec ./node_modules/.bin/tsx scripts/cli.ts`（进入 TUI 控制台）；
     - 首个参数为 CLI 子命令（`status` / `config` / `db` / `admin` / `server` / `deps` / `launch`）→ 原样透传给 `exec ./node_modules/.bin/tsx scripts/cli.ts "$@"`；
     - 旧快捷参数（`--port`/`-p`、`--hostname`/`-H`、`--reset-password`，支持任意组合）→ 转换为 `exec ./node_modules/.bin/tsx scripts/cli.ts launch ...`，保留原有「空库首次初始化管理员」与 `--reset-password` 交互体验，并尊重 `config.json` 中已选的 `mode`（默认 `dev`）。
   - `package.json` 新增 `"cli": "tsx scripts/cli.ts"`，保留 `"admin:tui"` 兼容。

---

## 4. 文件组织与架构守卫约束（Constraints）

- 严格遵守 `AGENTS.md` 6 层单向依赖（`src/lib/` 仅依赖 `node:*` 与 `zod`，零框架/server 依赖；`scripts/cli/` 位于 `scripts/` 运维层，复用 `src/lib/dev-config.ts`、`src/server/accounts/*`、`src/server/db.ts`）。
- 所有新增源码文件严格控制 `<= 500` 行，按职责拆分：
  - `src/lib/dev-config.ts`（扩展配置 schema、`saveServerConfigFile`、`updateServerConfigPatch`）
  - `src/server/accounts/auth.ts`（新增 `isPrivateLanOrLoopbackHost` 与 `allowInsecureLanHttp` 私有内网开关）
  - `scripts/cli/types.ts`、`scripts/cli/network.ts`、`scripts/cli/db.ts`、`scripts/cli/admin.ts`、`scripts/cli/server.ts`、`scripts/cli/tui.ts`、`scripts/cli.ts`
  - `scripts/dev-server.ts`（保持既有导出与单测兼容，并在 `start` 时按 `allowInsecureLanHttp` 注入环境变量）
  - `compose.dev.yaml`、`setup.fish`、`setup.sh`、`package.json`、`config.example.json`、`AGENTS.md`、`README.md`
- 禁止修改 `db/migrations/*`、`tests/arch/ratchet-baseline.json`（本次无表结构变更、无 CSS 变更）。
- `config.json` 保持在 `.gitignore` 中，绝不提交本地配置。

---

## 5. 留给实施计划与研发的决策边界（What's Left to the Builder）

- `scripts/cli/` 内部参数解析器写法（零新增第三方 CLI 依赖，使用纯 TypeScript 解析或 Node 24 内置 `util.parseArgs`）；
- `scripts/setup-admin-tui.ts` 保留为复用 `scripts/cli/admin.ts` 的兼容脚本或转发壳；
- 单元测试与集成测试的具体文件拆分与固件写法。

---

## 6. 验证与验收标准（Verification Criteria）

1. **安全与配置单测**：
   - `isPrivateLanOrLoopbackHost` 覆盖 `127.0.0.1`、`localhost`、`::1`、`10.x`、`172.16-31.x`、`192.168.x`、`fd00::1`、`host.local`（全部允许），以及 `8.8.8.8`、`172.15.0.1`、`172.32.0.1`、`192.169.0.1`、`kanban.example.com`（全部拒绝）。
   - `configuredAppUrl` / `sessionCookieOptions`：
     - `production` 默认不传开关时拒绝 `http://127.0.0.1:3030` 与 `http://10.65.77.123:3000`（现有 `access.test.ts` 全绿）；
     - `production` 开启 `ALLOW_INSECURE_LAN_HTTP=1` 时放行 `http://10.65.77.123:3000`（`secure: false`）与 `http://127.0.0.1:3000`，但依然拒绝 `http://kanban.example.com` 与 `http://8.8.8.8:3000`。
   - `saveServerConfigFile` 与 `updateServerConfigPatch`：原子写入、改端口联动更新 `appBaseUrl` 端口、切本机/局域网正确设置字段。
2. **测试库与业务库强隔离测试**：
   - `compose.dev.yaml` 启停 `postgres-test` 不影响 `postgres`，反之亦然。
   - 在 `NODE_ENV=test` / `VITEST` 下调用 `cli db` / `cli admin` 默认绑定 `127.0.0.1:55433/kanban_test`，传 `--target dev`（无 `--allow-dev-db`）以退出码 `2` 拒绝。
   - 黑盒调用 `npm run cli -- db status --target test --json`、`admin init --target test --json`（stdin 密码）、`admin reset-password --target test --json`、`config set/show --json` 全部输出合法 JSON 且退出码正确。
3. **轻量 `prod` 模式验收**：
   - 执行 `npm run cli -- server start --mode prod --target test --port <free-port> --allow-lan-http true --build --ready-file <tmp>`，验证通过 `.next/standalone/server.js` 正常启动，`/api/health` 返回 `200`，静态资源可正常加载，且可在内网 HTTP 下完整登录并执行写操作，收到 `SIGTERM` 后干净退出。
4. **全量门禁与鉴权回归**：
   - 运行 `npm run verify`（`check` + 全部集成测试含 `tests/integration/access.test.ts` + 全部 E2E + `npm run build`）全部通过，且保持 `tests/ops/restore-credentials.sh` 恢复演练兼容。

# 团队项目管理

> [English README](README.md)

面向小团队的自托管项目工作区：待办池与迭代、可保存的分组表格、看板、成员统计、历史记录与 CSV。项目管理员可为授权的外部 AI 客户端签发只读令牌，查询统计和可追溯的变更来源。

- [单机 HTTPS 部署、初始化和备份恢复](docs/deployment.md)
- [只读 JSON / MCP 接入](docs/ai-integration.md)
- [P0 设计与验收范围](docs/superpowers/specs/2026-11-30-team-project-management-p0-design.md)

## 本地开发与快速启动

需要 Node.js 24 LTS、Docker Compose 和可运行 Chromium 的环境。

### 方式一：交互式 TUI 控制台（推荐日常使用）

```sh
fish setup.fish   # 或 bash setup.sh，或先安装依赖后执行 npm run cli
```

无参数在交互终端（TTY）运行会打开 `@clack/prompts` 运维控制台（仅在缺少 `tsx` 时首次自动安装依赖），提供：

- 一键启动服务（自动拉起并迁移业务库 `postgres:55432`，空库时自动引导设置 `admin` 密码）
- 实时查看当前工作区 `dev` / `prod` 服务运行状态、一键停止旧服务，并在启动遇到 `.next/dev/lock` 或同端口冲突时自动提示“停旧启新”
- 一键切换运行模式（`dev` 开发模式 / `prod` 宿主机 standalone 轻量高性能模式）
- 修改端口与访问方式（仅本机 `127.0.0.1` 或自动探测本机局域网 IP 写入 `config.json`）
- 独立启停/迁移持久化业务库（`55432`）与内存测试库（`55433`）、重设 `admin` 密码与按需更新依赖

`setup.fish` 与 `setup.sh` 保留全部原有快捷参数兼容（等价于 `npm run cli -- launch ...`）：

```sh
bash setup.sh --port 3100 --hostname 0.0.0.0 --reset-password
```

### 方式二：手动分步与轻量内网生产模式

```sh
npm ci
docker compose -f compose.dev.yaml up -d postgres
set -a; . ./.env.example; set +a
npm run db:migrate
npm run admin:bootstrap -- admin '本地管理员' < /path/to/private-password-file
npm run dev -- --hostname 127.0.0.1
```

打开 `http://127.0.0.1:3000/login`。密码通过权限受限、单行文本的私密输入提供，不要放在命令行参数中。

### 端口、模式与局域网 HTTP 显式开关

`config.json`（可从 [config.example.json](config.example.json) 复制或由 TUI/CLI 自动生成，已在 `.gitignore` 中忽略）支持 `mode`（`dev` / `prod`）、`hostname`、`port`、`appBaseUrl`、`allowInsecureDevOrigin`、`allowInsecureLanHttp` 与 `allowedDevOrigins`。配置优先级为：`CLI 参数 > 环境变量 > config.json > 默认值`。

- **`dev` 模式**：运行 `next dev`，支持局域网 `allowInsecureDevOrigin: true`。
- **`prod` 轻量模式**：运行 `npm run build` 产出的 `.next/standalone/server.js`（自动同步 `.next/static` 与 `public/`），关闭 HMR 与按需编译开销；默认仍强制要求 `https://`，仅当显式开启 `allowInsecureLanHttp: true`（或环境变量 `ALLOW_INSECURE_LAN_HTTP=1`）时允许**私有内网/环回地址**（`localhost`、`127.0.0.0/8`、`::1`、RFC 1918、`fc00::/7`、`*.local`）使用 `http://`；公网域名、公网 IP 及 Docker 生产栈 `compose.yaml` 一律强制 `https://`。

## 统一非交互 CLI 与测试库隔离

自动化脚本与测试框架可使用统一非交互入口 `npm run cli -- <子命令>`（所有子命令均支持 `--json` 输出单行合法 JSON，禁止在命令行传明文密码）：

```sh
npm run cli -- status --json
npm run cli -- config show --json
npm run cli -- config set --mode prod --port 3100 --lan true --lan-ip 10.65.77.123 --json
npm run cli -- db status --target all --json
npm run cli -- db start --target test --json
npm run cli -- db migrate --target test --json
npm run cli -- admin init --login cli_admin --name 'CLI管理员' --target test --json < /path/to/private-password-file
npm run cli -- admin reset-password --login cli_admin --target test --json < /path/to/private-password-file
npm run cli -- server start --mode prod --target test --port 3200 --allow-lan-http true --ready-file /tmp/kanban-ready.json
npm run cli -- server status --json
npm run cli -- server stop --mode all --json
```

**数据库双隔离规则**：

- 持久化业务库（`dev` -> `postgres` / `127.0.0.1:55432/kanban_dev`）与内存临时测试库（`test` -> `postgres-test` / `127.0.0.1:55433/kanban_test`）在 `compose.dev.yaml` 中独立启停，连接串严格从 `.env.example` 校验读取，绝不信任外部任意 `DATABASE_URL`。
- 在 `NODE_ENV=test`、`VITEST` 或 `PLAYWRIGHT_TEST` 进程中，CLI 默认绑定 `test` 库，并在未显式传入 `--allow-dev-db` 时以退出码 `2` 拦截对 `dev` 库的启停、迁移或管理员变更操作。

## 格式化与校验

`npm run format` 格式化受支持的文件。`npm ci` 会安装提交钩子，用 Prettier 格式化暂存的受支持文件，并用 ESLint 检查暂存的 JavaScript 和 TypeScript 文件。

GitHub Actions 在推送和拉取请求时运行以下检查。复验前先停止本地开发服务器。

```sh
npx playwright install chromium
docker compose -f compose.dev.yaml up -d --wait postgres-test
set -a; . ./.env.example; set +a
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

测试仅连接专用的 `kanban_test` 数据库，重建其 schema；不要把 `TEST_DATABASE_URL` 指向业务库。首批范围不等于飞书项目一比一对齐。

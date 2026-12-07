# 团队项目管理

面向小团队的自托管项目工作区：待办池与迭代、可保存的分组表格、看板、成员统计、历史记录与 CSV。项目管理员可为授权的外部 AI 客户端签发只读令牌，查询统计和可追溯的变更来源。

- [单机 HTTPS 部署、初始化和备份恢复](docs/deployment.md)
- [只读 JSON / MCP 接入](docs/ai-integration.md)
- [P0 设计与验收范围](docs/superpowers/specs/2026-11-30-team-project-management-p0-design.md)

## 本地开发

需要 Node.js 24 LTS、Docker Compose 和可运行 Chromium 的环境。

```sh
npm ci
docker compose -f compose.dev.yaml up -d postgres
set -a; . ./.env.example; set +a
npm run db:migrate
npm run admin:bootstrap -- admin '本地管理员' < /path/to/private-password-file
npm run dev -- --hostname 127.0.0.1
```

打开 `http://127.0.0.1:3000/login`。密码通过权限受限、单行文本的私密输入提供，不要放在命令行参数中。

### 端口、主机与局域网开发访问

`npm run dev`、`npm run start` 以及 `setup.sh` / `setup.fish` 均支持 `--port <port>`（`-p`）与 `--hostname <host>`（`-H`），默认监听 `127.0.0.1:3000`；`npm run dev` / `npm run start` 还支持 `--config <path>` 指定配置文件。配置优先级为：`CLI 参数 > 环境变量 > config.json > 默认值`。

如需在局域网内通过 HTTP 访问本地开发服务器，可复制 [config.example.json](config.example.json) 为本地 `config.json`（已在 `.gitignore` 中忽略）：

```sh
cp config.example.json config.json
npm run dev
```

按本机局域网 IP 修改其中的 `hostname`、`port`、`appBaseUrl`、`allowInsecureDevOrigin: true` 与 `allowedDevOrigins`；`npm run start` 会自动剥离 `ALLOW_INSECURE_DEV_ORIGIN` 与 `ALLOWED_DEV_ORIGINS`，生产环境非环回地址仍强制要求 `https://`。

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

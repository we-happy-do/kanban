<div align="center">
  <h1>TraceBoard</h1>
  <p><strong>专为 5–30 人小团队私有部署打造的轻量级桌面看板与迭代工作区。</strong></p>
  <p>坚持「刚刚好」的设计哲学——一台服务器、零重型运维负担，把待办池、迭代看板、分组表格、时间线排期与团队人力负载做到清晰顺手，拒绝臃肿的企业级大而全。</p>

  <p>
    <a href="#适用规模与刚刚好设计哲学">设计哲学</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="docs/api/openapi.yaml">只读 OpenAPI</a> ·
    <a href="docs/deployment.md">HTTPS 部署</a> ·
    <a href="README.md">English</a>
  </p>

  <img src="docs/assets/03-board-en.png" alt="TraceBoard 迭代看板视图" width="100%" />
</div>

---

## 适用规模与「刚刚好」设计哲学

- **适用团队规模**：**5–30 人左右的小型研发/产品团队私有部署**（单机 Docker 或宿主机直跑即可稳定承载，无需集群与专职运维）。
- **「刚刚好（Just-Enough）」设计哲学**：
  - **只做高频刚需，克制不膨胀**：聚焦待办池、迭代看板、分组多维表格、时间线排期、子任务与依赖阻塞、自定义字段与成员人力负载——不多塞用不上的企业审批流、多租户或重型开放平台。
  - **桌面端优先，不妥协信息密度**：专注 `1280×800` 与 `1920×1080` 桌面浏览器，不为了手机小屏牺牲表格与看板的操作效率。
  - **OpenCode 第一公民与受控内网边界**：跨项目风险巡检、外部需求/缺陷按 `externalKey` 幂等同步与项目维护优先使用零依赖独立客户端 `skills/traceboard-cli/tb.mjs` + 工作区全局令牌（在「工作区管理 → 全局令牌」签发，经 `POST /api/tb` 跨项目执行；部署机本地直连数据库则用 `npm run tb`）；旧单项目 `project_tokens` 保持兼容，`/api/v1/*` 保持严格只读，永不泄露邮箱、登录名、任务描述与凭据。

---

## 核心能力

- **清晰高效的迭代工作区**：支持多维表格（筛选、分组、行内编辑、批量操作、保存视图）、看板、时间线排期、工作项详情抽屉、父子任务预估汇总、前置阻塞依赖（`blockedByCount`）与自定义字段。
- **真实的迭代与人力洞察**：内置 ECharts 迭代燃尽图、成员容量与负载率统计、个人工作台（我的任务）以及基于事件快照的可追溯变更记录。
- **零冗余单机自托管**：支持单机 Docker Compose + Caddy 自动 HTTPS（`compose.yaml`），或通过交互式 TUI 控制台（`@clack/prompts`）与本地 CLI 管理的宿主机 standalone 轻量模式。
- **高可信工程底座**：基于 Next.js 16 + React 19 + Tailwind v4 + PostgreSQL，配合严格的 6 层单向 DAG 架构、自动化 ESLint/AST 守卫、双数据库测试隔离与 Playwright E2E。

---

## 更多界面截图

|                                项目工作区                                |                                  公开演示与登录                                   |
| :----------------------------------------------------------------------: | :-------------------------------------------------------------------------------: |
| <img src="docs/assets/02-projects-en.png" alt="项目总览" width="100%" /> | <img src="docs/assets/01-login-en.png" alt="登录页与一键演示入口" width="100%" /> |

---

## 快速开始

环境要求：**Node.js 24 LTS** 与 **Docker Compose**。

### 方式一：交互式 TUI 控制台（最快本地启动）

```sh
git clone https://github.com/we-happy-do/traceboard.git && cd traceboard
bash setup.sh   # 或：fish setup.fish
```

交互式 `@clack/prompts` 控制台会自动启动 PostgreSQL（`55432`）、执行数据库迁移、引导设置初始 `admin` 密码，并支持一键在 `dev` 开发模式与轻量 `prod` standalone 模式之间切换。非交互自动化场景可使用 `npm run cli -- <子命令>`（详见 `config.example.json`）。

### 方式二：单机生产 HTTPS 部署（Docker + Caddy）

```sh
git clone https://github.com/we-happy-do/traceboard.git && cd traceboard
# 在 .env 中配置 DATABASE_URL、POSTGRES_PASSWORD 与 HTTPS APP_BASE_URL
docker compose up -d --build
```

HTTPS 配置、初始化引导与灾备恢复演练见 [单机部署、初始化与备份恢复手册](docs/deployment.md)。如需搭建带自动填充演示账号与定时重置的公开演示环境，请参考 `compose.demo.yaml`。

### OpenCode 与业务 CLI（独立远程客户端 + 本地直连）

面向 OpenCode 与团队成员日常使用，TraceBoard 提供零依赖 Node.js 24 单文件客户端 `skills/traceboard-cli/tb.mjs`——**无需克隆完整代码库或执行 `npm install`**，复制 `skills/traceboard-cli/`（或通过 `npx skills add <owner>/<repo> --skill traceboard-cli` 安装）并配置一次服务地址与「**工作区管理 → 全局令牌**」签发的全局令牌，即可跨全部项目检索到期/阻塞任务、读取 `assigneeLogin` 与直达 `url` 配合内网 TM 通知、按 `externalKey` 幂等导入、查看变更/迭代/负荷报表及维护项目设置（部署机本地直连数据库可使用仓库内的 `npm run tb -- --local`；`POST /api/tb` 在写入事务内实时复核令牌及签发者权限，且远程一律禁止签发/吊销令牌、建账号与删项目；公网暴露时建议在反向代理层限制 `/api/tb` 访问）：

```sh
node skills/traceboard-cli/tb.mjs config set --profile default --url https://tb.lan --token "<SECRET>" --default --json
node skills/traceboard-cli/tb.mjs items list --open --due-in-days 3 --include-overdue --json
node skills/traceboard-cli/tb.mjs items import --project PROJ --scope backlog --file ./tasks.json --dry-run --json
```

完整命令、全局令牌与 OpenCode 标准工作流范式见 [TraceBoard CLI 技能手册](skills/traceboard-cli/SKILL.md) 与 [AI 与 OpenCode 集成指南](docs/ai-integration.md)（服务启停、数据库与 TUI 控制台继续由 `npm run cli` 负责）。

### 可选：项目级只读 JSON API

如需用外部脚本按单项目读取只读进度与统计，可在 **项目设置 → AI 只读令牌** 签发单项目 Bearer 令牌并访问冻结的 `/api/v1/*` 端点（严格只读、评论按令牌显式开启，不可跨项目或读取登录名/邮箱/任务描述）。详见 [AI 与 OpenCode 集成指南](docs/ai-integration.md) 与 [OpenAPI 3.1](docs/api/openapi.yaml)。

---

## 架构与验证

代码库强制执行严格的 6 层单向依赖 DAG（`shared/lib ← components/ui ← server ← actions ← ui ← app`），零运行时循环依赖：

```sh
npm run check     # format:check + lint + typecheck (next typegen && tsc --noEmit) + 单元测试与架构守卫
npm run verify    # 全量门禁：check + standalone 构建 + 集成测试 + Playwright E2E
```

- **界面语言**：登录页与工作区导航栏内置 `English` / `简体中文` 切换器（设置 `APP_DEFAULT_LOCALE=en` 可将英文设为默认语言）。

---

## 明确的非目标

- **仅面向桌面端**（`1280×800` 与 `1920×1080`）：不为移动端妥协高密度表格与迭代看板的交互体验。
- **不做臃肿的企业级重型套件**：不堆砌多租户、复杂审批流或重型远程协议层（已移除远程 MCP 服务端）。
- **不建设重型公网开放写平台**：`/api/v1/*` 严格只读并保持冻结；受控的 `POST /api/tb` 仅面向小团队内网/私网维护（支持工作区全局令牌与兼容单项目令牌，但一律禁止远程建账号、删项目及签发/吊销令牌；公网部署应在反向代理层限制 `/api/tb` 来源或仅签发 `read_only` 令牌）。

---

## 开源协议

[MIT](LICENSE)

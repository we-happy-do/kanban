# 仓库门面改造与演示物料规格

> 本文件用于指导 Day 1–2 的转化率基建。目标：**让陌生开发者在打开 GitHub 仓库的 10 秒内看懂“这是什么、为什么值得点 Star、怎么 30 秒体验”。**

---

## 一、品牌命名与仓库元数据建议

目前仓库名 `team-kanban` 与中文标题 `团队项目管理` 过于通用，不利于口碑传播和搜索记忆。建议发车前确定一个简短、易拼读的英文名（以下为命名方向参考，最终需确认 GitHub 与域名可用性）：

- **MCP / 清晰度方向**：`ReadBoard`、`PulseKanban`、`SprintLens`、`TraceBoard`
- **极简工具方向**：`Kanbay`、`DockBoard`、`Deckline`

### GitHub 仓库设置（About 栏）

- **Description**（严格控制在 120 字符内）：
  > Lightweight self-hosted Kanban & sprint workspace with a built-in read-only MCP server for Claude & Cursor.
- **Website**：填在线 Demo 地址（如 `https://demo.<your-domain>`）。
- **Topics**：`mcp`, `model-context-protocol`, `kanban`, `self-hosted`, `project-management`, `nextjs`, `typescript`, `postgresql`, `ai-agents`, `open-source`
- **Social Preview（`1280×640`）**：深浅分明的产品界面主图 + 左上角大号项目名 + 右下角 3 个标签徽章（`Self-Hosted` / `Read-Only MCP` / `Next.js 16 + Postgres`）。

---

## 二、英文主 `README.md` 高转化骨架

发布前将当前中文运维说明移至 `README.zh-CN.md`（并在主 README 顶部放切换链接），主 `README.md` 按以下“黄金 6 段式”重构：

````markdown
<div align="center">
  <h1>[Project Name]</h1>
  <p><strong>Lightweight self-hosted Kanban & sprint workspace with a built-in read-only MCP server.</strong></p>
  <p>Let your team manage backlogs, iterations, and tables — while Claude & Cursor safely query sprint stats, burndowns, and audit trails without touching credentials or write permissions.</p>

  <p>
    <a href="https://demo.your-domain.com"><strong>Live Demo</strong></a> ·
    <a href="#quick-start-30-seconds">Quick Start</a> ·
    <a href="#connect-claude--cursor-via-mcp">MCP Integration</a> ·
    <a href="README.zh-CN.md">简体中文</a>
  </p>

  <!-- 首屏核心 15 秒 GIF：左看板/右 MCP 实时问答 -->
  <img src="docs/assets/hero-mcp-demo.gif" alt="Kanban + Read-Only MCP Demo" width="100%" />
</div>

## Why [Project Name]?

Most self-hosted project tools are either too heavy (requiring a cluster of services like Jira/Plane) or completely blind to AI workflows. Giving AI agents full database or write API keys is a security nightmare.

**[Project Name]** is built for small desktop-first engineering teams who want:

- **Zero-bloat self-hosting**: Single-node Docker Compose + Caddy HTTPS, or lightweight standalone mode with an interactive TUI console.
- **Safe AI visibility by design**: Built-in stateless Streamable HTTP MCP (`/api/mcp`) and read-only JSON API (`/api/v1/*`). Project admins issue expiring, scoped tokens. Comments are opt-in. Emails, login IDs, task descriptions, and secrets are never exposed.
- **Real sprint intelligence**: Burndown charts, member capacity & load rate, dependency blocking (`blockedByCount`), saved grouped tables, and traceable change logs.

## Feature Highlights

| Workspace                                    | AI & Security                                    | Engineering                                   |
| :------------------------------------------- | :----------------------------------------------- | :-------------------------------------------- |
| Backlog & Iteration planning                 | Stateless Streamable HTTP MCP (`/api/mcp`)       | Next.js 16 + React 19 + Tailwind v4           |
| Drag-and-drop Kanban & saved grouped tables  | Scoped, expiring read-only Bearer tokens         | PostgreSQL + strict migration checksums       |
| Sub-items, checklists, custom fields & links | Opt-in comment access; zero PII/credential leaks | 6-layer DAG architecture + automated guards   |
| ECharts burndown, member load & CSV export   | Full OpenAPI spec (`/api/v1/*`)                  | Interactive TUI (`@clack/prompts`) + JSON CLI |

## Quick Start (30 Seconds)

<!-- 提供最简 Docker Compose 体验命令，3 行内跑通 -->

```bash
git clone https://github.com/<owner>/<repo>.git && cd <repo>
cp .env.example .env
docker compose -f compose.demo.yaml up -d
```

Open `http://127.0.0.1:3000` (Demo credentials: `admin` / `demo1234`, pre-seeded with sample sprints).

> For production single-node HTTPS deployment (Docker + Caddy) and backup/restore runbooks, see [Deployment Guide](docs/deployment.md).

## Connect Claude / Cursor via MCP

1. Go to **Project Settings → AI Read-Only Tokens** and issue a named, expiring token.
2. Point your MCP client to `https://<your-host>/api/mcp` with `Authorization: Bearer <token>`.

Available read-only MCP tools:

- `list_projects`, `list_iterations`, `list_items`, `list_item_links`, `list_item_comments`
- `get_iteration_member_stats`, `get_iteration_analytics` (KPIs, burndown, member load)
- `get_iteration_change_summary`, `list_changes` (auditable change provenance)

See [AI Integration Guide](docs/ai-integration.md) and [OpenAPI Spec](docs/api/openapi.yaml).

## Non-Goals (Honest Trade-offs)

- **Desktop-first only** (`1280×800` / `1920×1080`): No mobile compromises on table/board density.
- **Strictly read-only AI**: MCP will never mutate tasks or execute arbitrary SQL.
- **Not a Jira/Feishu clone**: Focused on clarity and speed for small teams.

## License

MIT
````

---

## 三、核心演示 GIF 与视频分镜脚本

### 1. 首屏 15 秒无声循环 GIF（`hero-mcp-demo.gif`）

- **画面比例**：`16:9`（录制分辨率 `1440×810`，压缩至 < 4MB，帧率 15–20fps，确保 GitHub 秒开）。
- **分镜设计**：
  - **00:00 – 00:04**：展示全屏看板视图，将一张带阻塞标签/人天估时的任务卡片拖拽到“已完成”列，右上角弹出轻提示。
  - **00:04 – 00:07**：快速切换到“统计分析”页，镜头扫过 ECharts 迭代燃尽图与成员负载率表格。
  - **00:07 – 00:15**：切分屏（或切到 Claude / Cursor 界面），输入 Prompt：_"Check Sprint 12 via MCP: what's blocking release and who is overloaded?"_ → 展示调用 `get_iteration_analytics` 与 `list_items` 工具 → 实时输出结构化摘要与可点击的工作项溯源链接。

### 2. 60 秒带字幕短视频（供 X / B站 / 小红书）

- **00:00 – 00:08（痛点钩子）**：“小团队用 Jira 太重，用飞书数据不在自己手里，让 AI 写周报还得手动复制粘贴？”
- **00:08 – 00:22（产品快览）**：展示自托管工作区：待办池、可保存分组表格、拖拽看板、前置依赖与子任务。
- **00:22 – 00:42（核心王炸：只读 MCP）**：在项目设置一键签发带过期时间的只读令牌 → 在 Cursor/Claude 里一句话拉出本周完成统计、延期项与变更溯源 → 强调“严格只读、不暴露邮箱和密码”。
- **00:42 – 00:52（极客运维）**：3 秒展示交互式 TUI 启动界面（`setup.sh`）与 Docker + Caddy 自动 HTTPS。
- **00:52 – 01:00（行动号召）**：亮出 GitHub 开源地址 + 免费在线 Demo，引导 Star 收藏。

---

## 四、在线 Demo 环境规格清单

Demo 是承接流量的临门一脚，必须独立于任何真实环境：

1. **视觉与数据丰满度**：
   - 预置 2 个真实感项目（如 `Core Platform`、`Mobile App Q2`）、2 个迭代（1 个已完成、1 个进行中）、25–35 条工作项（涵盖需求/任务/缺陷、子项进度、检查清单、前置依赖阻塞、预估人天），确保燃尽图与成员负载图表曲线饱满美观。
2. **零门槛体验**：
   - 登录页在 Demo 模式下展示显眼的“一键填入演示账号”按钮（避免访客手动抄密码）。
   - 顶部放一条低调横幅提示：`Public Demo — resets every 2 hours`。
3. **只读 MCP 体验入口**：
   - 预生成 1 个公开只读 Demo Token，直接展示在 Demo 帮助弹窗或 README 中，让极客能立刻用 `curl` 或 TypeScript SDK 测试 `/api/mcp` 与 `/api/v1/projects`。
4. **抗压与安全**：
   - 禁用或拦截 Demo 环境的管理员密码修改、用户删除与 Token 吊销，防止路人破坏公用演示环境。
   - 配置定时任务每 2 小时重建并重灌 Demo 数据库。

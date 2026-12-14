# 全渠道首发文案与投稿包

> **使用原则**：所有渠道均需**按社区语境微调**，保留真诚的工程师口吻，**严禁直接复制同一段文案群发**。文案中涉及的 `[Project Name]`、`<repo-url>`、`<demo-url>` 在发车前统一替换。

---

## 一、海外引爆渠道（Day 3）

### 1. Hacker News — `Show HN`

**标题候选（二选一，严格控制在 80 字符内，无感叹号、无营销词）**：

- `Show HN: [Project Name] – Self-hosted Kanban with a built-in read-only MCP server`
- `Show HN: Lightweight self-hosted sprint board with stateless read-only MCP`

**URL**：填 GitHub 仓库地址（而非 Demo 地址，HN 用户更喜欢先看代码和 README）。

**作者首评（First Comment，发帖后 1 分钟内发出）**：

> Hi HN, I built [Project Name] because our small engineering team wanted a lightweight, self-hosted sprint workspace that works cleanly with AI coding/assistant tools—without handing write API keys or database credentials to an LLM.
>
> A few deliberate design decisions behind it:
>
> 1. **Read-only, stateless MCP (`/api/mcp`)**: Uses Streamable HTTP (POST-only, no SSE, no server-side sessions). Project admins issue named, expiring Bearer tokens. Comment reading is opt-in per token. Emails, login names, task descriptions, and credentials are never returned, and there are zero write tools or arbitrary SQL endpoints.
> 2. **Actual sprint telemetry, not just sticky notes**: Beyond drag-and-drop Kanban and saved grouped tables, it tracks estimate days, burndown curves, member capacity/load rates, dependency blockers (`blockedByCount`), and auditable change summaries (`get_iteration_change_summary` + `list_changes` with snapshot semantics).
> 3. **Boring, self-contained ops**: Next.js 16 + React 19 + PostgreSQL. Runs as a single-node Docker Compose + Caddy HTTPS stack, or a lightweight standalone Node process managed via an interactive TUI.
> 4. **Explicit non-goals**: Desktop-first only (`1280×800` / `1920×1080`), and not trying to be a 1:1 Jira or Plane clone.
>
> Live demo (resets every 2h): `<demo-url>`
> Repo & OpenAPI/MCP docs: `<repo-url>`
>
> Happy to answer questions about the MCP security boundaries, the 6-layer architecture guards we used to keep the codebase clean with AI coding agents, or the PostgreSQL schema design.

---

### 2. Reddit 差异化发帖（一坛一策）

#### 板块 A：`r/mcp` & `r/ClaudeAI`（主打只读 MCP 与隐私边界）

**标题**：
`I built a self-hosted Kanban board with a native, strictly read-only MCP server so Claude/Cursor can query sprint burndowns & blockers safely`

**正文**：

> Most MCP integrations for project management either require giving an agent full OAuth write access to your Jira/Linear workspace, or they wrap messy REST APIs that leak user PII.
>
> I open-sourced **[Project Name]**, a lightweight self-hosted Kanban & sprint tool with a native Streamable HTTP MCP endpoint (`/api/mcp`) designed around least-privilege auditing:
>
> - **Stateless & read-only**: POST-only Streamable HTTP, Bearer token auth, zero write operations.
> - **Granular privacy**: Admins mint expiring project-scoped tokens. Comments are blocked (`forbidden`) unless explicitly enabled on the token. Emails, login IDs, task descriptions, and credentials are stripped at the contract level.
> - **Purpose-built tools for weekly reports & standups**: `get_iteration_analytics` (burndown + member load rate), `get_iteration_member_stats`, `get_iteration_change_summary`, `list_changes` (traceable provenance), `list_items` (with `blockedByCount` & progress), and `list_item_links`.
>
> Demo (with a public read-only token you can curl or plug into an MCP client): `<demo-url>`
> GitHub (MIT): `<repo-url>`
>
> Would love feedback on what read-only MCP tools you actually need when asking Claude to summarize a sprint.

#### 板块 B：`r/selfhosted`（主打轻量单机部署 + 告别重型 SaaS）

**标题**：
`[Project Name] – A lightweight self-hosted Kanban & sprint workspace (Docker + Caddy HTTPS, TUI manager, optional read-only MCP)`

**正文**：

> Sharing an open-source project management tool I built for small teams who find Plane/Jira too heavy to self-host, but need more structure than basic sticky-note boards.
>
> **What's inside:**
>
> - Backlog & iterations, drag-and-drop Kanban, saved grouped tables, custom fields, sub-items, dependency links, ECharts burndown & member workload analytics, CSV export.
> - **Single-node deployment**: Comes with a `compose.yaml` + Caddy automatic HTTPS setup, plus a lightweight host standalone mode and an interactive TUI (`@clack/prompts`) for local/LAN management.
> - **Bonus for AI users**: Built-in read-only MCP server (`/api/mcp`) and OpenAPI JSON endpoints (`/api/v1/*`) with expiring project tokens—so you can generate sprint summaries in Claude/Cursor without exposing write permissions or user emails.
> - **Stack**: Next.js 16, React 19, PostgreSQL. MIT licensed.
>
> Live Demo: `<demo-url>`
> GitHub: `<repo-url>`
>
> Honest caveat: it's intentionally desktop-first (no mobile UI) so dense tables and boards stay fast and uncluttered. Feedback and self-hosting edge cases are very welcome!

#### 板块 C：`r/nextjs` 或 `r/typescript`（主打架构设计与工程质量）

**标题**：
`Open-sourced a production Next.js 16 + React 19 + Postgres Kanban built with strict 6-layer DAG guards & native MCP`

**正文**：

> Sharing the full source code of **[Project Name]**, a self-hosted team Kanban & sprint analytics app built on Next.js 16, React 19, Tailwind v4, and PostgreSQL (`pg` + `node-pg-migrate`).
>
> Beyond the app itself (Kanban, saved grouped tables, ECharts analytics, and a stateless Streamable HTTP MCP server), folks here might find the **engineering guardrails** interesting:
>
> - **Strict 6-layer one-way DAG** (`shared/lib ← ui primitives ← server ← actions ← ui ← app`) enforced by ESLint & automated architecture tests with zero runtime cycles.
> - **`'use server'` boundary enforcement**: Every protected mutation goes through `withProtectedAction` with transactional locking.
> - **Dual-database test isolation** + Vitest unit/integration + Playwright E2E + Stryker mutation testing.
>
> Repo: `<repo-url>` | Live Demo: `<demo-url>`
>
> Happy to dive into any part of the architecture or Next.js 16 Server Actions setup!

---

### 3. X (Twitter) 首发 Thread（4 条）

- **Tweet 1（附 30 秒演示视频）**：
  > We open-sourced [Project Name] — a lightweight, self-hosted Kanban & sprint workspace with a built-in **read-only MCP server**.
  >
  > Your team plans sprints, tables, and dependencies. Claude & Cursor query burndowns, blockers, and change logs safely — with zero write access and zero PII leaks.
  >
  > Demo & repo 👇 `<repo-url>`
- **Tweet 2（安全与 MCP 细节，附配图）**：
  > Why read-only MCP matters:
  >
  > - Stateless Streamable HTTP (`/api/mcp`), POST-only
  > - Project-scoped expiring Bearer tokens
  > - Comment reading is opt-in per token
  > - Emails, login IDs, task descriptions & secrets are never exposed
  >
  > Ask Claude "who's overloaded in Sprint 12?" without risking your board.
- **Tweet 3（工程与部署，附 TUI/看板截图）**：
  > Built to actually be pleasant to self-host:
  >
  > - Next.js 16 + React 19 + PostgreSQL
  > - Single-node Docker Compose + Caddy auto-HTTPS
  > - Interactive TUI console for dev/prod/LAN switching
  > - 6-layer zero-cycle architecture enforced by automated guards
- **Tweet 4（行动号召）**：
  > Try the live demo (resets every 2h, includes a public read-only MCP token to test): `<demo-url>`
  >
  > Star the repo if you want a clean, AI-ready alternative to heavy project tools: `<repo-url>`

---

## 二、国内接力渠道（Day 4）

### 1. V2EX（`/go/share` 分享创造） & LINUX DO

**标题**：
`开源了一个面向小团队的自托管看板，原生内置只读 MCP（让 Claude/Cursor 安全查迭代进度与写周报）`

**正文**：

> 做了一个开源的轻量自托管团队项目管理工具 **[Project Name]**（Next.js 16 + React 19 + PostgreSQL），主要解决我们自己小团队的两个痛点：
>
> 1. **市面上的工具要么太重，要么数据不在自己手里**：Jira/Plane 自托管成本高，轻便的看板又缺迭代统计、前置依赖和可保存的分组表格。
> 2. **想让 AI 帮忙查进度/写周报，但不敢交写权限**：直接给 LLM 开全量 API Key 风险太大。
>
> **核心特性**：
>
> - **完整的小团队工作区**：待办池与迭代规划、拖拽看板、可保存的分组表格、自定义字段、子工作项、检查清单、前置依赖阻塞计数、ECharts 迭代燃尽图与成员负载统计、变更历史与 CSV 导出。
> - **原生只读 MCP（`/api/mcp`）+ 只读 JSON API（`/api/v1/*`）**：
>   - Streamable HTTP 协议（仅 POST、无 SSE、无服务端会话）。
>   - 管理员按项目签发带过期时间的只读令牌，读取评论需单独勾选授权。
>   - 协议层强脱敏：绝不返回账户邮箱、登录名、任务描述与凭据，且不提供任何写入或任意 SQL 能力。
> - **单机轻松部署**：支持 Docker Compose + Caddy 自动 HTTPS，内置交互式 TUI 运维控制台与纯 JSON CLI，也支持内网轻量 standalone 运行。
>
> **先说清楚不做什么（避坑说明）**：
>
> - 仅支持桌面浏览器（`1280×800` / `1920×1080`），不适配手机端，换取表格和看板的信息密度。
> - 不追求 1:1 复刻飞书项目/Jira，只把小团队高频的迭代协作与 AI 只读查询做扎实。
>
> 在线体验（每 2 小时自动重置）：`<demo-url>`
> GitHub 仓库：`<repo-url>`
>
> 欢迎 V 友/佬友体验拍砖，如果觉得有用求个 Star！

---

### 2. 阮一峰《科技爱好者周刊》& HelloGitHub 投稿模板

**项目名称**：`[Project Name]`
**项目地址**：`<repo-url>`
**一句话介绍**：面向小团队的自托管看板与迭代工作区，原生内置严格只读且强脱敏的 MCP 接口，让 Claude / Cursor 可直接查询燃尽图、成员负载与变更溯源。
**推荐理由**：

1. 相比重型项目管理平台，单机 Docker Compose + Caddy 即可一键 HTTPS 自托管，并自带交互式 TUI 运维控制台。
2. 紧贴当下 AI 协作场景，把 MCP 做成无状态只读 + 按项目到期令牌 + 隐私字段硬隔离，非常适合团队安全接入 AI 写周报与做迭代复盘。
3. 工程质量扎实：Next.js 16 + React 19 + PostgreSQL，附带完整的 OpenAPI 契约、6 层架构守卫与自动化测试体系。
   **配图**：附上 15 秒核心 GIF 与 1 张高清看板+统计截图。

---

### 3. 小红书 / 即刻 / B站（短平快破圈文案）

**标题**：
`受够了重型项目管理，我开源了一个能直连 Claude/Cursor 的自托管看板`

**正文**：

> 写周报还要手动翻看板、统计每个人完成了多少人天、哪些任务卡住了？
>
> 我做了一个专门给小团队用的开源自托管工作区，全部数据留在自己服务器，还能一键签发**只读 MCP 令牌**给 Claude / Cursor：
> ✅ 拖拽看板 + 可保存分组表格 + 前置依赖阻塞追踪
> ✅ 迭代燃尽图 + 成员负载率自动统计
> ✅ 一句话让 AI 拉取本周变更溯源与延期风险（严格只读、不泄邮箱和密码）
> ✅ 单机 Docker + Caddy 自动 HTTPS，还带命令行 TUI 控制台
>
> 开源地址和免费在线 Demo 放在评论区，欢迎自取，觉得不错点个 Star 支持一下！

---

## 三、Day 5 二次波峰：深度技术复盘文章大纲

> 目标：吸引关注 **AI Coding、架构治理、Next.js 16 实战** 的开发者收藏仓库（直接复用 `AGENTS.md` 与 `docs/ts_ai_engineering_guide.md` 的真实工程实践）。

**推荐标题**：

- 中文：《如何用 6 层零环架构与机器守卫，让 AI 协作写出可维护的全栈项目》
- 英文：_The Inverted Pyramid of Trust: Building a Production Next.js 16 App with AI Agents and Automated Architecture Guards_

**文章结构**：

1. **反直觉结论**：靠写几千字 Prompt 约束 AI 写代码一定会腐烂；真正有效的是“信任倒金字塔”——把规则沉降为**类型边界、架构 DAG、机器守卫与自动化测试**。
2. **6 层单向依赖实战**：拆解 `lib/shared ← components/ui ← server ← actions ← ui ← app` 如何用 ESLint + 单测彻底消灭跨层环、`server` 误引 `next/react`、`app` 直连数据库等问题。
3. **棘轮机制（Ratchet Baseline）**：展示如何用 `tests/arch/ratchet-baseline.json` 锁死 CSS/内联样式/行数与超时债务，让代码库只变好不退化。
4. **双库隔离与原生变异测试**：介绍 `kanban_dev` / `kanban_test` 硬隔离、CLI 环境变量防误操作拦截，以及 Stryker 变异测试在核心状态机上的应用。
5. **结语与开源仓库**：完整架构与守卫代码已开源在 `<repo-url>`，欢迎参考复用。

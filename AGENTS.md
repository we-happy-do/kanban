# AGENTS.md

## 产品定位与「刚刚好」设计哲学

- **适用规模**：面向 **5–30 人小团队的私有部署**，单机即可稳定运行，零额外运维负担。
- **「刚刚好（Just-Enough）」设计哲学**：功能、协议与架构都以“小团队日常高频真实需求”为唯一标尺，**坚决反对过度设计**。不照搬大型企业级套件（不做多租户、复杂审批流、重型远程开放平台），不为假设的远期需求提前堆砌额外协议层或冗余表结构。
- **OpenCode 第一公民与受控内网远程边界**：团队与 OpenCode 日常跨项目巡检、按 `externalKey` 幂等同步外部需求/缺陷以及项目维护优先走零依赖独立客户端 **`skills/traceboard-cli/tb.mjs`**（无需克隆仓库，配置服务地址与「工作区管理 → 全局令牌」签发的全局 `workspace_tokens` 后经受控端点 `POST /api/tb` 跨项目执行；部署机本地直连 `src/server/` 业务层使用 `npm run tb -- --local`）。`POST /api/tb` 写操作在事务内加锁并实时复核签发者仍为活跃管理员，且远程一律禁止签发/吊销令牌、建账号与删项目；兼容原有单项目 `project_tokens`（锁定单项目），不再维护或新增远程 MCP 协议层，现有 `/api/v1/*` 只读 API 保持冻结稳定。

## 架构分层地图

6 层单向依赖：`lib / shared ← components/ui ← server ← actions ← ui ← app`（零跨层环）：

- `src/shared/` 绝对叶子（零框架/`pg` 依赖）；`src/lib/` 底层工具；`src/components/ui/` 仅依 `src/lib/`。
- `src/server/` 零 `next/*`、`react` 依赖；`src/actions/` 独占 `'use server'` 与 `withProtectedAction` / `withProtectedForm`。
- `src/ui/` 仅 `import type` 引用 `server`；`src/app/` 禁直连 `src/server/db`。

## 核心工程原则（信任倒金字塔与风险分级）

- **信任倒金字塔**：按确定性由高到低投入工程精力——**确定性代码与架构 > 静态检查与测试 > 自动化验证 > 自然语言规范**（详见 `docs/ts_ai_engineering_guide.md`）；凡能下沉为类型/边界、机器守卫或脚本校验的规则，优先沉降到前三层并从文档删减，不靠口头提醒兜底。
- **真踩坑再立规**：只把真实反复踩过的问题沉淀为机器守卫，不为假设的未来外循环提前造编排或重型汇报框架；同类风险只留确定性最高的一道门禁，不维护手工文件路径台账，不为验证脚本本身堆砌重型元设施。
- **风险分级验证**：常规小改动（文案、局部 UI、单点修复）跑 `npm run check` 与定点测试即可提 PR；涉及权限、数据库迁移、状态机、只读契约或跨层结构的高风险改动，才启用独立对抗验证、状态机随机测试与 `npm run verify`。
- **人工驱动 Issue → PR 闭环**：暂不建自动外循环与自动合入；由人工指定 GitHub Issue → 简短对齐影响面与边界 → 特性分支内循环实现并提 PR（按改动类型附验收证据，详见 `docs/verification-workflow.md`）→ 人工审核合并。

## 构建、校验与门禁

- **内循环**：`npm run check`（`format:check` + `lint` + `typecheck` + `test:unit`；`typecheck` 执行 `next typegen && tsc --noEmit`，勿裸跑 `tsc`）。
- **全量门禁**：`npm run verify`（含 `--skip-build`，校验 Node 24 与 `.next/dev/lock`，启库并跑 `check`→`build`→ 集成 →E2E）。
- **Hook 与演练**：`npm run build`（`output: 'standalone'`）、`npm run db:migrate`；`.husky/pre-commit` 自动跑 `lint-staged` 与 `architecture-guards.test.ts` / `css-layers.test.ts`；`.husky/pre-push` 与 CI `pull_request` 自动跑 `npm run check:pr-commits` 拦截细碎/过程自修提交；CI `pull_request` 同步跑 `npm run check:pr-ui-evidence` 拦截涉 UI 缺截图 PR；`.github/workflows/ci.yml` 跑全套门禁；部署/备份/鉴权改动演练 `tests/ops/restore-credentials.sh kanban-restore-test-source-<id> kanban-restore-test-target-<id>`。
- **界面支持范围**：仅支持桌面浏览器，UI 设计、实现、E2E 和截图验收以 `1280×800` 与 `1920×1080` 为准。无需适配或验收手机视口。历史设计和计划中的手机要求不再适用。
- **按需工具与涉 UI 必验**：`npm run cli -- test seed|check-invariants`（硬隔离 `kanban_test`）；`npm run verify:evidence`（关键门禁汇总与双视口截图，支持 `--skip-screenshots` / `--screenshots-only` / `--routes`；**凡改动 `src/ui/`、`src/components/ui/` 或页面布局/样式，提 PR 前必须产出双视口截图、逐张视觉巡检并经 Gist 嵌入 PR 正文**）；高危纯逻辑按需跑原生变异 `npm run test:mutate -- -m <file>`。

## 测试命令（单文件 / 单用例）

集成/E2E 前先执行 `docker compose -f compose.dev.yaml up -d --wait postgres-test` 与 `set -a; . ./.env.example; set +a`：

- 单元：`npm run test:unit -- tests/unit/<file>.test.ts`（单用例 `-t "<name>"`）
- 集成：`npm run test:integration -- tests/integration/<file>.test.ts`（单用例 `-t "<name>"`）
- E2E：`npm run test:e2e -- tests/e2e/<file>.spec.ts`（单用例 `-g "<name>"`）

## 机器守卫与不可编码红线

- **机器守卫**：分层 DAG、零运行时环、`'use server'` 边界与鉴权、UI/CSS-in-JS 禁令、Tailwind v4/`--ws-*`、CSS/内联样式/行数棘轮、单用例超时与跳过棘轮、迁移 SHA-256 及 OpenAPI 对齐由 `eslint.config.mjs`、`tests/unit/architecture-guards.test.ts`、`tests/unit/css-layers.test.ts` 与 `tests/arch/ratchet-baseline.json` 强制。
- **基线须经用户同意**：放宽 `tests/arch/ratchet-baseline.json`、守卫阈值、测试配置超时或新增单用例超时/跳过前，必须先征得用户同意并在 PR 正文单独列出；优先修复根因。
- **环境隔离**：Node 24（`engines.node: 24.x`，根目录 `.node-version` 配合 `fnm use 24` 自动切换），E2E 需 `npx playwright install chromium` 并停 `npm run dev`（`.next/dev` 锁）；`TEST_DATABASE_URL` 限本地 `127.0.0.1:55433/kanban_test`（`kanban_test` 角色，advisory lock `821445`），禁并发或连业务库。
- **安全与产物**：`APP_BASE_URL` 须纯 origin，非 `development`/`test` 或非环回强要求 `https://`（仅在显式开启 `ALLOW_INSECURE_LAN_HTTP=1` 时允许生产态私有内网/环回纯 origin 使用 `http://`，公网域名/公网 IP 与 Docker `compose.yaml` 仍强制 `https://`）；`npm run admin:bootstrap` / `admin:reset-password` 禁 TTY，密码经 stdin 传入；禁改或提交 `.next*/`、`next-env.d.ts`、`*.tsbuildinfo`、`playwright-report/`、`test-results/`、`.stryker-tmp/`、`reports/`、`.env`。
- **业务底线**：UI（`lang="zh-CN"`）与文档用中文；`db/migrations/` 只增不改并同步登记校验和；`statuses.category` 仅 `unstarted | started | completed`；受保护写操作事务内加锁，禁移除/停用最后一位有效管理员；`/api/v1/*` 严格只读且禁返邮箱、登录名、任务描述与凭据。
- **园丁交付与 Git 卫生**：向人类交付（对话与 PR）只呈结果、验证状态与结构风险，禁复述代码实现与调试过程；涉 UI 改动提 PR 前必附双视口视觉巡检截图；PR 前在特性分支按逻辑整理 Commit 并同步 `origin/main`（仅用 `--force-with-lease`，禁对 `main` 变基/强推）。

## 关键文档索引

- [网页配色规范](DESIGN.md) 规定全站可选颜色及用途。
- `docs/superpowers/specs/2026-11-30-team-project-management-p0-design.md`：P0 领域、权限与审计口径
- `docs/superpowers/specs/2026-11-30-p1-project-workspace-style-design.md`：P1 工作台页头、表格/看板交互及「表格与并排详情的首屏原则」
- `docs/superpowers/specs/2026-12-03-p2-app-pages-style-design.md`：P2 页面壳层与 `--ws-*` 令牌
- `docs/superpowers/specs/2026-12-06-high-trust-ai-engineering-design.md`：高可信 AI 工程基建与 6 层架构
- `docs/api/openapi.yaml`：`/api/v1/*` 只读契约与白名单
- `docs/ai-integration.md`：OpenCode 全局令牌（`tb.mjs` / `POST /api/tb`）与 `/api/v1/*` 只读 JSON API 说明
- `docs/deployment.md`：Docker Compose + Caddy HTTPS 部署与恢复演练
- `docs/verification-workflow.md`：按风险分级的内循环验证工作流与 Verifier 模板

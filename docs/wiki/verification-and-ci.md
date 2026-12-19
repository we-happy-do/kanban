---
title: 分级验证、测试锁、CI 编排与 Wiki 门禁
category: 工程与运维
summary: 风险分级验证流、DB 不变量/状态机/SQL 预算/变异测试、跨 Worktree 测试排队锁、预构建 CI 分片、Git Hooks 及 LLM Wiki 零残留门禁
---

# 分级验证、测试锁、CI 编排与 Wiki 门禁

## 风险分级验证与内/外循环入口

具体执行清单与 Verifier 模板见 [风险分级验证工作流](../verification-workflow.md)；全站仅支持桌面浏览器，UI 验收、E2E 与截图统一以 **`1280×800` 与 `1920×1080`** 为准（[2026-12-08 @d7d9ca4]、[2026-12-13 @34d1193]）：

- **内循环（Tier A 常规小改动）**：`npm run check`（依次执行 `format:check`、`lint`、`typecheck`、`test:unit`）+ 定点单测/集成/E2E；凡触及 `src/ui/`、`src/components/ui/` 或页面布局/样式，提 PR 前必须完成双视口截图与逐张视觉巡检并经 Gist 嵌入 PR 正文（[2026-12-07 @d9f2e90]）。
- **全量门禁（Tier B 高风险改动）**：红灯测试 → Builder 最小实现 → 独立上下文 Adversarial Verifier 对抗核查 → `npm run verify`（`scripts/verify.sh`）：
  - 自动校验 Node 24（支持 `NODE24_BIN` / `fnm`）、探测 `.next/dev/lock` 冲突并加载 `.env.example`；
  - 默认顺序：无锁跑 `npm run check` → `npm run build` → 持跨 Worktree 锁启动 `postgres-test` 并以 `TEST_WEB_MODE=prod` 跑全量集成与 E2E → 在各 Worktree 独立路径写入 `verify-pass-tree` 印章；
  - `--skip-build` 跳过构建并以默认 `dev` 模式运行集成与 E2E（不写全量验证印章）（[2026-12-07 @d9f2e90]、[2026-12-09 @c7c3a1c]、[2026-12-17 @46f48ae]）。

## 专项验证底座（不变量、状态机、预算、变异与视觉证据）

- **全局 DB 不变量与脱敏深度扫描**（`tests/support/db-invariants.ts`）：`assertDatabaseInvariants` 巡检 7 组全库业务红线（工作区管理员底线、活跃项目管理员底线、分类型三语义状态完备性、工作项状态/范围一致性、两级父子无环、版本/日期/工时/序号与事件守恒）；`assertReadModelRedaction` 递归阻断禁用键名与隐私子串泄漏；配套 CLI 探针 `npm run cli -- test seed|check-invariants`（基于 `tests/support/seed-scenarios.ts`，硬锁定 `kanban_test`）（[2026-12-08 @d7d9ca4]）。
- **纯属性测试与有状态模糊测试**：`tests/unit/invariants.property.test.ts` 覆盖 5 组核心纯算法（容量切分、工期插值、两级层级重排、视图与快捷筛选、URL 解析韧性）；`tests/integration/stateful-model.property.test.ts` 以 `fast-check` 对 8 类真实写命令执行随机序列检验（默认 `FUZZ_RUNS=12`，支持 `FUZZ_SEED` 确定性复现）并在序列末尾执行 `assertDatabaseInvariants()`（[2026-12-07 @d9f2e90]、[2026-12-08 @d7d9ca4]）。
- **防 N+1 SQL 预算与性能预算**：
  - `src/server/db.ts` 仅在 `NODE_ENV === 'test' || KANBAN_QUERY_METRICS === '1'` 时通过 `AsyncLocalStorage` 启用 `withQueryCounter`（生产零开销）；`tests/integration/query-budgets.test.ts` 在 5 条 vs 25 条数据集上双重验证 6 条核心读路径满足 `queryCountMax`（`listProjectCards: 1`、`queryTable: 9`、`queryBoard: 11`、`getIterationAnalytics: 10`、`getTeamWorkload: 11`、`readListItems: 8`）且增量严格为 `0`（$O(1)$ 查询）；
  - `tests/integration/permission-matrix.test.ts` 覆盖 8 种真实身份 × 3 种项目态权限笛卡尔矩阵；
  - `npm run check:perf`（`scripts/check-perf-budget.ts` + `tests/arch/perf-budget.json`）在隔离测试库校验稳态 SSR、导航切换与弹窗/抽屉耗时预算（[2026-12-08 @d7d9ca4]）。
- **原生变异测试与双视口证据采集**：
  - 高危纯逻辑按需运行 `npm run test:mutate -- -m <file>`（原生 StrykerJS，`stryker.config.mjs`，默认仅跑 `tests/unit` 并写入 `test-results/mutation-report.json`）；
  - `npm run verify:evidence`（`scripts/verify-evidence.ts`、`tests/e2e/evidence.capture.ts`，支持 `--skip-screenshots` / `--screenshots-only` / `--routes`，`--routes` 不可与 `--skip-screenshots` 共用）汇总核心门禁并产出 `test-results/evidence/summary.md` 与 `1920×1080` / `1280×800` 双桌面视口 PNG 截图及 `@axe-core/playwright` WCAG 2 AA 零严重违规证明（[2026-12-08 @d7d9ca4]）。

> 演进：[2026-12-13 @34d1193] 视觉验收与证据截图从 `1280×800 / 390×844` 收敛为桌面双视口 `1280×800 / 1920×1080`；变异测试脚本从早期定制包装收敛为原生 `stryker run` 命令以减少维护负担。

## 跨 Worktree 测试排队锁与预构建 CI 编排

- **测试库隔离与跨 Worktree `flock` 排队锁**（`tests/support/setup-db.ts`、`scripts/with-test-lock.sh`）：
  - `TEST_DATABASE_URL` 严格限定本地 `127.0.0.1:55433/kanban_test`（`kanban_test` 角色，库内 `pg_advisory_lock(821445)`）；
  - `scripts/with-test-lock.sh` 在 `<git-common-dir>/test-runtime.lock`（支持 `TEAM_KANBAN_TEST_LOCK_FILE` 覆盖）上使用 `flock -o` 跨 Worktree 排他排队：子进程关闭锁 FD、异常崩溃由内核自动释放，`.holder` 记录当前占锁者并在等待时输出提示，`TEAM_KANBAN_TEST_LOCK_HELD=1` 支持嵌套调用可重入防自死锁；
  - `package.json` 仅对触碰共享测试库/浏览器的 `test:integration`、`test:e2e`、`verify:evidence`、`check:perf` 及 `verify.sh` 后半段加锁，`check`、`test:unit`、`build` 保持无锁并行（[2026-12-17 @46f48ae]）。
- **测试夹具与 DOM 单测底座**（`vitest.config.ts`、`stryker.config.mjs`、`tests/support/`）[2026-12-20]：
  - **UI 单元测试按文件启用 `happy-dom` + Testing Library**：`vitest.config.ts` 默认保持 `node` 环境并扫描 `tests/unit/**/*.test.{ts,tsx}`，挂载 `tests/support/dom-setup.ts`（自动接入 `@testing-library/jest-dom/vitest` 并在 `afterEach` 执行 `cleanup()`）；UI 单测文件通过文件头 `// @vitest-environment happy-dom` 启用真实 DOM 渲染、`@testing-library/react` 查询与 `@testing-library/user-event` 交互，复用 `tests/support/ui-fixtures.tsx` 构造共享项目/状态/工作项夹具，取代手写 `renderToStaticMarkup` 与控件 Mock；
  - **共享集成与 E2E 测试底座**：集成测试复用 `tests/support/integration-env.ts`（`createIntegrationEnv`、`seedReadyUser`、`invokeLocalTb` / `invokeRemoteTb`、`expectDomainError`）；E2E 复用双模式 `tests/support/e2e-harness.ts`（`createE2eContext` 文件级共享数据库+服务 / `withE2eTest` 单用例隔离、`expectNoPageOverflow`、`expectNoSeriousA11yViolations`），将高频单测级 `startTestWeb()` 聚合为文件级共享服务以保持 9 分片 3 分钟预算；CLI 单元测试复用 `tests/support/cli-helpers.ts`。
- **预构建测试底座与并行 CI DAG**（`tests/support/fixtures.ts`、`.github/workflows/ci.yml`）：
  - `startTestWeb()` 支持 `TEST_WEB_MODE=dev|prod`：默认 `dev` 保障本地单条 E2E 直测最新源码；`prod` 模式直接拉起预构建 `.next/standalone/server.js`（注入 `ALLOW_INSECURE_LAN_HTTP=1`），若构建产物缺失立即 fail-fast 绝不静默回退 `next dev`；
  - CI 仅监听 `push`（`main`）与 `pull_request`，经 `concurrency` 自动取消同 PR 旧运行（`main` 永不取消）；全部第三方 Action 锁定 40 位 commit SHA 且限定 `permissions: contents: read`；
  - Job DAG：并行执行 `static-and-unit` 与 `build`（将 `.next/BUILD_ID`、`.next/static`、`.next/standalone` 打包为 `/tmp/next-build.tar` 排除 `.next/cache`，下游以 `tar -xmf` 解压刷新 mtime 避免误触重建）→ 并行 `integration`（2 分片，`TEST_WEB_MODE=prod`）与 `e2e`（9 分片，`TEST_WEB_MODE=prod`，缓存 `~/.cache/ms-playwright` 与中文字体 `~/.local/share/fonts/wqy-zenhei.ttc` 且缓存命中零 `apt`，失败按分片上传 7 天证据）→ `checks` 统一汇总门禁（[2026-12-09 @c7c3a1c]）。

## Git Hooks、PR 卫生门禁与 LLM Wiki 零残留机制

- **本地 Git Hooks**：
  - `.husky/pre-commit`：拦截修改/删除已提交迁移文件 → `lint-staged` → 秒级架构与 CSS 守卫单测（[2026-12-07 @d9f2e90]）；
  - `.husky/pre-push`：对非 `main`/tag 推送执行 `npm run check:pr-commits`（`scripts/check-pr-commits.ts`，拦截过程前缀 `wip`/`fixup!`、脏 merge、本 PR 自修 `fix:`、≥ 3 个非独立提交与 > 5 个总提交）、`npm run check:pr-docs -- --head "$local_sha" --allow-draft-rfc` 并核对高风险改动的 `verify-pass-tree` 印章（命中 `next.config.*`、`package*.json`、`db/migrations/*`、`src/{server,actions,app,shared}/*` 或 ≥ 3 个 UI 文件时强制要求已跑全量 `npm run verify`，紧急逃生 `SKIP_VERIFY_GUARD=1`）（[2026-12-17 @46f48ae]、[2026-12-19]）。
- **UI 截图 PR 门禁**：`npm run check:pr-ui-evidence`（`scripts/check-pr-ui-evidence.ts`）同时接入 `.github/workflows/ci.yml` 与 `.github/workflows/pr-ui-evidence.yml`（监听 PR 正文 `edited`），凡改动 `src/ui/`、`src/components/ui/`、`src/app/**/*.{tsx,css}` 或 `*.css` 必须嵌入外链图片验收证据。
- **LLM Wiki 与 PR 文档零残留门禁**（[2026-12-19]，契约见 `skills/project-wiki/SKILL.md`、工具见 `scripts/wiki-index.ts` 与 `scripts/check-pr-docs.ts`）：
  - **主干唯一知识真相源**：`docs/wiki/*.md` 保持扁平单层结构承载编译沉淀后的领域与工程不变量；`docs/wiki/index.md` 仅由 `npm run wiki:index` 按固定 `CATEGORY_ORDER` 确定性生成（不含日期与计数，避免多人 PR 冲突，可用 `--check` 校验）；严禁保留 `docs/wiki/log.md`（Git 历史即变更日志）；
  - **知识页防冲突健康检查**：Frontmatter 仅允许且必填 `title`、`category`、`summary` 三键（严禁任何额外字段及 `updated` / `last_modified` / `date` / `commits` / `sources`）；正文禁用集中式历史小节（`## 演进史` / `## 变更日志` / `## History` 等，旧口径折叠为子节内 1 行 `> 演进：...`），须含至少 1 处代码块外 `YYYY-MM-DD` 内联核验日期，且 `docs/wiki/*.md` 与 `index.md` 内站内相对链接（含图片链接与引用式链接）全部指向真实存在文件；`tests/unit/wiki-health.test.ts` 将结构健康检查接入 `npm run check`（不拦截开发期本地草稿）；
  - **临时规划与调研零残留**：`npm run check:pr-docs` 拦截残留的 `docs/superpowers/` 与 `docs/research/` 文件，要求合入前按 `ingest` 编译沉淀入 `docs/wiki/` 并删除源稿（`--wiki-only` 仅体检 `docs/wiki/`）；CI 监听 `pull_request.types: [opened, synchronize, reopened, ready_for_review]`，仅 Draft PR 与本地 `.husky/pre-push` 传入 `--allow-draft-rfc` 放行声明 `status: draft-rfc` 的 `docs/superpowers/specs/*.md` 且**严禁同时改动任何代码或配置**（`src/`、`scripts/`、`tests/`、`db/`、`package*.json`、`next.config.*`、`eslint.config.*`），Ready-for-Review PR 与 `push` 到 `main` 执行严格零残留校验，`plans/` 与 `research/` 在任何模式下均禁止残留。

# 高信任自动化验证体系 · 阶段 2（增量变异猎杀、验证证据包与双角色验证流）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 引入 StrykerJS Diff-Only 增量变异测试，建立 `tests/capability-map.json` 能力地图与 `kanban_test` 硬隔离 CLI 造数/体检探针，实现 `npm run verify:evidence` 结构化 PR 证据包（含双视口渲染截图与无障碍/SQL/不变量摘要），并沉淀 `docs/verification-workflow.md` 双角色验证流与同步精简 `AGENTS.md`。

**Architecture:** 基于阶段 1 已落地的 `db-invariants.ts`、`withQueryCounter` 与权限矩阵，本阶段补充 4 块验证外设：① 用 StrykerJS 10.x + `scripts/mutate-diff.ts` 按 git diff 做增量变异猎杀；② 用 `tests/capability-map.json` 建立用户能力域到源码/测试/路由的共享词汇表，并在 `scripts/cli.ts` 挂载只允许操作 `kanban_test` 的 `test seed` / `test check-invariants` 探针；③ 用 `scripts/verify-evidence.ts` + `tests/e2e/evidence.capture.ts` 汇总确定性门禁与 Playwright 双视口截图/axe-core 证据包；④ 将 30% 实现 / 70% 验证工作流固化到受 Git 追踪的 `docs/verification-workflow.md`。

**Tech Stack:** StrykerJS 10.x (`@stryker-mutator/core`, `@stryker-mutator/vitest-runner`), Vitest 5, Playwright (`chromium`), `@axe-core/playwright`, TypeScript 5.9, Node.js 24 LTS

**Spec:** [`docs/superpowers/specs/2026-12-08-high-trust-verification-system-design.md`](../specs/2026-12-08-high-trust-verification-system-design.md)

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）；所有文档、CLI 输出与报错文案统一使用中文。
- **依赖约束**：本阶段仅允许新增 2 个 `devDependencies`（`@stryker-mutator/core`、`@stryker-mutator/vitest-runner`，`10.x`），严禁触碰生产 `dependencies`。
- 严禁创建任何定时任务/Cron 或修改 `.github/workflows/ci.yml` 的门禁结构（`test:mutate` 与 `verify:evidence` 为本地与 Agent 标准验收入口）。
- 严禁 CLI 测试探针、场景造数或证据采集触碰业务库（`kanban`），必须硬隔离于 `kanban_test`（`testDatabaseUrl()` + advisory lock `821445`）。
- 同步更新 `.gitignore` 与 `eslint.config.mjs` `globalIgnores` 忽略 `.stryker-tmp/` 与 `reports/`；严禁提交任何截图、变异报告或临时证据产物。
- `AGENTS.md` 更新后必须保持 `<= 50` 行。
- 阶段 2 结束必须独立通过完整 `npm run verify`。

## Review Focus

1. **CLI `test` 探针误写业务库**：即使用户显式传入 `--target dev` 或 `--allow-dev-db` 也必须直接拒绝 → Task 2 在 `scripts/cli.ts` 参数解析层与 `scripts/cli/test-probe.ts` 执行层双重拦截，并用单测与集成测试锁死。
2. **Stryker 并发跑 DB 集成测试触发 `pg_advisory_lock(821445)` 竞争或超时**：默认 `--scope unit` 只筛纯单测覆盖模块并行跑 Vitest `unit` project；`--scope integration` 强制 `concurrency: 1` 且启动前校验 `TEST_DATABASE_URL` → Task 1 单测锁死 target 筛选与 Stryker 运行参数构造。
3. **纯文档或无匹配源码改动时 `npm run test:mutate` 误报错**：无任何可变异目标文件时应输出清晰中文提示并正常 `exit 0` → Task 1 覆盖空目标集分支单测。
4. **`evidence.capture.ts` 被常规 `npm run test:e2e` 自动扫描拖慢测试**：命名必须为 `.capture.ts` 而非 `.spec.ts`，由 `scripts/verify-evidence.ts` 显式调用 → Task 3 验证 `npx playwright test --list` 不含该文件。
5. **`.stryker-tmp/` 与 `reports/` 触发 ESLint 或 Prettier 失败**：同步写入 `.gitignore`、`.prettierignore` 与 `eslint.config.mjs` `globalIgnores` → Task 1 验证生成临时目录后 `npm run check` 仍绿灯。

---

## File Structure

- Modify: `package.json` — 新增 devDeps `@stryker-mutator/core`、`@stryker-mutator/vitest-runner`，新增脚本 `"test:mutate"` 与 `"verify:evidence"`
- Modify: `.gitignore` — 追加 `.stryker-tmp/` 与 `reports/`
- Modify: `.prettierignore` — 追加 `.stryker-tmp/` 与 `reports/`
- Modify: `eslint.config.mjs` — `globalIgnores` 追加 `.stryker-tmp/` 与 `reports/`
- Create: `stryker.config.mjs` — StrykerJS Vitest runner 与增量缓存/JSON 报告配置
- Create: `scripts/mutate-diff.ts` — Diff-Only 增量变异封装脚本与存活变异体中文报告器
- Create: `tests/unit/mutate-diff.test.ts` — 参数解析、目标文件筛选、空目标处理与报告格式化单测
- Create: `tests/capability-map.json` — 9 大用户能力域到源码/测试/路由/造数场景的共享词汇表
- Create: `tests/support/seed-scenarios.ts` — `default` / `complex-workspace` / `archived-project` 确定性场景造数
- Create: `scripts/cli/test-probe.ts` — `kanban_test` 硬隔离造数与 DB 不变量体检执行模块
- Modify: `scripts/cli.ts` — 新增 `test seed` 与 `test check-invariants` 子命令（拒绝 dev 库）
- Modify: `tests/unit/architecture-guards.test.ts` — 新增 `capability-map.json` 路径新鲜度与全测试归属守卫
- Modify: `tests/unit/cli-parser.test.ts`、`tests/unit/cli-isolation.test.ts`、`tests/integration/cli.test.ts` — 补充 `cli test` 隔离与功能测试
- Create: `tests/e2e/evidence.capture.ts` — Playwright 双视口截图、横向溢出与 axe-core 采集器
- Create: `scripts/verify-evidence.ts` — 结构化 PR 验证证据包编排与 Markdown/JSON 渲染
- Create: `tests/unit/verify-evidence.test.ts` — 能力域命中分析与 Markdown 证据报告渲染单测
- Create: `docs/verification-workflow.md` — 30% 实现 / 70% 验证双角色工作流规范
- Modify: `AGENTS.md` — 精简同步新入口与索引（保持 `<= 50` 行）

---

### Task 1: StrykerJS 10.x 增量变异测试基建

**Files:**

- Modify: `package.json`
- Modify: `.gitignore`
- Modify: `.prettierignore`
- Modify: `eslint.config.mjs`
- Create: `stryker.config.mjs`
- Create: `scripts/mutate-diff.ts`
- Create: `tests/unit/mutate-diff.test.ts`

**Interfaces:**

- Consumes: `vitest.config.ts` (`unit` / `integration` projects), `tests/support/setup-db.ts` (`testDatabaseUrl`)
- Produces (`scripts/mutate-diff.ts`):
  - `export type MutateScope = 'unit' | 'integration'`
  - `export type MutateOptions = { since?: string; files?: string[]; scope: MutateScope; threshold: number }`
  - `export function parseMutateArgs(argv: readonly string[]): MutateOptions`
  - `export function selectMutationTargets(changedFiles: readonly string[], scope: MutateScope): string[]`
  - `export function formatMutationSummary(report: unknown, threshold: number): { score: number; passed: boolean; survivedCount: number; markdown: string }`

- [ ] **Step 1: 安装 StrykerJS devDependencies 并更新产物忽略配置**

Run: `npm install -D @stryker-mutator/core @stryker-mutator/vitest-runner`  
在 `.gitignore`、`.prettierignore` 与 `eslint.config.mjs` `globalIgnores` 中追加 `.stryker-tmp/` 与 `reports/`；确认 `package.json` 的 `dependencies` 未发生任何变化。

- [ ] **Step 2: 编写失败的单测 `tests/unit/mutate-diff.test.ts`**

覆盖 4 个用例：

1. `parses_cli_flags_and_defaults`：默认 `scope: 'unit'`、`threshold: 75`；解析 `--since main --files a.ts,b.ts --scope integration --threshold 80`。
2. `filters_unit_vs_integration_mutation_targets`：`unit` 模式保留 `src/shared/**`、`src/lib/**`、纯算法 `src/server/reporting/{capacity-math,interpolation,timezone}.ts` 等并排除 React `.tsx`/DB 写模块；`integration` 模式筛选 `src/server/**/*.ts`。
3. `handles_empty_target_list_gracefully`：当无匹配目标时返回空数组而不抛异常。
4. `formats_survived_mutants_in_chinese_and_evaluates_threshold`：输入模拟 Stryker JSON 报告，验证击杀率计算、`passed` 阈值判断与中文存活变异体（文件:行号 + 变异器名）输出。

- [ ] **Step 3: 运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/mutate-diff.test.ts`  
Expected: FAIL（`scripts/mutate-diff.ts` 尚不存在）

- [ ] **Step 4: 创建 `stryker.config.mjs`、`scripts/mutate-diff.ts` 并注册 `"test:mutate"` 脚本**

- `stryker.config.mjs`：`testRunner: 'vitest'`、`checkers: []`、`incremental: true`、`incrementalFile: '.stryker-tmp/incremental.json'`、`tempDirName: '.stryker-tmp'`、`reporters: ['clear-text', 'json']`、`jsonReporter: { fileName: 'test-results/mutation-report.json' }`。
- `scripts/mutate-diff.ts`：未传 `--files` 时优先读取 `git diff --name-only`（含暂存与未暂存），若为空则回退 `git diff --name-only HEAD~1...HEAD`；过滤目标为空时打印中文提示并 `process.exit(0)`；`scope === 'integration'` 时强制 `concurrency: 1` 并调用 `testDatabaseUrl()` 校验隔离库；调用 Stryker CLI 传入 `--mutate <files>` 与对应 Vitest project，读取 `test-results/mutation-report.json` 输出中文汇总并按 `passed` 决定退出码。
- 在 `package.json` 注册 `"test:mutate": "tsx scripts/mutate-diff.ts"`。

- [ ] **Step 5: 运行单测与真实单文件变异验证**

Run: `npm run test:unit -- tests/unit/mutate-diff.test.ts`  
Run: `npm run test:mutate -- --files src/shared/quick-filters.ts --scope unit`  
Run: `npm run check`  
Expected: 单测 PASS，`test-results/mutation-report.json` 生成且输出中文存活清单，`.stryker-tmp/` 存在时 `npm run check` 仍全绿。

- [ ] **Step 6: 提交**

```bash
git add package.json package-lock.json .gitignore .prettierignore eslint.config.mjs stryker.config.mjs scripts/mutate-diff.ts tests/unit/mutate-diff.test.ts
git commit -m "test(mutation): 接入 StrykerJS Diff-Only 增量变异测试基建"
```

---

### Task 2: 能力地图（`tests/capability-map.json`）、场景造数与 CLI 测试探针

**Files:**

- Create: `tests/capability-map.json`
- Modify: `tests/unit/architecture-guards.test.ts`
- Create: `tests/support/seed-scenarios.ts`
- Create: `scripts/cli/test-probe.ts`
- Modify: `scripts/cli.ts`
- Modify: `tests/unit/cli-parser.test.ts`
- Modify: `tests/unit/cli-isolation.test.ts`
- Modify: `tests/integration/cli.test.ts`

**Interfaces:**

- Consumes: `checkDatabaseInvariants` from `tests/support/db-invariants.ts`, `testDatabaseUrl`, `withTestDatabase` from `tests/support/setup-db.ts`
- Produces:
  - `tests/capability-map.json`（9 大能力域：`auth-access`、`project-lifecycle`、`work-items-hierarchy`、`table-views`、`board-workflow`、`collaboration-comments`、`analytics-workload`、`readonly-api-mcp`、`cli-ops`）
  - `export type SeedScenarioName = 'default' | 'complex-workspace' | 'archived-project'`
  - `export type SeededScenarioHandle = { scenario: SeedScenarioName; adminLogin: string; adminPassword: string; memberLogin: string; projectId: string; archivedProjectId?: string; activeIterationId: string; parentItemId: string; childItemId: string }`
  - `export async function seedScenario(name: SeedScenarioName): Promise<SeededScenarioHandle>` in `tests/support/seed-scenarios.ts`
  - `export async function runTestSeedProbe(scenario: SeedScenarioName): Promise<SeededScenarioHandle>` & `export async function runTestInvariantsProbe(): Promise<{ ok: boolean; violations: InvariantViolation[] }>` in `scripts/cli/test-probe.ts`

- [ ] **Step 1: 在 `tests/unit/architecture-guards.test.ts` 新增失败的能力地图新鲜度守卫**

新增测试 `validates_capability_map_paths_and_complete_test_ownership`：读取 `tests/capability-map.json`，断言：① 声明的全部 9 大能力域存在且非空；② 所有 `sourcePaths`、`unitTests`、`integrationTests`、`e2eTests` 路径在磁盘真实存在；③ 全仓所有 `tests/integration/*.test.ts` 与 `tests/e2e/*.spec.ts` 均至少归属 1 个能力域（防止新测试脱离共享词汇表）。

- [ ] **Step 2: 运行单测确认红灯并创建 `tests/capability-map.json`**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts -t "validates_capability_map_paths_and_complete_test_ownership"`  
Expected: FAIL  
随后创建 `tests/capability-map.json` 完整映射 9 大能力域与所有现有源码/单测/集成/E2E/路由/造数场景，再次运行上述单测确认 PASS。

- [ ] **Step 3: 编写 `cli test` 隔离失败单测与集成测试**

- 在 `tests/unit/cli-parser.test.ts` 与 `tests/unit/cli-isolation.test.ts` 新增用例：`cli test seed --target dev`、`cli test seed --allow-dev-db`、`cli test check-invariants --target dev` 必须以 `CliError` 非 0 退出并给出中文隔离拒绝提示；非法 `--scenario` 报参数错误。
- 在 `tests/integration/cli.test.ts` 新增用例：执行 `test seed --scenario complex-workspace --json` 与 `test check-invariants --json`，断言 `ok: true`、`violations: []` 且返回有效 `projectId`/`activeIterationId`。

- [ ] **Step 4: 实现 `tests/support/seed-scenarios.ts`、`scripts/cli/test-probe.ts` 并接入 `scripts/cli.ts`**

- `seed-scenarios.ts` 封装 `default`（单项目基础数据）、`complex-workspace`（多成员、自定义状态色、父子工作项、评论、检查项、自定义字段、排期与工时、人力容量覆盖）、`archived-project`（含 1 个活跃项目 + 1 个已归档项目）3 套场景，均经真实领域命令创建，确保通过 `assertDatabaseInvariants()`。
- `scripts/cli/test-probe.ts` 强制调用 `testDatabaseUrl()` 与 `pg_advisory_lock(821445)`，绝不读取 `DATABASE_URL` 指向的业务库。
- `scripts/cli.ts` 注册 `test seed --scenario <name> [--json]` 与 `test check-invariants [--json]`，显式拒绝 `--target dev`、`--target all`、`--allow-dev-db`。

- [ ] **Step 5: 运行 CLI 单测、集成测试与架构守卫**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts tests/unit/cli-parser.test.ts tests/unit/cli-isolation.test.ts`  
Run: `set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/cli.test.ts`  
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add tests/capability-map.json tests/support/seed-scenarios.ts scripts/cli/test-probe.ts scripts/cli.ts tests/unit/architecture-guards.test.ts tests/unit/cli-parser.test.ts tests/unit/cli-isolation.test.ts tests/integration/cli.test.ts
git commit -m "feat(verify): 新增能力地图、测试场景造数与 kanban_test 硬隔离 CLI 探针"
```

---

### Task 3: 结构化 PR 验证证据包（`npm run verify:evidence`）

**Files:**

- Create: `tests/e2e/evidence.capture.ts`
- Create: `scripts/verify-evidence.ts`
- Modify: `package.json`（注册 `"verify:evidence": "tsx scripts/verify-evidence.ts"`）
- Create: `tests/unit/verify-evidence.test.ts`

**Interfaces:**

- Consumes: `tests/capability-map.json`, `seedScenario` from `tests/support/seed-scenarios.ts`, `checkDatabaseInvariants` from `tests/support/db-invariants.ts`, `startTestWeb` from `tests/support/fixtures.ts`, `withTestDatabase` from `tests/support/setup-db.ts`
- Produces:
  - `export type PageEvidence = { route: string; label: string; viewport: '1280x800' | '390x844'; overflowPx: number; seriousA11yViolations: number; screenshotRelPath: string }` in `tests/e2e/evidence.capture.ts`
  - `export async function captureVisualEvidence(outDir: string): Promise<PageEvidence[]>` in `tests/e2e/evidence.capture.ts`
  - `export function resolveImpactedCapabilities(changedFiles: readonly string[], capabilityMap: CapabilityMap): string[]` & `export function renderEvidenceMarkdown(summary: EvidenceSummary): string` in `scripts/verify-evidence.ts`

- [ ] **Step 1: 编写失败的单测 `tests/unit/verify-evidence.test.ts`**

覆盖 2 个用例：

1. `maps_changed_files_to_impacted_capabilities`：给定 `src/server/reporting/workload.ts` 与 `src/actions/project-lifecycle.ts`，精准命中 `analytics-workload` 与 `project-lifecycle`。
2. `renders_human_readable_chinese_evidence_markdown`：输入完整 `EvidenceSummary` 对象，验证输出包含状态总览、命中能力域、DB 不变量 0 违规、权限矩阵/OpenAPI 结果、SQL 次数 vs 上限对比表、双视口截图与 a11y 汇总表。

- [ ] **Step 2: 运行单测确认红灯**

Run: `npm run test:unit -- tests/unit/verify-evidence.test.ts`  
Expected: FAIL

- [ ] **Step 3: 实现 `tests/e2e/evidence.capture.ts` 与 `scripts/verify-evidence.ts` 并注册脚本**

- `tests/e2e/evidence.capture.ts`（注意非 `.spec.ts` 命名）：使用 `@playwright/test` 的 `chromium.launch()` + `@axe-core/playwright`，在隔离 `withTestDatabase()` + `seedScenario('complex-workspace')` + `startTestWeb()` 上登录管理员，依次访问 `/login`、`/projects`、`/projects/<id>?scope=<iter>`（表格默认态与 `&item=<parent>` 抽屉态）、`/projects/<id>?scope=<iter>&tab=board`、`/projects/<id>/stats?scope=<iter>`、`/workload`、`/my-tasks`，分别在 `1280×800` 与 `390×844` 下截图保存到 `test-results/evidence/screenshots/` 并采集 `scrollWidth - innerWidth` 与 `wcag2a`/`wcag2aa` 严重违规数。
- `scripts/verify-evidence.ts`：支持 `--since <ref>`、`--skip-screenshots`、`--with-mutate`；依次编排能力域分析、`npm run check`、核心集成验证（含不变量/权限/SQL 预算/OpenAPI 汇总）、可选变异测试与视觉证据采集，写入 `test-results/evidence/summary.md` 与 `summary.json`；若任一硬门禁或 serious a11y > 0 则返回非 0 退出码。
- 在 `package.json` 注册 `"verify:evidence": "tsx scripts/verify-evidence.ts"`。

- [ ] **Step 4: 验证 `playwright test --list` 不含 `evidence.capture.ts`，并运行单测与真实证据包生成**

Run: `npx playwright test --list | grep -c evidence.capture || true`（Expected: `0`）  
Run: `npm run test:unit -- tests/unit/verify-evidence.test.ts`  
Run: `set -a; . ./.env.example; set +a; npm run verify:evidence`  
Expected: PASS，生成 `test-results/evidence/summary.md`、`summary.json` 与双视口 PNG 截图。

- [ ] **Step 5: 提交**

```bash
git add package.json tests/e2e/evidence.capture.ts scripts/verify-evidence.ts tests/unit/verify-evidence.test.ts
git commit -m "feat(verify): 新增结构化 PR 验证证据包与双视口视觉无障碍留证"
```

---

### Task 4: 双角色验证工作流沉淀、`AGENTS.md` 同步与阶段 2 全量验证

**Files:**

- Create: `docs/verification-workflow.md`
- Modify: `AGENTS.md`

**Interfaces:**

- Consumes: `npm run check`, `npm run verify`, `npm run test:mutate`, `npm run verify:evidence`, `npm run cli -- test`, `tests/capability-map.json`
- Produces: 受 Git 追踪的 `docs/verification-workflow.md` 与保持 `<= 50` 行的精简 `AGENTS.md`

- [ ] **Step 1: 撰写 `docs/verification-workflow.md`**

按设计文档 2.4 清晰固化 30% 实现 / 70% 验证的 4 步标准作业程序（规约红灯 ~15% → Builder 最小实现 ~30% → 独立上下文 Adversarial Verifier + `npm run test:mutate` 变异猎杀 ~35% → `npm run verify` + `npm run verify:evidence` 证据交付 ~20%），附带 Verifier Subagent 标准提示模板与各阶段命令速查。

- [ ] **Step 2: 精简更新 `AGENTS.md`**

补充 `npm run test:mutate`、`npm run verify:evidence`、`npm run cli -- test` 入口，以及 `docs/verification-workflow.md` 与 `tests/capability-map.json` 索引；验证 `wc -l AGENTS.md` `<= 50` 行。

- [ ] **Step 3: 运行阶段 2 全量门禁 `npm run verify`**

Run: `wc -l AGENTS.md && npm run verify`  
Expected: `AGENTS.md <= 50` 行，`npm run verify` 全部 PASS。

- [ ] **Step 4: 提交**

```bash
git add docs/verification-workflow.md AGENTS.md
git commit -m "docs(workflow): 沉淀双角色验证工作流并同步 AGENTS.md 入口索引"
```

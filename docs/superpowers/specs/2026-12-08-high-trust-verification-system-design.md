# 高信任自动化验证体系与第一层架构收紧设计

日期：2026-12-08  
基线：`main` 分支（P0–P6、统一 CLI/TUI 及 2026-12-06 高信任护栏阶段 1–3 已落地；迁移至 `012_project_item_templates.sql`；`src/` 32,377 行 / `tests/` 20,541 行；25 单测 + 24 集成 + 16 E2E；57 个 `'use server'` 导出动作；49 处 `transaction()` 调用；`src/` 存在 1 条同层运行时环；`tests/` 与 `scripts/` 真实屏蔽注释存量为 0）  
方法论依据：[`docs/ts_ai_engineering_guide.md`](../../ts_ai_engineering_guide.md) 与 [`docs/superpowers/specs/2026-12-06-high-trust-ai-engineering-design.md`](./2026-12-06-high-trust-ai-engineering-design.md)

---

## 1. 背景、目标与取舍（Intent & Why）

### 现状与痛点

前序改造已完成信任倒金字塔的**阶段 1（止血立规）与阶段 2（锁死 6 层单向 DAG）**，但对照 [`docs/ts_ai_engineering_guide.md`](../../ts_ai_engineering_guide.md) 提出的“将 70% 的 Token 与算力投入测试/验证、以验证产物替代逐行 Code Review、让质量与性能随吞吐量同步复利”的目标，仍存在 4 类关键缺口：

1. **属性测试停留在纯函数层，缺乏有状态领域不变量验证**：[`tests/unit/invariants.property.test.ts`](../../../tests/unit/invariants.property.test.ts) 仅覆盖 5 组纯计算/解析函数（各 100 次），而最易出现隐蔽组合缺陷的有状态服务端操作序列（层级挂接、迭代滚动、归档/恢复、成员降级、乐观锁并发冲突）尚无基于状态机的随机命令序列校验，也没有一键巡检整库业务红线的全局 DB 不变量审计器。
2. **缺乏防 N+1 性能棘轮、测试有效度量化与权限全矩阵守卫**：核心读路径（表格、看板、工作量、统计、项目卡片、只读 API）尚无 SQL 查询条数预算，AI 容易顺手引入 N+1 查询；全仓缺乏变异测试来辨别“跑过代码但未拦住缺陷”的浅层测试；57 个 `'use server'` 导出动作缺少与权限矩阵测试的 1:1 强制联动守卫；`tests/`、`scripts/` 与只读脱敏层的静态护栏尚未补齐。
3. **审查范式尚未升级到“看验证证据”，缺少能力地图与测试探针**：[`playwright.config.ts`](../../../playwright.config.ts) 与 [`ci.yml`](../../../.github/workflows/ci.yml) 仅在失败时保留 trace/report，绿灯通过时没有沉淀结构化 PR 证据包（双视口页面截图、无障碍 0 违规证明、不变量/权限/SQL/契约汇总表）；[`scripts/cli.ts`](../../../scripts/cli.ts) 尚无面向测试库的场景造数与 DB 不变量体检探针，人机之间也缺少按业务能力索引的共享词汇表。
4. **第一层架构仍有低噪可收紧的遗留缝隙**：`src/server/` 内存在 1 条真实同层运行时循环依赖（`src/server/projects/access.ts` → `src/server/projects/clone.ts` → `src/server/work-items/workflows.ts` → `src/server/projects/access.ts`）；49 处 `transaction()` 调用仍靠人工记忆 `lockProject`/`lockWorkspace` 的加锁顺序；[`tsconfig.json`](../../../tsconfig.json) 尚未开启 `noImplicitReturns`（全仓仅 5 处告警）；核心 SQL 查询返回行类型与数据库真实列结构缺少运行期契约校验。

### Goals（达成目标）

选定**方案 1（一份 3 阶段总设计，聚焦“高杠杆验证体系 + 第一层低噪收紧”）**，分 3 个可独立合入与验收的阶段落地：

- **阶段 1（高杠杆验证底座与静态防线扩面）**：落地全局 DB 不变量审计器、有状态 `fast-check` 模型检验、`withQueryCounter` 防 N+1 SQL 次数棘轮、57 个 `'use server'` 动作的权限矩阵注册守卫与集成测试，以及 `tests/`/`scripts/` 静态卫生与只读脱敏静态守卫。
- **阶段 2（增量变异猎杀、验证证据包与双角色验证流）**：引入 StrykerJS 按 git diff 增量变异测试，建立 `tests/capability-map.json` 能力地图与 CLI 测试库专属造数/体检探针，封装 `npm run verify:evidence` 输出结构化 PR 验证证据包（含双视口渲染截图与无障碍/SQL/不变量摘要），沉淀 `Builder / Adversarial Verifier` 双角色验证工作流并同步更新 [`AGENTS.md`](../../../AGENTS.md)。
- **阶段 3（第一层架构低噪收紧）**：打断 `access.ts → clone.ts → workflows.ts → access.ts` 同层环并锁死全仓文件级运行时无环，封装 `withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx` 收口项目与工作区写事务及加锁顺序，开启 `noImplicitReturns`，并建立测试期核心 SQL 行结构契约校验。

### Non-Goals（明确不做，已与用户确认）

- **不创建任何定时任务或外循环 Cron**：不新增夜间 Deep Fuzz、定时备份演练或定时园丁 GitHub Actions/调度脚本。
- **不开启全量 `noUncheckedIndexedAccess` 与不做全量 Branded IDs 改造**：实测 `noUncheckedIndexedAccess` 在全仓产生 401 处存量报错，全量 Branded IDs 涉及上百文件，改动噪音远高于收益。
- **不重写 7,723 行遗留 CSS，不拆分 12 个存量超 500 行巨石文件**：继续由既有 [`tests/arch/ratchet-baseline.json`](../../../tests/arch/ratchet-baseline.json) 棘轮防膨胀，不将验证基建变成大面积 UI/业务重构。
- **不引入 Playwright 像素级 Diff 失败门禁（`toHaveScreenshot`）**：Linux CI 与本地字体光栅化/Canvas 差异易引发高误报；证据包截图仅作人类目视验收证据，不做像素硬拦截。
- **不改变任何生产业务行为、数据库表结构或 `/api/v1/*`、`/api/mcp` 运行时响应格式**。

### Anti-Goals（绝不可破坏的底线）

- 严禁削弱现有 `npm run check`、`npm run verify` 或 CI 门禁的严格度，严禁跳过或弱化任何既有单测、集成或 E2E 用例。
- 严禁任何测试探针、造数脚本、证据采集或变异测试触碰业务库（`kanban`）；所有涉及数据库写入的验证入口必须硬隔离于 `kanban_test`（校验 `TEST_DATABASE_URL` + advisory lock `821445`）。
- 严禁在生产运行时（`NODE_ENV === 'production'` 且未显式开启测试开关）引入明显查询性能开销；`withQueryCounter` 仅在测试态或显式开启 `KANBAN_QUERY_METRICS=1` 时激活。
- 严禁提交 `test-results/`、`playwright-report/`、`reports/`、`.stryker-tmp/`、`.env` 等临时测试或变异产物。
- 所有新增 ESLint 与架构守卫报错必须自带**中文根因说明与正确替代路径**，保证 Agent 触发后可直接自修。

---

## 2. 路线方案对比（Approaches）

### 宏观路线选择（用户已选定方案 1）

| 备选方案                                                     | 核心取舍                                                                                                                                                             | 结论       |
| :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------- |
| **方案 1：一份 3 阶段总设计，聚焦验证基建 + 第一层低噪收紧** | 一次规划到位、三阶段独立交付，完整覆盖指南中除定时任务外的核心思想；刻意绕开 7,723 行遗留 CSS、12 个巨石文件与 401 处 `noUncheckedIndexedAccess`，业务回归风险最低。 | **已选定** |
| **方案 2：方案 1 + 阶段 4 存量技术债大清理**                 | 一次性清偿遗留 CSS、巨石文件与严格索引，但改动面暴涨至上百业务/UI 文件，评审与回归风险显著放大。                                                                     | 不选       |
| **方案 3：拆成 3 个独立子项目逐个设计交付**                  | 单次上下文更轻，但能力地图、不变量审计器、CLI 探针与证据包存在共享数据结构，分拆易产生返工。                                                                         | 不选       |

### 关键架构子决策

| 决策维度                              | 备选方案                                                                                                                                                                                                                                                                                                                                                                  | 选定方案与理由                                                                                                                                                                                                                          |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SQL 查询计数挂钩**                  | A. 使用 Node 24 内置 `AsyncLocalStorage` 注入 [`src/server/db.ts`](../../../src/server/db.ts)（覆盖 `db.query` 与 `transaction` 内 `client.query`）<br>B. 引入外部 APM 或 `pg.Pool` 代理层                                                                                                                                                                                | **选定 A**：零新增依赖；仅在 `NODE_ENV === 'test' \|\| KANBAN_QUERY_METRICS === '1'` 时激活，生产态零包装零开销。                                                                                                                       |
| **增量变异测试策略**                  | A. StrykerJS 10.1.x（`@stryker-mutator/core` + `@stryker-mutator/vitest-runner`）配合 `scripts/mutate-diff.ts` 按 git diff 增量变异；默认 `--scope unit` 并行快跑纯模块，可选 `--scope integration` 强制 `concurrency: 1` 串行且绑定 `kanban_test`<br>B. 全仓全量运行 Stryker                                                                                             | **选定 A**：Vitest 5.1.2 与 Node 24 已被 Stryker 10.1.1 原生支持；默认跑 `unit` 毫秒级并行，DB 集成模式串行可彻底避免 `pg_advisory_lock(821445)` 并发争抢与超长耗时。                                                                   |
| **页面样式视觉验收**                  | A. 维持“静态 CSS 级联/对比度 + Playwright 双视口几何/零溢出 + axe-core WCAG 2 AA”硬门禁，另由 `verify:evidence` 在通过路径采集 `1280×800` / `390×844` PNG 截图供人类目视验收<br>B. 启用 Playwright `toHaveScreenshot` 像素基线拦截                                                                                                                                        | **选定 A**：规避跨环境字体渲染误报，同时补齐绿灯路径的视觉留证短板。                                                                                                                                                                    |
| **写事务原语收口范围**                | A. 在 [`src/server/projects/access.ts`](../../../src/server/projects/access.ts) 导出 `withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx` 收口标准项目与工作区写事务，在 `ratchet-baseline.json` 维护 `rawTransactionWhitelist` 保留 4 个特殊底层文件 + 原语定义文件，AST 守卫禁止其余模块裸调 `transaction()`<br>B. 强行改写全部 49 处 `transaction()` | **选定 A**：`auth.ts`（单账号行锁）、`lifecycle.ts`（条件工作区/项目管理员锁）、`preferences.ts`（个人范围偏好）、`templates.ts`（共享/项目模板双态锁）确有特殊锁语义；白名单显式登记既不扭曲逻辑，又能 100% 拦住未来新增越界。         |
| **验证工作流规范归属**                | A. 写入受 Git 追踪的 `docs/verification-workflow.md` 并在 [`AGENTS.md`](../../../AGENTS.md) 索引<br>B. 放入 `.agents/skills/`                                                                                                                                                                                                                                             | **选定 A**：根目录 [`.gitignore`](../../../.gitignore) 已忽略 `/.agents/`，放在 `docs/verification-workflow.md` 可确保随仓库提交并被所有协作者与 Agent 共享。                                                                           |
| **共享测试支持模块位置**              | A. 将 `db-invariants.ts`、`seed-scenarios.ts` 置于 `tests/support/`，供集成测试、`scripts/cli/test-probe.ts` 与 `scripts/verify-evidence.ts` 复用<br>B. 放入 `src/server/`                                                                                                                                                                                                | **选定 A**：测试夹具与造数逻辑绝不混入 `src/`，保持生产构建与 6 层 DAG 纯净。                                                                                                                                                           |
| **CI 与本地验证入口分工（设计裁决）** | A. `test:mutate` 与 `verify:evidence` 定位为本地与 Agent 验收命令，保持 [`ci.yml`](../../../.github/workflows/ci.yml) 专注快速确定性门禁（`check` + `test` + `build` + 失败归档）<br>B. 在 `ci.yml` 中强制运行变异测试与全量截图归档                                                                                                                                      | **选定 A（设计裁决）**：`ci.yml` 默认浅克隆且总超时 30 分钟，将增量变异与证据采集留在本地/Verifier Agent 环节可避免拖慢每次 Push；后续如团队需要在 PR 上自动上传 `test-results/evidence/`，可单独以非阻塞 `pull_request` 步骤增量接入。 |

---

## 3. 全局约束（Global Constraints）

1. 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`），脚本遵循 [`scripts/verify.sh`](../../../scripts/verify.sh) 的环境与版本校验风格；所有文档、脚本输出与守卫报错统一使用中文。
2. **依赖约束**：阶段 1 与阶段 3 **零新增 npm 依赖**；仅阶段 2 允许新增 2 个 `devDependencies`（`@stryker-mutator/core`、`@stryker-mutator/vitest-runner`，`10.x`），严禁触碰 `dependencies`。
3. **产物隔离**：更新 [`.gitignore`](../../../.gitignore) 与 [`eslint.config.mjs`](../../../eslint.config.mjs) 的 `globalIgnores`，追加忽略 `.stryker-tmp/` 与 `reports/`；严禁提交任何证据包、截图或变异报告。
4. **架构自我合规**：所有新增/修改的 `src/` 文件均须遵守 6 层单向 DAG、`<= 500` 行单文件上限与 0 屏蔽注释。
5. **阶段门禁**：每个阶段完工后必须独立通过完整 `npm run verify`（含 `format:check`、`lint`、`typecheck`、`test:unit`、`test:integration`、`test:e2e`、`build`）。

---

## 4. 分阶段详细设计

### 阶段 1：高杠杆验证底座与静态防线扩面

#### 1.1 全局 DB 不变量审计器（`tests/support/db-invariants.ts`）

导出 `InvariantViolation` 类型、`checkDatabaseInvariants(sql?: Queryer): Promise<InvariantViolation[]>`、`assertDatabaseInvariants(sql?: Queryer): Promise<void>` 与 `assertReadModelRedaction(payload: unknown, sensitiveValues: readonly string[]): void`。

巡检覆盖以下 7 组真实表/列不变量（严格对应 `db/migrations/001`–`012` 表结构）：

| 编号  | 核查维度                       | 精确 SQL / 断言规则                                                                                                                                                                                                                                                                                                                                                                     |
| :---- | :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **工作区管理员底线**           | 当 `accounts` 非空时，至少存在 1 条 `workspace_admin = true AND disabled_at IS NULL AND password_hash IS NOT NULL` 的记录。                                                                                                                                                                                                                                                             |
| **2** | **活跃项目管理员底线**         | 对 `projects` 表中每一行**未归档项目（`archived_at IS NULL`）**，均存在至少 1 条 `project_members` 记录满足 `role = 'admin' AND exited_at IS NULL`，且关联 `accounts` 满足 `disabled_at IS NULL AND password_hash IS NOT NULL`（与现有 `admin.ts`/`lifecycle.ts` 领域规则一致：已归档项目允许无有效管理员，取消归档时重新强制校验）。                                                   |
| **3** | **工作流状态完备性**           | 对每个项目 × `(task \| requirement \| defect)` × `(unstarted \| started \| completed)`，均存在至少 1 条 `statuses` 记录满足 `enabled = true` 且 `item_type = ANY(applicable_types)`；`project_type_defaults`（及 `task` 的 `is_default = true`）均指向同项目启用、适用且 `category = 'unstarted'` 的状态。                                                                              |
| **4** | **工作项状态与范围一致性**     | 所有 `work_items` 的 `status_id` 在同项目 `statuses` 存在；未归档 `work_items` 的 `type` 位于对应状态的 `applicable_types` 内；`iteration_id IS NOT NULL` 时对应 `iterations` 必属同一 `project_id`。                                                                                                                                                                                   |
| **5** | **两级父子层级闭环**           | 全库 `work_items` 不存在自环（`parent_id = id`）、不存在跨项目父子引用（子项与父项 `project_id` 必相等）、不存在 ≥3 层嵌套（若 `c.parent_id = p.id` 则 `p.parent_id IS NULL`）。                                                                                                                                                                                                        |
| **6** | **版本、日期、工时与序号守恒** | 全库 `work_items` 满足 `version >= 1`、`start_date IS NULL OR due_date IS NULL OR start_date <= due_date`、`estimate_days IS NULL OR estimate_days >= 0`；每个项目满足 `project_counters.last_number >= COALESCE(MAX(work_items.number), 0)`；每个 `work_items` 至少存在 1 条对应 `work_item_events` 记录（对纯测试 `INSERT` 构造的分页性能夹具不调用该全库断言，领域命令路径必满足）。 |
| **7** | **只读脱敏深度扫描**           | `assertReadModelRedaction(payload, sensitiveValues)` 递归遍历任意 `/api/v1/*` 或 `/api/mcp` 响应对象：① 阻断禁止键名集合（`email`、`login`、`passwordHash`、`password_hash`、`tokenHash`、`token_hash`、`secret`、`description`）；② 阻断所有字符串叶子值中包含 `sensitiveValues` 中的非空隐私子串（测试账号登录名、邮箱、密码、私有任务描述）。                                        |

接入点：在 [`tests/integration/api.test.ts`](../../../tests/integration/api.test.ts) 与 [`tests/integration/mcp.test.ts`](../../../tests/integration/mcp.test.ts) 中引入 `assertReadModelRedaction` 与 `assertDatabaseInvariants`，并在阶段 1 新增的有状态模型测试、权限矩阵测试末尾强制执行 `assertDatabaseInvariants()`。

#### 1.2 有状态 `fast-check` 模型检验（`tests/integration/stateful-model.property.test.ts`）

利用已安装的 `fast-check`（`fc.commands` + `fc.asyncModelRun`），在隔离 `kanban_test` 上对真实领域写命令执行随机操作序列测试：

- **内存参考模型（Reference Model）**：追踪项目归档态（`archived: boolean`）、成员列表与角色、迭代集合、可用状态集、工作项映射（`id -> { version, scope, statusId, parentId, archived, type, assigneeId }`）。
- **8 类真实命令**：
  1. `CreateItemCmd`（创建不同类型/范围/日期/工时/负责人的工作项，含归档态拒写验证）；
  2. `EditItemCmd`（更新状态/优先级/负责人/日期/工时/范围，含故意传入过期 `version` 触发 `conflict` 的分支）；
  3. `LinkUnlinkParentCmd`（建立/解除父子关系，验证两级限制与防自环/互环）；
  4. `ArchiveRestoreItemCmd`（归档与恢复工作项，验证版本号递增与只读态行为）；
  5. `CreateIterationCmd`（新建迭代并更新参考模型）；
  6. `RolloverIterationCmd`（将未完成项滚动至目标迭代，验证父子一致性与范围变更）；
  7. `ToggleProjectArchiveCmd`（归档/恢复项目，验证归档期间常规写操作均返 `conflict`、恢复后可继续写）；
  8. `UpdateMemberRoleCmd`（调整项目成员角色/移除成员，验证最后一位项目管理员不可被降级或移除）。
- **断言与双档参数**：
  - 每条命令执行后比对真实 PG 返回或 `DomainError.code` 与参考模型；每条序列结束后执行 `assertDatabaseInvariants()`。
  - 读取环境变量 `FUZZ_RUNS`（默认 `12`，单序列 `maxCommands: 20`，控制默认集成测试增时 `< 10s`）与 `FUZZ_SEED`（失败时在错误上下文输出确定性复现命令：`FUZZ_SEED=<seed> FUZZ_RUNS=1 npm run test:integration -- tests/integration/stateful-model.property.test.ts`）。

#### 1.3 防 N+1 的 SQL 查询次数棘轮

1. **增强 [`src/server/db.ts`](../../../src/server/db.ts)**：
   - 引入 `node:async_hooks` 的 `AsyncLocalStorage`；
   - 定义 `QueryMetric = { sql: string; durationMs: number; inTransaction: boolean }`；
   - 导出 `withQueryCounter<T>(run: () => Promise<T>): Promise<{ result: T; queries: QueryMetric[] }>`：
     - 仅当 `process.env.NODE_ENV === 'test' || process.env.KANBAN_QUERY_METRICS === '1'` 时在 `db.query` 与 `transaction` 的 `client.query`（忽略 `BEGIN`/`COMMIT`/`ROLLBACK` 控制语句）记录 SQL 与耗时；
     - 非测试态调用时直接执行 `run()` 并返回空数组，生产路径零额外分配与包装。
2. **基线登记与 N+1 回归测试**：
   - 在 [`tests/arch/ratchet-baseline.json`](../../../tests/arch/ratchet-baseline.json) 新增 `queryCountMax` 对象（实测确定初值，只减不增），覆盖 6 条核心读路径：
     - `listProjectCards`（[`src/server/projects/favorites.ts`](../../../src/server/projects/favorites.ts)）
     - `queryTable`（[`src/server/views/queries.ts`](../../../src/server/views/queries.ts)）
     - `queryBoard`（[`src/server/views/board.ts`](../../../src/server/views/board.ts)）
     - `getIterationAnalytics`（[`src/server/reporting/analytics.ts`](../../../src/server/reporting/analytics.ts)）
     - `getTeamWorkload`（[`src/server/reporting/workload.ts`](../../../src/server/reporting/workload.ts)）
     - `readListItems`（[`src/server/integrations/read-model.ts`](../../../src/server/integrations/read-model.ts) 的 `list_items`）
   - 新增 `tests/integration/query-budgets.test.ts`：分别在 **5 条工作项** 与 **25 条工作项**（含父子、评论、自定义字段、多迭代、多成员）两档数据集下执行上述 6 条读路径，双重断言：① 两档 SQL 条数均 `<= queryCountMax[key]`；② 从 5 条扩到 25 条时 SQL 条数增量为 `0`（硬证 $O(1)$ 查询，杜绝 N+1 回归）。

#### 1.4 57 个 `'use server'` 动作权限矩阵注册守卫与集成测试

1. **声明式注册表（`tests/support/action-permission-matrix.ts`）**：
   - 按 `relPath -> exportName` 1:1 登记全部 13 个 `'use server'` 文件中 57 个导出动作的权限契约：
     - `authTier`: `'public-auth' | 'self-user' | 'workspace-admin' | 'project-read' | 'project-write' | 'project-admin' | 'project-or-workspace-admin'`
     - `archivedPolicy`: `'reject' | 'allow' | 'n/a'`
     - `domainTarget`: 对应底层 `src/server/*` 领域函数标识（用于追踪与审计）
2. **AST 1:1 对齐守卫（[`tests/unit/architecture-guards.test.ts`](../../../tests/unit/architecture-guards.test.ts)）**：
   - 复用 `analyzeServerActionExports` 扫描全仓 `'use server'` 导出函数集合，断言与 `action-permission-matrix.ts` 精确相等；新增动作未登记或删除动作未清理时输出中文报错指引。
3. **真实 DB 权限笛卡尔矩阵测试（`tests/integration/permission-matrix.test.ts`）**：
   - 构建 8 种真实身份：`workspaceAdmin`（非项目成员）、`projectAdmin`、`projectMember`、`exitedMember`、`disabledUser`、`foreignUser`、`readOnlyToken`（`allowComments: false`）、`commentToken`（`allowComments: true`）；
   - 构建 3 种项目态：`activeProject`、`archivedProject`、`foreignProject`；
   - 对每个非 `public-auth` 权限档位选取代表性领域入口执行全矩阵断言（验证非成员统一返回 `not_found` 防止项目 ID 枚举、普通成员调管理员接口返 `forbidden`、只读令牌调写接口返 `forbidden`、归档项目常规写返 `conflict`、归档白名单操作如撤销令牌/恢复项目/删除项目正确放行），并在结束时调用 `assertDatabaseInvariants()`。

#### 1.5 只读脱敏与 `tests/`/`scripts/` 静态卫生守卫

在 [`tests/unit/architecture-guards.test.ts`](../../../tests/unit/architecture-guards.test.ts) 新增 3 项确定性守卫：

1. **全仓屏蔽注释零容忍扩面**：将 `scanForbiddenComments` 扫描范围从 `src/` 扩展至 `tests/` 与 `scripts/`（当前真实存量为 0；TS Scanner 仅扫描真实注释 token，不误报单测里的字符串样例）。
2. **测试卫生 AST 守卫**：扫描 `tests/**/*.{ts,tsx}`，① 禁止出现 `test.only` / `it.only` / `describe.only` 调用；② 禁止出现未在同/前一行附带原因注释的 `.skip(` 调用；③ 校验每个 `*.test.ts` 与 `*.spec.ts` 至少包含 1 处 `expect(`、`fc.assert(` 或已知断言辅助调用（如 `assertDatabaseInvariants` / `assertMatchesOpenApi`），防止提交空壳测试。
3. **只读层脱敏静态守卫**：TS AST 扫描 [`src/server/integrations/read-model.ts`](../../../src/server/integrations/read-model.ts)、[`src/server/integrations/mcp.ts`](../../../src/server/integrations/mcp.ts) 与 `src/app/api/v1/**/*.{ts,tsx}`：① 禁止在返回对象字面量属性名中出现 `email`、`login`、`passwordHash`、`password_hash`、`tokenHash`、`token_hash`、`secret`、`description`（显式白名单放行 `mcp.ts` 中 `server.registerTool(...)` 配置对象里的工具元数据 `description` 字段）；② 禁止在字符串/模板字面量中出现直接查询 `password_hash` 或 `token_hash` 的 SQL 片段。

---

### 阶段 2：增量变异猎杀、验证证据包与双角色验证流

#### 2.1 StrykerJS 增量变异测试

1. **新增 devDependencies**：`@stryker-mutator/core`、`@stryker-mutator/vitest-runner`（`10.x`）。
2. **新增配置与入口**：
   - `stryker.config.mjs`：配置 `testRunner: 'vitest'`、`checkers: []`（避免与 `next typegen` 冲突，类型已由 `npm run typecheck` 保障）、`incremental: true`、`incrementalFile: '.stryker-tmp/incremental.json'`、`reporters: ['clear-text', 'json']`、`jsonReporter: { fileName: 'test-results/mutation-report.json' }`、`tempDirName: '.stryker-tmp'`。
   - `scripts/mutate-diff.ts` 并在 [`package.json`](../../../package.json) 注册 `"test:mutate": "tsx scripts/mutate-diff.ts"`：
     - 参数：`--since <ref>`（默认优先取工作区未提交改动文件，若工作区干净则对比 `HEAD~1`）、`--files <csv>`（显式指定文件列表）、`--scope unit|integration`（默认 `unit`）、`--threshold <0-100>`（默认 `75`）；
     - `--scope unit`：筛选目标文件中属于纯单测覆盖范围的源码（`src/shared/**`、`src/lib/**`、纯 `src/server/**` 算法模块如 `capacity-math.ts`/`interpolation.ts`/`timezone.ts`/`template-definition.ts`/`cursor.ts` 及 `src/ui/**` 非 React 渲染纯逻辑模块），通过 Vitest `unit` project 并行运行；
     - `--scope integration`：针对 DB 相关 `src/server/**` 模块，强制设置 `concurrency: 1` 串行执行，并在启动前校验 `TEST_DATABASE_URL` 指向隔离 `kanban_test`；
     - 执行结束后解析 `test-results/mutation-report.json`，输出中文汇总（总变异体、击杀数、存活数、击杀率）及可直接交给 Verifier Agent 补测试的**存活变异体明细（文件路径:行号 + 变异器 + 原始/变异代码）**；若击杀率低于 `--threshold` 返回非 0 退出码。
3. **忽略产物**：在 [`.gitignore`](../../../.gitignore) 与 [`eslint.config.mjs`](../../../eslint.config.mjs) 的 `globalIgnores` 中追加 `.stryker-tmp/` 与 `reports/`。

#### 2.2 能力地图（`tests/capability-map.json`）与 CLI 测试探针

1. **能力地图（`tests/capability-map.json`）**：
   - 建立面向用户视角与 Agent 检索的 9 大能力域映射表：
     `auth-access`、`project-lifecycle`、`work-items-hierarchy`、`table-views`、`board-workflow`、`collaboration-comments`、`analytics-workload`、`readonly-api-mcp`、`cli-ops`。
   - 每个能力域声明：`name`（中文名）、`description`、`sourcePaths`、`unitTests`、`integrationTests`、`e2eTests`、`routes`、`seedScenario`。
   - 在 [`tests/unit/architecture-guards.test.ts`](../../../tests/unit/architecture-guards.test.ts) 新增守卫：① 地图中列出的所有路径必须在磁盘真实存在；② `tests/integration/*.test.ts` 与 `tests/e2e/*.spec.ts` 中每个测试文件均须至少归属 1 个能力域，防止新增功能脱离共享词汇表。
2. **场景造数与 CLI 测试探针**：
   - 新增 `tests/support/seed-scenarios.ts`，封装 3 套确定性场景造数（`default`、`complex-workspace`、`archived-project`），返回登录账号、项目 ID、迭代 ID、核心工作项 ID 等结构化句柄。
   - 新增 `scripts/cli/test-probe.ts`，并在 [`scripts/cli.ts`](../../../scripts/cli.ts) 注册测试库专属子命令：
     - `npm run cli -- test seed --scenario <default|complex-workspace|archived-project> [--json]`
     - `npm run cli -- test check-invariants [--json]`
   - **硬隔离红线**：`test` 子命令硬编码仅操作 `kanban_test`（复用 [`tests/support/setup-db.ts`](../../../tests/support/setup-db.ts) 的 `testDatabaseUrl()` 校验 + `pg_advisory_lock(821445)`），显式拒绝 `--target dev` 与 `--allow-dev-db` 参数（返回非 0 退出码与中文错误），并补充单测与集成测试验证隔离红线。

#### 2.3 结构化 PR 验证证据包（`npm run verify:evidence`）

新增 `scripts/verify-evidence.ts`、`tests/e2e/evidence.capture.ts`（采用 `.capture.ts` 而非 `.spec.ts`，避免被常规 `npm run test:e2e` 自动扫描拖慢日常测试），并在 [`package.json`](../../../package.json) 注册 `"verify:evidence": "tsx scripts/verify-evidence.ts"`。

支持参数：`--since <ref>`、`--skip-screenshots`、`--with-mutate`（可选附带运行 diff 变异测试）。

执行流程（全程绑定隔离 `kanban_test`，产物写入 `test-results/evidence/`）：

1. **变更影响定位**：基于 `git diff` 与 `tests/capability-map.json` 计算本次改动命中的能力域与关联测试集合。
2. **确定性门禁与数据采集**：
   - 运行 `npm run check`（记录单测与架构守卫结果）；
   - 运行核心集成验证（`permission-matrix.test.ts`、`query-budgets.test.ts`、`stateful-model.property.test.ts`、`api.test.ts`、`mcp.test.ts`），收集 DB 不变量违规数（须为 `0`）、权限矩阵覆盖用例数、OpenAPI 8/8 校验状态与 6 条核心读路径 SQL 条数 vs `queryCountMax` 对比表；
   - 如开启 `--with-mutate`，附带执行 `npm run test:mutate` 并记录变异击杀率。
3. **双视口视觉与无障碍留证**（未传 `--skip-screenshots` 时）：
   - 使用 `seed-scenarios.ts` 的 `complex-workspace` 初始化 `kanban_test` 并启动隔离测试 Web（复用 [`tests/support/fixtures.ts`](../../../tests/support/fixtures.ts) 的 `startTestWeb`）；
   - 驱动 Playwright 依次访问核心路由：`/login`、`/projects`、`/projects/<id>`（表格默认态与详情抽屉态）、`/projects/<id>?tab=board`、`/projects/<id>/stats`、`/workload`、`/my-tasks`；
   - 在桌面 `1280×800` 与窄屏 `390×844` 双视口下保存 PNG 截图至 `test-results/evidence/screenshots/`，同时记录横向溢出值（`scrollWidth - innerWidth`）与 `@axe-core/playwright` `critical/serious` 违规数（须为 `0`）。
4. **产物输出**：生成人类 2 分钟可读的中文验收文档 `test-results/evidence/summary.md` 与机读 `test-results/evidence/summary.json`。
5. **与 CI 的边界（设计裁决）**：本阶段不修改 [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml)，`verify:evidence` 与 `test:mutate` 作为本地与 Verifier Agent 的标准验收入口，保持现有 CI 快速且确定性运行。

#### 2.4 双角色验证工作流与 `AGENTS.md` 同步

1. 新增 [`docs/verification-workflow.md`](../../verification-workflow.md)（纳入 Git 版本管理），将“30% 实现 / 70% 验证”固化为 4 步标准流程：
   - **Step 1 规约与红灯（~15%）**：先定位 `tests/capability-map.json`、登记权限矩阵/OpenAPI 契约并写红灯测试；
   - **Step 2 Builder 最小实现（~30%）**：在 6 层 DAG 护栏内写最少代码使测试变绿并通过 `npm run check`；
   - **Step 3 独立 Adversarial Verifier（~35%）**：派发独立上下文 Subagent（仅传入规约 + `git diff` + 能力地图，不继承 Builder 推理），专门构造越权、归档态、并发、边界反例，并运行 `npm run test:mutate` 杀死存活变异体；
   - **Step 4 运行时证据交付（~20%）**：运行 `npm run verify` 与 `npm run verify:evidence`，以 `test-results/evidence/summary.md` 作为 PR 审阅证据。
2. 精简更新 [`AGENTS.md`](../../../AGENTS.md)（严格保持 `<= 50` 行）：补充 `npm run test:mutate`、`npm run verify:evidence`、`npm run cli -- test` 入口，以及 `docs/verification-workflow.md` 与 `tests/capability-map.json` 索引。

---

### 阶段 3：第一层架构低噪收紧

#### 3.1 消除同层运行时环并锁死全仓文件级无环

1. **打破现有 1 条环**：
   - 新增 `src/server/work-items/workflow-invariants.ts`：迁入 [`src/server/work-items/workflows.ts`](../../../src/server/work-items/workflows.ts) 中的 `typeDefaultsFrom` 与 `assertWorkflowInvariants`（仅依赖 `pg` 与 `@/shared/contracts`，零依赖 `projects/access.ts`）。
   - [`src/server/work-items/workflows.ts`](../../../src/server/work-items/workflows.ts) 改为从 `./workflow-invariants` 导入并 `export { assertWorkflowInvariants }`，对外导出完全兼容。
   - [`src/server/projects/clone.ts`](../../../src/server/projects/clone.ts) 改为从 `../work-items/workflow-invariants` 导入 `assertWorkflowInvariants`，彻底切断 `access.ts → clone.ts → workflows.ts → access.ts`。
2. **全仓文件级无环守卫**：
   - 在 [`tests/support/ts-ast.ts`](../../../tests/support/ts-ast.ts) 新增 `findFileRuntimeCycles(edges)`（对 `edges.filter((e) => !e.isTypeOnly)` 执行全图 Tarjan/DFS 环检测）；
   - 在 [`tests/unit/architecture-guards.test.ts`](../../../tests/unit/architecture-guards.test.ts) 升级 DAG 守卫，断言全仓 `src/**/*.{ts,tsx}`（含同层模块间）零运行时循环依赖，违规时输出完整环路径与中文拆分建议。

#### 3.2 写事务与锁原语收口

1. **新增受控事务原语（[`src/server/projects/access.ts`](../../../src/server/projects/access.ts)）**：
   - `withProjectWriteTx<T>(actor: Actor, projectId: Id, permission: 'write' | 'admin', run: (client: PoolClient) => Promise<T>, options?: { allowArchived?: boolean }): Promise<T>`：内部严格执行 `transaction` → `lockProject(client, actor, projectId, permission, options)` → `run(client)`；
   - `withWorkspaceWriteTx<T>(run: (client: PoolClient) => Promise<T>): Promise<T>`：内部严格执行 `transaction` → `lockWorkspace(client)` → `run(client)`；
   - `withWorkspaceAdminTx<T>(actor: Actor, run: (client: PoolClient) => Promise<T>): Promise<T>`：内部严格执行 `transaction` → `lockWorkspace(client)` → `requireWorkspaceAdmin(actor, client)` → `run(client)`。
2. **迁移调用点**：
   - 将标准项目写事务（`integrations/tokens.ts`、`projects/item-templates.ts`、`views/preferences.ts` 的 2 处视图写、`work-items/comments.ts`、`work-items/custom-fields.ts`、`work-items/rollover.ts`、`work-items/settings.ts`、`work-items/templates.ts` 的 `applyTemplate`、`work-items/workflows.ts`、`work-items/commands.ts`、`work-items/my-tasks.ts`）统一迁至 `withProjectWriteTx`；
   - 将标准工作区写事务（`accounts/admin.ts`、`projects/access.ts`、`projects/lifecycle.ts` 的 `setProjectArchived`/`deleteProject`、`reporting/capacity.ts`）统一迁至 `withWorkspaceWriteTx` / `withWorkspaceAdminTx`（保留 `accounts/admin.ts` 中 `setProjectMembership`/`addProjectMember` 先 `lockWorkspace` 再 `lockProject` 的防死锁顺序）。
3. **裸 `transaction()` 白名单 AST 守卫**：
   - 在 [`tests/arch/ratchet-baseline.json`](../../../tests/arch/ratchet-baseline.json) 新增 `rawTransactionWhitelist`：`["src/server/projects/access.ts", "src/server/accounts/auth.ts", "src/server/projects/lifecycle.ts", "src/server/views/preferences.ts", "src/server/work-items/templates.ts"]`；
   - 在 [`tests/unit/architecture-guards.test.ts`](../../../tests/unit/architecture-guards.test.ts) 新增守卫：禁止白名单外任何 `src/` 文件导入或调用 `transaction`，报错中文指引改用 `withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx`。

#### 3.3 开启 `noImplicitReturns` 与测试期核心 SQL 行结构校验

1. **开启 `noImplicitReturns`**：
   - 在 [`tsconfig.json`](../../../tsconfig.json) 开启 `"noImplicitReturns": true`；
   - 修复当前全仓仅有的 5 处告警：[`scripts/cli/tui.ts`](../../../scripts/cli/tui.ts#L28-L44)（2 处 `validate` 末尾补 `return undefined;`）、[`src/ui/item-detail/safe-markdown.tsx`](../../../src/ui/item-detail/safe-markdown.tsx#L39-L61)（`rawHtmlEnd` 末尾补 `return undefined;`）、[`src/ui/table/work-table.tsx`](../../../src/ui/table/work-table.tsx#L206)（`value()` 补齐默认兜底 `return null;`）、[`tests/unit/cli-server.test.ts`](../../../tests/unit/cli-server.test.ts#L63)（补齐返回路径）。
2. **测试期核心 SQL 行结构契约校验**：
   - 新增 `tests/support/sql-row-schemas.ts`（用 Zod 定义核心实体/视图返回结构：`ProjectRef`、`ProjectMember`、`WorkItem`、`Status`、`Iteration`、`CustomFieldDef`、`TableRow` 等核心字段类型与非空约束）与 `tests/integration/sql-row-contracts.test.ts`；
   - 在真实 PostgreSQL 上执行核心查询并逐行执行 Zod `parse`，确保数据库列类型/别名与 TypeScript 行定义严格对齐，防止迁移变更引发静默类型漂移，且对生产零性能开销。

---

## 5. 留给实现者的决策空间（Left to Builder）

以下实现细节无需再次请示，由实现计划与执行者按项目惯例决定：

- `tests/support/db-invariants.ts` 中 7 组 SQL 巡检的查询拆分粒度与 `InvariantViolation` 的错误格式化排版；
- `tests/integration/stateful-model.property.test.ts` 的具体 Arbitrary 权重分布与命令 shrink 细节；
- `scripts/mutate-diff.ts` 在目标 diff 没有任何可变异源码文件时的处理方式（建议输出中文提示并正常 `exit 0`，避免文档改动卡住流程）；
- `tests/e2e/evidence.capture.ts` 截图前的网络/动画稳定等待策略与 `summary.md` 的 Markdown 排版细节；
- `src/server/work-items/commands.ts` 中 `versioned()` 在接入 `withProjectWriteTx` 后是否改为接收已加锁的 `client` 辅助函数（确保不重复调用 `lockProject` 且保持乐观锁语义不变）。

---

## 6. 分阶段验收清单

| 阶段       | 验收标准                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **阶段 1** | `npm run check` 全绿；`assertDatabaseInvariants` 7 组检查与 `assertReadModelRedaction` 通过正反例单测/集成验证；`stateful-model.property.test.ts` 默认 `FUZZ_RUNS=12` 通过且支持 `FUZZ_SEED` 复现；`query-budgets.test.ts` 6 条核心读路径满足上限且 5→25 条 SQL 增量严格为 0；57 个 Action 与 `action-permission-matrix.ts` 1:1 对齐且 `permission-matrix.test.ts` 全绿；`tests/`/`scripts/` 屏蔽注释、`.only`/无因 `.skip`、只读脱敏静态守卫均通过负例验证；完整 `npm run verify` 绿灯。                                                                                                       |
| **阶段 2** | `npm run test:mutate -- --files src/shared/quick-filters.ts --scope unit` 成功产出 `test-results/mutation-report.json` 与中文存活清单；`tests/capability-map.json` 覆盖 9 大能力域且通过路径新鲜度守卫；`npm run cli -- test seed --scenario complex-workspace --json` 与 `check-invariants --json` 仅作用于 `kanban_test` 且拒绝 `--target dev`/`--allow-dev-db`；`npm run verify:evidence` 成功生成 `test-results/evidence/summary.md`、`summary.json` 及双视口 PNG 截图（a11y 0 严重违规）；`docs/verification-workflow.md` 落地且 `AGENTS.md` 保持 `<= 50` 行；完整 `npm run verify` 绿灯。 |
| **阶段 3** | 全仓 `src/**/*.{ts,tsx}` 运行时文件级依赖环数量为 0；`withProjectWriteTx` / `withWorkspaceWriteTx` / `withWorkspaceAdminTx` 落地且白名单外裸 `transaction()` 为 0；`tsconfig.json` 启用 `noImplicitReturns: true` 且 `npm run typecheck` 0 报错；`sql-row-contracts.test.ts` 全绿；完整 `npm run verify` 绿灯。                                                                                                                                                                                                                                                                                 |

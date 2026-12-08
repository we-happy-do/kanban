# 双角色高信任验证工作流（30% 实现 / 70% 验证）

> **核心原则**：AI 时代代码生成成本大幅下降，真正决定交付质量与长期吞吐量的是**验证密度**与**机器确定性拦截**。参考 [`docs/ts_ai_engineering_guide.md`](./ts_ai_engineering_guide.md) 与 [`docs/superpowers/specs/2026-12-08-high-trust-verification-system-design.md`](./superpowers/specs/2026-12-08-high-trust-verification-system-design.md)，本仓库将常规研发工作流固化为 **30% 实现 / 70% 验证** 的双角色闭环，以结构化验证证据替代低效的逐行代码猜测。

---

## 1. 算力与上下文分配总览

| 阶段                           | 承担角色                           | 精力占比 | 核心输入                                              | 关键产出与退出门槛                                                |
| :----------------------------- | :--------------------------------- | :------: | :---------------------------------------------------- | :---------------------------------------------------------------- |
| **Step 1：规约与红灯**         | 规约 / 测试先行                    | **~15%** | 需求说明、能力地图、OpenAPI / 权限矩阵                | 能力域定位、契约登记、可复现的红灯测试                            |
| **Step 2：Builder 最小实现**   | Builder（实现者）                  | **~30%** | 红灯测试、6 层单向架构护栏                            | 最小业务改动使测试变绿，且 `npm run check` 全绿                   |
| **Step 3：对抗验证与变异猎杀** | Adversarial Verifier（独立上下文） | **~35%** | 规约 + `git diff` + 能力地图（**隔离 Builder 推理**） | 越权/归档/并发/N+1 补充断言、`test:mutate` 达标、DB 0 违规        |
| **Step 4：全量门禁与证据交付** | Verifier / 交付门禁                | **~20%** | 全仓门禁脚本与结构化证据生成器                        | `npm run verify` 全绿 + `test-results/evidence/summary.md` 证据包 |

---

## 2. 四步标准作业程序（SOP）

### Step 1：规约与红灯测试（~15%）

在编写任何 `src/` 业务实现前，先用测试与契约锚定“完成”的客观定义：

1. **定位能力域（共享词汇表）**：查阅 [`tests/capability-map.json`](../tests/capability-map.json)（覆盖 `auth-access`、`project-lifecycle`、`work-items-hierarchy`、`table-views`、`board-workflow`、`collaboration-comments`、`analytics-workload`、`readonly-api-mcp`、`cli-ops` 9 大能力域），明确本次变更影响的源码、路由、测试文件与造数场景；新增集成或 E2E 测试文件必须至少归属 1 个能力域。
2. **契约与边界先行登记**：
   - 新增或修改 `'use server'` 动作：同步更新 `tests/support/action-permission-matrix.ts`（声明 `authTier`、`archivedPolicy`、`domainTarget`）。
   - 调整只读 REST 接口：先检查 [`docs/api/openapi.yaml`](./api/openapi.yaml) 与只读脱敏字段禁令（禁止返回 `email`、`login`、`passwordHash`、`tokenHash`、`secret`、`description`）。
   - 新增数据库迁移：只能在 `db/migrations/` 顺序追加 `NNN_*.sql`，并同步登记 SHA-256 至 `tests/arch/ratchet-baseline.json`。
3. **编写红灯测试与隔离造数**：先编写会因缺省实现而失败的单测、集成测试或 E2E 用例（建议包含权限负例、边界输入与 SQL 预算预期）。如需在本地 `kanban_test` 复现复杂场景，可执行：

   ```bash
   npm run cli -- test seed --scenario complex-workspace --json
   ```

---

### Step 2：Builder 最小实现（~30%）

Builder 只负责以最小改动让 Step 1 的红灯测试变绿，不提前妥协护栏：

1. **严守第一层架构边界**：遵守 6 层单向依赖（`lib / shared ← components/ui ← server ← actions ← ui ← app`），保持单文件 `<= 500` 行、零屏蔽注释（`eslint-disable` / `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`）、UI 使用 Tailwind v4 与 `--ws-*` 令牌、受保护写操作在事务内加锁且不违反 `statuses.category` 与管理员底线。
2. **禁止放宽门禁**：不得跳过测试、删除既有断言或修改棘轮上限来换取通过。
3. **通过内循环快检**：完成最小实现后立即执行：

   ```bash
   npm run check
   ```

   确保 `format:check`、`lint`、`typecheck`（`next typegen && tsc --noEmit`）与 `test:unit`（含 `architecture-guards.test.ts` 与 `css-layers.test.ts`）全部通过。

---

### Step 3：独立 Adversarial Verifier 与增量变异猎杀（~35%）

为避免“自己写代码自己写测试”的盲区，必须切换为**独立上下文**的 `Adversarial Verifier` 子代理（或独立审查会话）进行对抗性验证：

1. **强制上下文隔离**：向 Verifier 仅传入**原始需求/规约、`git diff`（或改动文件列表）与 `tests/capability-map.json`**；**严禁**把 Builder 的自述理由、实现辩解或推理过程带入 Verifier 上下文。
2. **四维对抗攻防清单**：
   - **越权与枚举防护**：跨项目访问是否统一返回 `not_found`（防止项目 ID 枚举）、普通成员调用管理员动作是否返回 `forbidden`、只读/评论令牌越权写是否被拒绝、已退出成员/停用账号/非同源请求是否被拦截。
   - **归档态与领域红线**：归档项目常规写操作是否返回 `conflict` 而白名单操作（恢复/删除/撤销令牌）正常放行；是否可能移除或停用最后一位有效工作区/项目管理员；两级父子层级是否允许自环或 3 层嵌套。
   - **并发、状态机与 N+1 性能**：乐观锁过期 `version` 是否返回 `conflict`；写事务加锁顺序是否一致；核心读路径（`listProjectCards`、`queryTable`、`queryBoard`、`getIterationAnalytics`、`getTeamWorkload`、`readListItems`）是否突破 `queryCountMax` 或在 5→25 条数据扩展时出现 SQL 增量 `> 0`。
   - **只读脱敏与契约**：`/api/v1/*` 与 `/api/mcp` 响应是否泄露登录名、邮箱、任务描述或凭据哈希。
3. **增量变异测试猎杀**：针对本次改动运行 StrykerJS diff 增量变异测试，定位“跑过代码但未能拦住故障”的弱断言：

   ```bash
   # 纯算法/工具/shared 模块（默认并行，击杀率阈值 75%）
   npm run test:mutate -- --scope unit --threshold 75

   # 数据库驱动的 src/server/** 模块（强制 concurrency: 1 串行隔离运行于 kanban_test）
   npm run test:mutate -- --scope integration --threshold 75
   ```

   检查输出的存活变异体明细（`文件路径:行号 + 变异器 + 原始/变异代码`）与 `test-results/mutation-report.json`，为非等价存活变异体补充精确断言直至击杀率达标。

4. **全局 DB 不变量与有状态模型检验**：在 `kanban_test` 上校验 7 组全局数据库红线；若改动涉及工作项状态机、层级或生命周期写命令，额外运行有状态 `fast-check` 模型检验：

   ```bash
   npm run cli -- test check-invariants --json
   FUZZ_RUNS=12 npm run test:integration -- tests/integration/stateful-model.property.test.ts
   ```

---

### Step 4：全量门禁与结构化证据交付（~20%）

1. **运行全量确定性门禁**：在停止本地 `npm run dev`（避免占用 `.next/dev/lock`）并确认 Node 24 LTS 后执行：

   ```bash
   npm run verify
   ```

   依次完成环境校验、`postgres-test` 就绪检查、`npm run check`、`npm run test:integration`、`npm run test:e2e` 与 `npm run build`。

2. **生成 PR 结构化验证证据包**：

   ```bash
   # 完整证据包（含 1280×800 与 390×844 双视口截图、axe-core 无障碍检查、SQL 预算、不变量与权限覆盖表）
   npm run verify:evidence

   # 若需同时纳入增量变异击杀率摘要
   npm run verify:evidence -- --with-mutate
   ```

   （若仅在无图形/非 UI 纯逻辑改动后快速核验数据门禁，可加 `--skip-screenshots`。）

3. **交付人工验收证据**：以生成的 `test-results/evidence/summary.md`（及配套 `summary.json`、`test-results/evidence/screenshots/*.png`）作为 PR 审阅核心依据，核对：
   - 总体结论为**通过**且 DB 全局不变量违规数为 `0`；
   - 权限矩阵与 OpenAPI `8/8` 端点 + MCP 校验全绿；
   - 6 条核心读路径 SQL 条数均 `<= queryCountMax`；
   - 双视口截图横向溢出 `0px`，`@axe-core/playwright` `critical / serious` 违规数为 `0`。
   - **产物隔离提醒**：`test-results/`、`.stryker-tmp/`、`reports/` 已被 `.gitignore` 忽略，**严禁**提交任何临时证据包或变异报告入库。

---

## 3. Adversarial Verifier Subagent 标准提示模板

派发独立上下文 Verifier Subagent 时，直接复用以下模板（仅替换 `{{...}}` 占位符）：

```markdown
你现在担任本项目的 **Adversarial Verifier（对抗性验证专家）**。
你的唯一职责是：在不继承实现者（Builder）任何推理假设的前提下，寻找漏洞、构造反例、猎杀弱测试，并给出可复现证据或直接补全强断言测试。

### 独立上下文输入

- 变更目标/规约：{{SPEC_OR_TASK_SUMMARY}}
- 本次变更范围（仅参考代码差异，不采信口头解释）：`git diff {{BASE_REF}}` / 文件清单：{{CHANGED_FILES}}
- 能力域索引：请先读取 `tests/capability-map.json` 定位受影响能力域与关联测试。

### 禁止事项

- 严禁修改 `tests/arch/ratchet-baseline.json` 放宽棘轮、严禁添加 `.skip` / `.only` 或屏蔽注释。
- 严禁连接或写入业务库 `kanban`；所有 DB 探针与集成验证仅允许作用于隔离测试库 `kanban_test`。

### 对抗验证执行清单

1. **越权与业务底线审查**：检查跨项目 `not_found` 防枚举、角色鉴权 `forbidden`、归档态 `conflict` 拒写与白名单放行、最后管理员保护、两级层级闭环、只读脱敏。
2. **补充破坏性/边界测试**：为你怀疑脆弱的路径编写可复现反例测试（单测或集成测试），并确认其能稳定捕获缺陷。
3. **运行增量变异测试**：
   - 对纯逻辑文件运行：`npm run test:mutate -- --since {{BASE_REF}} --scope unit --threshold 75`
   - 若涉及带 DB 的 `src/server/**` 模块，运行：`npm run test:mutate -- --since {{BASE_REF}} --scope integration --threshold 75`
   - 对输出的每个非等价存活变异体补充精确断言直至击杀。
4. **不变量与证据门禁**：
   - 运行 `npm run cli -- test check-invariants --json` 确认 `violations` 为空；
   - 运行 `npm run verify` 与 `npm run verify:evidence`（附 `--since {{BASE_REF}}`）。

### 输出要求

- 若发现真实缺陷：给出精确的文件路径:行号、复现命令或新增测试结果、以及根因说明。
- 若验证通过：汇报实测通过的命令范围、变异击杀率、DB 不变量违规数（0），以及 `test-results/evidence/summary.md` 的关键指标摘要。
```

---

## 4. 各阶段命令速查

| 阶段                  | 命令                                                                                                       | 用途与关键参数                                                                                                                                                          |
| :-------------------- | :--------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Step 1 造数**       | `npm run cli -- test seed --scenario <name> --json`                                                        | 在隔离 `kanban_test` 写入 `default` / `complex-workspace` / `archived-project` 场景；硬拦截 `--target dev` 与 `--allow-dev-db`                                          |
| **Step 2 内循环**     | `npm run check`                                                                                            | 依次执行 `format:check`、`lint`、`typecheck`、`test:unit`（含全量架构守卫与 CSS 层守卫）                                                                                |
| **Step 3 增量变异**   | `npm run test:mutate -- [--since <ref>] [--files <csv>] [--scope unit\|integration] [--threshold <0-100>]` | 基于 `stryker.config.mjs` 对变更文件执行增量变异测试；默认 `unit`、`threshold=75`；`integration` 强制串行并绑定 `kanban_test`；输出 `test-results/mutation-report.json` |
| **Step 3 DB 体检**    | `npm run cli -- test check-invariants [--json]`                                                            | 在隔离 `kanban_test` 上执行 7 组全局业务不变量 SQL 巡检，发现违规时返回非 0 退出码                                                                                      |
| **Step 3 状态机模糊** | `FUZZ_RUNS=12 npm run test:integration -- tests/integration/stateful-model.property.test.ts`               | 有状态 `fast-check` 随机命令序列测试，失败时输出 `FUZZ_SEED=<seed>` 确定性复现命令                                                                                      |
| **Step 4 全量门禁**   | `npm run verify`（或 `bash scripts/verify.sh --skip-build`）                                               | 校验 Node 24 与 `.next/dev/lock`，启动 `postgres-test` 并跑 `check` → `test:integration` → `test:e2e` → `build`                                                         |
| **Step 4 证据包**     | `npm run verify:evidence -- [--since <ref>] [--skip-screenshots] [--with-mutate]`                          | 生成 `test-results/evidence/summary.md`、`summary.json` 及 `1280×800` / `390×844` 双视口 PNG 截图与无障碍报告                                                           |

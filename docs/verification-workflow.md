# 按风险分级的内循环验证工作流

> **核心原则**：按改动风险匹配验证密度，拒绝一刀切重仪式感。参考 [`AGENTS.md`](../AGENTS.md) 与 [`docs/ts_ai_engineering_guide.md`](./ts_ai_engineering_guide.md)，现阶段采用**人工驱动 GitHub Issue → 内循环实现与验证 → 提交 PR 人工审核合并**的极简闭环。

---

## 1. 风险分级与验证档位

| 风险档位               | 适用范围                                                                               | 必过验证                                                                                                                         | 按需补充                                              |
| :--------------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- |
| **Tier A：常规小改动** | 文案修正、局部样式/UI 调整、单点 Bug 修复、纯文档或单模块测试补充                      | `npm run check` + 受影响的单测 / 集成 / E2E 定点用例；**若涉 UI/布局/样式改动，必补受影响路由双视口截图与视觉巡检**              | 非 UI 改动免截图                                      |
| **Tier B：高风险改动** | 鉴权与权限、数据库迁移、工作项状态机/层级、只读 API/MCP 契约、写事务与锁、跨层结构重构 | 红灯测试 → 最小实现 + `npm run check` → 独立上下文 Adversarial Verifier → `npm run verify`；**若涉 UI 必补双视口截图与视觉巡检** | DB 全局不变量、状态机模糊测试、高危纯算法原生变异测试 |

---

## 2. 标准作业流程

### Tier A：常规小改动（快反馈闭环）

1. **对齐 Issue**：由人工指定 GitHub Issue，简短确认受影响范围与边界。
2. **实现与定点验证**：在特性分支完成改动并补充/运行对应定点测试，执行 `npm run check` 全绿。
3. **提 PR 审核**：按逻辑整理干净 Commit，同步 `origin/main` 后提交 PR；**若改动触及 `src/ui/`、`src/components/ui/` 或页面布局/样式，必跑双视口截图、逐张视觉巡检并经 Gist 嵌入 PR 正文**。

### Tier B：高风险改动（完整对抗验证闭环）

1. **契约与红灯先行**：
   - 新增/修改 `'use server'` 动作：同步更新 `tests/support/action-permission-matrix.ts`；
   - 调整只读 REST 接口：同步更新 [`docs/api/openapi.yaml`](./api/openapi.yaml) 并严守脱敏底线；
   - 新增数据库迁移：在 `db/migrations/` 顺序追加 `NNN_*.sql` 并登记 SHA-256 至 `tests/arch/ratchet-baseline.json`；
   - 编写可复现红灯测试（覆盖权限负例、边界输入与 SQL 预算预期）。
2. **Builder 最小实现**：严守 6 层单向依赖、单文件 `<= 500` 行与零屏蔽注释，跑通 `npm run check`。
3. **独立上下文 Adversarial Verifier**：派发独立子代理（仅传入原始需求、`git diff` 与受影响目录，**不继承 Builder 推理假设**），重点攻防越权/防枚举、归档态拒写与白名单、最后管理员保护、乐观锁并发、防 N+1 SQL 预算与只读脱敏。
4. **全量门禁与提 PR**：停止本地 `npm run dev` 后执行 `npm run verify`；**若涉 UI 改动，必补双视口截图、逐张视觉巡检并经 Gist 嵌入 PR 正文**；整理 Commit 并同步 `origin/main` 后提交 PR，由人工审核合并。

---

## 3. PR 人类验收证据对照

按改动类型匹配验收证据（纯后端/文档改动免截图；**凡改动 `src/ui/`、`src/components/ui/` 或页面布局/样式，必须完成双视口截图与逐张视觉巡检并嵌入 PR**），便于人类 30 秒核对边界：

| 改动类型                    | 验收证据要求                                                                                                                                                                                                                                                                                          |
| :-------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **UI / 样式（涉 UI 必附）** | 运行 `npm run verify:evidence -- --screenshots-only --routes <slugs>`（或覆盖新增场景的等价采集），逐张视觉巡检 `1920×1080` / `1280×800` 双桌面视口截图（**涉交互态改动必须覆盖触发前/后真实状态，不能仅贴默认初始态**），经 `gh gist create` 上传后以 `<img>` 嵌入 PR 正文（禁提交 `test-results/`） |
| **状态机 / 生命周期**       | PR 正文贴 Mermaid `stateDiagram-v2` + 关键转移真值表（前置状态 × 动作/角色 → 结果/错误码/审计），附 `stateful-model` 与 `check-invariants` 摘要                                                                                                                                                       |
| **权限 / 鉴权**             | 贴 `tests/support/action-permission-matrix.ts` 变更摘要表（动作 × 角色 × 归档态策略）及 `permission-matrix` 负例结果                                                                                                                                                                                  |
| **只读 API / MCP**          | 贴 Before/After 脱敏响应 JSON 片段（突出不泄露邮箱/登录名/描述）与 `docs/api/openapi.yaml` 契约校验结果                                                                                                                                                                                               |
| **查询 / 性能**             | 贴 `tests/integration/query-budgets.test.ts` 的 SQL 次数前后对比表                                                                                                                                                                                                                                    |
| **CLI / 迁移 / 脚本**       | 贴 Before/After 真实终端输出片段与关键参数退出码表（如正常 `0`、参数错误 `2`、运行失败 `1`）                                                                                                                                                                                                          |

---

## 4. Adversarial Verifier Subagent 精简模板

```markdown
你现在担任本项目的 **Adversarial Verifier（对抗性验证专家）**。
你的唯一职责是：在不继承 Builder 任何推理假设的前提下，寻找漏洞、构造反例并补充强断言测试。

### 输入

- 变更目标/Issue：{{SPEC_OR_ISSUE_SUMMARY}}
- 变更差异：`git diff {{BASE_REF}}` / 文件清单：{{CHANGED_FILES}}

### 禁止事项

- 严禁放宽 `tests/arch/ratchet-baseline.json`、添加 `.only` 或屏蔽注释。
- 严禁连接或写入业务库 `kanban`；所有 DB 验证仅作用于隔离测试库 `kanban_test`。

### 对抗检查清单

1. **越权与业务底线**：跨项目 `not_found` 防枚举、角色鉴权 `forbidden`、归档态 `conflict` 拒写与白名单、最后管理员保护、两级层级闭环、只读脱敏。
2. **UI 交互反例（涉 `src/components/ui/`、`src/ui/` 或 `globals.css` 时必检）**：
   - 核对新封装/改动的三方原语（如 `@base-ui/react/*`）类型定义中的默认值（尤其是 `modal`、外部点击拦截与焦点归还），非阻塞浮层不得以默认全屏遮罩吞掉相邻控件点击；
   - 对并排浮层/下拉/菜单构造**跨触发器连续点击**反例（打开 A 后直接用真实鼠标坐标点击 B），并抽检交互触发器的计算样式（`cursor`、`:disabled`、`:focus-visible`）。
3. **补充反例测试**：对脆弱路径编写可复现测试并确认能稳定捕获缺陷。
4. **按需专项校验**：
   - DB 不变量：`npm run cli -- test check-invariants --json`
   - 状态机随机检验（涉写命令/状态机时）：`FUZZ_RUNS=12 npm run test:integration -- tests/integration/stateful-model.property.test.ts`
   - 核心纯算法变异测试（按需）：`npm run test:mutate -- -m <file>`
5. **最终门禁**：确认 `npm run verify` 全绿。

### 输出要求

- 发现缺陷：给出精确位置、复现命令与根因；
- 验证通过：简洁汇报实测通过的命令范围与关键指标，不逐文件复述实现细节。
```

---

## 5. 常用命令速查

| 用途                 | 命令                                                                                         | 说明                                                                                                                                                                                                                                   |
| :------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **内循环快检**       | `npm run check`                                                                              | `format:check` + `lint` + `typecheck` + `test:unit`（含架构与 CSS 守卫）                                                                                                                                                               |
| **PR Commit 卫生**   | `npm run check:pr-commits`                                                                   | 拦截过程前缀、脏 merge、本 PR 自修提交、≥ 3 个非独立提交与 > 5 个提交（`.husky/pre-push` 与 CI 自动执行）                                                                                                                              |
| **全量门禁**         | `npm run verify`（支持 `--skip-build`）                                                      | 校验 Node 24 与 `.next/dev/lock`，启库并跑 `check` → `build` → 集成 → E2E                                                                                                                                                              |
| **测试库造数**       | `npm run cli -- test seed --scenario <name> --json`                                          | 仅作用于 `kanban_test`（`default` / `complex-workspace` / `archived-project`）                                                                                                                                                         |
| **DB 不变量体检**    | `npm run cli -- test check-invariants [--json]`                                              | 在 `kanban_test` 上执行全库业务不变量巡检                                                                                                                                                                                              |
| **状态机模糊测试**   | `FUZZ_RUNS=12 npm run test:integration -- tests/integration/stateful-model.property.test.ts` | 有状态随机命令序列检验，失败输出 `FUZZ_SEED` 复现命令                                                                                                                                                                                  |
| **原生变异测试**     | `npm run test:mutate -- -m <file>`                                                           | 对高危纯逻辑文件按需运行原生 StrykerJS（默认仅跑 `tests/unit`；若遇顶层静态变异体误报可按需加 `--ignoreStatic`）                                                                                                                       |
| **汇总与双视口截图** | `npm run verify:evidence -- [--skip-screenshots] [--screenshots-only] [--routes <slugs>]`    | 产出简明 `test-results/evidence/summary.md` 与 `1920×1080` / `1280×800` 双桌面视口截图（内置 10 条路由含 `03-project-table-bulk` 与 `09-project-timeline`，支持交互前置钩子，涉 UI 必跑；`--routes` 不可与 `--skip-screenshots` 共用） |

---
title: 分层架构、机器守卫与棘轮基线
category: 工程与运维
summary: 信任倒金字塔治理原则、6 层单向依赖 DAG 与零运行时环、受控写事务与 Action 鉴权边界、以及全仓静态守卫与棘轮基线清单
---

# 分层架构、机器守卫与棘轮基线

## 信任倒金字塔与治理原则

- **确定性优先**（详见 [TypeScript AI 工程指南](../ts_ai_engineering_guide.md)）：按确定性由高到低投入工程精力——**确定性代码与架构 > 静态检查与测试 > 自动化验证 > 自然语言规范**。凡能沉降到类型系统、AST 守卫或脚本校验的约束，均由机器拦截并从 `AGENTS.md` 删减冗余口头提醒（[2026-12-07 @d9f2e90]）。
- **真踩坑再立规**：只把真实反复发生过的问题固化为机器守卫，同类风险只保留确定性最高的一道门禁；不维护手工文件路径台账，不为假设的远期编排造重型元设施（[2026-12-08 @d7d9ca4]）。
- **基线放宽须经用户同意**：修改或放宽 `tests/arch/ratchet-baseline.json`、守卫阈值、测试配置超时，或新增单用例超时/跳过前，必须先征得用户同意并在 PR 正文单独列出，优先修复根因（[2026-12-07 @d9f2e90]）。

## 6 层单向依赖 DAG 与零运行时环

全仓源码划分为 6 个严格单向依赖层（`lib / shared ← components/ui ← server ← actions ← ui ← app`），由 `eslint.config.mjs`（IDE 即时中文修复指引）与 TS Compiler API 全图依赖校验（`tests/support/ts-ast.ts`、`tests/unit/architecture-guards.test.ts`）双重锁死（[2026-12-07 @d9f2e90]、[2026-12-08 @d7d9ca4]）：

```mermaid
flowchart TD
  app["src/app (路由页面 + Route Handlers)"]
  ui["src/ui (业务视图组件)"]
  actions["src/actions ('use server' + session)"]
  server["src/server (领域逻辑 + SQL/事务)"]
  comp["src/components/ui (shadcn/ui 原语)"]
  shared["src/shared (纯类型 + Zod + 纯函数)"]
  lib["src/lib (基础工具 cn / dev-config)"]

  app --> ui & actions & server & comp & shared & lib
  ui --> actions & comp & shared & lib
  ui -. "仅 import type" .-> server
  actions --> server & shared
  server --> shared
  comp --> lib
```

- **绝对叶子层**：`src/shared/` 与 `src/lib/` 严禁导入任何其他业务层（含 `import type`）及 `next/*`、`react`、`pg`；`src/components/ui/` 仅允许导入 `src/lib/` 与原子 UI 包（`@base-ui/react`、`lucide-react` 等）。
- **框架无关服务层**：`src/server/` 仅允许导入 `src/shared/` 与 Node/DB 包，严禁导入 `next/*`、`react` 及上层目录（不用 `server-only` 包，确保 CLI 脚本与集成测试可直接导入）。
- **路由禁直连库**：`src/app/`、`src/ui/`、`src/components/` 严禁导入 `pg` 或 `@/server/db`（健康检查收口在 `src/server/health.ts`）。
- **全仓零运行时环与严格 TypeScript**：`findFileRuntimeCycles` 对全部 `src/**/*.{ts,tsx}` 运行时边做全图环检测，同层与跨层均要求零环（如将工作流不变量独立拆入 `src/server/work-items/workflow-invariants.ts` 打断 `access → clone → workflows → access` 环）；`tsconfig.json` 锁定 `strict: true`、`allowJs: false`、`noImplicitReturns: true`，且 `typecheck` 通过 `next typegen && tsc --noEmit` 清理 `.next/dev/types` 并由守卫校验 `tsconfig` 排除项同步（[2026-12-07 @d9f2e90]、[2026-12-08 @d7d9ca4]）。

## 写事务原语、Action 边界与 SQL 契约

- **受控写事务与加锁顺序**（`src/server/projects/access.ts`）：统一收口为 `withProjectWriteTx`（`transaction → lockProject`）、`withWorkspaceWriteTx`（`transaction → lockWorkspace`）与 `withWorkspaceAdminTx`（`transaction → lockWorkspace → requireWorkspaceAdmin`）。除 `tests/arch/ratchet-baseline.json` 的 `rawTransactionWhitelist`（`access.ts`、`auth.ts`、`lifecycle.ts`、`preferences.ts`、`templates.ts` 5 个特殊底层文件）外，AST 守卫禁止任何 `src/` 文件裸调 `transaction()`（[2026-12-08 @d7d9ca4]）。
- **`'use server'` 独占与双校验**：全仓 `'use server'` 指令仅允许出现在 `src/actions/` 内；所有受保护动作通过 `src/actions/session.ts` 的 `withProtectedAction` / `withProtectedForm` 执行，AST 守卫沿局部调用图校验每个导出函数均可到达 `requireSameOrigin()` 与 `requirePageActor()` / `requireBusinessActor()`（仅 `src/actions/auth.ts` 中 `signIn`、`changePasswordAction`、`signOut` 经 `serverActionActorWhitelist` 豁免登录态校验，但仍强制同源校验）（[2026-12-07 @d9f2e90]）。
- **Action 权限矩阵与错误映射**：所有 `'use server'` 导出函数必须 1:1 登记在 `tests/support/action-permission-matrix.ts`；`blocks_raw_zod_parse_in_server_actions` 禁止在 `src/actions/` 直接调用裸 Zod `.parse()`（须统一使用共享 `parse()` 返回规范 `DomainError`）（[2026-12-08 @d7d9ca4]）。
- **SQL 类型安全与行契约**：`blocks_untyped_case_parameter_branches_in_server_sql` 拦截服务端 SQL 中未显式类型标注的 `CASE` 参数分支；`tests/integration/sql-row-contracts.test.ts` 与 `tests/support/sql-row-schemas.ts` 在真实 PostgreSQL 上用 Zod 校验核心查询返回行结构（[2026-12-08 @d7d9ca4]）。

## 全仓机器守卫与棘轮基线清单

所有守卫均 100% 离线确定性执行，纳入 `npm run check`（`tests/unit/architecture-guards.test.ts` 与 `tests/unit/css-layers.test.ts` 并在 `.husky/pre-commit` 自动运行）：

| 守卫类别            | 核心规则与当前基线（`tests/arch/ratchet-baseline.json`）                                                                                   | 执行载体                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| **依赖与违禁包**    | 禁止 AntD/MUI/Chakra/Arco/Semi、CSS-in-JS、Prisma/TypeORM/Drizzle、Redux/Zustand、Framer Motion、`@tanstack/react-table`                   | `eslint.config.mjs` + 架构单测             |
| **迁移不可变**      | `db/migrations/*.sql` 序号从 `001` 连续递增、只增不改，全量登记 SHA-256（现至 `017`）；`pre-commit` 直接拦暂存区 `M/D`                     | 架构单测 + `.husky/pre-commit`             |
| **CSS 分层与棘轮**  | 仅允许 `src/app/globals.css` 以 `@layer legacy` 导入 10 个既有 CSS（行数只减不增），禁止组件零散导 CSS；静态 `CSSProperties` 仅限 3 处遗留 | `eslint.config.mjs` + CSS/架构单测         |
| **源文件行数棘轮**  | `src/**/*.{ts,tsx}` 默认上限 **500 行**，仅允许基线中 12 个存量超长文件不突破历史行数                                                      | 架构单测                                   |
| **逃生舱零存量**    | 全仓 `src/`、`tests/`、`scripts/` 注释中 `eslint-disable`、`@ts-ignore`、`@ts-expect-error`、`@ts-nocheck` 严格为 0                        | 架构单测（TS Scanner）                     |
| **只读契约与脱敏**  | [OpenAPI 契约](../api/openapi.yaml) 与 `src/server/integrations/read-model.ts` 操作集 1:1 对齐，封闭 Schema 由 Ajv 校验；禁返敏感键与字段  | 架构单测 + `tests/integration/api.test.ts` |
| **UI 原语默认安全** | `Select` / `DropdownMenu` 默认 `modal={false}` 防跨触发器死锁；`Positioner` 默认 `positionMethod="fixed"` 防裁切                           | 架构单测                                   |
| **测试与 CI 纪律**  | 单用例超时/跳过锁定在 `testTimeoutOverrides`；禁 `.only`；集成测试禁导 Playwright；CI 限 ≤ 20 Job、单 Job ≤ 3 分钟且缓存命中零 `apt`       | 架构单测                                   |

> 演进：[2026-12-18 @85322f1] 移除 `/api/mcp` 后，原「OpenAPI ↔ `read-model` ↔ MCP」三方对齐守卫收口为 OpenAPI ↔ `read-model.ts` 双方对齐；同时按「不维护手工文件路径台账」原则，早期 `tests/capability-map.json` 已下线。

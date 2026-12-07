# 高信任 AI 编程工程护栏全阶段改造设计

日期：2026-12-06  
基线：`dev` 分支（P0–P5 交付后，迁移至 `010_workload_capacity.sql`，10 个遗留 CSS 合计 7,723 行，TS/TSX 合计 29,098 行，`eslint-disable`/`@ts-ignore`/`@ts-expect-error`/`as any` 均为 0）  
方法论依据：[`docs/ts_ai_engineering_guide.md`](../../ts_ai_engineering_guide.md)（信任倒金字塔：确定性代码与架构 > 静态检查与测试 > 自动化验证 > 自然语言规范）

---

## 1. 背景、目标与取舍（Intent & Why）

### 现状痛点

本项目已有良好基础（`strict: true`、0 逃生舱、17 单测 + 20 集成测试 + 14 E2E 含无障碍门禁、Husky + CI 流程），但工程护栏呈“头重脚轻”状态——大量高价值红线仍停留在第四层自然语言（[`AGENTS.md`](../../../AGENTS.md)），尚未沉降到第一、二、三层：

1. **ESLint 护栏空白**：[`eslint.config.mjs`](../../../eslint.config.mjs) 仅使用默认 `eslint-config-next` + `prettier`，缺乏项目专属的依赖禁令与修复指引。
2. **`server ↔ ui ↔ app` 三角循环依赖**：
   - 6 个 `src/server/` 文件反向导入了 5 个 `src/ui/` 纯模块（`custom-field-view`、`board/model`、`table/hierarchy`、`view-config-schema`、`workflow-helpers`）；
   - 15 处 `src/ui/` 反向导入了 `src/app/`（动作模块与 `login/session`）；
   - 2 个 `'use server'` 模块散落在 `src/ui/` 目录内，[`src/app/api/health/route.ts`](../../../src/app/api/health/route.ts) 直接调用 `db.query`。
3. **存量技术债缺乏棘轮止血**：10 个遗留 `src/ui/**/*.css` 共 7,723 行、12 个超过 500 行的 TS/TSX 巨石文件（最大 1,017 行）、3 处静态 `CSSProperties` 样式表（10 个声明），极易被后续 AI 模仿扩写；历史 `db/migrations/*.sql` 不可变与 `'use server'` 同源/鉴权红线缺乏机器拦截。
4. **自动化验证偏样例、内循环入口分散**：排期/容量/插值/层级/查询解析等纯算法模块仅有手写样例测试；[`docs/api/openapi.yaml`](../../api/openapi.yaml) 与 `/api/v1/*` 实际响应缺少自动化契约校验；本地运行集成与 E2E 仍需多步手工操作。

### Goals（达成目标）

分 **3 个独立可合入、逐层加固的阶段**完成工程护栏体系建设：

- **阶段 1（零破坏快速止血）**：不引入新依赖、不调整业务模块路径，通过强化 ESLint 指导性报错 + TypeScript AST 架构单测 + 棘轮基线 + 统一内循环入口 `npm run check`，立即拦截高频 AI 翻车点。
- **阶段 2（理顺单向分层）**：抽离纯无副作用的 `src/shared/` 与集中承载所有 `'use server'` 的 `src/actions/`，彻底斩断 `server ↔ ui ↔ app` 循环依赖，并用 ESLint + TS 编译器 API 全图 DAG 校验物理锁死分层方向。
- **阶段 3（高价值验证闭环与文档沉降）**：引入 `fast-check` 对核心纯算法补充属性测试，引入 OpenAPI Schema 契约测试防止只读接口漂移，封装一键外循环验证入口 `npm run verify` 与 CI 失败证据归档，最后瘦身 [`AGENTS.md`](../../../AGENTS.md)。

### Non-Goals（明确不做）

- **不引入 `server-only` 包**：`scripts/bootstrap-admin.ts`、`reset-admin-password.ts`、`setup-admin-tui.ts` 及 Vitest 集成测试直接导入 `src/server/*`，引入 `server-only` 会破坏测试与 CLI 脚本，改由静态依赖边界检查承担。
- **不做全量 Branded IDs 与存量 `noUncheckedIndexedAccess`**：本仓 `Id = string` 遍布上百文件，全量改造噪音远高于收益；改为约定新增多 ID 函数优先使用命名参数对象（`{ projectId, itemId }`）。
- **不做 `style={{...}}` 总数计数棘轮**：核查全库 18 处 `style={{` 中 12 处为合法动态样式（进度条宽度、图表高度、动态色点），仅对遗留 `.css` 文件行数与静态 `CSSProperties` 声明做棘轮。
- **不做 CI 像素级视觉回归基线**：Linux CI 下字体与 SVG 渲染易引发高误报，保留现有 `@axe-core/playwright` 与 DOM/样式断言，仅在失败时归档 trace/screenshot。
- **不引入 ORM 或重写 7,723 行遗留 CSS / 巨石文件**：本轮建立棘轮止血与拆分护栏，不顺手大改存量业务实现与视觉样式。
- **不改变任何业务行为、数据库表结构或 `/api/v1/*`、`/api/mcp` 运行时响应格式**（阶段 3 仅允许补全 `docs/api/openapi.yaml` 既有 P0 对象 Schema 缺失的封闭约束，不改变任何接口返回值）。

### Anti-Goals（绝不可破坏的底线）

- 严禁降低现有 CI 门禁（`format:check`、`lint`、`typecheck`、`test`、`build`）的严格度，严禁跳过或弱化任何既有单测/集成/E2E 用例。
- 严禁架构测试依赖网络、数据库或 Git 远端分支历史（必须 100% 离线确定性执行，耗时控制在秒级）。
- 严禁在 ESLint/架构报错中只输出模糊错误码——每条阻断规则必须自带**中文根因说明与正确替代路径**，保证 Agent 触发后能直接自修。
- 严禁破坏 `scripts/*.ts` CLI 运维工具、Docker `standalone` 构建与备份恢复演练链路。

---

## 2. 路线方案对比（Approaches）

| 决策维度                            | 备选方案                                                                                                                                                                                                       | 选定方案与理由                                                                                                                                                                                                                          |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **阶段 1 静态守卫底座**             | A. 零新依赖：ESLint 9 内置 `no-restricted-imports` + TypeScript Compiler API 架构单测<br>B. 引入 `dependency-cruiser` + `@eslint-community/eslint-plugin-eslint-comments` 等多套插件                           | **选定 A（本设计建议）**：本仓已安装 `typescript` 5.9.3 与 Vitest，用 TS AST 写守卫零生态冲突、无额外依赖，且与既有 [`css-layers.test.ts`](../../../tests/unit/css-layers.test.ts) 风格统一。                                           |
| **历史迁移不可变检查**              | A. 在单测中校验提交入库的 SHA-256 校验清单 + 序号连续性<br>B. 在 CI 用 `git diff origin/main...HEAD` 检测变更                                                                                                  | **选定 A（本设计建议）**：[`ci.yml`](../../../.github/workflows/ci.yml#L16) 默认浅克隆且本地无 `origin/main` 同步保证；SHA-256 清单在本地 `npm run check`、pre-commit 和 CI 中 100% 确定性生效。                                        |
| **阶段 2 Server Actions 归口**      | A. 独立 `src/actions/` 层收纳全部 `'use server'` 与 `session.ts`<br>B. 保留在 `src/app/` 并通过 Props 逐层注入给 `src/ui/` 组件                                                                                | **选定 A（本设计建议）**：`ItemDetailDrawer` 被 3 个路由复用且嵌套 4 层子组件，Props 透传十几个回调噪音极大；独立 `src/actions/` 既零透传又形成严格无环 DAG，且让所有服务端写入口物理集中。                                             |
| **阶段 2 `ui → server` 依赖严格度** | A. 严禁运行时值导入；允许 `import type` 引用服务端读模型 DTO；双端运行时共享模块全部迁入 `src/shared/`<br>B. 连 `import type` 也完全禁止，把 15+ 报表/详情只读 DTO 全部抽壳搬入 `src/shared/`                  | **选定 A（本设计建议）**：`import type` 编译期完全擦除、零运行时耦合，避免把 `AnalyticsResult`/`WorkloadResult` 等查询返回值类型与查询文件强行拆离。                                                                                    |
| **阶段 2 边界校验工具**             | A. ESLint `no-restricted-imports`（IDE 实时提示）+ TS Compiler API 全图 DAG/环检测（`ts.resolveModuleName` 解析 `@/*` 与相对路径）<br>B. 引入 `eslint-plugin-boundaries` + `eslint-import-resolver-typescript` | **选定 A（本设计建议）**：`eslint-config-next` 16.4.6 已内置 `import` 插件，再叠 `eslint-plugin-boundaries` 与 TS resolver 易在 ESLint 9 flat config 下产生配置冲突；TS 编译器 API 原生识别 `import type` 与所有路径别名，100% 零误报。 |
| **阶段 3 OpenAPI 契约校验**         | A. 轻量 devDep `yaml` + `ajv` + `ajv-formats`，在集成测试直接加载 `docs/api/openapi.yaml` 校验真实响应<br>B. 引入 `openapi-typescript` 等代码生成器                                                            | **选定 A（本设计建议）**：不增加生成产物和额外构建步骤，直接以 [`openapi.yaml`](../../api/openapi.yaml) 为单一事实源在集成测试中做运行时校验。                                                                                          |

---

## 3. 全局约束（Global Constraints）

1. 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）；新增脚本须遵循 [`setup.sh`](../../../setup.sh#L32-L49) 的 `NODE24_BIN` / `fnm` 自动探测逻辑。
2. 所有规则报错文案、脚本文案与文档统一使用中文（与 `lang="zh-CN"` 一致）。
3. 阶段 1 **不新增任何 npm 依赖**；阶段 2 **不新增任何 npm 依赖**；仅阶段 3 允许新增 4 个纯开发测试依赖（`devDependencies`：`fast-check`、`yaml`、`ajv`、`ajv-formats`），严禁触碰 `dependencies`。
4. 禁止提交任何临时构建或测试产物（`.next*/`、`playwright-report/`、`test-results/`、`.env`）。
5. 每个阶段结束必须独立通过完整门禁：`npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

---

## 4. 分阶段详细设计

### 阶段 1：零破坏快速止血（内循环起步）

#### 1.1 健康检查收口

- 新增 `src/server/health.ts`，导出 `checkDatabaseHealth(): Promise<void>`（执行 `await db.query('select 1')`）。
- 修改 [`src/app/api/health/route.ts`](../../../src/app/api/health/route.ts) 调用 `checkDatabaseHealth()`，消除 `src/app/` 中唯一一处直接导入 `@/server/db` 的例外。

#### 1.2 强化 [`eslint.config.mjs`](../../../eslint.config.mjs)（指导性报错）

在保留现有 `next`、`ts`、`globalIgnores`、`prettier` 的基础上，新增 3 组按目录作用域生效的 `no-restricted-imports` 规则，每条 `message` 均含根因与替代路径：

1. **全仓违禁库拦截（`src/**/*.{ts,tsx}`）**：
   - `patterns` / `paths`：`antd`、`antd/*`、`@mui/*`、`@chakra-ui/*`、`@arco-design/*`、`@douyinfe/semi-ui`、`styled-components`、`@emotion/*`
   - 报错提示：`禁止引入带预设视觉体系的通用 UI 库或 CSS-in-JS 库；请使用 Tailwind CSS v4、--ws-* 令牌与 src/components/ui/* 原语。`
2. **禁止表现/路由层直连数据库（`src/app/**/*.{ts,tsx}`、`src/ui/**/*.{ts,tsx}`、`src/components/**/*.{ts,tsx}`）**：
   - 禁止导入 `pg`、`@/server/db`、`**/*server/db`
   - 报错提示：`禁止在路由或 UI 层直接访问数据库；请在 src/server/* 中封装领域查询或事务操作后调用。`
3. **禁止零散 CSS 导入（`src/app/**/*.{ts,tsx}`、`src/ui/**/*.{ts,tsx}`、`src/components/**/*.{ts,tsx}`，显式排除 `src/app/layout.tsx`）**：
   - 禁止导入 `*.css`、`./*.css`、`../*.css`
   - 报错提示：`禁止在页面或组件中零散导入 CSS；请使用 Tailwind v4 工具类，既有样式仅允许在 src/app/globals.css 的 @layer legacy 中集中导入。`

#### 1.3 架构守护单测与棘轮基线

新增：

- `tests/arch/ratchet-baseline.json`（集中存放存量上限与迁移 SHA-256 清单，变更在 PR Diff 中一目了然）
- `tests/unit/architecture-guards.test.ts`（纳入 `npm run test:unit`，零 DB、秒级完成），包含 7 项确定性守卫：

| 守卫项                                   | 精确规则与基线值                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 报错指引                                                                                                                             |
| :--------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **1. 迁移文件不可变与序号连续**          | 扫描 `db/migrations/*.sql`：① 文件名须符合 `^\d{3}_[a-z0-9_]+\.sql$` 且编号从 `001` 连续递增无跳号；② `ratchet-baseline.json` 中已登记的 `001`–`010`（共 10 个文件）不得删除且 SHA-256 必须完全一致；③ 新增编号文件须同步登记到清单中。                                                                                                                                                                                                                                                                                                          | 提示历史迁移只增不改；新增迁移后将其 SHA-256 写入 `tests/arch/ratchet-baseline.json`。                                               |
| **2. 遗留 CSS 棘轮**                     | 扫描 `src/**/*.css`：① 仅允许 `src/app/globals.css` 与 10 个已登记的 `src/ui/**/*.css`，禁止新增 `.css` 文件；② 每个遗留 CSS 文件行数不得超过基线（`workspace.css: 1026`, `app-shell.css: 601`, `table.css: 711`, `board.css: 839`, `item-detail.css: 1076`, `reporting.css: 1004`, `management.css: 457`, `my-tasks.css: 488`, `charts.css: 69`, `workload.css: 1452`）。                                                                                                                                                                       | 提示禁止新增手写 CSS 或扩大遗留 CSS；请使用 Tailwind v4 工具类；清理后可下调基线。                                                   |
| **3. 静态 `CSSProperties` 棘轮**         | 用 TS AST 统计 `src/` 中显式标注或引用 `CSSProperties` 的变量声明数（不含 `import` 语句）：仅允许已登记的 3 个文件且各文件数量不超过基线（`src/ui/table/saved-views.tsx: 6`, `src/ui/workspace/toast.ts: 3`, `src/ui/workspace/sortable-list.tsx: 1`），其他文件必须为 `0`。                                                                                                                                                                                                                                                                     | 提示禁止新增静态内联 `CSSProperties` 样式对象；请使用 Tailwind v4 工具类（仅单属性动态数值允许内联 `style={{ width }}`）。           |
| **4. 单文件行数棘轮**                    | 扫描 `src/**/*.{ts,tsx}`：默认上限 **500 行**；仅允许已登记的 12 个存量超长文件不超过当前基线（`workload-dashboard.tsx: 1017`, `work-table.tsx: 999`, `board.tsx: 968`, `workload.ts: 955`, `analytics.ts: 936`, `project-stats-dashboard.tsx: 916`, `chart-options.ts: 899`, `item-detail-editor.tsx: 891`, `toolbar.tsx: 802`, `activity-section.tsx: 579`, `queries.ts: 526`, `custom-fields-panel.tsx: 508`）。                                                                                                                              | 提示单个源码文件不宜超过 500 行；请按职责拆分子模块或子组件后再提交。                                                                |
| **5. 逃生舱零存量锁死**                  | 扫描 `src/**/*.{ts,tsx}` 的注释 token（通过 TS Scanner 遍历真实注释，避免字符串字面量误报）：禁止出现 `eslint-disable`、`@ts-ignore`、`@ts-expect-error`、`@ts-nocheck`（存量为 0，零容忍）。                                                                                                                                                                                                                                                                                                                                                    | 提示禁止用注释绕过类型或静态检查；请修复根因或调整类型建模。                                                                         |
| **6. `package.json` 依赖黑名单**         | 解析根目录 `package.json` 的 `dependencies` 与 `devDependencies`，拦截违禁通用 UI 库、CSS-in-JS 库（同 1.2 清单）及未经允许的重型状态/ORM 库（`prisma`、`@prisma/client`、`typeorm`、`drizzle-orm`、`redux`、`@reduxjs/toolkit`、`zustand`、`framer-motion`、`@tanstack/react-table`）。                                                                                                                                                                                                                                                         | 提示该依赖违反项目技术栈边界，禁止引入。                                                                                             |
| **7. `'use server'` 安全守卫（TS AST）** | 扫描 `src/**/*.{ts,tsx}` 中顶部含 `'use server'` 指令的文件，解析所有导出函数（`export async function` / `export const fn = ...`），沿文件内局部 helper 调用图（最多追踪 3 层函数调用，覆盖 `mutate`、`execute`、`withActor` 等本地封装）验证：① 每个导出函数必须可达 `requireSameOrigin()` 调用；② 每个导出函数必须可达 `requirePageActor()` 或 `requireBusinessActor()` 调用；③ 仅允许显式白名单记录豁免项：`src/app/auth-actions.ts` 的 `signIn`、`changePasswordAction`、`signOut`（豁免第 ② 条，但仍强制第 ① 条 `requireSameOrigin()`！）。 | 提示 Server Action 缺少同源或登录态校验；请通过受控封装调用 `requireSameOrigin()` 与 `requirePageActor()`/`requireBusinessActor()`。 |

#### 1.4 内循环快检与三道强制卡点闭环

- [`package.json`](../../../package.json) 新增脚本：
  - `"check": "npm run format:check && npm run lint && npm run typecheck && npm run test:unit"`
- [`.husky/pre-commit`](../../../.husky/pre-commit) 在保留 `lint-staged` 的同时追加秒级架构守卫单测：
  - `npx vitest run --project unit tests/unit/architecture-guards.test.ts tests/unit/css-layers.test.ts`（或 `npm run test:unit -- tests/unit/architecture-guards.test.ts tests/unit/css-layers.test.ts`）
  - 彻底打通“Agent 内循环 `npm run check` → 本地提交 `.husky/pre-commit` → 远端 CI”三道强制卡点，防止绕过 `npm run check` 直接提交破坏迁移、棘轮或安全边界的代码。
- [`ci.yml`](../../../.github/workflows/ci.yml) 的前 4 步可保持独立展示或先调用 `npm run check`（保持 `npm test` 含完整集成与 E2E，不削弱任何步骤）。

---

### 阶段 2：理顺单向分层（锁死架构边界）

#### 2.1 目标分层架构（严格无环 DAG）

重构后的目录职责与允许依赖方向如下（**未列出的跨层边一律禁止**）：

```mermaid
flowchart TD
    app["src/app (路由页面 + API Route Handlers)"]
    ui["src/ui (业务视图组件)"]
    actions["src/actions ('use server' 动作 + session 运行时)"]
    server["src/server (领域逻辑 + SQL/事务，零 next/* 依赖)"]
    comp["src/components/ui (shadcn/ui 原语)"]
    shared["src/shared (纯类型 + Zod Schema + 纯函数)"]
    lib["src/lib (基础工具 cn 等)"]

    app --> ui
    app --> actions
    app --> server
    app --> comp
    app --> shared
    app --> lib

    ui --> actions
    ui --> comp
    ui --> shared
    ui --> lib
    ui -. "仅 import type" .-> server

    actions --> server
    actions --> shared

    server --> shared

    comp --> lib
```

关键硬规则：

1. **`src/shared/` 与 `src/lib/` 是绝对叶子层**：禁止导入 `src/{app,ui,actions,server,components}`（含 `import type`），禁止导入 `next/*`、`react`、`pg`。
2. **`src/server/` 保持框架无关**：仅允许导入 `src/shared/` 与 Node/DB 包；**严禁导入 `src/ui/`、`src/app/`、`src/actions/`、`src/components/` 与 `next/*`、`react`**（连 `import type` 也不允许）。
3. **`src/actions/` 独占所有 `'use server'`**：全仓禁止在 `src/actions/` 之外的任何目录声明 `'use server'`；`src/actions/` 仅允许导入 `src/server/`、`src/shared/`、`next/*`。
4. **`src/ui/` 禁止接触路由与服务端实现**：严禁导入 `src/app/`（含 `import type`）；严禁对 `src/server/` 发起任何**运行时值导入**（仅允许 `import type` 消费只读查询返回 DTO）。
5. **`src/components/ui/` 保持纯净原语**：仅允许导入 `src/lib/`、第三方原子 UI 包（`@base-ui/react`、`lucide-react`、`sonner`、`react-day-picker`、`class-variance-authority`），禁止导入任何业务目录。
6. **`src/app/` 禁止直连 DB**：已由阶段 1 规则禁止导入 `pg` 与 `@/server/db`。

#### 2.2 抽离 `src/shared/`（斩断 `server → ui` 与 `actions → ui` 反向依赖）

建立 `src/shared/` 目录，迁移并收敛以下 9 个纯模块（**旧路径全部删除，不留双入口兼容壳**，同步更新 `src/` 与 `tests/` 所有导入路径）：

| 目标文件（`src/shared/`）        | 来源与职责                                                                                                                                                                                                                                                                                                                                                                         |
| :------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/contracts.ts`        | 原 `src/server/contracts.ts` 全文迁入（核心 ID/Scope/Enum/Error/parse）                                                                                                                                                                                                                                                                                                            |
| `src/shared/work-item-types.ts`  | 从 `src/server/work-items/types.ts` 抽离纯类型与 Zod Schema（`CustomField*`、`WorkItem*`、`Status`、`Iteration`、`fieldsSchema`、`versionSchema`、`sameScope`）及 `ItemProgress`（原在 `hierarchy.ts`）；DB 行映射（`WorkItemRow`、`workItemSelect`、`toWorkItem`、`scopeId`、`workItemFrom`）保留在 `src/server/work-items/types.ts` 并从 `@/shared/work-item-types` 引入所需类型 |
| `src/shared/view-config.ts`      | 合并原 `src/ui/workspace/view-config-schema.ts`、`src/ui/workspace/custom-field-view.ts` 以及原 `src/server/views/queries.ts` 中的纯 `TableRow` 类型定义                                                                                                                                                                                                                           |
| `src/shared/quick-filters.ts`    | 从 `src/server/views/quick-filters.ts` 抽离纯键定义、解析、归一化与格式化（SQL 子句构造 `appendQuickFilterClauses` 保留在 `src/server/views/quick-filters.ts`）                                                                                                                                                                                                                    |
| `src/shared/board-model.ts`      | 原 `src/ui/board/model.ts` 迁入                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/table-hierarchy.ts`  | 原 `src/ui/table/hierarchy.ts` 迁入                                                                                                                                                                                                                                                                                                                                                |
| `src/shared/workflow-helpers.ts` | 原 `src/ui/workspace/workflow-helpers.ts` 迁入                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/workspace-model.ts`  | 原 `src/ui/workspace/model.ts` 全文迁入（`WorkspaceTab`、`ScopeRedirectQuery`、`resolveScopeRedirect`、`formatIterationRange`、`countActiveFilters`；设计裁决：消除 `view-actions.ts → src/actions/project-views.ts` 对 `src/ui/` 的反向依赖，避免拆分 71 行小文件造成过度碎片化）                                                                                                 |
| `src/shared/reporting-types.ts`  | 从 `src/server/reporting/types.ts` 抽离纯常量与枚举（`categories`、`changeCategorySchema`、`ChangeCategory`）                                                                                                                                                                                                                                                                      |

> 注：同步更新 `tests/arch/ratchet-baseline.json` 中因路径变化导致的基线键名（如有）。

#### 2.3 统一 `src/actions/` 与极薄受控原语（斩断 `ui → app` 依赖）

1. **建立 `src/actions/session.ts`**（迁入原 `src/app/login/session.ts`），并新增 2 个极薄受控执行原语（不强行改变现有调用签名，仅收口重复的同源+鉴权+错误映射样板）：
   - `withProtectedAction<T>(run: (actor: UserActor) => Promise<T>, mapError: (error: DomainError) => T): Promise<T>`：强制先 `requirePageActor()` 再 `try { await requireSameOrigin(); return await run(actor); }`，捕获 `DomainError` 交给 `mapError`，非 `DomainError` 原样抛出。
   - `withProtectedForm(fallbackPath: string, run: (actor: UserActor) => Promise<string | void>): Promise<never>`：封装表单类 `redirect` / `notFound` 路径（替代散落各处的 `mutate` 样板）。
2. **迁入全部 12 个 `'use server'` 模块到 `src/actions/`**（并删除旧文件，更新全部导入）：
   - `src/app/auth-actions.ts` → `src/actions/auth.ts`
   - `src/app/admin/actions.ts` → `src/actions/admin.ts`
   - `src/app/my-tasks/actions.ts` → `src/actions/my-tasks.ts`
   - `src/app/workload/actions.ts` → `src/actions/workload.ts`
   - `src/app/projects/[projectId]/actions.ts` → `src/actions/project.ts`
   - `src/app/projects/[projectId]/view-actions.ts` → `src/actions/project-views.ts`
   - `src/app/projects/[projectId]/rollover-actions.ts` → `src/actions/project-rollover.ts`
   - `src/app/projects/[projectId]/settings/tokens/actions.ts` → `src/actions/project-tokens.ts`
   - `src/app/projects/[projectId]/settings/workflow-actions.ts` → `src/actions/project-workflows.ts`
   - `src/app/projects/[projectId]/settings/custom-field-actions.ts` → `src/actions/project-custom-fields.ts`
   - `src/ui/table/actions.ts` → `src/actions/table.ts`
   - `src/ui/item-detail/collaboration-actions.ts` → `src/actions/collaboration.ts`
3. 所有受保护动作（除 `src/actions/auth.ts` 3 个认证入口外）统一改用 `withProtectedAction` / `withProtectedForm`（或局部直接委托它们），并将阶段 1 的 `'use server'` 安全守卫升级为：**同时断言全仓 `'use server'` 文件必须位于 `src/actions/` 目录内**。

#### 2.4 锁死分层 DAG（ESLint + TS Compiler API 双重门禁）

1. **ESLint 实时拦截（[`eslint.config.mjs`](../../../eslint.config.mjs)）**：新增分目录 `no-restricted-imports`，提供 IDE 即时中文修复指引：
   - `src/shared/**` 禁止导入 `@/server/*`、`@/actions/*`、`@/ui/*`、`@/app/*`、`@/components/*`、`next/*`、`react`、`pg`；
   - `src/server/**` 禁止导入 `@/ui/*`、`@/app/*`、`@/actions/*`、`@/components/*`、`next/*`、`react`；
   - `src/ui/**` 禁止导入 `@/app/*`；
   - `src/components/ui/**` 禁止导入 `@/server/*`、`@/actions/*`、`@/ui/*`、`@/app/*`。
2. **TS Compiler API 全图边界与环检测（`tests/unit/architecture-guards.test.ts`）**：
   - 加载 `tsconfig.json` 配置，用 `ts.resolveModuleName` 解析 `src/**/*.{ts,tsx}` 中每一条静态 `import` / `export ... from`（同时覆盖 `@/*` 别名与任意相对路径 `../../...`）；
   - 严格区分 `isTypeOnly`（含 `import type { ... }` 与全为 `type` 修饰符的命名导入）与运行时导入；
   - 对照 2.1 DAG 矩阵逐边断言，违规时输出 `源文件路径 -> 目标文件路径（层级 -> 层级）+ 中文修复指引`；
   - 同时对层间依赖图（忽略允许的 `ui -.type.-> server`）做拓扑/环检测，确保全仓**零跨层循环依赖**。
3. **收紧 [`tsconfig.json`](../../../tsconfig.json)**：将 `"allowJs": true` 改为 `"allowJs": false`（全仓无 `.js` 业务源码，彻底阻止新增无类型 JS 文件）。

---

### 阶段 3：高价值验证闭环与文档沉降

#### 3.1 `fast-check` 纯算法属性测试

新增 devDependency `fast-check`，新增 `tests/unit/invariants.property.test.ts`（纳入 `npm run test:unit`，每项属性默认 `numRuns: 100`，总耗时 < 2s），覆盖 5 组核心业务不变量：

1. **容量与月周切分数学**（[`src/server/reporting/capacity-math.ts`](../../../src/server/reporting/capacity-math.ts)）：
   - 任意有效月份 `YYYY-MM`（2000–2099）：`computeMonthWeeks` 返回桶按时间连续覆盖 `[monthStart, monthEnd]`，各桶 `workdaysInMonth` 之和严格等于整月工作日总数；各周 `computeWeekCellCapacity` 之和在 `1e-9` 误差内等于 `monthCapacityDays`；
   - 任意起止日期区间：`computeIterationCapacityDays` 恒有限且 ≥ 0、`startsOn > endsOn` 时为 0、区间延长单调不减、按任意中间日期拆分为两段之和等于整段（误差 `1e-9`）；
   - 任意有限/非有限输入：`classifyLoadStatus` 严格满足 `< 0.8 -> available`、`[0.8, 1] -> healthy`、`> 1 -> overloaded`、`capacity <= 0 && assigned > 0 -> overloaded`。
2. **工期插值与工作日计算**（[`src/server/reporting/interpolation.ts`](../../../src/server/reporting/interpolation.ts)）：
   - `countWeekdays(a, b)` 恒为非负整数、区间可加；
   - `interpolateEstimateDays` 恒落在 `[0, estimateDays]`，对覆盖 `[startDate, dueDate]` 的任意互斥子区间求和等于 `estimateDays`（误差 `1e-9`）。
3. **两级父子层级重排**（`src/shared/table-hierarchy.ts` 的 `arrangeLeafHierarchy`，设计裁决：严格遵循“不改生产行为”非目标，拆分为合法前置条件与畸形输入韧性两组属性）：
   - **合法两级 DAG 输入（含孤儿父项）**：输出长度与 ID 多重集与输入完全一致（不丢行、不重复）；每个 `depth === 1` 行的 `parentId` 必然在输入中存在且紧随对应 `depth === 0` 父行；同级与顶层相对顺序保持不变；
   - **任意畸形输入（含自环 A→A、互环 A→B→A、≥3 级链）**：必然正常终止不死循环、不抛异常、输出中所有行均来自输入且 `depth` 合法（`0 | 1`）。
4. **视图配置与自定义字段过滤**（`src/shared/view-config.ts`、`src/shared/quick-filters.ts`）：
   - `parseQuickFilters(formatQuickFilters(keys))` 等于 `normalizeQuickFilters(keys)`（往返幂等）；
   - 任意合法 `ViewConfig` 经 `resolveEffectiveViewConfig` 处理后，结果不包含已禁用或未知的 `cf:*` 字段键，且自定义字段列数量不超过 `MAX_ENABLED_CUSTOM_FIELDS`。
5. **URL 查询参数解析韧性**（[`src/ui/workspace/query-parsers.ts`](../../../src/ui/workspace/query-parsers.ts)）：
   - 对任意随机字符串（含空串、超长串、特殊符号、Unicode）调用解析器均不抛异常且输出值落入合法枚举/默认值域。

#### 3.2 OpenAPI 3.1 契约与三方对齐校验

新增 devDependencies：`yaml`、`ajv`、`ajv-formats`。新增 `tests/support/openapi-validator.ts` 与在 [`tests/integration/api.test.ts`](../../../tests/integration/api.test.ts) 中新增契约验证用例：

1. **封闭 [`docs/api/openapi.yaml`](../../api/openapi.yaml) 既有 P0 响应 Schema（设计裁决）**：
   - 现状仅 P3/P4 新增的 `list_item_comments` 与 `get_iteration_analytics` 声明了 `additionalProperties: false`，其余 6 个早期端点及嵌套 DTO（`Project`、`Iteration`、`Page`、`WorkItem`、`Snapshot`、`MemberStats`、`Change`、`Person`、`Range`、`Count`）尚未封闭；
   - 本阶段在 [`docs/api/openapi.yaml`](../../api/openapi.yaml) 中补齐普通对象的 `additionalProperties: false` 与 `allOf` 组合响应/DTO 的 `unevaluatedProperties: false`（保留 `get_iteration_change_summary` 中 `counts` 与 `sources` 的合法字典 `additionalProperties` 定义），使规范本身与测试严格度一致，不改变任何接口运行时输出。
2. **三方接口清单 1:1 对齐校验**（可在 `architecture-guards.test.ts` 或 `api.test.ts` 执行）：
   - 解析 [`docs/api/openapi.yaml`](../../api/openapi.yaml) 中全部 `operationId`；
   - 断言其集合与 [`readInputs`](../../../src/server/integrations/read-model.ts#L40-L65) 的键集合、以及 [`src/server/integrations/mcp.ts`](../../../src/server/integrations/mcp.ts) 注册的 MCP 工具名集合完全一致（8 个操作 1:1 对齐）。
3. **响应 Schema 运行时校验**：
   - 使用 `ajv/dist/2020`（原生支持 OpenAPI 3.1 / JSON Schema 2020-12 的 `type: [string, 'null']` 与 `unevaluatedProperties: false`）+ `ajv-formats`（校验 `uuid`/`date`/`date-time`/`uri`），直接原样编译 [`docs/api/openapi.yaml`](../../api/openapi.yaml)；
   - 在集成测试中对全部 8 个 `/api/v1/*` 端点的 200 响应逐一执行 `assertMatchesOpenApi(operationId, body)`，确保任意未登记多余字段、字段类型漂移或漏写文档均在集成测试阶段被立即拦截。

#### 3.3 一键全量验证入口与 CI 失败证据归档

1. **新增 `scripts/verify.sh`**，并在 [`package.json`](../../../package.json) 注册 `"verify": "bash scripts/verify.sh"`：
   - 复用 [`setup.sh`](../../../setup.sh#L32-L49) 的 Node 24 探测与版本校验逻辑；
   - **提前探测 `.next/dev/lock` 冲突**：若存在正在运行的 `next dev` 占用锁（通过 `fuser`/`pgrep` 或读取锁文件检测活跃进程），立即以中文报错并提示先停止本地 `npm run dev`，避免 Playwright 启动卡死；
   - 自动执行 `docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`；
   - 在子环境加载 `.env.example`（不修改用户 `.env`），按顺序执行 `npm run check && npm run test:integration && npm run test:e2e && npm run build`；
   - 支持 `--skip-build` 可选参数（供开发阶段快速全测，默认跑完整流程）。
2. **增强 [`ci.yml`](../../../.github/workflows/ci.yml)**：
   - 保留所有既有门禁步骤；
   - 新增 `if: failure()` 的 `actions/upload-artifact` 步骤（固定 SHA 版本，与现有 `actions/checkout` / `actions/setup-node` 一致），上传 `test-results/` 与 `playwright-report/`（保留 7 天），支持 PR 审查直接查看失败 Trace 与截图。

#### 3.4 沉降与瘦身 [`AGENTS.md`](../../../AGENTS.md)

仅在阶段 1–3 所有机器守卫与全量测试全部通过后，对 [`AGENTS.md`](../../../AGENTS.md) 做精准瘦身（预计压缩 ~35% 篇幅）：

- **沉降移除**：删去冗长的违禁库枚举、手写 CSS 导入排查细则、手写 `requireSameOrigin` 重复说明，改为 1 行指向机器守卫（`npm run check` / `tests/unit/architecture-guards.test.ts` / `eslint.config.mjs`）。
- **新增保留**：
  1. 精简的 6 层依赖地图（`lib / shared ← components/ui ← server ← actions ← ui ← app`）；
  2. 双入口验证命令（内循环 `npm run check`、全量门禁 `npm run verify`）；
  3. 仍需人工/主观判断的不可编码约束（中文 UI 文案、`statuses.category` 领域语义、事务内加锁与防移除最后管理员、`/api/v1/*` 与 `/api/mcp` 只读与脱敏语义、生产 HTTPS 与恢复演练约定）。

---

## 5. 留给实现者的决策空间（Left to Builder）

以下实现细节无需再次请示，由实现计划与执行者按项目惯例决定：

- `tests/unit/architecture-guards.test.ts` 内部是否拆分辅助模块（如 `tests/support/ts-ast.ts`）以保持测试文件清晰可读；
- `tests/arch/ratchet-baseline.json` 的精确 JSON schema 键名组织方式（只要能清晰表达每类基线并在报错中指明具体文件与差值）；
- `src/actions/project.ts` 是否按领域进一步拆为 2 个更小文件（若迁移后仍在 500 行内则可直接整文件迁移，不强制拆分）；
- `scripts/verify.sh` 中对 `.next/dev/lock` 活跃进程的跨 Linux 发行版探测实现细节（优先使用无需额外安装的 `pgrep` / `lsof` / `/proc` 检查兜底）；
- `tests/support/openapi-validator.ts` 对 OpenAPI 3.1 `$ref` 预注册到 Ajv 的具体封装方式。

---

## 6. 分阶段验收清单

| 阶段       | 验收标准                                                                                                                                                                                                                 |
| :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **阶段 1** | `npm run check` 绿灯；`.husky/pre-commit` 同步执行 `lint-staged` 与两套架构单测（< 2s）；人工验证故意篡改一条旧迁移 / 在组件导 CSS / 新增 501 行文件 / 遗漏 `requireSameOrigin` 均会触发清晰中文报错；完整 CI 门禁全绿。 |
| **阶段 2** | `src/shared/` 与 `src/actions/` 落地；全仓 `server → ui`、`ui → app`、`ui → server(值)` 与 `'use server'` 越界均为 0；`allowJs: false` 下 `npm run check`、`npm test`、`npm run build` 全绿。                            |
| **阶段 3** | `invariants.property.test.ts` 5 组属性测试全绿；8 个 `/api/v1/*` 接口全部通过 `openapi.yaml` Ajv 校验且三方清单 1:1 对齐；`npm run verify` 一键跑通；`AGENTS.md` 瘦身完成且与代码事实 100% 一致。                        |

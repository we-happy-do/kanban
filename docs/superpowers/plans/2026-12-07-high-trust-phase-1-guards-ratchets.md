# 高信任 AI 编程工程护栏 · 阶段 1（零破坏快速止血）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在零新增 npm 依赖、零业务行为改动的前提下，落地健康检查 DB 收口、带中文修复指引的 ESLint 禁令、7 项 TypeScript AST 架构守卫与棘轮基线，以及 `npm run check` + `.husky/pre-commit` 本地强制卡点。

**Architecture:** 复用项目已安装的 ESLint 9、Vitest 与 `typescript` 编译器 API：在 `eslint.config.mjs` 通过按目录组合的 `no-restricted-imports` 拦截违禁 UI 库、表现层直连 DB 与零散 CSS 导入；在 `tests/support/ts-ast.ts` 封装 TS 源码/注释/调用图解析工具，由 `tests/unit/architecture-guards.test.ts` 读取 `tests/arch/ratchet-baseline.json` 执行 7 项离线确定性守卫，并将秒级架构单测接入 `npm run check` 与 `.husky/pre-commit`。

**Tech Stack:** TypeScript 5.9 (`typescript` Compiler API), ESLint 9 Flat Config, Vitest 5, Husky 9, Node.js 24 LTS

**Spec:** [`docs/superpowers/specs/2026-12-06-high-trust-ai-engineering-design.md`](../specs/2026-12-06-high-trust-ai-engineering-design.md)

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）。
- 所有规则报错文案、脚本文案与文档统一使用中文（与 `lang="zh-CN"` 一致）。
- 阶段 1 **不新增任何 npm 依赖**（严禁修改 `dependencies` 或 `devDependencies`）。
- 禁止提交 `.next*/`、`next-env.d.ts`、`*.tsbuildinfo`、`playwright-report/`、`test-results/`、`.env`。
- 每条阻断规则报错必须包含**中文根因说明与正确替代路径**；所有架构测试必须 100% 离线、无 DB/网络/Git 远端依赖。
- 阶段 1 结束必须独立通过完整门禁：`npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

## Review Focus

1. **ESLint 9 Flat Config 同名规则互相覆盖**：多个配置块都设置 `no-restricted-imports` 时，后者会覆盖前者导致违禁 UI 库或 `pg` 检查静默失效 → 在 Task 1 用 `ESLint#lintText` 对 3 类违禁代码做负向自测锁死。
2. **字符串字面量或正则中的 `eslint-disable` / `@ts-ignore` 误报**：如果用正则扫源码文本，测试文件或文档字符串会误触发；而 TS 注释扫描只识别真实注释 token → 在 Task 2 为 `scanSourceComments` 添加负向与正向单测验证。
3. **Server Action 通过局部 helper（如 `mutate`/`execute`/`withActor`）或 `export const fn = async () => ...` 间接调用鉴权**：朴素正则会漏检或误报 → 在 Task 3 用 TS AST 建立文件内调用图（最多 3 层追踪）并用合成源码用例验证“直调、间接 helper 封装、遗漏同源、遗漏 actor、白名单函数”五种分支。
4. **跨平台换行符（CRLF vs LF）导致迁移文件 SHA-256 或行数计算漂移**：直接按原始字节算 SHA-256 并按 `split(/\r?\n/)` 统计非空尾行（与 `wc -l` 行为一致，即末尾换行符不额外多计 1 行）→ 在 Task 2 的 `countFileLines` 与哈希助手中明确固化并测试。
5. **`.husky/pre-commit` 在 CI（`HUSKY=0`）或未暂存文件存在时的行为**：`pre-commit` 仅追加秒级架构单测（`architecture-guards.test.ts` + `css-layers.test.ts`），不启动 DB 或 `next dev`，确保本地提交在 2 秒内完成且不干扰 CI。

---

## File Structure

- Create: `src/server/health.ts` — 封装 `checkDatabaseHealth()`，承接健康检查 SQL 探测
- Modify: `src/app/api/health/route.ts` — 改调 `checkDatabaseHealth()`，消除路由层直连 `@/server/db`
- Modify: `eslint.config.mjs` — 组合式配置按目录 `no-restricted-imports` 规则（全部附中文修复指引）
- Create: `tests/support/ts-ast.ts` — 封装文件遍历、准确行数统计、TS AST 解析、真实注释扫描、`CSSProperties` 计数与 `'use server'` 导出函数调用图分析
- Create: `tests/arch/ratchet-baseline.json` — 登记 `001`–`010` 迁移 SHA-256、10 个遗留 CSS 行数、3 个 `CSSProperties` 文件上限、12 个超 500 行 TS/TSX 文件上限、依赖黑名单与 Server Action 鉴权白名单
- Create: `tests/unit/architecture-guards.test.ts` — 7 项架构守卫 + ESLint 规则生效负向验证 + TS AST 辅助自测
- Modify: `package.json` — 新增 `"check"` 脚本
- Modify: `.husky/pre-commit` — 追加架构守护单测，打通三道强制卡点

---

### Task 1: 健康检查收口与 ESLint 指导性禁令

**Files:**

- Create: `src/server/health.ts`
- Modify: `src/app/api/health/route.ts:1-10`
- Modify: `eslint.config.mjs:1-24`
- Test: `tests/unit/architecture-guards.test.ts` (首批 ESLint 规则验证用例)

**Interfaces:**

- Consumes: `db` from `@/server/db`
- Produces:
  - `checkDatabaseHealth(): Promise<void>` in `src/server/health.ts`
  - Merged `no-restricted-imports` flat-config rules in `eslint.config.mjs`

- [ ] **Step 1: 创建失败的 ESLint 规则自测用例**

在 `tests/unit/architecture-guards.test.ts` 中编写 4 个针对 `eslint.config.mjs` 的 programmatic ESLint 验证（使用已安装的 `eslint` 包中的 `ESLint` 类，在内存中执行 `lintText`）：

```ts
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

describe('ESLint 指导性架构禁令', () => {
  const eslint = new ESLint();

  async function lintSnippet(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages;
  }

  it('blocks_banned_ui_and_css_in_js_libraries_across_src', async () => {
    const msgs = await lintSnippet("import { Button } from 'antd';\nexport const x = Button;\n", 'src/ui/demo.tsx');
    expect(msgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/components/ui/*'))).toBe(
      true,
    );

    const styledMsgs = await lintSnippet(
      "import styled from 'styled-components';\nexport const s = styled;\n",
      'src/server/demo.ts',
    );
    expect(styledMsgs.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('blocks_db_and_pg_imports_in_app_ui_components_even_with_css_rule_active', async () => {
    const appMsgs = await lintSnippet("import { db } from '@/server/db';\nexport const q = db;\n", 'src/app/demo.ts');
    expect(appMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);

    const uiPgMsgs = await lintSnippet("import { Pool } from 'pg';\nexport const p = Pool;\n", 'src/ui/demo.ts');
    expect(uiPgMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);
  });

  it('blocks_scattered_css_imports_outside_app_layout', async () => {
    const uiCssMsgs = await lintSnippet("import './demo.css';\nexport const x = 1;\n", 'src/ui/demo.tsx');
    expect(uiCssMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('@layer legacy'))).toBe(
      true,
    );

    const layoutMsgs = await lintSnippet("import './globals.css';\nexport const x = 1;\n", 'src/app/layout.tsx');
    expect(layoutMsgs.filter((m) => m.ruleId === 'no-restricted-imports')).toEqual([]);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: FAIL（`no-restricted-imports` 未配置，3 个测试均断言失败）

- [ ] **Step 3: 抽离 `checkDatabaseHealth()` 并更新健康检查路由**

1. 新增 `src/server/health.ts`：导出 `export async function checkDatabaseHealth(): Promise<void>`，内部执行 `await db.query('select 1');`。
2. 修改 `src/app/api/health/route.ts`：将 `import { db } from '@/server/db'` 替换为 `import { checkDatabaseHealth } from '@/server/health'`，调用 `await checkDatabaseHealth()`。

- [ ] **Step 4: 更新 `eslint.config.mjs` 添加不互相覆盖的组合式 `no-restricted-imports` 规则**

在 `eslint.config.mjs` 中定义三组常量数组并通过辅助函数合并进**互不重叠的文件作用域**，避免 Flat Config 覆盖问题：

- `bannedLibraryPatterns`：`['antd', 'antd/*', '@mui/*', '@chakra-ui/*', '@arco-design/*', '@douyinfe/semi-ui', 'styled-components', '@emotion/*']`，message：`'禁止引入带预设视觉体系的通用 UI 库或 CSS-in-JS 库；请使用 Tailwind CSS v4、--ws-* 令牌与 src/components/ui/* 原语。'`
- `dbImportPatterns`：`['pg', 'pg/*', '@/server/db', '**/server/db']`，message：`'禁止在路由或 UI 层直接访问数据库；请在 src/server/* 中封装领域查询或事务操作后调用。'`
- `cssImportPatterns`：`['*.css', './*.css', '../*.css', '**/*.css']`，message：`'禁止在页面或组件中零散导入 CSS；请使用 Tailwind v4 工具类，既有样式仅允许在 src/app/globals.css 的 @layer legacy 中集中导入。'`

互斥作用域组合（均置于 `prettier` 之前）：

1. `files: ['src/server/**/*.{ts,tsx}', 'src/lib/**/*.{ts,tsx}']` → `[bannedLibraryPatterns]`
2. `files: ['src/app/layout.tsx']` → `[bannedLibraryPatterns, dbImportPatterns]`
3. `files: ['src/app/**/*.{ts,tsx}', 'src/ui/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}']`, `ignores: ['src/app/layout.tsx']` → `[bannedLibraryPatterns, dbImportPatterns, cssImportPatterns]`

- [ ] **Step 5: 验证测试与全仓 Lint 通过**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts && npm run lint`
Expected: 3 个测试 PASS，且全仓 `eslint .` 0 errors 0 warnings。

- [ ] **Step 6: 提交**

```bash
git add src/server/health.ts src/app/api/health/route.ts eslint.config.mjs tests/unit/architecture-guards.test.ts
git commit -m "chore: isolate health db probe and add guided eslint import guards"
```

---

### Task 2: TS AST 辅助、棘轮基线与 6 项核心静态守卫

**Files:**

- Create: `tests/support/ts-ast.ts`
- Create: `tests/arch/ratchet-baseline.json`
- Modify: `tests/unit/architecture-guards.test.ts`

**Interfaces:**

- Consumes: `typescript` (devDependency 5.9.3), `node:fs`, `node:path`, `node:crypto`
- Produces:
  - `listFiles(dir: string, predicate: (relPath: string) => boolean): string[]` in `tests/support/ts-ast.ts`（返回相对 `REPO_ROOT` 的 POSIX 路径，已按字典序排序）
  - `countFileLines(content: string): number` in `tests/support/ts-ast.ts`（与 `wc -l` 对齐：统计换行符数；非空且无尾换行时按行数统计）
  - `sha256File(absPath: string): string` in `tests/support/ts-ast.ts`
  - `scanForbiddenComments(filePath: string, content: string): Array<{ line: number; token: string }>` in `tests/support/ts-ast.ts`
  - `countCssPropertiesDeclarations(filePath: string, content: string): number` in `tests/support/ts-ast.ts`
  - `tests/arch/ratchet-baseline.json` 完整基线：
    ```json
    {
      "migrations": {
        "001_initial.sql": "bb041cdba2e35f63ede0c95529a0a3895f031906c1e76346da2a2ed8759f4d3d",
        "002_accounts_projects.sql": "d59bfc842146fbaeda4c13f0f2c7391c449f8e1fd61a6e789641934c362deb6c",
        "003_work_items.sql": "9f0bf8e3c516f43f335110a51b8cc81d3e41d164730a96d12d02b8de2a02bd25",
        "004_views_preferences.sql": "a97379ddb1eec7344e7b067d3c3115101a0e45e1aaef241f56803fde55e30b43",
        "005_tokens.sql": "2fb6857ff6752c232a668bdab4502fea5b7f21139b0d1c91184e1fd32fb18ddf",
        "006_status_colors.sql": "609d2108968987e4b44774fbb5ee5469feb3a476230ee3d2e49c443a31ffd670",
        "007_collaboration_workflows.sql": "6b800ddd0f1fd72ff8126086d4a5ff28891615c81148980d91fe1a3ad3ae2a2d",
        "008_hierarchy_fields.sql": "1dec0826c611f5534d02be514957a591316f2c7ea4c242f9ba042c2be421af89",
        "009_schedule_estimates.sql": "c7c42c7a161eee68496fc8e9129f129db49c330f30a3703c6c8b39fa9bc7fa5c",
        "010_workload_capacity.sql": "b8805bff54f16ab869166c2bf210f4236b17468fdc901fca7ca473b0a0c08bc4"
      },
      "legacyCssMaxLines": {
        "src/ui/workspace/workspace.css": 1026,
        "src/ui/shell/app-shell.css": 601,
        "src/ui/table/table.css": 711,
        "src/ui/board/board.css": 839,
        "src/ui/item-detail/item-detail.css": 1076,
        "src/ui/reporting/reporting.css": 1004,
        "src/ui/management/management.css": 457,
        "src/ui/my-tasks/my-tasks.css": 488,
        "src/ui/charts/charts.css": 69,
        "src/ui/workload/workload.css": 1452
      },
      "cssPropertiesMaxDeclarations": {
        "src/ui/table/saved-views.tsx": 6,
        "src/ui/workspace/toast.ts": 3,
        "src/ui/workspace/sortable-list.tsx": 1
      },
      "defaultMaxSourceLines": 500,
      "sourceFileMaxLines": {
        "src/ui/workload/workload-dashboard.tsx": 1017,
        "src/ui/table/work-table.tsx": 999,
        "src/ui/board/board.tsx": 968,
        "src/server/reporting/workload.ts": 955,
        "src/server/reporting/analytics.ts": 936,
        "src/ui/reporting/project-stats-dashboard.tsx": 916,
        "src/ui/charts/chart-options.ts": 899,
        "src/ui/item-detail/item-detail-editor.tsx": 891,
        "src/ui/table/toolbar.tsx": 802,
        "src/ui/item-detail/activity-section.tsx": 579,
        "src/server/views/queries.ts": 526,
        "src/ui/settings/custom-fields-panel.tsx": 508
      },
      "bannedPackages": [
        "antd",
        "@mui/material",
        "@mui/icons-material",
        "@chakra-ui/react",
        "@arco-design/web-react",
        "@douyinfe/semi-ui",
        "styled-components",
        "@emotion/react",
        "@emotion/styled",
        "prisma",
        "@prisma/client",
        "typeorm",
        "drizzle-orm",
        "redux",
        "@reduxjs/toolkit",
        "zustand",
        "framer-motion",
        "@tanstack/react-table"
      ],
      "serverActionActorWhitelist": {
        "src/app/auth-actions.ts": ["signIn", "changePasswordAction", "signOut"]
      }
    }
    ```

- [ ] **Step 1: 编写 6 项守卫与 TS AST 扫描边界测试（先红灯）**

在 `tests/unit/architecture-guards.test.ts` 追加测试组 `describe('仓库架构守卫与存量棘轮')`：

1. `locks_committed_migrations_sequence_and_sha256`：校验 `db/migrations/*.sql` 文件名符合 `^\d{3}_[a-z0-9_]+\.sql$`、编号从 `001` 严格连续、每个已登记文件存在且 `sha256File` 匹配、未登记的新迁移报错提示登记哈希。
2. `enforces_legacy_css_file_allowlist_and_line_ratchet`：校验 `src/**/*.css` 仅含 `src/app/globals.css` 与清单内 10 个文件，且每个遗留 CSS 行数 `<= legacyCssMaxLines[rel]`。
3. `enforces_static_css_properties_declaration_ratchet`：遍历 `src/**/*.{ts,tsx}`，校验 `countCssPropertiesDeclarations` 不超过 `cssPropertiesMaxDeclarations[rel] ?? 0`。
4. `enforces_source_file_line_ratchet`：遍历 `src/**/*.{ts,tsx}`，校验 `countFileLines` 不超过 `sourceFileMaxLines[rel] ?? defaultMaxSourceLines`。
5. `forbids_lint_and_type_suppression_comments_in_src`：校验所有 `src/**/*.{ts,tsx}` 的 `scanForbiddenComments` 结果为空；并补充纯函数自测验证注释中的 `// eslint-disable-next-line`、`/* @ts-ignore */` 会被检出，而字符串字面量 `"eslint-disable"` 不会被误报。
6. `blocks_banned_packages_in_package_json`：校验 `package.json` 的 `dependencies` 与 `devDependencies` 与 `bannedPackages`（及前缀 `@mui/`、`@chakra-ui/`、`@emotion/`）交集为空。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: FAIL（`tests/support/ts-ast.ts` 与 `tests/arch/ratchet-baseline.json` 尚不存在）

- [ ] **Step 3: 创建 `tests/support/ts-ast.ts` 与 `tests/arch/ratchet-baseline.json`**

1. 实现 `tests/support/ts-ast.ts`：
   - `countFileLines(content)`: 空串返回 `0`；否则将 `\r\n` 规范为 `\n`，若末尾是 `\n` 则去掉最后一个 `\n` 后按 `\n` 切分计数（与 `wc -l` 完全一致）。
   - `scanForbiddenComments(filePath, content)`: 使用 `ts.createScanner(ts.ScriptTarget.Latest, /* skipTrivia */ false, languageVariant, content)` 遍历 token，仅对 `ts.SyntaxKind.SingleLineCommentTrivia` 和 `ts.SyntaxKind.MultiLineCommentTrivia` 匹配 `/\b(eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|@ts-nocheck)\b/`，精准规避字符串字面量误报。
   - `countCssPropertiesDeclarations(filePath, content)`: 使用 `ts.createSourceFile` 遍历 AST，统计满足以下任一条件的 `ts.VariableDeclaration` 数量：显式类型注解中引用 `CSSProperties`（含 `React.CSSProperties`）或其初始化表达式含 `as CSSProperties` / `satisfies CSSProperties`（排除 `import` 语句）。
2. 创建 `tests/arch/ratchet-baseline.json`：写入实测精确的 10 个迁移 SHA-256、10 个遗留 CSS 行数、3 个 `CSSProperties` 声明上限、12 个超 500 行 TS/TSX 文件上限、`defaultMaxSourceLines: 500`、`bannedPackages` 与 `serverActionActorWhitelist`。

- [ ] **Step 4: 运行测试确认全部绿灯**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS（含 ESLint 测试与 6 项守卫全部通过）

- [ ] **Step 5: 提交**

```bash
git add tests/support/ts-ast.ts tests/arch/ratchet-baseline.json tests/unit/architecture-guards.test.ts
git commit -m "test: add architecture ratchet baselines and static source guards"
```

---

### Task 3: `'use server'` AST 安全守卫

**Files:**

- Modify: `tests/support/ts-ast.ts`
- Modify: `tests/unit/architecture-guards.test.ts`

**Interfaces:**

- Consumes: `tests/arch/ratchet-baseline.json` (`serverActionActorWhitelist`), `typescript` Compiler API
- Produces:
  - `hasUseServerDirective(sourceFile: ts.SourceFile): boolean` in `tests/support/ts-ast.ts`
  - `analyzeServerActionExports(filePath: string, content: string): Array<{ name: string; callsSameOrigin: boolean; callsActorGuard: boolean }>` in `tests/support/ts-ast.ts`

- [ ] **Step 1: 编写 `'use server'` AST 分析器的单元测试与全仓守卫断言（先红灯）**

在 `tests/unit/architecture-guards.test.ts` 追加：

1. `analyzes_server_action_direct_helper_and_missing_guards`（针对合成源码自测 5 种场景）：
   - 直接在 `export async function directOk()` 调用 `requirePageActor()` + `requireSameOrigin()` → `{ callsSameOrigin: true, callsActorGuard: true }`
   - 通过局部两层封装 `withActor` → `mutate` 调用的 `export async function wrappedOk()` → `{ callsSameOrigin: true, callsActorGuard: true }`
   - 箭头导出 `export const arrowMissingOrigin = async () => { await requirePageActor(); }` → `{ callsSameOrigin: false, callsActorGuard: true }`
   - 遗漏 actor 的 `export async function missingActor() { await requireSameOrigin(); }` → `{ callsSameOrigin: true, callsActorGuard: false }`
   - 未声明 `'use server'` 的文件 `hasUseServerDirective` 返回 `false`
2. `enforces_same_origin_and_actor_guards_on_all_use_server_exports`（全仓守卫）：
   - 扫描 `src/**/*.{ts,tsx}` 中 `hasUseServerDirective` 为真的全部文件（当前 12 个）；
   - 每个导出函数必须满足 `callsSameOrigin === true`（零豁免）；
   - 除 `serverActionActorWhitelist[rel]` 明确列出的函数名（`src/app/auth-actions.ts` 的 `signIn`、`changePasswordAction`、`signOut`）外，必须满足 `callsActorGuard === true`；
   - 报错文案明确指出违规文件路径、函数名与修复方式（调用 `requireSameOrigin()` 及 `requirePageActor()`/`requireBusinessActor()`）。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: FAIL（`hasUseServerDirective` / `analyzeServerActionExports` 尚未导出）

- [ ] **Step 3: 在 `tests/support/ts-ast.ts` 实现 `hasUseServerDirective` 与 `analyzeServerActionExports`**

算法要点（避免单文件漏检或误报）：

1. `hasUseServerDirective`：检查 `sourceFile.statements` 开头连续的 `ExpressionStatement` 是否包含值为 `'use server'` 的字符串字面量。
2. 收集文件内所有顶层具名函数声明（`function foo`）与顶层函数表达式变量（`const foo = (...) => ...` / `function(...)`），建立 `localFunctions: Map<string, ts.Node>`，同时标记带 `export` 修饰符或出现在 `export { foo }` 中的导出函数列表。
3. 对每个函数体递归收集直接调用的标识符名集合 `directCalls(node)`（支持 `foo(...)` 与 `obj.foo(...)` 的末段标识符）。
4. 沿 `localFunctions` 做 BFS/DFS（最大深度 3 层，带 `visited` 集合防自递归死循环）计算每个导出函数的可达调用集合 `reachableCalls`：
   - `callsSameOrigin = reachableCalls.has('requireSameOrigin') || reachableCalls.has('withProtectedAction') || reachableCalls.has('withProtectedForm')`
   - `callsActorGuard = reachableCalls.has('requirePageActor') || reachableCalls.has('requireBusinessActor') || reachableCalls.has('withProtectedAction') || reachableCalls.has('withProtectedForm')`
     （提前兼容阶段 2 的 `withProtectedAction` / `withProtectedForm` 受控原语名，避免阶段 2 迁移时测试逻辑割裂。）

- [ ] **Step 4: 运行测试确认通过**

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS（全仓 12 个 `'use server'` 文件共计 50 个导出动作全部通过校验）

- [ ] **Step 5: 提交**

```bash
git add tests/support/ts-ast.ts tests/unit/architecture-guards.test.ts
git commit -m "test: enforce same-origin and actor checks on all use-server exports via TS AST"
```

---

### Task 4: 统一快检入口 `npm run check`、`.husky/pre-commit` 闭环与全量验收

**Files:**

- Modify: `package.json:9-26`
- Modify: `.husky/pre-commit:1`

**Interfaces:**

- Consumes: `format:check`, `lint`, `typecheck`, `test:unit` in `package.json`
- Produces:
  - `npm run check` script in `package.json`
  - `.husky/pre-commit` running `lint-staged` + architecture unit guards

- [ ] **Step 1: 在 `package.json` 新增 `"check"` 脚本**

在 `package.json` 的 `scripts` 中新增：
`"check": "npm run format:check && npm run lint && npm run typecheck && npm run test:unit"`

- [ ] **Step 2: 升级 `.husky/pre-commit` 打通本地提交卡点**

将 `.husky/pre-commit` 更新为：

```sh
lint-staged
npm run test:unit -- tests/unit/architecture-guards.test.ts tests/unit/css-layers.test.ts
```

- [ ] **Step 3: 端到端运行本地快检与完整门禁（含集成测试、E2E 与生产构建）**

1. 运行 `npm run check`（期望 PASS，全部单测绿灯）
2. 运行 `sh .husky/pre-commit` 或在无暂存变更下验证架构守卫钩子耗时（期望 < 3s 且退出码 0）
3. 启动测试数据库并加载 `.env.example` 后运行完整门禁：
   - `docker compose -f compose.dev.yaml up -d --wait postgres-test`
   - `set -a; . ./.env.example; set +a`
   - `npm run check && npm run test:integration && npm run test:e2e && npm run build`
     Expected: 全部退出码 0，无任何回归。

- [ ] **Step 4: 提交**

```bash
git add package.json .husky/pre-commit
git commit -m "chore: add npm run check and wire architecture guards into pre-commit"
```

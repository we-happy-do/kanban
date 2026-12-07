# 高信任 AI 编程工程护栏 · 阶段 3（高价值验证闭环与文档沉降）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 5 组 `fast-check` 纯算法属性测试、封闭 `docs/api/openapi.yaml` 并启用 Ajv 2020-12 运行时契约校验与三方清单对齐、封装一键全量验证脚本 `scripts/verify.sh` 与 CI 失败证据归档，最后沉降瘦身 `AGENTS.md`。

**Architecture:** 引入 4 个纯开发测试依赖（`fast-check`、`yaml`、`ajv`、`ajv-formats`），在不改动生产逻辑的前提下把核心数学/层级/解析不变量与 `/api/v1/*` 公开契约全部变为机器自动校验；通过 `scripts/verify.sh` 收口本地多步验证流程并在 `.github/workflows/ci.yml` 失败时自动上传 Playwright trace/screenshot 证据；最后清理 `AGENTS.md` 中已被第 1–3 层机器接管的重复条款。

**Tech Stack:** `fast-check`, `yaml`, `ajv` (`ajv/dist/2020`), `ajv-formats`, Vitest 5, Playwright, Bash, GitHub Actions

**Spec:** [`docs/superpowers/specs/2026-12-06-high-trust-ai-engineering-design.md`](../specs/2026-12-06-high-trust-ai-engineering-design.md)（依赖阶段 1、2 已合入）

## Global Constraints

- 运行时锁定 Node.js 24 LTS（`engines.node: 24.x`）；`scripts/verify.sh` 须复用 `setup.sh` 的 `NODE24_BIN` / `fnm` 自动探测逻辑。
- 仅允许在 `devDependencies` 新增 `fast-check`、`yaml`、`ajv`、`ajv-formats` 4 个包，**严禁修改 `dependencies`**。
- **不改变任何生产业务行为或 `/api/v1/*`、`/api/mcp` 运行时响应格式**（`docs/api/openapi.yaml` 仅补齐 P0 对象 Schema 的封闭约束）。
- 所有报错文案、脚本文案与文档统一使用中文。
- 阶段 3 结束必须通过 `npm run verify` 完整闭环验收。

## Review Focus

1. **OpenAPI 3.1 `allOf` + `additionalProperties: false` 冲突**：若把 `additionalProperties: false` 加在 `Page`、`Range`、`Snapshot` 等被 `allOf` 组合的基础 Schema 上，Ajv 会直接拒绝组合体中其它分支声明的合法字段 → 仅在独立对象 Schema 加 `additionalProperties: false`，在 `allOf` 组合处加 `unevaluatedProperties: false`（`Change.before`/`after` 同样通过 `allOf: [{ $ref: '#/components/schemas/Snapshot' }], unevaluatedProperties: false` 封闭），并在 Task 2 中加入故意塞入多余字段的负向自测。
2. **Ajv 2020-12 对 OpenAPI 3.1 `format: uri` 与可空 `type: [string, 'null']` 的处理**：默认 `ajv`（Draft-07）不支持 `unevaluatedProperties` 和 `type: [string, 'null']`，必须使用 `ajv/dist/2020` 并挂载 `addFormats(ajv)`；本地 `http://127.0.0.1:xxxx/...` URL 须确认通过 `format: uri` 校验 → 在 Task 2 对 8 个真实集成接口响应全量验证。
3. **`arrangeLeafHierarchy` 在自环/互环/深链下不满足行数守恒**：严格按设计裁决拆分为“合法两级树（含孤儿父项）守恒与保序”和“恶意畸形输入必然终止、不抛错、输出合法”两组属性，绝不修改生产代码 → 在 Task 1 显式写明两个独立 generator。
4. **`scripts/verify.sh` 误判已停止的残留 `.next/dev/lock` 文件**：不能只检测文件存在，必须检测是否有活跃进程占用 `.next/dev/lock`（或 `next dev` 正在当前仓库运行），避免上次异常退出留下的孤儿锁文件误阻断 → 在 Task 3 使用 `fuser`/`lsof`/`pgrep` 检测活跃进程。
5. **瘦身 `AGENTS.md` 误删不可编码红线**：删减后必须保留中文文案约定、`statuses.category` 领域语义、事务内加锁与防移除最后管理员、只读 API/MCP 脱敏原则、迁移只增不改、生产 HTTPS 与恢复演练约定 → 在 Task 4 逐条核对后再提交。

---

## File Structure

- Modify: `package.json`（新增 4 个 `devDependencies` 与 `"verify"` 脚本）
- Create: `tests/unit/invariants.property.test.ts`（5 组 `fast-check` 纯算法属性测试）
- Modify: `docs/api/openapi.yaml`（补齐 6 个 P0 端点与相关 DTO 的封闭约束）
- Create: `tests/support/openapi-validator.ts`（基于 `yaml` + `ajv/dist/2020` + `ajv-formats` 的 OpenAPI 3.1 编译与校验器）
- Modify: `tests/unit/architecture-guards.test.ts`（新增 OpenAPI ↔ `readInputs` ↔ MCP 工具三方 1:1 对齐守卫与校验器负向自测）
- Modify: `tests/integration/api.test.ts`（对全部 8 个 `/api/v1/*` 端点的 200 响应接入 `assertMatchesOpenApi`）
- Create: `scripts/verify.sh`（一键外循环全量验证脚本）
- Modify: `.github/workflows/ci.yml`（失败时上传 `test-results/` 与 `playwright-report/` artifact）
- Modify: `AGENTS.md`（沉降已被机器执行的条款，更新分层地图与双入口命令）

---

### Task 1: 引入 `fast-check` 并编写 5 组纯算法属性测试

**Files:**

- Modify: `package.json` (`devDependencies`)
- Create: `tests/unit/invariants.property.test.ts`

**Interfaces:**

- Consumes:
  - `computeMonthWeeks`, `computeWeekCellCapacity`, `computeIterationCapacityDays`, `classifyLoadStatus` from `@/server/reporting/capacity-math`
  - `countWeekdays`, `interpolateEstimateDays`, `round2` from `@/server/reporting/interpolation`
  - `monthBounds`, `addUtcDays` from `@/server/reporting/timezone`
  - `arrangeLeafHierarchy` from `@/shared/table-hierarchy`
  - `resolveEffectiveViewConfig`, `parseCustomFieldKey`, `MAX_ENABLED_CUSTOM_FIELDS`, `defaultView`, `type ViewConfig`, `type TableRow` from `@/shared/view-config`
  - `parseQuickFilters`, `formatQuickFilters`, `normalizeQuickFilters`, `quickFilterKeys` from `@/shared/quick-filters`
  - `statsQueryParsers`, `workloadQueryParsers`, `myTasksQueryParsers`, `workspaceQueryParsers` from `@/ui/workspace/query-parsers`
- Produces: `tests/unit/invariants.property.test.ts`（5 组属性测试，每项 `numRuns: 100`）

- [ ] **Step 1: 安装 `fast-check`（devDependency）**

Run: `npm install -D fast-check`
Expected: 仅更新 `package.json` 的 `devDependencies` 与 `package-lock.json`；`dependencies` 不变。

- [ ] **Step 2: 编写 5 组属性测试文件 `tests/unit/invariants.property.test.ts`**

在 `tests/unit/invariants.property.test.ts` 实现以下 5 个 `describe` 块（默认 `{ numRuns: 100 }`）：

1. **容量与月周切分数学（`capacity-math`）**：
   - 任意年月 `year ∈ [2000, 2099], month ∈ [1, 12]` 与 `monthCap ∈ [0, 31]`：
     - `buckets = computeMonthWeeks(ym)` 非空、`buckets[0].clippedStart === monthStart`、`buckets.at(-1)!.clippedEnd === monthEnd`、相邻桶 `addUtcDays(prev.clippedEnd, 1) === next.clippedStart`；
     - `sum(b.workdaysInMonth) === countWeekdays(monthStart, monthEnd)`；
     - `sum(computeWeekCellCapacity(monthCap, totalWorkdays, b.workdaysInMonth))` 与 `monthCap` 差值 `< 1e-9`。
   - 任意排序三日期 `d1 <= d2 <= d3`（同 2 年窗口内）与恒定/分月容量查表：
     - `computeIterationCapacityDays(d3, d1, lookup)` 在 `d3 > d1` 时恒为 `0`；
     - `computeIterationCapacityDays(d1, d2, lookup) <= computeIterationCapacityDays(d1, d3, lookup) + 1e-9`（单调不减）；
     - 若 `d1 <= d2 < d3`，`computeIterationCapacityDays(d1, d2, lookup) + computeIterationCapacityDays(addUtcDays(d2, 1), d3, lookup)` 与 `computeIterationCapacityDays(d1, d3, lookup)` 差值 `< 1e-9`（区间可加）。
   - 任意有限数 `assigned`、`capacity`（含 `0`、负数、`null`、`NaN`）：验证 `classifyLoadStatus` 状态分区与空值语义精确成立。
2. **工期插值与工作日计算（`interpolation`）**：
   - 任意日期对 `a <= b <= c`：`countWeekdays(a, b) >= 0` 且为整数；若 `b < c`，`countWeekdays(a, b) + countWeekdays(addUtcDays(b, 1), c) === countWeekdays(a, c)`。
   - 任意区间 `startDate <= mid < dueDate` 与 `estimateDays ∈ [0, 500]`：
     - 两段插值 `days` 均落于 `[0, estimateDays + 1e-9]`；
     - `interpolateEstimateDays(item, startDate, mid).days + interpolateEstimateDays(item, addUtcDays(mid, 1), dueDate).days` 与 `estimateDays` 差值 `< 1e-9`；
     - `round2` 永不返回 `-0` 或 `NaN`。
3. **两级父子层级重排（`arrangeLeafHierarchy`）**：
   - **合法两级 DAG（含孤儿父项）**：随机生成父行、挂在父行下的子行、挂在缺失父 ID 下的孤儿行并随机打乱：
     - `result.length === input.length` 且 ID 多重集完全相等；
     - 每个 `depth === 1` 行的 `parentId` 必然在输入中存在，且结果中紧接在对应 `depth === 0` 父行块内；
     - 顶层行之间、同一父行下子行之间的相对顺序与输入一致。
   - **任意畸形输入（含自环 `A→A`、互环 `A→B→A`、3 级链 `A→B→C`）**：
     - 不抛异常、正常终止、`result.length <= input.length`、每行 `id` 均来自输入且 `depth === 0 || depth === 1`。
4. **视图配置与快捷筛选（`view-config` & `quick-filters`）**：
   - 任意 `QuickFilterKey[]`：`parseQuickFilters(formatQuickFilters(keys))` 严格等于 `normalizeQuickFilters(keys)`。
   - 任意随机自定义字段定义列表（含禁用项）与含有效/禁用/未知 `cf:*` 的 `ViewConfig`：`resolveEffectiveViewConfig` 结果中所有 `cf:*` 均属于已启用定义（且 `parseCustomFieldKey` 返回非空小写 UUID），且结果中自定义字段列总数 `<= MAX_ENABLED_CUSTOM_FIELDS`。
5. **URL 查询参数解析韧性（`query-parsers`）**：
   - 对任意 `fc.string()`（含空串、非法 JSON、特殊符号、Unicode）逐一调用 `workspaceQueryParsers`、`statsQueryParsers`、`workloadQueryParsers`、`myTasksQueryParsers` 中每个 parser 的 `.parse(raw)`，断言永不抛异常且枚举类 parser 输出仅为 `null` 或合法枚举成员。

- [ ] **Step 3: 运行属性测试并检查耗时**

Run: `npm run test:unit -- tests/unit/invariants.property.test.ts`
Expected: PASS，总耗时 < 2s。

- [ ] **Step 4: 提交**

```bash
git add package.json package-lock.json tests/unit/invariants.property.test.ts
git commit -m "test: add fast-check property-based invariant tests for core pure modules"
```

---

### Task 2: 封闭 `docs/api/openapi.yaml` 并落地 OpenAPI 3.1 契约校验与三方对齐

**Files:**

- Modify: `package.json` (`devDependencies`: `yaml`, `ajv`, `ajv-formats`)
- Modify: `docs/api/openapi.yaml`
- Create: `tests/support/openapi-validator.ts`
- Modify: `tests/unit/architecture-guards.test.ts`
- Modify: `tests/integration/api.test.ts`

**Interfaces:**

- Consumes: `docs/api/openapi.yaml`, `readInputs` from `@/server/integrations/read-model`, `src/server/integrations/mcp.ts`
- Produces in `tests/support/openapi-validator.ts`:
  - `loadOpenApiDocument(): Record<string, unknown>`
  - `listOpenApiOperationIds(): string[]`
  - `validateOpenApiResponse(operationId: string, payload: unknown): { valid: boolean; errors: string[] }`
  - `assertMatchesOpenApi(operationId: string, payload: unknown): void`

- [ ] **Step 1: 安装 `yaml`、`ajv`、`ajv-formats`（devDependencies）**

Run: `npm install -D yaml ajv ajv-formats`
Expected: 仅更新 `devDependencies` 与 `package-lock.json`。

- [ ] **Step 2: 封闭 `docs/api/openapi.yaml` 既有 P0 响应 Schema**

严格遵循 JSON Schema 2020-12 组合规则（**不在被 `allOf` 引用的基类 `Page`/`Range`/`Snapshot` 上加 `additionalProperties: false`**）：

1. 独立对象 Schema 补加 `additionalProperties: false`：
   - `paths./projects.get.responses['200']` 响应对象
   - `paths./projects/{projectId}/iterations.get.responses['200']` 响应对象
   - `components.schemas.Project`
   - `components.schemas.Iteration`
   - `components.schemas.IterationScope`
   - `components.schemas.Scope` 的 `backlog` 分支对象
   - `components.schemas.Person`
   - `components.schemas.Change` 及其内联 `properties.item`
   - `components.schemas.Count`
   - `components.schemas.MemberStats` 及其 `members.items` 对象
2. `allOf` 组合 Schema 补加 `unevaluatedProperties: false`（与 `allOf` 同级）：
   - `paths./projects/{projectId}/items.get.responses['200']` 响应 schema
   - `paths./projects/{projectId}/changes.get.responses['200']` 响应 schema
   - `paths./projects/{projectId}/iterations/{iterationId}/change-summary.get.responses['200']` 响应 schema（保持 `counts` 与 `sources` 各自的合法字典 `additionalProperties` 不变）
   - `components.schemas.WorkItem`
   - `components.schemas.Change.properties.before`（非 null 分支用 `{ allOf: [{ $ref: '#/components/schemas/Snapshot' }], unevaluatedProperties: false }`）与 `properties.after`（同上）

- [ ] **Step 3: 编写三方对齐守卫与验证器负向单测（先红灯）**

在 `tests/unit/architecture-guards.test.ts` 追加：

1. `aligns_openapi_operations_with_read_model_and_mcp_tools`：
   - 断言 `listOpenApiOperationIds().sort()` 严格等于 `Object.keys(readInputs).sort()`；
   - 扫描 `src/server/integrations/mcp.ts` 确认 MCP 工具注册源自 `readInputs` 且无硬编码偏差（也可在 `tests/integration/mcp.test.ts` 同步断言 `client.listTools()` 与 `listOpenApiOperationIds()` 一致）。
2. `rejects_undocumented_extra_fields_on_closed_openapi_schemas`：
   - 构造一个合法 `list_projects` 响应再塞入额外字段 `email: 'leak@example.com'`，断言 `validateOpenApiResponse('list_projects', mutated).valid === false`；
   - 构造一个合法 `list_items` 响应在 `items[0]` 塞入额外字段 `description: 'secret'`，断言 `validateOpenApiResponse('list_items', mutated).valid === false`（验证 `allOf` + `unevaluatedProperties: false` 生效）。

- [ ] **Step 4: 实现 `tests/support/openapi-validator.ts` 并验证单测通过**

使用 `yaml` 解析 `docs/api/openapi.yaml`，用 `new Ajv2020({ allErrors: true, strict: false })` + `addFormats(ajv)` 将整个文档以固定 `$id`（如 `openapi.yaml`）注册进 Ajv，通过遍历 `paths` 提取每个 `operationId` 对应的 `responses['200'].content['application/json'].schema` 并以 JSON Pointer（`openapi.yaml#/paths/...`）编译校验器（自动解析全部 `#/components/schemas/*` `$ref`）。

Run: `npm run test:unit -- tests/unit/architecture-guards.test.ts`
Expected: PASS

- [ ] **Step 5: 在 `tests/integration/api.test.ts` 对全部 8 个 `/api/v1/*` 端点接入 `assertMatchesOpenApi`**

在 `tests/integration/api.test.ts` 新增（或在既有端到端验收用例中补充）一个专门的 `test('validates_all_8_v1_endpoints_against_openapi_schema', ...)`，依次请求并校验全部 8 个操作：

- `list_projects`
- `list_iterations`
- `list_items`
- `list_item_comments`（使用 `allowComments: true` 令牌）
- `get_iteration_member_stats`
- `get_iteration_analytics`
- `list_changes`
- `get_iteration_change_summary`

Run: `docker compose -f compose.dev.yaml up -d --wait postgres-test && (set -a; . ./.env.example; set +a; npm run test:integration -- tests/integration/api.test.ts)`
Expected: PASS（全部 8 个端点真实响应严格通过封闭 Schema 校验）

- [ ] **Step 6: 提交**

```bash
git add package.json package-lock.json docs/api/openapi.yaml tests/support/openapi-validator.ts tests/unit/architecture-guards.test.ts tests/integration/api.test.ts
git commit -m "test: close OpenAPI 3.1 response schemas and enforce runtime contract validation"
```

---

### Task 3: 一键验证脚本 `scripts/verify.sh` 与 CI 失败证据归档

**Files:**

- Create: `scripts/verify.sh`
- Modify: `package.json` (`scripts.verify`)
- Modify: `.github/workflows/ci.yml`

**Interfaces:**

- Consumes: `compose.dev.yaml` (`postgres-test`), `.env.example`, `npm run check`, `npm run test:integration`, `npm run test:e2e`, `npm run build`
- Produces:
  - `scripts/verify.sh`（可执行脚本，支持 `--help` / `--skip-build`）
  - `npm run verify` in `package.json`
  - Failure-only `actions/upload-artifact` step in `.github/workflows/ci.yml`

- [ ] **Step 1: 创建 `scripts/verify.sh` 并赋予可执行权限**

实现 `scripts/verify.sh`（`#!/usr/bin/env bash` + `set -euo pipefail`）：

1. 解析参数：`--help`/`-h` 输出中文用法；`--skip-build` 跳过最后的 `npm run build`；未知参数以退出码 `2` 报错。
2. 复用 `setup.sh` 第 28–49 行的 `NODE24_BIN` 与 `fnm` 自动探测逻辑，强制校验 `node --version` 匹配 `^v24\.`。
3. 检测 `.next/dev/lock` 冲突：若 `.next/dev/lock` 存在，依次使用 `fuser .next/dev/lock` 或 `lsof .next/dev/lock` 或 `pgrep -f "next dev"` 检测活跃进程；若确认有活跃 `next dev` 占用锁，输出中文报错 `检测到本地 next dev 正在运行并占用 .next/dev/lock，请先停止 npm run dev 后再执行 npm run verify。` 并以非 0 退出。
4. 拉起测试库：`docker compose -f compose.dev.yaml up -d --wait --wait-timeout 60 postgres-test`。
5. 在当前脚本子环境加载 `.env.example`（`set -a; source ./.env.example; set +a`，绝不修改 `.env`）。
6. 按顺序执行并输出清晰阶段标题：
   - `npm run check`
   - `npm run test:integration`
   - `npm run test:e2e`
   - 若未传 `--skip-build`：`npm run build`

执行 `chmod +x scripts/verify.sh`。

- [ ] **Step 2: 在 `package.json` 注册 `"verify": "bash scripts/verify.sh"` 并更新 `.github/workflows/ci.yml`**

1. 在 `package.json` 的 `scripts` 新增 `"verify": "bash scripts/verify.sh"`。
2. 在 `.github/workflows/ci.yml` 的 `npm test` 步骤之后新增失败证据上传步骤（使用固定 commit SHA，遵循现有 `actions/checkout` 与 `actions/setup-node` 的供应链固定策略）：
   - `if: failure()`
   - `uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2`
   - `with`: `name: playwright-failure-artifacts`, `path: |\n test-results/\n playwright-report/`, `retention-days: 7`, `if-no-files-found: ignore`

- [ ] **Step 3: 实测 `scripts/verify.sh --help` 与语法检查**

Run: `bash -n scripts/verify.sh && bash scripts/verify.sh --help`
Expected: 语法检查 0 错误，输出清晰中文帮助文案。

- [ ] **Step 4: 提交**

```bash
git add scripts/verify.sh package.json .github/workflows/ci.yml
git commit -m "chore: add scripts/verify.sh and upload playwright artifacts on CI failure"
```

---

### Task 4: 沉降瘦身 `AGENTS.md` 与全阶段闭环验收

**Files:**

- Modify: `AGENTS.md`

**Interfaces:**

- Consumes: 已落地的 3 个阶段全部机器守卫（`npm run check`、`npm run verify`、`eslint.config.mjs`、`tests/unit/architecture-guards.test.ts`）
- Produces: 精简后的高密度 `AGENTS.md`

- [ ] **Step 1: 沉降并精简 `AGENTS.md`**

核对并更新 `AGENTS.md`：

1. **新增「架构分层地图」小节**（不超过 10 行）：标明 6 层单向依赖方向（`lib / shared ← components/ui ← server ← actions ← ui ← app`）与关键目录职责（`src/actions/` 独占 `'use server'`、`src/server/` 零 `next/*` 依赖、`src/shared/` 绝对叶子）。
2. **更新「构建、校验与门禁」小节**：以 `npm run check`（内循环秒级自检）和 `npm run verify`（一键全量门禁）为首要入口，并注明 `.husky/pre-commit` 已自动拦截架构守卫与样式分层。
3. **移除已被机器强制执行的冗长细则**：删除违禁 UI 库列表枚举、CSS 导入逐项手工检查说明、内联样式手写注意事项、历史迁移手工提醒等段落，合并为 1 句指向机器守卫（“依赖黑名单、跨层边界、遗留 CSS/大文件行数棘轮、历史迁移不可变、`'use server'` 同源与鉴权及 OpenAPI 契约均由 `eslint.config.mjs` 与 `tests/unit/architecture-guards.test.ts` 自动强制，触发后按中文报错指引修复”）。
4. **完整保留不可编码的业务与运维底线**：中文 UI 文案约定、`statuses.category` 领域语义、受保护写操作事务内加锁与禁删最后一位有效管理员、`/api/v1/*` 与 `/api/mcp` 只读脱敏原则、`APP_BASE_URL` HTTPS 约束、`admin:*` 非 TTY stdin 约束、单文件测试命令速查与关键文档索引。

- [ ] **Step 2: 运行完整一键验证 `npm run verify`**

Run: `npm run verify`
Expected: `format:check`、`lint`、`typecheck`、`test:unit`（含架构守卫与 5 组 `fast-check` 属性测试）、`test:integration`（含 8 端点 OpenAPI 契约校验）、`test:e2e`（含无障碍门禁）、`build` 全部 PASS。

- [ ] **Step 3: 提交**

```bash
git add AGENTS.md
git commit -m "docs: slim AGENTS.md after sinking enforceable guardrails into code and tests"
```

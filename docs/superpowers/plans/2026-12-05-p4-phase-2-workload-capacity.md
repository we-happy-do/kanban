# P4 阶段 2 · 跨项目团队人力总览 + W1–W5 撞期热力 + 容量配置 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立三级月度/成员产能配置模型（默认 21 天/月、特定节假日月份与成员请假覆盖），在全站顶栏新增跨项目「团队人力」总览页（`/workload`，含按项目堆叠排行、21 天警戒线、W1–W5 月内周撞期热力矩阵、人力投向双环形图与抽屉补填），并将项目内 `/stats` 接入持久化容量解析器及扩展只读 API/MCP 分析工具 `get_iteration_analytics`。

**Architecture:** 基于阶段 1 验收通过的干净基线（迁移至 `009_schedule_estimates.sql`）追加迁移 `010_workload_capacity.sql`。新建 `src/server/reporting/capacity.ts` 统一承载三级产能解析与权限隔离写操作，并替换阶段 1 的静态 `defaultCapacityResolver`；新建 `src/server/reporting/workload.ts` 复用阶段 1 的估分插值、完整范围父子去重与容量折算纯函数，严格按 `listVisibleProjects(actor)` 聚合活跃工作项；前端复用 `src/ui/charts/` 的 ECharts SVG 组件、原生 HTML/CSS Grid 热力矩阵与 `ItemDetailDrawer`，严格对齐 Stitch 蓝图 `p4-team-workload.png` 与 `p4-capacity-modal.png`。

**Tech Stack:** Node.js 24 / Next.js 16 (App Router) / React 19 / TypeScript 5.9 / PostgreSQL (`pg` + `node-pg-migrate`) / Zod 4 / `echarts` (core + SVGRenderer) / `@modelcontextprotocol/sdk` / Vitest 5 / Playwright

**Spec:** [`docs/superpowers/specs/2026-12-05-p4-analytics-workload-design.md`](../specs/2026-12-05-p4-analytics-workload-design.md)（阶段 2）  
**Visual Blueprints:** [`.stitch/designs/p4-team-workload.png`](../../../.stitch/designs/p4-team-workload.png) · [`.stitch/designs/p4-capacity-modal.png`](../../../.stitch/designs/p4-capacity-modal.png)（修正：整体负载率沿用 Spec 的 `80%–100% 饱和 / >100% 超标` 口径，不显示 Stitch 稿中的 `≤95%` 文案）

## Global Constraints

- 执行前须确保阶段 1 已收尾且迁移至 `009_schedule_estimates.sql`；本阶段仅新增 `db/migrations/010_workload_capacity.sql`，严禁修改既有迁移文件。
- 所有写操作须经 `requireBusinessActor`（页面经 `requirePageActor()`）与 `requireSameOrigin()`，容量写操作在事务内持 `lockWorkspace`；公司默认工作日与法定节假日月份仅工作区管理员可改，成员个人请假容量仅工作区管理员或「与目标成员同属至少一个项目且担任该项目有效管理员」的账号可改。
- `/workload` 严格遵循 `listVisibleProjects(actor)` 成员权限边界：工作区管理员若未加入某项目，绝不可在 `/workload` 看到该项目的工作项或将其计入汇总；项目只读 Bearer Token 仍严格锁定单项目，不开放跨项目聚合。
- 普通无日期的待办池项（`iteration_id IS NULL AND start_date IS NULL AND due_date IS NULL`）绝不进入 `/workload` 负载或 `未排日期` 预警。
- 页面壳层、KPI、W1–W5 热力矩阵与容量弹窗沿用 `.ws-*` / `.app-*` 原生 CSS 令牌；统计图表复用 `src/ui/charts/` 的按需 `echarts/core` + `SVGRenderer`；桌面端 `1280×800` 与窄屏 `390×844` 均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- `/api/v1/*` 与 `/api/mcp` 保持只读向后兼容，严禁返回账户邮箱、登录名、任务描述与凭据。
- 集成与 E2E 测试串行执行（`postgres-test` + `.env.example`，跑 E2E 前停止本地 `npm run dev`）；阶段 2 结束须全量通过 `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`。

## Review Focus

1. **跨项目权限严格隔离与项目管理员容量越权拦截**：未加入项目 B 的工作区管理员访问 `/workload` 时绝不可看到项目 B 任务；项目 A 的项目管理员只能修改同属项目 A 成员的个人月容量，若尝试修改仅属于项目 B 的成员或修改公司月度工作日必须返回 `DomainError('forbidden')`；已退出项目 A 的旧管理员同样不得修改。→ 见 Task 1、Task 2。
2. **月内 W1–W5 求和一致性与单周撞期精准触发**：对跨周任务及父子拆分任务，`round2(sum(W1..W5))` 必须严格等于成员本月合计；切 `status=open` 时已抑制父项绝不复活；成员月合计 `18 / 21 天 (86%)` 未超标但某周 `6.5 / 5 天` 时，该周单元格必须标红 `overloaded` 并可点击下钻到仅该周重叠任务。→ 见 Task 2、Task 3。
3. **无日期待办池降噪 vs 显式排期待办池纳入**：同一项目待办池中有 1 条无日期任务（`5d`）和 1 条填了 `due_date = 2026-04-15` 但无 `estimate_days` 的任务——前者完全不进 `/workload` 与 `未排日期` 预警，后者进入当月 `未填预估人天` 预警；历史已归档迭代内的任务全部排除。→ 见 Task 2。
4. **0 天休假、已退出成员与未分配边界**：全月休假（`available_days = 0`）成员若被排了 `1 天` 须判 `overloaded` 且 `loadRate = null`（无 `Infinity`/`NaN`），排 `0 天` 判 `available`；已退出成员与「未分配」行 `capacityDays = null, loadRate = null, status = null`，不计入 `人力超标人数` 与 `onlyOverloaded=1`，但「未分配」人天计入团队总需求与整体负载率分子并标明「含未分配 X 天」。→ 见 Task 1、Task 2。
5. **单项目 Token 访问 `get_iteration_analytics` 的边界与白名单**：项目 A 的只读令牌查询项目 B 迭代返回 `404`；非法 `tz` / `month` / `week` 返回 `400`；响应字段严格不含 `email`、`login`、`description` 或凭据，且 `period=iteration` 返回 `previousDeliveredDays: null`。→ 见 Task 4。

---

## File Structure

- **Create**
  - `db/migrations/010_workload_capacity.sql` — `workspace.default_monthly_capacity` / `default_weekly_capacity`、`workspace_month_capacities`、`member_month_capacities` 表与索引
  - `src/server/reporting/capacity.ts` — 三级容量查询解析器、可编辑成员清单与带权限/锁的容量变更命令
  - `src/server/reporting/workload.ts` — `getTeamWorkload`、`listWorkloadDrilldownItems`（跨项目聚合、W1–W5 周热力、按项目/类型双环形统计、环比与预警）
  - `src/app/workload/page.tsx` & `src/app/workload/actions.ts` — `/workload` 页面路由、容量设置 Server Actions 与跨项目 `ItemDetailDrawer` Actions
  - `src/ui/workload/workload-dashboard.tsx` — 跨项目人力总览交互容器（筛选栏、KPI 卡、项目堆叠排行图、双环形图、右侧联动明细与详情抽屉）
  - `src/ui/workload/weekly-heatmap.tsx` — 原生 HTML/CSS Grid 月内 W1–W5 撞期热力矩阵（支持点击格下钻与 `.ws-scroll-x` 窄屏适配）
  - `src/ui/workload/capacity-modal.tsx` — 640px 居中「容量与工作日设置」弹窗（区分工作区管理员与项目管理员可编辑范围）
  - `src/ui/workload/workload.css` — `/workload`、热力矩阵与容量弹窗样式（严格复用 `--ws-*` 令牌）
  - `tests/integration/capacity.test.ts` — 三级解析、权限矩阵、事务锁与 `/stats` 联动集成测试
  - `tests/integration/workload.test.ts` — 跨项目隔离、待办池降噪、W1–W5 一致性与单周撞期、父子去重、休假/未分配边界集成测试
  - `tests/e2e/p4-phase-2.spec.ts` — 阶段 2 端到端旅程与 `1280×800` / `390×844` 零溢出验收测试
- **Modify**
  - `src/server/reporting/analytics.ts` — 默认改用 `loadCapacityResolver(months, userIds)` 读取持久化容量（替代阶段 1 静态常量）
  - `src/ui/charts/chart-options.ts` — 新增 `buildProjectStackedWorkloadOption`（按项目分色堆叠、图例筛选、21 天红线与个人上限末端标注）
  - `src/app/projects/page.tsx`, `src/app/my-tasks/page.tsx`, `src/app/admin/page.tsx`, `src/app/projects/[projectId]/stats/page.tsx` — `AppTopBar` 统一补齐「团队人力」（`/workload`）导航按钮，并在 `/stats?scope=backlog` 提示卡增加跳转 `/workload?projects=<projectId>` 的次要入口
  - `src/server/integrations/read-model.ts` & `src/server/integrations/mcp.ts` & `src/app/api/v1/[...path]/route.ts` — 新增 `get_iteration_analytics` 只读端点与 MCP 工具
  - `docs/api/openapi.yaml` & `docs/ai-integration.md` — 补充 `get_iteration_analytics` 契约与 MCP 示例
  - `tests/integration/api.test.ts` & `tests/integration/mcp.test.ts` — 新增 `get_iteration_analytics` 授权、参数校验与无 PII 白名单测试

---

### Task 1: Migration `010_workload_capacity.sql` + Capacity Service & `/stats` Integration

**Files:**

- Create: `db/migrations/010_workload_capacity.sql`, `src/server/reporting/capacity.ts`, `tests/integration/capacity.test.ts`
- Modify: `src/server/reporting/analytics.ts`
- Test: `tests/integration/capacity.test.ts`, `tests/integration/analytics.test.ts`, `tests/integration/bootstrap.test.ts`

**Interfaces:**

- Consumes: `db`, `transaction`, `lockWorkspace`, `requireWorkspaceAdmin`, `requireActiveAccount`, `listVisibleProjects` (`src/server/projects/access.ts`); `CapacityResolver`, `getIterationAnalytics` (`src/server/reporting/analytics.ts`); `MonthCapacityLookup` (`src/server/reporting/capacity-math.ts`)
- Produces:
  - DB schema `db/migrations/010_workload_capacity.sql`: exact SQL from Spec Section 4 (阶段 2 · 2.1) with `Down Migration`.
  - In `src/server/reporting/capacity.ts`:
    - `type WorkspaceCapacityDefaults = { defaultMonthlyCapacity: number; defaultWeeklyCapacity: number }`
    - `type MonthCapacityOverride = { month: string; workingDays: number }`
    - `type MemberMonthCapacityOverride = { userId: Id; month: string; availableDays: number; note: string }`
    - `type MonthCapacitySnapshot = { defaults: WorkspaceCapacityDefaults; monthOverride: MonthCapacityOverride | null; effectiveCompanyDays: number; memberOverrides: Record<Id, MemberMonthCapacityOverride> }`
    - `loadCapacityResolver(months: readonly string[], userIds: readonly Id[]): Promise<CapacityResolver>`
    - `getMonthCapacitySnapshot(actor: Actor, month: string, memberIds: readonly Id[]): Promise<MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] }>`
    - `updateWorkspaceCapacityDefaults(actor: Actor, raw: { defaultMonthlyCapacity: number; defaultWeeklyCapacity: number }): Promise<WorkspaceCapacityDefaults>`
    - `upsertWorkspaceMonthCapacity(actor: Actor, raw: { month: string; workingDays: number | null }): Promise<MonthCapacityOverride | null>` (`null` deletes override, reverting to default)
    - `upsertMemberMonthCapacity(actor: Actor, raw: { userId: Id; month: string; availableDays: number | null; note?: string }): Promise<MemberMonthCapacityOverride | null>` (`null` deletes override)

- [ ] **Step 1: Write failing integration tests for capacity precedence, permissions, and `/stats` wiring (Review Focus #1 & #4)**

In `tests/integration/capacity.test.ts`, add:

- `resolves_three_tier_capacity_and_updates_iteration_analytics`: verifies default `21 / 5`; workspace admin sets `2026-10` company override to `18` and member M1 override to `0` (`note: '全月休假'`); asserts `getIterationAnalytics` in `2026-10` uses `18` for M2 and flags M1 with `1d` task as `{ capacityDays: 0, loadRate: null, status: 'overloaded' }`; resetting overrides restores `21`.
- `enforces_capacity_mutation_permissions`:
  - workspace admin can update defaults (`22 / 5`), month override (`18`), and any active account's member override;
  - project A admin (not workspace admin) gets `DomainError('forbidden')` on `updateWorkspaceCapacityDefaults` and `upsertWorkspaceMonthCapacity`, SUCCEEDS on `upsertMemberMonthCapacity` for project A member, and gets `DomainError('forbidden')` for a member who is ONLY in project B (and after project A admin exits project A, gets `forbidden` for project A member too);
  - regular member and read-only token get `DomainError('forbidden')` on all capacity mutations.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/capacity.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Create `db/migrations/010_workload_capacity.sql`, implement `capacity.ts`, and wire `analytics.ts`**

- Write exact SQL from Spec Section 4 (阶段 2 · 2.1).
- In `src/server/reporting/capacity.ts`:
  - Validate `month` against `/^\d{4}-(0[1-9]|1[0-2])$/`, `defaultMonthlyCapacity` `(0, 31]`, `defaultWeeklyCapacity` `(0, 7]`, `workingDays` `(0, 31]`, `availableDays` `[0, 31]`, `note` max 120 chars & no NUL bytes.
  - For `upsertMemberMonthCapacity`, inside `transaction` after `lockWorkspace(client)`: allow if `actor` is active `workspace_admin`, OR if exists active project membership where `actor.userId` has `role = 'admin'` (`exited_at IS NULL`) and `target.userId` is active member (`exited_at IS NULL`) of the same `project_id`; verify `requireActiveAccount(client, targetUserId)`.
  - Convert all PostgreSQL `numeric` columns to JS `number`.
- In `src/server/reporting/analytics.ts`: when `raw?.capacityResolver` is not injected, call `await loadCapacityResolver(coveredMonths, activeMemberIds)` so `/stats` automatically respects persisted capacity overrides.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/capacity.test.ts tests/integration/analytics.test.ts tests/integration/bootstrap.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add db/migrations/010_workload_capacity.sql src/server/reporting/capacity.ts src/server/reporting/analytics.ts tests/integration/capacity.test.ts
git commit -m "feat(p4-2): add capacity overrides migration, permissioned mutations, and stats integration"
```

---

### Task 2: Cross-Project Team Workload Aggregation Service (`src/server/reporting/workload.ts`)

**Files:**

- Create: `src/server/reporting/workload.ts`, `tests/integration/workload.test.ts`
- Test: `tests/integration/workload.test.ts`

**Interfaces:**

- Consumes: `listVisibleProjects` (`src/server/projects/access.ts`); `timezone.ts`, `interpolation.ts`, `capacity-math.ts` (Phase 1 Task 3); `loadCapacityResolver`, `getMonthCapacitySnapshot` (Task 1)
- Produces:
  - In `src/server/reporting/workload.ts`:
    - `type WorkloadPeriod = 'month' | 'week'`
    - `type WorkloadStatusScope = 'active' | 'open'`
    - `type WorkloadWeekCell = { weekIndex: number; label: string; clippedStart: string; clippedEnd: string; workdaysInMonth: number; assignedDays: number; capacityDays: number | null; loadRate: number | null; status: LoadStatus | null }`
    - `type WorkloadMemberRow = { assigneeId: Id | null; displayName: string; active: boolean; assignedDays: number; capacityDays: number | null; capacityNote: string; hasPersonalOverride: boolean; loadRate: number | null; status: LoadStatus | null; byProject: Record<Id, number>; weeks: WorkloadWeekCell[]; itemCount: number }`
    - `type TeamWorkloadResult = { period: WorkloadPeriod; month: string; weekStart: string; range: { startDate: string; endDate: string }; timezone: string; visibleProjects: ProjectRef[]; selectedProjectIds: Id[]; type: TypeFilter; statusScope: WorkloadStatusScope; onlyOverloaded: boolean; companyStandardDays: number; kpis: { totalAvailableDays: number; activeMemberCount: number; overriddenMemberCount: number; totalScheduledDays: number; unassignedDays: number; previousScheduledDays: number; teamLoadRate: number | null; overloadedCount: number }; alerts: { unscheduledCount: number; unscheduledDays: number; unestimatedCount: number }; weekColumns: MonthWeekBucket[]; members: WorkloadMemberRow[]; projectBreakdown: { projectId: Id; code: string; name: string; days: number; share: number }[]; typeBreakdown: { type: ItemType; days: number; share: number; previousShare: number | null }[]; capacitySnapshot: MonthCapacitySnapshot & { canEditWorkspace: boolean; editableMemberIds: Id[] } }`
    - `type WorkloadDrilldownItem = { id: Id; projectId: Id; projectCode: string; projectName: string; number: number; title: string; type: ItemType; statusName: string; statusCategory: StatusCategory; statusColor: StatusColor | null; assigneeId: Id | null; assigneeName: string | null; startDate: string | null; dueDate: string | null; totalEstimateDays: number | null; periodDays: number; suppressedByChildren: boolean; childCount: number }`
    - `getTeamWorkload(actor: Actor, raw?: { period?: WorkloadPeriod; month?: string; week?: string; projectIds?: Id[]; type?: TypeFilter; statusScope?: WorkloadStatusScope; onlyOverloaded?: boolean; tz?: string; now?: Date }): Promise<TeamWorkloadResult>`
    - `listWorkloadDrilldownItems(actor: Actor, raw: { period?: WorkloadPeriod; month?: string; week?: string; projectIds?: Id[]; type?: TypeFilter; statusScope?: WorkloadStatusScope; member?: Id | 'unassigned'; weekIndex?: number; projectId?: Id; alert?: 'unscheduled' | 'unestimated'; tz?: string; now?: Date }): Promise<WorkloadDrilldownItem[]>`

- [ ] **Step 1: Write failing integration tests covering isolation, backlog noise, W1–W5 parity, weekly spike & dedup (Review Focus #1, #2, #3, #4)**

In `tests/integration/workload.test.ts`, add:

- `isolates_cross_project_visibility_even_for_workspace_admin`: creates Project A and Project B; workspace admin is member ONLY of A; regular user U1 is member of A & B; asserts workspace admin's `getTeamWorkload` sees ONLY Project A's days and excludes Project B completely; user with zero projects gets valid empty result (`visibleProjects: []`, `teamLoadRate: null`, zero `NaN`); read-only token receives `DomainError('forbidden')`.
- `excludes_undated_backlog_and_archived_iterations_but_includes_dated_backlog`: in Project A, puts undated backlog task (`5d`), dated backlog task (`dueDate: '2026-04-15'`, `estimateDays: null`), active iteration undated task (`3d`, overlapping April iteration), and archived iteration dated task (`10d` in April); asserts April `alerts.unscheduledCount === 1` (`3d`, ONLY active iteration item), `alerts.unestimatedCount === 1` (dated backlog item), and archived iteration's `10d` is excluded.
- `detects_single_week_spike_and_preserves_w1_w5_sum_and_dedup_on_open_filter`:
  - User Zhou has 18d across April (`18 / 21 = 85.7%`, `healthy`) with 6.5d concentrated in W2 (`6.5 / 5 = 130%`, `overloaded` spike cell); verifies `round2(sum(weeks)) === 18` and `listWorkloadDrilldownItems({ member: zhou.id, weekIndex: w2Index })` returns only the W2 overlapping tasks summing to `6.5`.
  - Parent requirement (`20d`, Apr–May) has completed April child C1 (`10d`) and open May child C2 (`10d`); verifies `statusScope: 'open'` in April does NOT resurrect parent's days (`0d`, NOT `10d`).
- `sorts_overloaded_top_exempts_unassigned_and_exited_and_computes_team_demand`: verifies overloaded active members rank first by `loadRate` desc, `exited` and `unassigned` have `capacityDays: null, loadRate: null, status: null` and are excluded from `overloadedCount` and `onlyOverloaded: true`, while `unassignedDays` is included in `kpis.totalScheduledDays` and `kpis.teamLoadRate` numerator.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/workload.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement `src/server/reporting/workload.ts`**

- Reject `actor.kind !== 'user'` with `DomainError('forbidden')`.
- Fetch `visibleProjects = await listVisibleProjects(actor)`; filter requested `projectIds` to intersection with `visibleProjects` (rejecting malformed UUIDs via Zod).
- Load active work items matching base SQL filter from Spec Section 4 (阶段 2 · 2.2):
  `w.project_id = any($1::uuid[]) AND w.archived_at IS NULL AND ((w.iteration_id IS NOT NULL AND i.archived_at IS NULL) OR (w.iteration_id IS NULL AND (w.start_date IS NOT NULL OR w.due_date IS NOT NULL)))` (and `type` filter when `type !== 'all'`).
- Compute `suppressedParentIds = computeSuppressedParentIds(allActiveScopeItems)` ONCE before slicing by period, `statusScope === 'open'`, W1–W5 week buckets, or previous period MoM/WoW comparison.
- Resolve capacity via `loadCapacityResolver`, compute member rows, W1–W5 cells (in `month` mode), project/type breakdown donuts with previous-period deltas, KPIs, alerts, and `listWorkloadDrilldownItems`.

- [ ] **Step 4: Run integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/workload.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/reporting/workload.ts tests/integration/workload.test.ts
git commit -m "feat(p4-2): implement cross-project team workload aggregation and W1-W5 spike analysis"
```

---

### Task 3: `/workload` Page, TopBar Navigation, Charts, W1–W5 Heatmap, Capacity Modal & Drawer Actions

**Files:**

- Create: `src/app/workload/page.tsx`, `src/app/workload/actions.ts`, `src/ui/workload/workload-dashboard.tsx`, `src/ui/workload/weekly-heatmap.tsx`, `src/ui/workload/capacity-modal.tsx`, `src/ui/workload/workload.css`
- Modify: `src/ui/charts/chart-options.ts`, `src/app/projects/page.tsx`, `src/app/my-tasks/page.tsx`, `src/app/admin/page.tsx`, `src/app/projects/[projectId]/stats/page.tsx`
- Test: `npm run lint && npm run typecheck && npm run build`

**Interfaces:**

- Consumes: `getTeamWorkload`, `listWorkloadDrilldownItems` (Task 2); `updateWorkspaceCapacityDefaults`, `upsertWorkspaceMonthCapacity`, `upsertMemberMonthCapacity` (Task 1); `EChart` (`src/ui/charts/echart.tsx`); `ItemDetailDrawer` (`src/ui/item-detail/item-detail-drawer.tsx`); `loadItemDetailPayload`, `editItem`, `archiveItem`, `restoreItem`
- Produces:
  - Route `/workload` with query params `period`, `month`, `week`, `projects`, `type`, `status`, `onlyOverloaded`, `member`, `weekIdx`, `projectId`, `alert`, `drawerProject`, `item`.
  - In `src/app/workload/actions.ts`: `saveCapacityConfigAction` (batch saves defaults/month/member overrides in order respecting actor permissions, calls `revalidatePath('/workload')` and `revalidatePath('/projects', 'layout')`), plus `getWorkloadItemDetailAction`, `saveWorkloadItemAction`, `changeWorkloadItemArchiveAction` (mirroring `src/app/my-tasks/actions.ts`).
  - In `src/ui/charts/chart-options.ts`: `buildProjectStackedWorkloadOption(params)` producing horizontal project-stacked bar chart with clickable project legend, vertical red dashed `markLine` at `companyStandardDays`, and right-end labels showing `assigned / capacity 天 (rate% · 超标)`.

- [ ] **Step 1: Add `团队人力` (`/workload`) navigation links to `AppTopBar` and `/stats?scope=backlog` notice card**

Keep active styling (`ws-btn ws-btn-primary` with `aria-current="page"`) consistent across `/projects`, `/my-tasks`, `/workload`, and `/admin`; in `src/app/projects/[projectId]/stats/page.tsx`, add secondary link `'查看团队人力总览'` → `/workload?projects=${projectId}` next to `'返回待办池'` on the backlog notice card.

- [ ] **Step 2: Add `buildProjectStackedWorkloadOption` to `src/ui/charts/chart-options.ts` and create `src/app/workload/actions.ts`**

- Implement `buildProjectStackedWorkloadOption` with 8-color high-contrast project palette, interactive legend toggle, `markLine` at `companyStandardDays`, and `onDatumClick` payload carrying `memberKey` & `projectId`.
- Implement `src/app/workload/actions.ts` with `requirePageActor()` + `requireSameOrigin()` on every mutation and structured `{ ok: true } | { ok: false; error: string }` returns.

- [ ] **Step 3: Build `WeeklyHeatmap`, `CapacityModal`, `WorkloadDashboard`, `workload.css`, and `src/app/workload/page.tsx`**

Follow [`.stitch/designs/p4-team-workload.png`](../../../.stitch/designs/p4-team-workload.png) and [`.stitch/designs/p4-capacity-modal.png`](../../../.stitch/designs/p4-capacity-modal.png):

- Filter card: `按月 | 按周`, month/week stepper (`< 上月 | 2026-04（标准 21 天） | 下月 >`), project multi-select popover, type select, `含已完成 | 仅未完成`, `仅看超标` pill, and right-aligned `容量设置` button (shown whenever `canEditWorkspace || editableMemberIds.length > 0`).
- 4 KPI cards (`团队总可用人天`, `当期已排总人天` with unassigned & MoM/WoW sub-label, `团队整体负载率`, `人力超标人数` clickable toggle) + completeness alert banner (`未排日期 N 项 / X 人天 · 未填预估人天 M 项`, clicking switches right panel to alert list).
- Asymmetric 65% / 35% split layout on desktop (stacked 1 column on narrow screens):
  - Left: `团队成员人力负载排行` ECharts stacked bar + `导出图片`; `月内周撞期热力矩阵（W1–W5）` native HTML table inside `.ws-scroll-x` with semantic low-saturation cell fills (`<80%`, `80–100%`, `>100% · 撞期`) and click-to-drilldown; 2-column donut sub-grid (`按项目人天占比` + `按工作项类型占比`).
  - Right: Sticky drilldown panel showing member/week/project/alert task list (project code badge, clickable title opening `?drawerProject=<pid>&item=<id>` slide-over `ItemDetailDrawer`, schedule dates, `总 X 天 · 当期 Y 天` badge, suppressed-parent badge when applicable, status pill, and link to project workspace).
- `CapacityModal` (`<dialog>` 640px wide): 3 sections (`公司默认标准`, `<month> 特定月份标准`, `<month> 成员个人上限` table with input + note + `重置`); non-workspace-admin project admins see Sections 1–2 disabled with explanatory label and can edit only rows in `editableMemberIds`.

- [ ] **Step 4: Run lint, typecheck, and build**

Run: `npm run lint && npm run typecheck && npm run build`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/projects/page.tsx src/app/my-tasks/page.tsx src/app/admin/page.tsx src/app/projects/[projectId]/stats/page.tsx src/app/workload/ src/ui/workload/ src/ui/charts/chart-options.ts
git commit -m "feat(p4-2): add /workload dashboard, W1-W5 spike heatmap, and capacity settings modal"
```

---

### Task 4: Read-Only API & MCP `get_iteration_analytics` + OpenAPI & AI Integration Docs

**Files:**

- Modify: `src/server/integrations/read-model.ts`, `src/server/integrations/mcp.ts`, `src/app/api/v1/[...path]/route.ts`, `docs/api/openapi.yaml`, `docs/ai-integration.md`
- Test: `tests/integration/api.test.ts`, `tests/integration/mcp.test.ts`

**Interfaces:**

- Consumes: `getIterationAnalytics` (`src/server/reporting/analytics.ts`)
- Produces:
  - HTTP endpoint: `GET /api/v1/projects/:projectId/iterations/:iterationId/analytics?period=iteration|month|week&month=YYYY-MM&week=YYYY-MM-DD&type=task|requirement|defect|all&tz=Asia/Shanghai`
  - MCP tool: `get_iteration_analytics` (`readOnlyHint: true`) returning `{ projectId, iterationId, period, range, type, timezone, url, kpis: { plannedDays, completedDays, openDays, overdueDays, deliveredDays, previousDeliveredDays, unscheduledCount, unestimatedCount }, statusBreakdown, typeBreakdown, burndown, members }` with exact nullable types from Spec Section 4 (阶段 2 · 2.4).

- [ ] **Step 1: Write failing API and MCP integration tests for `get_iteration_analytics` (Review Focus #5)**

- In `tests/integration/api.test.ts`, add `get_iteration_analytics_endpoint_enforces_token_scope_validation_and_whitelist`:
  - valid project token gets `200` on `period=iteration` (`previousDeliveredDays: null`) and `period=month&month=2026-04&tz=Asia/Shanghai` (numeric `previousDeliveredDays`);
  - verifies `unassigned` and `active: false` member rows have `capacityDays: null, loadRate: null, status: null`;
  - verifies token from another project gets `404`; invalid `tz=Mars/Olympus` or `month=2026-13` gets `400`;
  - asserts serialized JSON contains zero `email`, `login`, `description`, or token secrets.
- In `tests/integration/mcp.test.ts`, add test verifying `tools/list` exposes `get_iteration_analytics` with `readOnlyHint: true` and `tools/call` returns matching `structuredContent`.

- [ ] **Step 2: Run API & MCP integration tests to verify they fail**

Run: `npm run test:integration -- tests/integration/api.test.ts tests/integration/mcp.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Wire `read-model.ts`, `mcp.ts`, `api/v1/[...path]/route.ts`, `openapi.yaml`, and `ai-integration.md`**

- Add `get_iteration_analytics` Zod input schema and projection branch in `src/server/integrations/read-model.ts` (projecting strictly whitelisted fields, no `email`/`login`/`description`).
- Register tool description in `src/server/integrations/mcp.ts`.
- Match `path.length === 5 && resource === 'iterations' && report === 'analytics'` in `src/app/api/v1/[...path]/route.ts`.
- Document endpoint, schemas, and MCP usage in `docs/api/openapi.yaml` and `docs/ai-integration.md`.

- [ ] **Step 4: Run API & MCP integration tests to verify they pass**

Run: `npm run test:integration -- tests/integration/api.test.ts tests/integration/mcp.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/integrations/ src/app/api/v1/[...path]/route.ts docs/api/openapi.yaml docs/ai-integration.md tests/integration/api.test.ts tests/integration/mcp.test.ts
git commit -m "feat(p4-2): add read-only get_iteration_analytics API endpoint and MCP tool"
```

---

### Task 5: Phase 2 E2E Verification & Full CI Gate

**Files:**

- Create: `tests/e2e/p4-phase-2.spec.ts`
- Test: `tests/e2e/p4-phase-2.spec.ts` + full test suite

**Interfaces:**

- Consumes: Complete Phase 1 + Phase 2 app & migrations `009`–`010`
- Produces: Green Phase 2 E2E coverage and full CI release gate

- [ ] **Step 1: Write `tests/e2e/p4-phase-2.spec.ts` covering cross-project overload, W1–W5 spike, drawer edit & capacity modal**

Tests to include:

- `workload_cross_project_overload_w1_w5_spike_and_drawer_edit`:
  - seeds 2 active projects where member A spans both totaling `24d > 21d` (overloaded) and member B totals `18d` in April with `6.5d` spiked in W2, plus 1 unestimated dated task;
  - navigates from `/projects` via TopBar `团队人力` → `/workload`;
  - asserts ECharts `<svg>` renders for member ranking bar & dual donuts, member A is pinned top as overloaded, and `人力超标人数` card shows `1`;
  - clicks member B's red W2 spike cell (`撞期`) → asserts right drilldown filters to W2 tasks;
  - clicks `未填预估人天` alert → opens slide-over `ItemDetailDrawer` → fills `estimateDays` and saves → asserts alert count decrements live.
- `workload_capacity_modal_permissions_and_live_recalculation`:
  - workspace admin opens `容量设置`, sets current month company working days to `18` and member leave to `15` (`年假 3 天`), saves → asserts page standard updates to `18` and member load rate recalculates immediately;
  - project-only admin logs in, opens `容量设置`, asserts company defaults & month working days inputs are disabled while shared project member's personal row is editable and saves cleanly.
- `workload_responsive_zero_overflow_on_desktop_and_390px`: asserts `document.documentElement.scrollWidth <= window.innerWidth` on `/workload` (including W1–W5 matrix inside `.ws-scroll-x` and open Capacity Modal) at `1280×800` and `390×844`.

- [ ] **Step 2: Run Phase 2 E2E tests**

Ensure local `npm run dev` is stopped, `postgres-test` is running, and `.env.example` is loaded.  
Run: `npm run test:e2e -- tests/e2e/p4-phase-2.spec.ts`  
Expected: PASS.

- [ ] **Step 3: Run full CI gate across the entire repository**

Run: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build`  
Expected: Every formatter check, lint rule, typecheck, unit test, integration test, E2E test, and standalone Next.js build PASSES with zero regressions.

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/p4-phase-2.spec.ts
git commit -m "test(p4-2): add E2E coverage for /workload, W1-W5 spike matrix, and capacity modal"
```

# P6 阶段 A · 项目全生命周期管理与管理员删改 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为已创建项目补齐基本信息编辑（名称/简介/8 色主题色）、物理彻底删除（代号二次确认 + 全依赖清理）、只读归档与恢复、「我的项目」收藏置顶与搜索筛选，以及 `/admin` 补位项目管理员的降级与移出能力。

**Architecture:** 新增不可变迁移 `011_project_lifecycle.sql` 扩展 `projects` 表并建立 `project_favorites`；在 `src/server/projects/access.ts` 通过 `lockProject` 建立归档项目单一写冻结防线，新增 `src/server/projects/lifecycle.ts` 与 `src/server/projects/favorites.ts` 承载生命周期命令与摘要查询；在 `src/server/accounts/admin.ts` 补齐 `updateWorkspaceProjectAdmin` 并放宽已归档项目对账户停用的阻断；新建 `src/actions/project-lifecycle.ts`（避免 `src/actions/project.ts` 超 500 行）并用 Tailwind v4 + `shadcn/ui` 构建项目首页、管理弹窗与设置面板，同步更新 OpenAPI `Project.archivedAt` 与全套测试。

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL (`pg`, `node-pg-migrate`), Zod, Tailwind CSS v4, `shadcn/ui` (`@base-ui/react`), `lucide-react`, `sonner`, Vitest, Playwright + `@axe-core/playwright`。

**Spec:** `docs/superpowers/specs/2026-12-07-p6-project-lifecycle-design.md`

## Global Constraints

- 严格遵守 6 层单向依赖：`lib / shared ← components/ui ← server ← actions ← ui ← app`；`src/server/` 零 `next/*`/`react`；`src/ui/` 仅 `import type` 引用 `server`；`src/app/` 禁直连 `src/server/db`。
- 历史迁移 `001..010` 绝对不改；新增 `db/migrations/011_project_lifecycle.sql` 后须在 `tests/arch/ratchet-baseline.json` 登记精确 SHA-256。
- 严禁增长 10 个 `@layer legacy` CSS 文件行数；新增/改造 UI 使用 Tailwind v4 工具类与 `src/components/ui/*`（引用 `--ws-*` 令牌）；新增/修改源码文件须保持 `<= 500` 行。
- 写操作全部通过 `withProtectedAction` / `withProtectedForm` 校验登录与同源，并在服务端事务内持锁校验。
- 既有 E2E 选择器红线：`/projects` 保留 `.projects-grid`、`a[href="/projects/${id}"]`、空态文案 `暂无项目。请联系管理员。`；`/admin` 保留 `代号`/`项目名称`/`首位管理员`/`初始流程模板`/`创建项目`；`/projects/[id]/settings` 基本信息提交按钮名为 `保存基本信息`（勿用 `保存名称`）。
- 桌面端 `1280×800` 与窄屏 `390×844` 保持零横向溢出并通过 `@axe-core/playwright` 扫描。

## Review Focus

- **已归档项目的历史迭代范围切换**：成员打开已归档项目后在页头切换到另一个历史迭代，必须正常跳转浏览（不因 `rememberScope` 写 `range_preferences` 触发 `conflict` 报错，且不产生数据库写入）。
- **并发最后一位有效管理员保护**：两个工作区管理员同时在 `/admin` 移出同一活跃项目的两位项目管理员，或一个在 `/admin` 移出同时一个在项目设置移出，必须恰好成功 1 次、失败 1 次（`conflict`）。
- **已归档项目下的离职停用与恢复闭环**：项目归档后停用其唯一项目管理员必须成功；随后直接恢复该项目必须返回 `conflict` 提示先补位管理员；工作区管理员补位已设密码的新管理员后再恢复必须成功。
- **删除项目含自引用父子任务与共享模板保护**：删除含需求→子任务两层父子关系、评论、清单、自定义字段、流转规则、项目私有模板、审计事件、只读令牌、视图与收藏的项目时，不得因 `work_items.parent_id` 自引用外键报错，且工作区共享/内置流程模板与其他项目数据完好无损。
- **空 `confirmCode` 或大小写不符的删除调用**：服务端直接调用 `deleteProject(admin, projectId, 'demo')`（项目代号为 `'DEMO'`）必须抛出 `invalid` 且事务零变更。

---

### Task 1: 数据库迁移 `011_project_lifecycle.sql`、`ProjectRef` 扩展与 `lockProject` 归档写冻结

**Files:**

- Create: `db/migrations/011_project_lifecycle.sql`
- Modify: `tests/arch/ratchet-baseline.json`（登记 `011_project_lifecycle.sql` SHA-256）
- Modify: `src/shared/contracts.ts`（导出 `projectColorSchema = statusColorSchema`, `type ProjectColor = StatusColor`）
- Modify: `src/server/projects/access.ts:1-150`
- Modify: `src/server/accounts/admin.ts:102-173`
- Modify: `src/server/views/preferences.ts:35-48`
- Modify: `src/server/integrations/tokens.ts:34-43`
- Modify: `src/server/work-items/my-tasks.ts:93-105`
- Modify: `src/server/integrations/read-model.ts:150-161`
- Modify: `docs/api/openapi.yaml:254-263`
- Modify: `tests/unit/workspace-header.test.ts`（同步 `ProjectRef` 测试固件字段）

**Interfaces:**

- Consumes: `db/migrations/001..010`, `src/shared/contracts.ts`
- Produces:
  - `src/server/projects/access.ts`:
    - `export type ProjectRef = { id: Id; code: string; name: string; description: string; color: ProjectColor | null; archivedAt: string | null }`
    - `export const projectColumns: string`（供 `lifecycle.ts` / `admin.ts` 复用）
    - `export function mapProjectRow(row: ProjectDbRow): ProjectRef`
    - `export async function lockProject(client: PoolClient, actor: Actor, projectId: Id, permission: 'write' | 'admin', options?: { allowArchived?: boolean }): Promise<void>`
    - `export async function listVisibleProjects(actor: Actor, options?: { includeArchived?: boolean }): Promise<ProjectRef[]>`
    - `export async function createProject(actor: Actor, raw: { code: string; name: string; adminUserId: Id; templateId?: Id; description?: string; color?: ProjectColor | null }): Promise<ProjectRef>`

- [ ] **Step 1: 编写迁移 `db/migrations/011_project_lifecycle.sql` 并登记 SHA-256**

按设计文档 §4 阶段 A 编写完整 `-- Up Migration` 与 `-- Down Migration`；计算 SHA-256 并写入 `tests/arch/ratchet-baseline.json` 的 `migrations["011_project_lifecycle.sql"]`。

- [ ] **Step 2: 扩展 `ProjectRef`、`lockProject` 写冻结与跨模块归档口径**

1. `src/shared/contracts.ts`：导出 `projectColorSchema` 与 `ProjectColor`。
2. `src/server/projects/access.ts`：
   - 更新 `ProjectRef`、`projectColumns`、`mapProjectRow`；
   - `lockProject` 查询 `select archived_at from projects where id=$1 for update`，当 `!row` 抛 `not_found`，当 `row.archived_at && !options?.allowArchived` 抛 `new DomainError('conflict', '项目已归档，当前为只读状态')`；
   - `listVisibleProjects(actor, { includeArchived = false } = {})`：对 `token` 不过滤 `archived_at`；对 `user` 当 `!includeArchived` 加 `and p.archived_at is null`；
   - `getProject` 与 `createProject` 返回完整 `ProjectRef`（`createProject` 接受可选 `description` 与 `color`）。
3. `src/server/accounts/admin.ts`：
   - `listWorkspaceProjects` 返回 `ProjectRef & { administrators: Array<{ id: Id; displayName: string }> }`，排序 `order by p.archived_at is not null asc, p.code asc`；
   - `lockAccountProjects` 增加 `and p.archived_at is null`（活跃项目才参与停用/重置保护）；导出 `ensureProjectAdmin`（内部或同文件复用）。
4. `src/server/views/preferences.ts`：`rememberScope` 在写之前若检测到项目 `archived_at IS NOT NULL`，仅执行 `requireProject('read')` + `requireScope` 校验并直接返回，不写 `range_preferences`。
5. `src/server/integrations/tokens.ts`：`revokeToken` 调用 `lockProject(client, actor, projectId, 'admin', { allowArchived: true })`；`issueToken` 保持默认禁止归档项目签发。
6. `src/server/work-items/my-tasks.ts`：`baseWhere` 追加 `'p.archived_at is null'`。
7. `src/server/integrations/read-model.ts` 与 `docs/api/openapi.yaml`：`list_projects` 返回项追加 `archivedAt: p.archivedAt`；`openapi.yaml` 的 `Project.properties` 追加可选 `archivedAt: { type: [string, 'null'], format: date-time }`（保持 `required: [id, code, name, url]`）。
8. 同步更新 `tests/unit/workspace-header.test.ts` 中 `ProjectHeader` 固件对象的 `ProjectRef` 字段。

- [ ] **Step 3: Run check & existing integration regression**

Run:

- `npm run check`
- `docker compose -f compose.dev.yaml up -d --wait postgres-test && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/access.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`

Expected: `architecture-guards.test.ts`（含迁移 SHA-256 与 OpenAPI 校验）及既有集成测试全部通过。

- [ ] **Step 4: Commit**

```bash
git add db/migrations/011_project_lifecycle.sql tests/arch/ratchet-baseline.json src/shared/contracts.ts src/server/projects/access.ts src/server/accounts/admin.ts src/server/views/preferences.ts src/server/integrations/tokens.ts src/server/work-items/my-tasks.ts src/server/integrations/read-model.ts docs/api/openapi.yaml tests/unit/workspace-header.test.ts
git commit -m "feat(projects): 迁移 011 与项目归档写冻结及 OpenAPI archivedAt 扩展"
```

---

### Task 2: 项目生命周期服务层（A1 编辑、A2 删除、A3 归档恢复、A4 收藏摘要、A5 管理员删改）与集成测试

**Files:**

- Create: `src/server/projects/lifecycle.ts`
- Create: `src/server/projects/favorites.ts`
- Modify: `src/server/accounts/admin.ts`（新增 `updateWorkspaceProjectAdmin`）
- Test: `tests/integration/project-lifecycle.test.ts`

**Interfaces:**

- Consumes: `src/server/projects/access.ts` (`lockProject`, `lockWorkspace`, `requireProject`, `requireWorkspaceAdmin`, `projectColumns`, `mapProjectRow`, `ProjectRef`), `src/server/accounts/admin.ts` (`ensureProjectAdmin`)
- Produces:
  - `src/server/projects/lifecycle.ts`:
    - `export type ProjectProfileInput = { name: string; description?: string; color?: ProjectColor | null }`
    - `export type ProjectDeletionSummary = { project: ProjectRef; counts: { activeItems: number; archivedItems: number; iterations: number; activeMembers: number; activeTokens: number } }`
    - `export async function updateProjectProfile(actor: Actor, projectId: Id, raw: ProjectProfileInput): Promise<ProjectRef>`
    - `export async function setProjectArchived(actor: Actor, projectId: Id, archived: boolean): Promise<ProjectRef>`
    - `export async function getProjectDeletionSummary(actor: Actor, projectId: Id): Promise<ProjectDeletionSummary>`
    - `export async function deleteProject(actor: Actor, projectId: Id, confirmCode: string): Promise<{ id: Id; code: string; name: string }>`
  - `src/server/projects/favorites.ts`:
    - `export type ProjectCardSummary = ProjectRef & { isFavorite: boolean; openItemCount: number; activeIterationName: string | null; memberCount: number; canAdmin: boolean }`
    - `export async function listProjectCards(actor: Actor): Promise<ProjectCardSummary[]>`
    - `export async function setProjectFavorite(actor: Actor, projectId: Id, favorite: boolean): Promise<void>`
  - `src/server/accounts/admin.ts`:
    - `export async function updateWorkspaceProjectAdmin(actor: Actor, projectId: Id, userId: Id, targetRole: 'member' | null): Promise<void>`

- [ ] **Step 1: Write failing integration tests in `tests/integration/project-lifecycle.test.ts`**

覆盖所有核心场景与 Review Focus：

1. **A1 编辑基本信息**：项目管理员与非成员工作区管理员均可修改 `name`/`description`/`color`；普通成员被拒（`forbidden`）；非法空名或超长简介报 `invalid`；已归档项目不可编辑报 `conflict`。
2. **A2 彻底删除项目**：
   - 构建含父子任务（需求 + 子任务）、评论、清单、自定义字段及字段值、流转规则、项目私有模板、工作区共享模板、审计事件、AI 只读令牌、个人/团队视图、范围偏好、收藏的完整项目；
   - `getProjectDeletionSummary` 返回准确计数；普通项目管理员调用报 `forbidden`；错误大小写 `confirmCode` 报 `invalid` 且数据未变；
   - 工作区管理员传入精确 `confirmCode` 删除成功：所有项目表记录归零、旧令牌 `authenticateToken` 返回 `null`、项目 `code` 立刻可重新 `createProject`、工作区共享/内置流程模板与其他项目数据完好无损。
3. **A3 归档与恢复闭环**：
   - 归档后拦截 `createItem`/`editItem`/`createComment`/`saveStatus`/`issueToken`/`setProjectMembership`（全部抛 `conflict`），放行只读读取、`rememberScope`（无写库报错）、`revokeToken`、`listVisibleProjects(token)`；
   - `/my-tasks`（`listMyWorkItems`）与 `/workload`（`getTeamWorkload`）自动排除已归档项目；
   - 归档后停用其唯一项目管理员成功；随后直接恢复归档报 `conflict`；工作区管理员补位已设密码的新管理员后再恢复成功。
4. **A4 收藏与卡片摘要**：`setProjectFavorite` 切换收藏、`listProjectCards` 按活跃→收藏→代号排序且返回准确 `openItemCount`/`activeIterationName`/`memberCount`；不可见项目收藏报 `not_found`。
5. **A5 工作区管理员删改项目管理员**：
   - 工作区管理员将已补位项目管理员降级为 `'member'` 与移出（`null`）；
   - 允许移出未设置密码（待激活）的补位管理员；
   - 活跃项目移除最后一位有效管理员（含两路并发 `Promise.allSettled`）严格保留 1 位、另一路抛 `conflict`；
   - 尝试操作非管理员普通成员抛 `not_found`，且工作区管理员仍无项目工作项读权限；
   - 已归档项目允许清空管理员。

- [ ] **Step 2: Run test to verify it fails**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-lifecycle.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `lifecycle.ts`, `favorites.ts`, and `updateWorkspaceProjectAdmin`**

1. `src/server/projects/lifecycle.ts`：
   - `updateProjectProfile`：优先检测 `isWorkspaceAdmin` 路径或 `lockProject('admin')` 路径（注意锁顺序：工作区管理员走 `lockWorkspace` → `requireWorkspaceAdmin` → `FOR UPDATE projects`；纯项目管理员走 `lockProject('admin')`；均拒绝 `archived_at IS NOT NULL` 抛 `conflict`）。
   - `setProjectArchived`：先判权限（工作区管理员或项目管理员），`archived = false` 时事务内先 `lockWorkspace` → `FOR UPDATE projects` → `archived_at = null` → `ensureProjectAdmin(client, projectId)`（失败抛带中文指引的 `conflict`）。
   - `getProjectDeletionSummary` 与 `deleteProject`：严格按设计文档 §4 A2 的 21 步（阶段 B 再追加第 22 步 `project_item_templates`）顺序执行删除；先 `UPDATE work_items SET parent_id = NULL WHERE project_id = $1 AND parent_id IS NOT NULL`。
2. `src/server/projects/favorites.ts`：单条聚合查询实现 `listProjectCards`（无 N+1）与 `setProjectFavorite`。
3. `src/server/accounts/admin.ts`：实现 `updateWorkspaceProjectAdmin(actor, projectId, userId, targetRole)`，严格遵守锁序与最小权限检查。

- [ ] **Step 4: Run integration tests & check**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-lifecycle.test.ts tests/integration/access.test.ts && npm run check`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/server/projects/lifecycle.ts src/server/projects/favorites.ts src/server/accounts/admin.ts tests/integration/project-lifecycle.test.ts
git commit -m "feat(projects): 实现项目编辑、删除、归档、收藏及工作区管理员删改服务层"
```

---

### Task 3: Server Actions (`src/actions/project-lifecycle.ts`) 与共享弹窗/色板 UI 原语

**Files:**

- Create: `src/actions/project-lifecycle.ts`
- Create: `src/ui/projects/project-color-picker.tsx`
- Create: `src/ui/projects/edit-project-dialog.tsx`
- Create: `src/ui/projects/delete-project-dialog.tsx`
- Test: `tests/unit/action-runtime.test.ts`（自动覆盖所有 `'use server'` 鉴权守卫）

**Interfaces:**

- Consumes: `src/server/projects/lifecycle.ts`, `src/server/projects/favorites.ts`, `src/server/accounts/admin.ts` (`updateWorkspaceProjectAdmin`), `src/actions/session.ts` (`withProtectedAction`), `src/components/ui/dialog.tsx`
- Produces:
  - `src/actions/project-lifecycle.ts`:
    - `export async function updateProjectProfileAction(projectId: Id, input: ProjectProfileInput): Promise<{ ok: true; project: ProjectRef } | { ok: false; error: string }>`
    - `export async function setProjectArchivedAction(projectId: Id, archived: boolean): Promise<{ ok: true; project: ProjectRef } | { ok: false; error: string }>`
    - `export async function loadProjectDeletionSummaryAction(projectId: Id): Promise<{ ok: true; data: ProjectDeletionSummary } | { ok: false; error: string }>`
    - `export async function deleteProjectAction(projectId: Id, confirmCode: string): Promise<{ ok: true; deleted: { id: Id; code: string; name: string } } | { ok: false; error: string }>`
    - `export async function toggleProjectFavoriteAction(projectId: Id, favorite: boolean): Promise<{ ok: true } | { ok: false; error: string }>`
    - `export async function updateWorkspaceProjectAdminAction(projectId: Id, userId: Id, targetRole: 'member' | null): Promise<{ ok: true } | { ok: false; error: string }>`
  - `src/ui/projects/project-color-picker.tsx`: `ProjectColorPicker` + `resolveProjectAccentColor(color: ProjectColor | null): string`（映射到 `--ws-status-*-fg` / `--ws-primary`）
  - `src/ui/projects/edit-project-dialog.tsx`: `EditProjectDialog`（`shadcn/ui Dialog`，编辑名称/简介/主题色，含 `role="alert"` 持久错误提示与 `notifySuccess`）
  - `src/ui/projects/delete-project-dialog.tsx`: `DeleteProjectDialog`（`shadcn/ui Dialog`，打开时加载影响摘要、要求输入精确 `project.code`、删除后支持回调 `onDeleted` 或跳转 `/projects`）

- [ ] **Step 1: Implement `src/actions/project-lifecycle.ts`**

所有写操作通过 `withProtectedAction` 校验登录与同源，并按需 `revalidatePath('/admin')`、`'/projects'`、`'/projects/' + projectId`、`'/projects/' + projectId + '/settings'`、`'/my-tasks'`、`'/workload'`，返回清晰中文错误文案。

- [ ] **Step 2: Implement `ProjectColorPicker`, `EditProjectDialog`, and `DeleteProjectDialog`**

全部使用 Tailwind v4 工具类与 `src/components/ui/dialog.tsx`、`lucide-react` 图标，不修改任何 `.css` 文件；确保弹窗内所有表单项具备清晰 `<label>` 与 `aria-label`、按钮在 `pending` 时防重复提交、错误通过 `role="alert"` 持久展示。

- [ ] **Step 3: Run static checks and unit tests**

Run: `npm run check`
Expected: PASS（含 `architecture-guards.test.ts` 的 Server Action 鉴权与分层 DAG 检查）。

- [ ] **Step 4: Commit**

```bash
git add src/actions/project-lifecycle.ts src/ui/projects/project-color-picker.tsx src/ui/projects/edit-project-dialog.tsx src/ui/projects/delete-project-dialog.tsx
git commit -m "feat(projects): 新增项目生命周期 Server Actions 与编辑/删除确认弹窗"
```

---

### Task 4: 「我的项目」空间首页增强（A4）与工作区管理 `/admin` 升级（A1/A2/A3/A5）

**Files:**

- Create: `src/ui/projects/projects-home.tsx`
- Create: `src/ui/management/admin-project-row.tsx`
- Modify: `src/app/projects/page.tsx:1-84`
- Modify: `src/app/admin/page.tsx:134-198`

**Interfaces:**

- Consumes: `listProjectCards`, `toggleProjectFavoriteAction`, `EditProjectDialog`, `DeleteProjectDialog`, `setProjectArchivedAction`, `updateWorkspaceProjectAdminAction`, `AdminForm`
- Produces:
  - `/projects` 页面：顶部搜索框 + `全部活跃` / `仅收藏` / `已归档` 分段筛选 + 收藏置顶卡片（顶部主题色条、星标按钮与卡片链接兄弟定位、简介 2 行截断、进行中迭代名/待办数/成员数摘要）；无任何可见项目时保留 `暂无项目。请联系管理员。`。
  - `/admin` 项目卡片：每行使用 `AdminProjectRow` 展示主题色点、代号、名称、已归档标记、可操作管理员胶囊（含「待设置密码」标记、每个管理员提供「改为普通成员」与「移出项目」操作及最后一位有效管理员保护提示）、过滤已有管理员的补位下拉、以及「编辑」「归档/恢复」「删除项目」按钮。

- [ ] **Step 1: Implement `src/ui/projects/projects-home.tsx` and update `src/app/projects/page.tsx`**

确保保留 `.projects-grid`、`.project-card` 及内部 `<Link href="/projects/${p.id}" className="project-card-link">`，星标按钮作为 `.project-card` 的独立兄弟按钮（绝不嵌套在 `<a>` 内），窄屏 390px 自动单列不溢出。

- [ ] **Step 2: Implement `src/ui/management/admin-project-row.tsx` and update `src/app/admin/page.tsx`**

1. 在 `src/app/admin/page.tsx` 通过已加载的 `accounts` 为每个项目管理员附带 `ready: boolean`，同时过滤出该项目的可补位候选账户（活跃且当前非该项目管理员），传入 `AdminProjectRow`。
2. `AdminProjectRow` 保留 `AdminForm operation="supplement-project" label="补位项目管理员"`，对在任管理员展示胶囊与操作（`改为普通成员`、`移出项目`），活跃项目仅剩 1 位 `ready` 管理员时禁用其操作并附说明；行操作区挂载 `EditProjectDialog`（活跃项目）、`归档项目 / 恢复项目` 按钮、`DeleteProjectDialog`。
3. 严守 `/admin` 创建项目表单既有标签（`代号`、`项目名称`、`首位管理员`、`初始流程模板`、`创建项目`）不冲突，且 390px 窄屏下按钮组自动换行零横向溢出。

- [ ] **Step 3: Run check**

Run: `npm run check`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/ui/projects/projects-home.tsx src/app/projects/page.tsx src/ui/management/admin-project-row.tsx src/app/admin/page.tsx
git commit -m "feat(ui): 升级我的项目收藏搜索首页与工作区项目/管理员管理"
```

---

### Task 5: 项目设置页（基本信息 + 危险操作区）与已归档项目工作台全链路只读态

**Files:**

- Create: `src/ui/settings/project-general-panel.tsx`
- Create: `src/ui/settings/project-danger-panel.tsx`
- Modify: `src/app/projects/[projectId]/settings/page.tsx:1-371`
- Modify: `src/app/projects/[projectId]/settings/tokens/page.tsx:20-55`
- Modify: `src/app/projects/[projectId]/page.tsx:145-273`
- Modify: `src/app/projects/[projectId]/items/[itemId]/page.tsx:24-72`
- Modify: `src/ui/workspace/project-header.tsx:50-125`
- Modify: `src/ui/item-detail/item-detail-editor.tsx`（接收 `projectArchived?: boolean` 并与 `item.archivedAt` 合并计算只读态）
- Modify: `src/ui/item-detail/item-detail-drawer.tsx`（透传 `projectArchived`）
- Modify: `src/ui/table/work-table.tsx` & `src/ui/board/board.tsx` & `src/ui/table/toolbar.tsx`（支持 `readOnly?: boolean` 时隐藏/禁用编辑、批量操作、拖拽改状态、视图增删改与新建入口）

**Interfaces:**

- Consumes: `updateProjectProfileAction`, `setProjectArchivedAction`, `DeleteProjectDialog`, `ProjectColorPicker`
- Produces:
  - `/projects/[projectId]/settings` 顶部「基本信息」卡片（提交按钮 `保存基本信息`）与底部「项目状态与危险操作」卡片（项目管理员可见归档/恢复，工作区管理员额外可见永久删除并删除后跳转 `/projects`）；
  - 项目工作台、详情页、抽屉、设置页、令牌页在 `project.archivedAt !== null` 时全部清晰展示「已归档」徽标与只读提示横幅并禁用写入交互（令牌页仍允许撤销旧令牌）。

- [ ] **Step 1: Implement `ProjectGeneralPanel` and `ProjectDangerPanel`, wire into `settings/page.tsx` and `tokens/page.tsx`**

1. `ProjectGeneralPanel`：展示只读 `project.code`（提示「创建后不可修改」）、`项目名称`、`项目简介`（500 字计数）、`ProjectColorPicker`、`保存基本信息` 按钮；归档态禁用控件。
2. `ProjectDangerPanel`：展示归档/恢复区块（附明确影响说明）；若 `workspaceAdmin` 为真，额外渲染「永久删除项目」区块及 `DeleteProjectDialog`（成功后 `router.push('/projects')` + `router.refresh()`）。
3. `settings/page.tsx`：归档态下顶部展示只读提示条，对其余设置卡片（迭代/状态/成员/工作流/自定义字段）加只读禁写提示或 `fieldset disabled`（保证不可误点提交，同时保持底部 `ProjectDangerPanel` 可点击「恢复项目」/「永久删除项目」）。
4. `tokens/page.tsx`：归档态隐藏「签发只读令牌」表单并提示仅支持撤销已有令牌。

- [ ] **Step 2: Wire archived read-only UX across workspace, board, table, and item detail**

1. `ProjectHeader`：在项目名旁渲染主题色小色点（`resolveProjectAccentColor(project.color)`），归档态渲染「已归档」徽标；当 `project.archivedAt` 非空时隐藏迭代结转按钮。
2. `src/app/projects/[projectId]/page.tsx`：`const projectArchived = Boolean(project.archivedAt)`；顶部展示只读横幅（管理员附「前往项目设置恢复」链接）；`canCreate = !projectArchived && !selected?.archivedAt && !archived`；将 `readOnly={projectArchived}` 传入 `Board`、`TableToolbar`、`WorkTable`、`ItemDetailDrawer`（`Board` 归档态禁用拖拽和列内状态修改、隐藏 `管理状态`；`WorkTable` 归档态禁用行内下拉/日期/多选批量栏；`TableToolbar` 归档态隐藏视图保存/更新/删除表单；`ItemDetailEditor` 合并 `const effectiveReadOnly = Boolean(item.archivedAt) || Boolean(initialDetail.project.archivedAt)` 禁用字段保存、归档/恢复按钮、评论与清单编辑）。
3. **行数棘轮红线**：`work-table.tsx`（999 行）、`board.tsx`（964 行）、`item-detail-editor.tsx`（891 行）已贴顶 `tests/arch/ratchet-baseline.json` 上限，`toolbar.tsx`（800/802）仅余 2 行；改动这 4 个文件时须保持各自总行数严格 `<=` 基线值（通过就地抽离小块子组件/纯函数到同目录新文件，禁止修改 `ratchet-baseline.json` 中的 `sourceFileMaxLines`）。

- [ ] **Step 3: Run check**

Run: `npm run check`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/ui/settings/project-general-panel.tsx src/ui/settings/project-danger-panel.tsx src/app/projects/ src/ui/workspace/project-header.tsx src/ui/item-detail/ src/ui/table/ src/ui/board/
git commit -m "feat(ui): 落地项目基本信息/危险操作设置面板与归档项目全链路只读态"
```

---

### Task 6: 阶段 A 端到端测试（E2E + 无障碍 + 窄屏）与全量门禁验证

**Files:**

- Create: `tests/e2e/p6-phase-a.spec.ts`
- Modify: `tests/e2e/a11y.spec.ts`（如需要补充归档/我的项目覆盖，或直接在 `p6-phase-a.spec.ts` 运行 `@axe-core/playwright` 扫描）

**Interfaces:**

- Consumes: `tests/support/fixtures.ts`, `tests/support/setup-db.ts`, `@axe-core/playwright`
- Produces: 覆盖阶段 A 全业务流程与 `1280×800` / `390×844` 零横向溢出 + 无障碍校验的 Playwright E2E 套件。

- [ ] **Step 1: Write `tests/e2e/p6-phase-a.spec.ts`**

覆盖核心用户旅程：

1. `/projects` 首页：收藏置顶刷新后持久化、关键词搜索、切换「仅收藏 / 全部活跃 / 已归档」、卡片展示主题色/简介/摘要计数、390px 无溢出。
2. `/projects/[id]/settings`：项目管理员修改名称、简介与主题色（`保存基本信息`），验证页头、`/projects` 与 `/my-tasks` 同步更新；普通项目管理员看不到「永久删除项目」区块。
3. `/admin` 补位管理员删改与项目生命周期：
   - 补位新管理员后，在 `/admin` 对管理员执行「改为普通成员」与「移出项目」；
   - 仅剩最后一位有效管理员时按钮禁用保护；
   - 工作区管理员在 `/admin` 编辑项目名称/简介、归档项目、验证归档项目进入工作台后呈只读横幅且可自由切换历史迭代、恢复归档项目；
   - 点击「删除项目」，弹窗展示工作项/迭代/成员摘要，输入错误代号按钮禁用，输入精确代号确认删除后项目消失且可重新创建同代号项目。
4. 在项目设置页由工作区管理员删除项目后自动跳转 `/projects`。
5. 在 `/projects`、`/admin`、`/projects/[id]/settings` 及归档项目工作台执行 `1280×800` / `390×844` 零横向溢出检查与 `AxeBuilder` 无障碍扫描。

- [ ] **Step 2: Run full gate verification**

Run: `npm run verify`
Expected: `check`、`test:integration`、`test:e2e`（含所有历史 E2E 与 `p6-phase-a.spec.ts`）与 `npm run build` 全部通过。

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/p6-phase-a.spec.ts
git commit -m "test(e2e): 补充 P6 阶段 A 项目全生命周期与无障碍端到端验收"
```

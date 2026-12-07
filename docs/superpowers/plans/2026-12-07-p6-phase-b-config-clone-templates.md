# P6 阶段 B · 项目配置克隆与按类型工作项描述模板 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 支持在创建新项目时从已有项目克隆配置（工作流状态/默认状态/流转规则、启用自定义字段、团队共享视图、描述模板），并支持在项目设置中按 `任务 / 需求 / 缺陷` 配置默认 Markdown 描述模板且在新建弹窗与行内快建中智能预填。

**Architecture:** 新增不可变迁移 `012_project_item_templates.sql` 创建 `project_item_templates` 表并接入 `deleteProject` 清理链；新增 `src/shared/item-templates.ts`（推荐模板常量与视图配置 ID 重映射纯函数）、`src/server/projects/item-templates.ts` 与 `src/server/projects/clone.ts`；扩展 `createProject` 与 `createItem`；在项目设置新增 `ItemTemplatesPanel`，在 `/admin` 升级创建项目表单支持「流程模板 / 复制已有项目」二选一，并在 `CreateItemDialog` 集成描述编辑与切换类型智能预填。

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL (`pg`, `node-pg-migrate`), Zod, Tailwind CSS v4, `shadcn/ui`, Vitest, Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-p6-project-lifecycle-design.md`

## Global Constraints

- 严格遵守 6 层单向依赖、文件 `<= 500` 行上限与零 `@layer legacy` CSS 增长。
- 历史迁移 `001..011` 不可修改；新增 `db/migrations/012_project_item_templates.sql` 并在 `tests/arch/ratchet-baseline.json` 登记 SHA-256。
- `/admin` 创建项目表单默认模式保持「使用流程模板」，保留精确标签 `代号`、`项目名称`、`首位管理员`、`初始流程模板`、`创建项目`（兼容 `tests/e2e/p3-phase-b.spec.ts`）。
- 克隆项目严禁复制任何工作项、父子关系、评论、清单、事件、迭代、成员、个人视图、AI 令牌、私有流程模板或编号计数器；克隆不继承源项目 `description` 与 `color`。
- 新项目默认无描述模板，既有未配置模板的测试与 `createItem` 调用行为 100% 不变；显式传入 `description: ''` 时不得被模板覆写。

## Review Focus

- **共享视图克隆中的脏引用清洗**：源项目的团队共享视图含 `filters.assignees: [某成员UUID, 'unassigned']`、`filters.statusIds`、`filters.customFields`、`columns: ['cf:<已停用字段ID>', 'cf:<已启用字段ID>']`、`sort: { field: 'cf:<已停用字段ID>', direction: 'asc' }` 时，克隆后必须保留 `'unassigned'` 并移除成员 UUID、将启用状态/启用自定义字段重映射为新 UUID、丢弃未克隆/停用字段引用并回退非法排序，最终严格通过 `viewConfigSchema` 校验。
- **克隆源项目未勾选工作流但勾选共享视图**：若 `cloneOptions.workflow === false` 且 `cloneOptions.teamViews === true`，新项目回退精简三态且克隆的共享视图清空 `statusIds`（绝不保留源项目旧 statusId）。
- **克隆与流程模板参数互斥**：`createProject` 同时传入 `templateId` 与 `cloneFromProjectId` 时抛 `DomainError('invalid')`。
- **弹窗切换类型保护手工编辑**：用户在 `CreateItemDialog` 把类型从「任务」切到「缺陷」自动填入缺陷模板，再手工修改正文后切到「需求」，必须保留用户已写正文不覆盖，同时提供「套用「需求」模板」按钮供显式套用。
- **删除项目连带清理 `project_item_templates`**：配置了描述模板的项目执行 `deleteProject` 时不会触发外键约束报错且模板记录被完整删除。

---

### Task 1: 迁移 `012_project_item_templates.sql`、描述模板服务层与 `createItem` 自动套用

**Files:**

- Create: `db/migrations/012_project_item_templates.sql`
- Modify: `tests/arch/ratchet-baseline.json`（登记 `012_project_item_templates.sql` SHA-256）
- Create: `src/shared/item-templates.ts`
- Create: `src/server/projects/item-templates.ts`
- Modify: `src/server/projects/lifecycle.ts`（在 `deleteProject` 事务拓扑中增加 `DELETE FROM project_item_templates WHERE project_id = $1`）
- Modify: `src/server/work-items/commands.ts:121-160`（当 `raw.description === undefined` 时自动应用项目描述模板）
- Modify: `src/actions/project.ts:57-125`（`CreateItemInlineInput` 增加可选 `description?: string` 并按 `raw.description !== undefined` 透传）
- Test: `tests/integration/project-item-templates.test.ts`

**Interfaces:**

- Consumes: `src/server/projects/access.ts` (`lockProject`, `requireProject`), `src/shared/contracts.ts` (`ItemType`, `itemTypeSchema`, `postgresText`), `src/shared/view-config.ts` (`ViewConfig`)
- Produces:
  - `src/shared/item-templates.ts`:
    - `export const recommendedItemTemplates: Record<ItemType, string>`
    - `export type ProjectItemTemplatesMap = Record<ItemType, string>`
    - `export function remapClonedViewConfig(config: ViewConfig, maps: { statusIds: ReadonlyMap<Id, Id>; customFieldIds: ReadonlyMap<Id, Id> }): ViewConfig`
  - `src/server/projects/item-templates.ts`:
    - `export async function listProjectItemTemplates(actor: Actor, projectId: Id): Promise<ProjectItemTemplatesMap>`
    - `export async function saveProjectItemTemplate(actor: Actor, projectId: Id, itemType: ItemType, templateMarkdown: string): Promise<ProjectItemTemplatesMap>`
    - `export async function getItemDescriptionTemplateInTx(client: PoolClient, projectId: Id, itemType: ItemType): Promise<string>`

- [ ] **Step 1: 编写迁移 `012_project_item_templates.sql` 并登记 SHA-256**

按设计文档 §4 阶段 B 编写完整 Up / Down SQL，计算 SHA-256 并写入 `tests/arch/ratchet-baseline.json`。

- [ ] **Step 2: Write failing integration tests in `tests/integration/project-item-templates.test.ts`**

断言覆盖：

1. 新项目 `listProjectItemTemplates` 返回 `{ task: '', requirement: '', defect: '' }`；普通成员可读取、不可保存（`forbidden`）；项目管理员保存、更新与清空（`''`）均生效；已归档项目不可保存（`conflict`）。
2. 为 `defect` 配置模板后：`createItem` 省略 `description` 自动填入该模板；显式传 `description: ''` 保持 `''` 不被覆盖；显式传自定义正文保持自定义正文；`task` 未配模板仍为 `''`。
3. 配置了描述模板的项目执行 `deleteProject` 顺利清空且不报外键错误。

- [ ] **Step 3: Run test to verify it fails**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-item-templates.test.ts`
Expected: FAIL。

- [ ] **Step 4: Implement `src/shared/item-templates.ts`, `src/server/projects/item-templates.ts`, and wire `commands.ts` / `lifecycle.ts` / `actions/project.ts`**

1. 在 `src/shared/item-templates.ts` 定义 `recommendedItemTemplates`（精确对齐设计文档 §4 B2 文案）与 `remapClonedViewConfig`（覆盖 Review Focus 全部清洗规则）。
2. 在 `src/server/projects/item-templates.ts` 实现 `listProjectItemTemplates`、`saveProjectItemTemplate`、`getItemDescriptionTemplateInTx`。
3. 在 `src/server/work-items/commands.ts` 的 `createItem` 中，仅当 `raw.description === undefined` 时调用 `getItemDescriptionTemplateInTx(client, projectId, itemType)`，否则使用 `input.description ?? ''`。
4. 在 `src/server/projects/lifecycle.ts` 的 `deleteProject` 中加入 `DELETE FROM project_item_templates WHERE project_id = $1`。
5. 在 `src/actions/project.ts` 为 `CreateItemInlineInput` 添加可选 `description?: string` 并按 `raw.description !== undefined` 透传（确保总行数 `<= 500`）。

- [ ] **Step 5: Run tests & check**

Run: `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-item-templates.test.ts tests/integration/project-lifecycle.test.ts && npm run check`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add db/migrations/012_project_item_templates.sql tests/arch/ratchet-baseline.json src/shared/item-templates.ts src/server/projects/item-templates.ts src/server/projects/lifecycle.ts src/server/work-items/commands.ts src/actions/project.ts tests/integration/project-item-templates.test.ts
git commit -m "feat(projects): 迁移 012 与项目按类型工作项描述模板服务层"
```

---

### Task 2: 项目配置克隆服务层（B1）与单元测试 / 集成测试

**Files:**

- Create: `src/server/projects/clone.ts`
- Modify: `src/server/projects/access.ts:13-22,104-150`（`createProject` 扩展 `cloneFromProjectId` 与 `cloneOptions`）
- Test: `tests/unit/item-templates-remap.test.ts`
- Test: `tests/integration/project-clone.test.ts`

**Interfaces:**

- Consumes: `remapClonedViewConfig` (`src/shared/item-templates.ts`), `assertWorkflowInvariants` (`src/server/work-items/workflows.ts`), `viewConfigSchema` (`src/server/views/queries.ts`)
- Produces:
  - `src/server/projects/clone.ts`:
    - `export type ProjectCloneOptions = { workflow?: boolean; customFields?: boolean; itemTemplates?: boolean; teamViews?: boolean }`
    - `export async function cloneProjectConfigurationInTx(client: PoolClient, sourceProjectId: Id, targetProjectId: Id, options: ProjectCloneOptions): Promise<void>`
  - `src/server/projects/access.ts`:
    - `createProject` 支持 `{ code, name, adminUserId, templateId?, cloneFromProjectId?, cloneOptions?, description?, color? }`（`templateId` 与 `cloneFromProjectId` 互斥）。

- [ ] **Step 1: Write failing unit & integration tests**

1. `tests/unit/item-templates-remap.test.ts`：覆盖 `remapClonedViewConfig` 全部清洗边界（重映射状态/自定义字段 ID、清理成员 UUID 保留 `'unassigned'`、移除停用/未复制字段的列与排序回退、空 `statusIds` 映射清空）。
2. `tests/integration/project-clone.test.ts`：
   - 源项目配置分类型状态（含停用状态）、流转规则、启用与停用自定义字段、描述模板、团队共享视图（含成员与状态与自定义字段筛选）与个人视图、工作项、迭代、评论、AI 令牌、私有流程模板、项目简介与主题色；
   - 克隆创建新项目（全选选项）：验证新项目完整复制启用状态/流转规则/启用自定义字段/描述模板/清洗重映射后的团队共享视图；验证停用状态与停用字段未复制；验证业务数据零复制（0 工作项、0 迭代、0 评论、0 令牌、仅 1 位新指定管理员、`project_counters.last_number === 0`、`description === ''`、`color === null`）；
   - 验证从**已归档项目**克隆配置仍可成功；
   - 验证 `workflow: false, teamViews: true` 回退精简三态并清空共享视图旧 `statusIds`；
   - 验证同时传 `templateId` 和 `cloneFromProjectId` 抛 `invalid`，不存在的 `cloneFromProjectId` 抛 `not_found`。

- [ ] **Step 2: Run tests to verify failure**

Run: `npm run test:unit -- tests/unit/item-templates-remap.test.ts` and `set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-clone.test.ts`
Expected: FAIL。

- [ ] **Step 3: Implement `src/server/projects/clone.ts` and integrate into `createProject`**

严格在 `createProject` 单事务内执行：校验 `templateId` 与 `cloneFromProjectId` 互斥；若克隆则调用 `cloneProjectConfigurationInTx`，若不勾选 `workflow` 则先写入默认精简三态再继续克隆其他勾选模块；对重映射后的共享视图以 `parse(viewConfigSchema, ...)` 严格校验后写入。

- [ ] **Step 4: Run unit & integration tests + check**

Run: `npm run test:unit -- tests/unit/item-templates-remap.test.ts && set -a && . ./.env.example && set +a && npm run test:integration -- tests/integration/project-clone.test.ts && npm run check`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/server/projects/clone.ts src/server/projects/access.ts tests/unit/item-templates-remap.test.ts tests/integration/project-clone.test.ts
git commit -m "feat(projects): 实现从已有项目克隆配置创建新项目"
```

---

### Task 3: 阶段 B Actions 与前端交互（描述模板面板、新建弹窗智能预填、`/admin` 克隆创建表单）

**Files:**

- Modify: `src/actions/project-lifecycle.ts`（新增 `saveProjectItemTemplateAction`）
- Modify: `src/actions/admin.ts`（`create-project` 解析 `initMode`、`cloneFromProjectId` 与 4 个克隆复选框）
- Create: `src/ui/settings/item-templates-panel.tsx`
- Create: `src/ui/management/admin-create-project-form.tsx`
- Modify: `src/app/projects/[projectId]/settings/page.tsx`（加载并挂载 `ItemTemplatesPanel`）
- Modify: `src/app/admin/page.tsx`（使用 `AdminCreateProjectForm` 替换原创建项目 `AdminForm`）
- Modify: `src/app/projects/[projectId]/page.tsx`（加载 `itemTemplates` 并传给 `CreateItemDialog` / `TableToolbar`）
- Modify: `src/ui/table/toolbar.tsx`（透传 `itemTemplates` 给 `CreateItemDialog`）
- Modify: `src/ui/workspace/create-item-dialog.tsx`（新增描述输入框与切换类型智能预填/防覆盖逻辑）

**Interfaces:**

- Consumes: `listProjectItemTemplates`, `saveProjectItemTemplate`, `recommendedItemTemplates`, `AdminForm` / `administerWorkspace`
- Produces:
  - `saveProjectItemTemplateAction(projectId: Id, itemType: ItemType, templateMarkdown: string): Promise<{ ok: true; templates: ProjectItemTemplatesMap } | { ok: false; error: string }>`
  - `/projects/[projectId]/settings`「工作项描述模板」卡片（任务/需求/缺陷三标签 + `填入推荐模板` + `清空` + `保存模板`，归档态禁用）；
  - `CreateItemDialog` 含 `描述（Markdown，可选）` 文本框，未手工编辑时随类型切换自动填充对应模板，已手工编辑时保留内容并在目标类型有模板时展示 `套用「<类型>」模板` 按钮；
  - `/admin` 创建项目支持切换「使用流程模板（默认）」/「复制已有项目配置」，默认态严格保留原有精确标签兼容既有 E2E。

- [ ] **Step 1: Add `saveProjectItemTemplateAction` and extend `administerWorkspace` `create-project`**

在 `src/actions/admin.ts` 的 `create-project` 分支：当 `initMode === 'clone'` 时解析 `cloneFromProjectId` 与 `cloneWorkflow`/`cloneCustomFields`/`cloneItemTemplates`/`cloneTeamViews`，否则沿用 `templateId`。

- [ ] **Step 2: Implement `ItemTemplatesPanel` and `AdminCreateProjectForm`, wire pages**

1. `ItemTemplatesPanel`：Tailwind v4 + `shadcn/ui` 风格，三标签切换，保存后 Toast 提示并刷新。
2. `AdminCreateProjectForm`：使用 `useActionState(administerWorkspace, {})`，默认 `initMode = 'template'` 渲染与原先完全一致的 `初始流程模板` 标签与控件；切至 `'clone'` 后展示源项目下拉与 4 个默认勾选的配置复选框；在 390px 窄屏无横向溢出。
3. 接入 `settings/page.tsx` 与 `admin/page.tsx`；改动 `src/ui/table/toolbar.tsx`（当前 800/802 行）透传 `itemTemplates` 时保持总行数 `<= 802`（必要时抽离小辅助模块，禁改行数基线）。

- [ ] **Step 3: Upgrade `CreateItemDialog` with smart template prefill & dirty protection**

在 `CreateItemDialog` 增加 `description` 状态与 `lastAppliedTemplate` 追踪：

- 打开弹窗时若 `itemTemplates?.task` 非空则自动填入并记录 `lastAppliedTemplate`；
- 切换 `type` 时，若当前 `description === '' || description === lastAppliedTemplate`，自动替换为新类型模板并更新 `lastAppliedTemplate`；否则保留用户输入并在目标类型模板非空且不同于当前正文时显示 `套用「<类型>」模板` 按钮；
- 提交时把 `description` 传给 `createAction`（用户清空即显式传 `""`）。

- [ ] **Step 4: Run check**

Run: `npm run check`
Expected: PASS（注意检查 `create-item-dialog.tsx` 与 `settings/page.tsx` 行数 `<= 500`）。

- [ ] **Step 5: Commit**

```bash
git add src/actions/project-lifecycle.ts src/actions/admin.ts src/ui/settings/item-templates-panel.tsx src/ui/management/admin-create-project-form.tsx src/app/projects/ src/app/admin/page.tsx src/ui/table/toolbar.tsx src/ui/workspace/create-item-dialog.tsx
git commit -m "feat(ui): 落地项目配置克隆创建表单与工作项描述模板编辑及智能预填"
```

---

### Task 4: 阶段 B 端到端测试与全量门禁验证

**Files:**

- Create: `tests/e2e/p6-phase-b.spec.ts`

**Interfaces:**

- Consumes: `tests/support/fixtures.ts`, `tests/support/setup-db.ts`, `@axe-core/playwright`
- Produces: 覆盖阶段 B 克隆创建与描述模板完整用户流程、窄屏布局与无障碍扫描的 E2E 套件。

- [ ] **Step 1: Write `tests/e2e/p6-phase-b.spec.ts`**

覆盖核心用户旅程：

1. 在源项目配置自定义状态、启用自定义字段、团队共享视图与「缺陷」描述模板（点击「填入推荐模板」并「保存模板」）。
2. 在源项目工作台打开「新建工作项」弹窗：切换到「缺陷」自动预填推荐模板；手工修改正文后再切到「需求」验证正文不被覆盖；提交创建并打开详情抽屉确认描述正确渲染；表格行内回车快建验证任务模板自动生效。
3. 前往 `/admin`，切换「复制已有项目配置」选中源项目创建新项目，进入新项目验证状态列、自定义字段、共享视图与描述模板全部就绪且工作项数为 0。
4. 验证 `1280×800` 与 `390×844` 零横向溢出 + `@axe-core/playwright` 无障碍通过。

- [ ] **Step 2: Run full gate verification**

Run: `npm run verify`
Expected: 全量 `check`、全部集成测试、全部 E2E 测试与 `npm run build` 全部通过。

- [ ] **Step 3: Commit**

```bash
git add tests/e2e/p6-phase-b.spec.ts
git commit -m "test(e2e): 补充 P6 阶段 B 克隆配置与描述模板端到端验收"
```

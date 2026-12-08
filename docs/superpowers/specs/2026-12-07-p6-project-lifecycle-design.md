# P6 · 项目全生命周期管理与飞书项目核心体验对齐设计

日期：2026-12-07  
基线：P0–P5 全部交付后的 `main` 分支（迁移至 `010_workload_capacity.sql`，6 层单向架构 + Tailwind CSS v4 + `shadcn/ui` Base UI 底座）  
视觉基线：严格沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 固定浅色工作台视觉体系与 `--ws-*` 令牌

---

## 1. 背景、目标与取舍（Intent & Why）

P0–P5 已完成约 10 人研发团队的项目内协作（表格/看板/抽屉/评论/清单/分类型状态流/两层父子任务/自定义字段）、项目统计与跨项目人力总览、以及前端组件底座现代化，但在**项目本身的全生命周期管理与空间复用**上存在明显缺口：

1. **已创建项目缺少基础维护与清理能力**：项目一旦创建便无法修改名称、补充简介或设定视觉色标，误建或测试项目也无法删除，导致列表污染且项目代号 `code` 永久被占。
2. **结项项目缺少只读封存手段**：已结束的真实业务项目既不适合物理销毁（需保留历史数据与报表），又会持续占据「我的项目」「我的工作台」「团队人力」的日常视野。
3. **多项目导航与初始化复用成本高**：「我的项目」页面缺少收藏置顶、搜索与状态概览；每次开新项目仅能复用流程模板，无法复用已有项目的自定义字段、共享视图或按类型工作项描述模板（如缺陷复现模板、需求 PRD 模板）。

### Goals（本轮达成目标）

分 **2 个独立可验收的垂直里程碑（阶段 A / 阶段 B）** 落地：

- **阶段 A · 项目全生命周期闭环（迁移 `011_project_lifecycle.sql`，优先交付）**：
  - **A1. 项目基本信息编辑**：支持修改项目名称、项目简介与 8 色主题色（项目代号 `code` 保持不可修改）。
  - **A2. 彻底删除项目**：工作区管理员经输入项目代号二次确认后，在单事务内按外键依赖拓扑彻底清除项目及全部下属数据，释放 `code`。
  - **A3. 项目归档与恢复**：支持将结项项目置为只读归档态（冻结写操作、退出「我的工作台」与默认「团队人力」，保留历史浏览、导出与只读 API/MCP），并支持按需恢复。
  - **A4. 「我的项目」空间首页增强**：支持个人收藏置顶、搜索、活跃/收藏/已归档筛选，以及项目卡片简介、主题色条与摘要计数。
  - **A5. 工作区管理页项目管理员删改**：补齐 `/admin` 补位项目管理员后的反向管理能力，支持工作区管理员在 `/admin` 将项目的在任管理员「降为普通成员」或「移出项目」（严格保留活跃项目至少一位已设密码有效管理员的底线，且不破坏工作区管理员与工作项的权限隔离）。
- **阶段 B · 项目配置复用与表单提效（迁移 `012_project_item_templates.sql`）**：
  - **B1. 克隆已有项目配置创建新项目**：创建项目时支持从已有项目复制启用状态、分类型默认状态、流转规则、启用的自定义字段、团队共享视图与工作项描述模板（不复制工作项、迭代、成员、评论、变更日志与令牌）。
  - **B2. 项目级工作项描述模板**：项目管理员可按 `任务 / 需求 / 缺陷` 分别配置默认 Markdown 描述模板（内置推荐模板一键填入），新建弹窗切换类型时智能预填且不覆盖已手工编辑的内容，行内快建未显式传入描述时自动套用。

### Non-Goals（明确不做）

- **不支持修改项目代号 `code`**：避免历史 `CODE-N` 工作项编号、审计快照、外部书签与文档引用出现语义漂移。
- **不做软删除回收站**：误建/测试清理走物理删除（A2），结项留存走只读归档（A3），避免在全站查询中引入 `deleted_at` 软删除过滤隐患。
- **本轮不纳入以下大型专题（留待后续 P7+ 单独设计）**：
  - 甘特图 / 时间线拖拽排期视图；
  - 突破 `task / requirement / defect` 三元枚举的自定义工作项类型；
  - 里程碑 / 发布版本多对多关联管理；
  - 只读观察者角色与字段级细粒度 RBAC；
  - 站内通知中心、飞书 Webhook 或邮件外发推送；
  - CSV / Excel 批量导入与项目级自动化规则引擎。

### Anti-Goals（绝不可破坏的底线）

- **不得误删或影响跨项目/工作区资产**：删除单个项目时，严禁影响成员账户、其他项目、工作区共享/内置流程模板（`workflow_templates.project_id IS NULL`）以及团队月度人力容量配置。
- **不得弱化权限边界与并发事务锁**：项目删除严格限定工作区管理员且服务端校验 `confirmCode`；归档项目的只读冻结必须在服务端统一事务锁中强制拦截，禁止仅靠前端隐藏按钮防护。
- **不得因为已归档项目锁死账户停用流程**：停用离职账户或重置临时凭据时，活跃项目仍严格要求至少保留一位有效项目管理员；已归档项目不再阻断账户停用，而恢复归档项目时重新强制校验至少存在一位有效项目管理员。
- **不得破坏既有 `/api/v1/*`、`/api/mcp` 与隐私边界**：不泄漏邮箱、登录名、任务描述、项目内部备注或凭据；仅在 `Project` 契约追加向后兼容的可选字段 `archivedAt`。
- **不得破坏架构与样式红线**：不修改历史迁移 `001..010`；不增加 10 个 `@layer legacy` CSS 文件行数；新增/改造源文件遵守 `<= 500` 行棘轮；桌面端 `1280×800` 与窄屏 `390×844` 保持零横向溢出。

---

## 2. 路线方案对比（Approaches）

### 2.1 删除项目实现策略（用户已确认选择方案 A）

| 方案                                            | 做法                                                                                                                                | 取舍                                                                                                                                  |
| :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| **方案 A：物理彻底删除 + 代号二次确认（已选）** | 单事务持工作区锁与项目锁，校验 `confirmCode === project.code`，按外键依赖拓扑清除项目下全部业务与配置表记录并删除 `projects` 行。   | 彻底清理误建/测试项目、立即释放 `code`、只读令牌自动失效、零全站查询漏过滤风险；代价是不可恢复，由二次输入代号 + 展示删除摘要防误删。 |
| 方案 B：软删除（`deleted_at` + 回收站，未选）   | 为 `projects` 增加 `deleted_at` 列，改造全站十余处项目查询、鉴权、人力、工作台与 API/MCP 过滤已删记录，并维护回收站与代号复用策略。 | 误删可恢复，但贯穿所有服务端查询，存在漏过滤泄漏数据的系统性风险，且与「归档封存」语义重叠。                                          |

### 2.2 整体范围与分阶段策略（设计建议，待用户确认）

| 方案                                                                    | 做法                                                                                                                                                         | 取舍                                                                                                                    |
| :---------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| **方案 1：分两阶段垂直交付（阶段 A 生命周期 + 阶段 B 复用提效，推荐）** | 阶段 A（迁移 `011`）先完整交付改名/简介/主题色、彻底删除、归档恢复与「我的项目」收藏搜索；验证通过后再交付阶段 B（迁移 `012`）克隆项目配置与按类型描述模板。 | 既快速解决当前最高频的改名/删除痛点，又按飞书项目对齐脉络顺滑补齐高 ROI 项目级能力；两阶段边界清晰、风险隔离。          |
| 方案 2：仅做项目改名与删除（备选）                                      | 零数据库迁移，仅增加改名与删除入口。                                                                                                                         | 交付最快，但缺少项目归档封存、收藏搜索、项目克隆与描述模板等高频飞书对齐能力，结项项目仍只能删除或继续污染待办/人力页。 |
| 方案 3：合并甘特图/通知/自动化一次性交付（放弃）                        | 在同一设计中纳入时间线排期、消息推送与自动化规则。                                                                                                           | 跨域耦合过重、偏离「项目生命周期与配置管理」单一主题，且引入外网/队列架构分歧。                                         |

---

## 3. 全局架构与约束（Constraints）

1. **6 层单向依赖与模块拆分**：
   - `src/shared/project-colors.ts`（或扩展 `src/shared/contracts.ts`）：复用 `statusColorSchema` 定义 `projectColorSchema` / `ProjectColor`（`slate | blue | indigo | violet | emerald | amber | orange | rose`）与项目摘要纯类型；零框架/`pg` 依赖。
   - `src/server/accounts/admin.ts`：调整 `lockAccountProjects` 仅校验活跃项目，新增 `updateWorkspaceProjectAdmin` 支持工作区管理员对项目在任管理员执行降级/移出（保持 `listWorkspaceProjects` 的 `administrators: Array<{ id, displayName }>` 返回结构兼容既有集成测试）；
   - `src/server/projects/`：
     - `access.ts`：扩展 `ProjectRef` 与 `lockProject` / `listVisibleProjects` / `getProject` / `createProject`；
     - `lifecycle.ts`（新增）：`updateProjectProfile`、`setProjectArchived`、`getProjectDeletionSummary`、`deleteProject`；
     - `favorites.ts`（新增）：`listProjectCards`（含收藏状态与摘要计数）、`setProjectFavorite`；
     - `clone.ts`（阶段 B 新增）：`cloneProjectConfigurationInTx`；
     - `item-templates.ts`（阶段 B 新增）：`listProjectItemTemplates`、`saveProjectItemTemplate`、`getItemDescriptionTemplateInTx`。
   - `src/actions/`：
     - `project-lifecycle.ts`（新增）：独占 `'use server'`，承载改名/基础信息编辑、归档/恢复、删除预览与执行、收藏切换、描述模板保存等 Protected Actions（避免已达 478 行的 `src/actions/project.ts` 突破 500 行棘轮）；
     - `admin.ts`：扩展 `create-project` 支持阶段 B 克隆选项（编辑/归档/删除由 `project-lifecycle.ts` 提供专用类型安全 Action，不再堆叠无类型 `FormData` 开关）。
   - `src/ui/`：
     - 新增 `src/ui/projects/projects-home.tsx`、`src/ui/projects/project-color-picker.tsx`、`src/ui/projects/delete-project-dialog.tsx`、`src/ui/projects/edit-project-dialog.tsx`、`src/ui/settings/project-general-panel.tsx`、`src/ui/settings/project-danger-panel.tsx`、`src/ui/settings/item-templates-panel.tsx`、`src/ui/management/admin-create-project-form.tsx`（阶段 B）。
     - 严禁向 `src/ui/**/*.css` 增加任何行数；新组件全部使用 Tailwind CSS v4 工具类与 `src/components/ui/`（`Dialog`、`Button`、`Tooltip` 等），颜色严格引用 `--ws-*` 与既有状态色令牌。
2. **数据库迁移与校验和**：
   - 保持 `db/migrations/001..010` 绝对只读；新增 `011_project_lifecycle.sql`（阶段 A）与 `012_project_item_templates.sql`（阶段 B），含完整 `-- Down Migration`，并在 `tests/arch/ratchet-baseline.json` 中同步登记 SHA-256。
3. **既有 E2E 与无障碍选择器红线**：
   - `/projects` 保留 `.projects-grid`、每张卡片内的 `a[href="/projects/${id}"]`（含项目名称）以及完全无项目时的空态文案 `暂无项目。请联系管理员。`。
   - `/admin` 的创建项目表单保留精确标签 `代号`、`项目名称`、`首位管理员`、`初始流程模板` 与提交按钮 `创建项目`（默认模式保持为「使用流程模板」）；每行项目的编辑/删除采用点击后挂载的 `Dialog`，避免页面内出现多个同标签 `项目名称` 输入框冲突。
   - `/projects/[projectId]/settings` 的项目基本信息提交按钮命名为 **`保存基本信息`**，避免与状态行的 `保存名称` 按钮文案碰撞。

---

## 4. 详细设计

### 阶段 A · 项目全生命周期管理（迁移 `011_project_lifecycle.sql`）

#### 数据库变更（`011_project_lifecycle.sql`）

```sql
-- Up Migration
ALTER TABLE projects
  ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  ADD COLUMN color text CHECK (color IS NULL OR color IN ('slate','blue','indigo','violet','emerald','amber','orange','rose')),
  ADD COLUMN archived_at timestamptz(3);

CREATE TABLE project_favorites (
  user_id uuid NOT NULL REFERENCES accounts(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, project_id)
);
CREATE INDEX project_favorites_by_project ON project_favorites(project_id);

-- Down Migration
DROP TABLE project_favorites;
ALTER TABLE projects
  DROP COLUMN archived_at,
  DROP COLUMN color,
  DROP COLUMN description;
```

#### 核心数据类型扩展

`ProjectRef` 扩展为：

```ts
export type ProjectRef = {
  id: Id;
  code: string;
  name: string;
  description: string;
  color: StatusColor | null;
  archivedAt: string | null;
};
```

- `color === null` 时统一回退为主色 `blue`（`var(--ws-primary)`），历史项目零数据迁移成本。
- `listVisibleProjects(actor, options?: { includeArchived?: boolean })`：
  - `actor.kind === 'token'`：忽略 `includeArchived`，始终返回令牌绑定的项目（已归档项目仍支持历史只读查询）。
  - `actor.kind === 'user'`：默认 `includeArchived = false`（仅返回 `p.archived_at IS NULL` 的活跃项目，天然保证 `/my-tasks` 与 `/workload` 不被已归档项目污染）；显式传 `{ includeArchived: true }` 时返回用户可见的全部活跃与已归档项目（供 `/projects` 首页切换查看）。

#### A1. 项目基本信息编辑（名称 + 简介 + 主题色）

- **字段校验**：
  - `name`：`postgresText.trim().min(1).max(120)`（非空、去首尾空格、不含 NUL 字符；无全局唯一约束）。
  - `description`：`postgresText.trim().max(500)`（可选，默认空字符串；纯文本渲染，不解析 Markdown/HTML）。
  - `color`：`statusColorSchema.nullable()`（`null` 表示默认蓝）。
  - `createProject` 服务层入参同步接受可选的 `description?: string`（默认 `''`）与 `color?: StatusColor | null`（默认 `null`）；`/admin`「创建项目」表单条保持精简（不额外塞入简介与色板，避免 390px 窄屏拥挤），创建后在 `/admin` 的「编辑」弹窗或项目设置「基本信息」中补充简介与主题色；阶段 B 克隆项目时**不继承**源项目的 `description` 与 `color`（设计决策：保持创建入口简洁并避免新旧项目视觉混淆）。
- **服务层命令 `updateProjectProfile(actor, projectId, input)`**：
  - 支持两种授权路径（通过显式权限检查，不放宽普通成员权限）：
    1. **项目管理员**：在事务内执行 `lockProject(client, actor, projectId, 'admin')`（若项目已归档，自动抛 `conflict` 拒绝编辑）。
    2. **工作区管理员**（即使非该项目成员）：在事务内先 `lockWorkspace(client)` + `requireWorkspaceAdmin(actor, client)`，再 `SELECT id, archived_at FROM projects WHERE id = $1 FOR UPDATE`；不存在抛 `not_found`，已归档抛 `conflict`（「项目已归档，请先恢复后再编辑基本信息」）。
  - 更新 `projects SET name = $2, description = $3, color = $4 WHERE id = $1` 并返回最新 `ProjectRef`。
- **界面入口与交互**：
  - **项目设置页 `/projects/[projectId]/settings`**（项目管理员可见）：页面顶部第一张卡片为 **「基本信息」**，展示只读的项目代号 `code`（附说明「创建后不可修改」）、可编辑的 `项目名称`、`项目简介`（多行文本框，显示字数上限 `500`）与 `主题色` 8 色色点选择器，底部提供 **`保存基本信息`** 按钮与就地 `role="alert"` / Toast 反馈；项目已归档时表单控件禁用并提示需先恢复项目。
  - **工作区管理页 `/admin`**（工作区管理员可见）：每个活跃项目行操作区提供 **`编辑`** 按钮，点击弹出 `EditProjectDialog`（`shadcn/ui Dialog`）修改名称、简介与主题色，保存成功后调用 `revalidatePath` 并刷新页面（已归档项目不显示编辑或禁用并提示先恢复）。
- **缓存失效**：成功更新后统一 `revalidatePath`：`/admin`、`/projects`、`/projects/${projectId}`、`/projects/${projectId}/settings`、`/my-tasks`、`/workload`。

#### A2. 彻底删除项目（物理级联清理 + 代号二次确认）

- **权限**：严格限定 **工作区管理员**（`requireWorkspaceAdmin`）。普通项目管理员与普通成员均不可调用或查看永久删除入口。
- **删除前摘要接口 `getProjectDeletionSummary(actor, projectId)`**：
  - 校验工作区管理员，返回 `{ project: ProjectRef; counts: { activeItems: number; archivedItems: number; iterations: number; activeMembers: number; activeTokens: number } }`，供确认弹窗真实展示影响面。
- **服务层命令 `deleteProject(actor, projectId, confirmCode)`**：
  - 参数校验：`parse(idSchema, projectId)`、`confirmCode` 须为非空字符串（trim 后精确匹配，大小写敏感）。
  - 单事务执行：
    1. `await lockWorkspace(client)`；
    2. `await requireWorkspaceAdmin(actor, client)`；
    3. `SELECT id, code FROM projects WHERE id = $1 FOR UPDATE`；不存在抛 `DomainError('not_found')`；
    4. 若 `confirmCode.trim() !== row.code`，抛 `DomainError('invalid', '输入的项目代号不匹配，请核对后重试')`；
    5. 严格按外键依赖拓扑倒序执行物理删除（覆盖项目下全部子表，保留所有工作区共享/内置模板与账户数据）：
       1. `DELETE FROM work_item_comments WHERE project_id = $1`
       2. `DELETE FROM work_item_checklists WHERE project_id = $1`
       3. `DELETE FROM work_item_events WHERE project_id = $1`
       4. `DELETE FROM work_item_field_values WHERE project_id = $1`
       5. `UPDATE work_items SET parent_id = NULL WHERE project_id = $1 AND parent_id IS NOT NULL`（先解除自引用父子外键，避免非延迟 FK 因删行顺序报错）
       6. `DELETE FROM work_items WHERE project_id = $1`
       7. `DELETE FROM custom_fields WHERE project_id = $1`
       8. `DELETE FROM status_transitions WHERE project_id = $1`
       9. `DELETE FROM project_type_defaults WHERE project_id = $1`
       10. `DELETE FROM project_workflow_rules WHERE project_id = $1`
       11. `DELETE FROM workflow_templates WHERE project_id = $1`（仅删本项目私有模板；`project_id IS NULL` 的共享/内置模板绝对不动）
       12. `DELETE FROM project_audit_events WHERE project_id = $1`
       13. `DELETE FROM project_tokens WHERE project_id = $1`
       14. `DELETE FROM saved_views WHERE project_id = $1`
       15. `DELETE FROM range_preferences WHERE project_id = $1`
       16. `DELETE FROM project_favorites WHERE project_id = $1`
       17. _(阶段 B 上线后同步在此位置执行)_ `DELETE FROM project_item_templates WHERE project_id = $1`
       18. `DELETE FROM statuses WHERE project_id = $1`
       19. `DELETE FROM iterations WHERE project_id = $1`
       20. `DELETE FROM project_counters WHERE project_id = $1`
       21. `DELETE FROM project_members WHERE project_id = $1`
       22. `DELETE FROM projects WHERE id = $1`
  - **锁顺序防死锁**：始终先 `lockWorkspace(client)` 再 `FOR UPDATE` 项目行，与 `createProject`、`supplementProjectAdmin`、`addProjectMember`、`setProjectMembership`、`disableAccount` 完全同序，杜绝死锁。
- **界面入口与交互（`DeleteProjectDialog`）**：
  - **工作区管理 `/admin`**：项目行操作区提供 `删除项目` 危险按钮；删除成功后关闭弹窗、Toast 提示「已永久删除项目 CODE · 名称」并 `router.refresh()`。
  - **项目设置 `/projects/[projectId]/settings`**：页面底部「危险操作」卡片内，仅对 `workspaceAdmin === true` 渲染「永久删除项目」区块；删除成功后关闭弹窗并 `router.push('/projects')` + `router.refresh()`。
  - **弹窗内容**：红色警示说明「此操作不可恢复，将永久清空该项目下全部工作项、迭代、评论、自定义字段、变更历史与 AI 令牌」、加载展示影响统计摘要、输入框（提示「请输入项目代号 `CODE` 以确认删除」）、未精确匹配时禁用 `永久删除项目` 按钮；提交失败时在弹窗内以 `role="alert"` 持久展示错误。
- **删除后边界行为**：
  - 被删项目的 `/projects/[id]`、`/settings`、`/stats`、`/changes`、`/export` 均自然返回 `404`；
  - 被删项目的 AI 只读令牌再次调用 `/api/v1/*` 或 `/api/mcp` 返回 `401`；
  - 项目代号 `code` 立刻可被新建项目重新使用。

#### A3. 项目归档与恢复（只读封存）

- **权限与入口**（设计建议：项目管理员与工作区管理员均可归档和恢复，永久删除仍仅限工作区管理员）：
  - **项目管理员**与**工作区管理员**均可归档和恢复项目。
  - **入口**：
    - 项目设置页 `/projects/[projectId]/settings` 底部「项目状态与危险操作」卡片（项目管理员可见「归档项目 / 恢复项目」；工作区管理员在此卡片内额外可见「永久删除项目」）。
    - 工作区管理页 `/admin` 项目行操作区（工作区管理员可直接对任意项目执行「归档 / 恢复」，列表同时展示活跃与已归档项目并附「已归档」标签；排序为活跃项目在前、已归档项目在后，组内按 `code` 升序）。
- **单一权威写冻结防线（`lockProject`）**：
  - `lockProject(client, actor, projectId, permission, options?: { allowArchived?: boolean })` 升级为：
    ```ts
    await requireProject(actor, projectId, permission, client);
    const {
      rows: [row],
    } = await client.query<{ archived_at: Date | null }>('select archived_at from projects where id=$1 for update', [
      projectId,
    ]);
    if (!row) throw new DomainError('not_found');
    if (row.archived_at && !options?.allowArchived) {
      throw new DomainError('conflict', '项目已归档，当前为只读状态');
    }
    await requireProject(actor, projectId, permission, client);
    ```
  - 默认 `allowArchived = false`：覆盖全部既有写命令（新建/编辑/归档/恢复/批量编辑/迁移工作项、评论、清单、状态、流转规则、工作流模板保存/应用、自定义字段、迭代保存/归档/结转、成员增删改、共享/个人视图保存、AI 令牌签发等），零遗漏！
  - 显式放行 `allowArchived: true` 的最小白名单：
    1. `revokeToken`（允许在已归档项目安全吊销旧 AI 令牌；但**禁止**在已归档项目签发新令牌）；
    2. `setProjectArchived(actor, projectId, false)`（恢复归档）；
    3. `deleteProject` 与 `supplementProjectAdmin`（工作区管理级操作，直接走 `lockWorkspace` + `FOR UPDATE` 项目行）。
  - `setScope`（切换最近范围偏好 `range_preferences`）：若项目已归档，`setScopeAction` 直接重定向到目标 `?scope=` URL 而不写 `range_preferences`（确保归档项目内切换查看历史迭代顺畅且全程只读零写库）。
- **账户停用与管理员守护不变量调整**：
  - `lockAccountProjects`（`src/server/accounts/admin.ts`）：仅锁定并校验活跃项目（`AND p.archived_at IS NULL`），使已结项的归档项目不会卡死离职成员的停用或重置凭据。
  - `setProjectArchived(actor, projectId, archived)`:
    - 归档（`archived = true`）：校验项目管理员或工作区管理员，更新 `archived_at = coalesce(archived_at, clock_timestamp())`（幂等）。
    - 恢复（`archived = false`）：事务内先 `lockWorkspace(client)` 再锁项目行，校验工作区管理员或项目管理员，更新 `archived_at = NULL`，并强制调用 `ensureProjectAdmin(client, projectId)`——若归档期间该项目所有管理员均已离职停用，抛出 `DomainError('conflict', '该项目暂无有效管理员，请先在工作区管理补位项目管理员后再恢复')`！
- **前端只读态体验**：
  - 项目工作台页头（`ProjectHeader`）：`project.archivedAt` 非空时展示「已归档」徽标，并在主区域顶部渲染醒目的只读横幅（「该项目已归档，当前仅支持查看、筛选与导出，无法新增或编辑内容」；若当前用户是项目管理员，横幅右侧附「前往项目设置恢复」链接）。
  - 表格/看板/工作项详情抽屉/独立详情页/项目设置页：传入 `readOnly={Boolean(project.archivedAt)}`（与现有 `canCreate` / `item.archivedAt` 逻辑合并），禁用或隐藏新建工作项、行内快建、拖拽改状态、批量操作、行内编辑、评论发送、清单增改、设置保存等交互，与后端 `lockProject` 形成前后端双保险。
- **跨项目页面与只读 API/MCP 口径**：
  - `/my-tasks`（我的工作台）：`baseWhere` 追加 `p.archived_at IS NULL`，且项目筛选列表仅含活跃项目。
  - `/workload`（团队人力）：默认 `listVisibleProjects(actor)` 仅统计活跃项目（已归档项目的历史排期不再挤占当月团队负荷）。
  - `/api/v1/projects` 与 MCP `list_projects`：只读令牌仍可查询已归档项目历史数据；响应项新增向后兼容的可选字段 `archivedAt: string | null`，同步更新 `docs/api/openapi.yaml` 的 `Project` schema（不把 `archivedAt` 放进 `required`，兼容既有契约单测；**不暴露** `description` 字段，保守遵守对外只读接口最小字段原则）。

#### A4. 「我的项目」空间首页增强（收藏置顶、搜索、筛选与摘要）

- **服务层查询 `listProjectCards(actor)`**（`src/server/projects/favorites.ts`）：
  - 单条聚合 SQL 返回当前用户所有可见项目（含活跃与已归档），包含：
    - `ProjectRef` 全部字段（`id`, `code`, `name`, `description`, `color`, `archivedAt`）；
    - `isFavorite: boolean`（关联 `project_favorites`）；
    - `openItemCount: number`（该项目未归档且处于 `unstarted / started` 状态的工作项数量）；
    - `activeIterationName: string | null`（最近一个未归档迭代名称，按 `starts_on DESC, id ASC` 取首条，无则返回 `null`）；
    - `memberCount: number`（有效成员人数：`exited_at IS NULL AND disabled_at IS NULL`）；
    - `canAdmin: boolean`（当前用户在该项目是否为 `admin`，可选用于快捷展示管理入口提示）。
  - 默认排序：`archived_at IS NOT NULL ASC`（活跃在前）、`is_favorite DESC`（收藏置顶）、`code ASC`。
- **收藏切换命令 `setProjectFavorite(actor, projectId, favorite)`**：
  - 校验 `requireProject(actor, projectId, 'read')`（仅限已登录 `user` 角色；允许收藏/取消收藏活跃或已归档的可见项目，属于个人偏好不受项目归档冻结限制）。
  - `favorite = true`：`INSERT INTO project_favorites(user_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`。
  - `favorite = false`：`DELETE FROM project_favorites WHERE user_id = $1 AND project_id = $2`。
- **界面交互（`src/ui/projects/projects-home.tsx`）**：
  - 当用户完全没有任何可见项目（活跃与已归档总数均为 0）时，保持现有空态提示 `暂无项目。请联系管理员。`（不破坏现有 E2E 断言）。
  - 有项目时，页头下方提供轻量工具条：
    - 分段筛选：`全部活跃（N）`、`仅收藏（N）`、`已归档（N）`（已归档数量为 0 时仍可切换或折叠隐藏，默认停在「全部活跃」）；
    - 关键词搜索框：即时按项目名称、代号、简介过滤（客户端即时过滤，零闪烁；无匹配时显示清晰空态及「清除筛选」按钮）。
  - 项目卡片布局（保留 `.projects-grid`、`.project-card` 及内部 `<Link href="/projects/${p.id}">` 结构）：
    - 顶部 3px 色条由项目 `color` 驱动（回退 `--ws-primary`）；
    - 右上角独立放置星标按钮（`Star` 图标，`aria-pressed={p.isFavorite}`，`aria-label={p.isFavorite ? '取消收藏项目' : '收藏项目'}`，与卡片链接兄弟定位而非嵌套在 `<a>` 内，严格保证 HTML 合法性与键盘无障碍！）；
    - 内容区展示：项目代号徽标 + 「已归档」徽标（若有）、项目名称、项目简介（最多 2 行 `line-clamp-2`）、底部轻量化元数据（`进行中迭代名` 或 `仅待办池` · `N 项待办` · `M 人`）与 `进入工作台 →`。

#### A5. 工作区管理页项目管理员删改（降级 / 移出）

- **问题背景**：目前 `/admin` 仅能通过「补位项目管理员」单向添加项目管理员；一旦补位错人、需要更换管理员或移出待设置密码的补位账户，工作区管理员在 `/admin` 无法撤回或修改（且工作区管理员本身不拥有进入项目设置页的权限）。
- **服务层命令 `updateWorkspaceProjectAdmin(actor, projectId, userId, targetRole: 'member' | null)`**（位于 `src/server/accounts/admin.ts`）：
  - 单事务执行：
    1. `await lockWorkspace(client)`；
    2. `await requireWorkspaceAdmin(actor, client)`；
    3. `SELECT id, archived_at FROM projects WHERE id = $1 FOR UPDATE`（不存在抛 `DomainError('not_found')`）；
    4. 校验目标账户当前为该项目的在任项目管理员（`SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2 AND role = 'admin' AND exited_at IS NULL`）；若不存在或非项目管理员抛 `DomainError('not_found')`——严守 P0 职责分离，工作区管理员仅管理 `/admin` 可见的项目管理员名单，不干涉普通成员，也不因此获得工作项访问权；
    5. 执行变更：
       - `targetRole === 'member'`：`UPDATE project_members SET role = 'member' WHERE project_id = $1 AND user_id = $2 AND exited_at IS NULL`（降为普通成员，保留其项目内任务协作权限）；
       - `targetRole === null`：`UPDATE project_members SET exited_at = clock_timestamp() WHERE project_id = $1 AND user_id = $2 AND exited_at IS NULL`（移出该项目）；
    6. 若 `project.archived_at === null`（活跃项目），强制执行 `await ensureProjectAdmin(client, projectId)`：若变更后该项目不再存在至少一位**已设置密码且未停用**的项目管理员，事务回滚并抛出 `DomainError('conflict', '活跃项目至少保留一位已设置密码的有效管理员，请先补位后再操作')`；已归档项目允许清空管理员（恢复归档时会重新校验）。
- **前端交互（`/admin` 项目列表行）**：
  - `/admin` 页面利用已加载的 `accounts` 映射每位项目管理员的 `ready` 状态（保持 `listWorkspaceProjects` 返回契约不变）。
  - 项目行内的管理员列表改为清晰胶囊展示，未设密码者标注「待设置密码」；提供清晰的管理员删改交互（对每位在任管理员支持 **`改为普通成员`** 与 **`移出项目`**，并在 390px 窄屏下通过紧凑操作菜单或弹窗避免横向溢出）。
  - 「补位账户」下拉框自动过滤掉已是该项目在任管理员的账户；当项目为活跃状态且某管理员是该项目**唯一**已设置密码的有效管理员时，前端禁用其降级/移出按钮并提示「活跃项目至少保留一位有效管理员，请先补位」，后端同时以 `ensureProjectAdmin` 兜底并发安全。

---

### 阶段 B · 项目配置复用与表单提效（迁移 `012_project_item_templates.sql`）

#### 数据库变更（`012_project_item_templates.sql`）

```sql
-- Up Migration
CREATE TABLE project_item_templates (
  project_id uuid NOT NULL REFERENCES projects(id),
  item_type text NOT NULL CHECK (item_type IN ('task', 'requirement', 'defect')),
  template_markdown text NOT NULL DEFAULT '' CHECK (length(template_markdown) <= 10000),
  updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, item_type)
);

-- Down Migration
DROP TABLE project_item_templates;
```

_(同时在阶段 B 将 `DELETE FROM project_item_templates WHERE project_id = $1` 纳入 `deleteProject` 的事务清理拓扑。)_

#### B1. 克隆已有项目配置创建新项目

- **入口与交互（`/admin` 创建项目区域）**：
  - 保留默认「初始化方式：使用流程模板」及原有的 `初始流程模板` 下拉框，完全兼容既有测试与使用习惯。
  - 新增「初始化方式」切换项：**`复制已有项目配置`**；选中后显示「源项目」下拉框（列出工作区全部项目，含活跃与已归档项目，方便复用老项目成熟配置）以及 4 个默认勾选的配置复选框：
    - `工作流与状态`（启用状态、颜色、顺序、适用类型、分类型默认状态、流转规则——**必选/基准项**，若不选则回退到默认精简三态，避免无状态项目；建议默认勾选且允许取消时自动回退默认三态，或者勾选 `共享视图` 时依赖 `工作流与状态` 以保持状态筛选映射有效）；
    - `自定义字段`（仅复制 `enabled = true` 的字段定义及选项、顺序、表格/看板展示开关）；
    - `工作项描述模板`（复制 `project_item_templates` 中非空模板）；
    - `团队共享视图`（仅复制 `saved_views WHERE owner_id IS NULL` 的视图配置）。
- **服务层实现（`createProject` + `src/server/projects/clone.ts`）**：
  - `createProject` 输入扩展：`cloneFromProjectId?: Id`、`cloneOptions?: { workflow?: boolean; customFields?: boolean; itemTemplates?: boolean; teamViews?: boolean }`（与 `templateId` 互斥；若同时传入则抛 `DomainError('invalid')`）。
  - 单事务内在 `lockWorkspace(client)` 后执行：
    1. 校验源项目存在（`SELECT id FROM projects WHERE id = $1`），不存在抛 `DomainError('not_found')`；
    2. **克隆工作流与状态**：读取源项目 `statuses WHERE enabled = true ORDER BY position, id`，以新 UUID 逐条写入新项目（保留 `name`、`category`、`color`、`applicable_types`、`is_default` 并按 `1..N` 重排连续 `position`），建立 `oldStatusId -> newStatusId` 映射表；同步复制 `project_type_defaults`、`project_workflow_rules`、`status_transitions`（仅保留起止状态均在映射表内的边），最后执行 `assertWorkflowInvariants(client, newProjectId)` 兜底验证；
    3. **克隆自定义字段**：读取源项目 `custom_fields WHERE enabled = true ORDER BY position, id`，以新 UUID 写入新项目（保留 `name`、`field_type`、`options`、`show_in_table`、`show_in_board`，连续 `position`），建立 `oldFieldId -> newFieldId` 映射表；
    4. **克隆工作项描述模板**：读取源项目 `project_item_templates` 写入新项目；
    5. **克隆团队共享视图**：读取源项目 `saved_views WHERE owner_id IS NULL`，对每条视图的 `config` JSON 执行 ID 重映射与清洗：
       - `filters.statusIds`：通过 `oldStatusId -> newStatusId` 重映射并过滤失效 ID（若未克隆工作流则清空 `statusIds`）；
       - `filters.assignees`：清空特定成员 UUID（保留 `'unassigned'`），因为新项目尚未复制成员列表；
       - `filters.customFields` / `columns` / `sort` 中引用的 `cf:<fieldId>`：通过 `oldFieldId -> newFieldId` 重映射并丢弃未复制的字段引用；
       - 清洗后以 `parse(viewConfigSchema, remapped)` 校验并写入新项目。
    6. **明确不复制**：工作项、父子关系、评论、清单、事件、迭代、成员（仅写入新项目指定的 `adminUserId`）、个人视图、AI 令牌、项目私有流程模板与编号计数器（新项目从 `0` 开始）。

#### B2. 项目级工作项描述模板（按类型预填 Markdown）

- **内置推荐模板常量**（`src/shared/item-templates.ts`，供管理页「一键填入推荐模板」使用，不强制写入新项目数据库，避免干扰未配置的团队）：
  - `requirement`（需求）：`## 背景与目标\n\n## 功能范围\n\n## 验收标准\n- [ ] `
  - `defect`（缺陷）：`## 复现步骤\n1. \n\n## 预期结果\n\n## 实际结果\n\n## 环境信息\n`
  - `task`（任务）：`## 任务目标\n\n## 执行要点\n- [ ] `
- **项目设置管理界面（`src/ui/settings/item-templates-panel.tsx`）**：
  - 在 `/projects/[projectId]/settings` 新增「工作项描述模板」卡片（位于「自定义字段」之后、「项目状态与危险操作」之前）。
  - 提供 `任务` / `需求` / `缺陷` 三个切换标签，当前标签展示 Markdown 多行编辑框（上限 `10,000` 字符）、`填入推荐模板` 按钮、`清空` 按钮、`保存模板` 按钮；项目已归档时只读禁用。
  - 服务层 `saveProjectItemTemplate(actor, projectId, itemType, templateMarkdown)`：事务内 `lockProject(client, actor, projectId, 'admin')`，若 `templateMarkdown.trim() === ''` 删除或置空该记录，否则 `UPSERT` 到 `project_item_templates`。
- **新建工作项交互（`CreateItemDialog` 与行内快建）**：
  - `CreateItemDialog` 接收 `itemTemplates?: Partial<Record<ItemType, string>>`：
    - 在弹窗内新增标准多行 `描述（Markdown，可选）` 文本框（与现有字段网格自然衔接，支持 390px 窄屏）。
    - 打开弹窗时，以默认类型（`task`）的模板作为初始值，并记录 `dirty`（用户是否已偏离最近一次自动填入的模板内容）。
    - 用户切换 `类型` 时：
      - 若 `!dirty`（当前内容为空或完全等于切换前类型的模板），自动替换为新类型的模板；
      - 若 `dirty`（用户已手工输入过内容），保留用户输入不覆盖；当目标类型存在非空模板时，在描述标签旁显示轻量操作按钮「套用「缺陷」模板」（点击前若当前非空则提示或提供撤销/确认覆盖，避免误清输入）。
  - 服务端 `createItem` 与行内快建行为：
    - `createItem` 仅当 `raw.description === undefined`（例如表格/看板行内回车快建、父子任务快建等未传描述字段的场景）时，在事务内查询 `project_item_templates` 获取对应 `type` 的 `template_markdown` 作为初始描述；
    - 当调用方显式传入 `description`（包括用户在弹窗里主动清空后传入的 `""`）时，严格使用调用方传入值；
    - 新项目默认无模板记录，因此所有既有未配置模板的测试和调用行为保持 100% 不变。

---

## 5. 权限矩阵与接口契约汇总

### 5.1 角色权限矩阵

| 操作                                      | 工作区管理员（非项目成员） | 工作区管理员（兼项目成员/管理员） |  项目管理员  | 项目普通成员 | AI 只读令牌 |
| :---------------------------------------- | :------------------------: | :-------------------------------: | :----------: | :----------: | :---------: |
| 编辑项目名称 / 简介 / 主题色（活跃项目）  |       ✅（`/admin`）       |      ✅（`/admin` & 设置页）      | ✅（设置页） |      ❌      |     ❌      |
| 归档 / 恢复项目                           |       ✅（`/admin`）       |      ✅（`/admin` & 设置页）      | ✅（设置页） |      ❌      |     ❌      |
| 永久删除项目（需输入代号）                |       ✅（`/admin`）       |      ✅（`/admin` & 设置页）      |      ❌      |      ❌      |     ❌      |
| 删改项目管理员（补位 / 降为成员 / 移出）  |       ✅（`/admin`）       |      ✅（`/admin` & 设置页）      | ✅（设置页） |      ❌      |     ❌      |
| 收藏 / 取消收藏可见项目                   |        ❌（不可见）        |                ✅                 |      ✅      |      ✅      |     ❌      |
| 浏览已归档项目工作台 / 统计 / 变更 / 导出 |        ❌（不可见）        |            ✅（只读）             |  ✅（只读）  |  ✅（只读）  | ✅（只读）  |
| 撤销已归档项目的 AI 只读令牌              |             ❌             |       ✅（兼项目管理员时）        |      ✅      |      ❌      |     ❌      |
| 克隆项目配置创建新项目                    |       ✅（`/admin`）       |          ✅（`/admin`）           |      ❌      |      ❌      |     ❌      |
| 配置项目工作项描述模板（活跃项目）        |             ❌             |       ✅（兼项目管理员时）        |      ✅      |      ❌      |     ❌      |

### 5.2 OpenAPI 与 MCP 契约变更

- `docs/api/openapi.yaml` 中 `components.schemas.Project` 保留 `required: [id, code, name, url]` 与 `additionalProperties: false`，仅在 `properties` 追加：
  ```yaml
  archivedAt: { type: [string, 'null'], format: date-time }
  ```
- `src/server/integrations/read-model.ts` 的 `list_projects` 返回项同步输出 `archivedAt: p.archivedAt`。
- 不新增敏感字段，不修改既有路径、查询参数或错误码。

---

## 6. 留给实现计划与研发的决策边界（What's Left to the Builder）

以下工程细节在进入实施计划（`writing-plans`）与编码阶段按既有仓库模式确定，不影响产品行为：

- `/projects` 卡片摘要计数 SQL 的索引调优与单查询 CTE / LATERAL 写法（确保不产生 N+1 查询）；
- `/admin` 项目行操作按钮在 390px 窄屏下的换行或折叠排列（需保证无横向溢出且通过 `a11y` 扫描）；
- `EditProjectDialog`、`DeleteProjectDialog`、`ProjectColorPicker` 等客户端组件的内部状态拆分与文件组织（所有新增源码文件保持 `<= 500` 行）；
- 单元测试、集成测试与 Playwright E2E 测试的具体用例拆分与固件复用。

---

## 7. 验证与验收标准（Verification Criteria）

每个阶段完成时须独立通过全量门禁：

1. **阶段 A 验收**：
   - 迁移 `011_project_lifecycle.sql` 向前/回滚可重复执行，SHA-256 登记于 `tests/arch/ratchet-baseline.json`；
   - 集成测试覆盖：项目管理员与工作区管理员改名/编辑简介/主题色、普通成员被拒；彻底删除项目（含工作项、父子任务、评论、清单、自定义字段、流转规则、私有模板、审计事件、只读令牌、视图、收藏）完整清空且不影响共享模板/其他项目/账户、错误代号被拒、删后 `code` 可复用且旧令牌 401；归档项目拦截所有写操作（含工作项/评论/清单/状态/成员/令牌签发）但允许只读查询/撤销令牌/恢复归档；归档项目不阻断离职账户停用，而无有效管理员的归档项目恢复时报错提示补位；工作区管理员在 `/admin` 对已补位项目管理员执行降级为普通成员与移出项目，并发保护活跃项目最后一位有效管理员、允许移出待设密码的补位管理员、不可操作非管理员普通成员且不获得工作项读权限；`/my-tasks` 与 `/workload` 自动排除已归档项目；`/api/v1/projects` 与 MCP 返回 `archivedAt` 且通过 OpenAPI 严格校验；
   - E2E 测试覆盖：`/projects` 收藏置顶、搜索与活跃/收藏/已归档切换；`/admin` 编辑、归档/恢复、补位及删改项目管理员（含最后一位有效管理员保护提示）、代号确认删除；`/projects/[id]/settings` 基本信息编辑、归档只读态体验与工作区管理员删除跳转；桌面端 `1280×800` 与窄屏 `390×844` 零横向溢出 + `@axe-core/playwright` 扫描通过；
   - 运行 `npm run verify`（含 `check`、集成测试、E2E、生产构建）全部通过。
2. **阶段 B 验收**：
   - 迁移 `012_project_item_templates.sql` 向前/回滚可重复执行并登记 SHA-256；
   - 集成测试覆盖：克隆源项目配置（工作流/流转规则/自定义字段/描述模板/共享视图 ID 重映射与成员筛选清洗）且验证业务数据零复制；项目删除同时清理 `project_item_templates`；描述模板 CRUD 与 `createItem` 未传描述自动套用 / 显式传空串不覆写；
   - E2E 测试覆盖：`/admin` 选择「复制已有项目配置」创建项目并验证状态/自定义字段/共享视图生效；项目设置配置「缺陷」推荐模板并在新建弹窗切换类型时智能预填与保护已手工编辑内容；
   - 运行 `npm run verify` 全部通过。

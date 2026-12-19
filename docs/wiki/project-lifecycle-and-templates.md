---
title: 项目生命周期、模板与配置复用
category: 产品与领域
summary: 项目基本信息与收藏、只读归档与物理删除、迭代收口结转、流程模板防死锁套用、配置克隆与描述模板
---

# 项目生命周期、模板与配置复用

## 项目基本信息与收藏空间

- **可维护属性与不可变代号**：活跃项目可维护 `name`（1–120 字符非空）、`description`（≤ 500 字符纯文本，不解析 Markdown/HTML）与 `color`（8 色或 `null` 回退主蓝 `--ws-primary`）；项目代号 `code` 永久不可修改，避免历史 `CODE-N` 短编号与外部书签语义漂移，见 `db/migrations/011_project_lifecycle.sql` 与 `src/server/projects/lifecycle.ts`（[2026-12-08 @2432878]）。
- **双授权编辑入口**：项目管理员通过 `/projects/[projectId]/settings`（`src/ui/settings/project-general-panel.tsx`）修改；工作区管理员即使非项目成员也可通过 `/admin`（`src/ui/projects/edit-project-dialog.tsx`）编辑活跃项目（已归档项目须先恢复再编辑）（[2026-12-08 @2432878]）。
- **「我的项目」空间首页**（`src/server/projects/favorites.ts`、`src/ui/projects/projects-home.tsx`）：
  - 个人收藏存 `project_favorites`（个人偏好不受项目归档冻结限制），列表默认按「活跃在前 → 收藏置顶 → 代号升序」排序，支持 `全部活跃 / 仅收藏 / 已归档` 分段筛选与名称/代号/简介即时搜索，卡片视图与列表视图共享同一筛选与排序（[2026-12-08 @2432878]、[2026-12-13 @34d1193]）。
  - 卡片进度统一取全项目未归档工作项的完成数与总数（按状态语义 `completed` 判定，无任务显示「暂无任务」），单独展示最近活跃迭代名与有效成员人数，底部提供表格、看板与时间线直达入口（[2026-12-13 @34d1193]）。
  - 星标收藏按钮与卡片链接保持兄弟节点定位（不嵌套在 `<a>` 内），满足 HTML 合法性与键盘无障碍（[2026-12-08 @2432878]）。

## 项目归档与只读冻结

- **操作权限与入口**：项目管理员（设置页 `src/ui/settings/project-danger-panel.tsx`）与工作区管理员（`/admin` 项目行）均可归档或恢复项目（[2026-12-08 @2432878]）。
- **单一权威写冻结防线**：`lockProject(client, actor, projectId, permission, { allowArchived })`（`src/server/projects/access.ts`）默认 `allowArchived = false`，在数据库事务行锁内统一拒绝已归档项目的全部业务与配置写命令，禁止仅靠前端隐藏按钮防护（[2026-12-08 @2432878]）。
- **最小放行白名单**（仅以下操作允许接触已归档项目）（[2026-12-08 @2432878]）：
  1. `revokeToken`：允许吊销旧项目令牌（仍禁止签发新令牌）；
  2. `setProjectArchived(actor, projectId, false)`：恢复归档；
  3. `deleteProject`、`supplementProjectAdmin` 与 `updateWorkspaceProjectAdmin`：工作区管理级操作；
  4. 范围切换仅重定向 `?scope=` URL，不写入 `range_preferences`，保证只读浏览零写库。
- **恢复校验与跨页隔离**：
  - 恢复归档在 `lockWorkspace` + 锁项目行后强制执行 `ensureProjectAdmin(client, projectId)`：若归档期间所有项目管理员均已离职停用，抛 `conflict` 提示先在 `/admin` 补位管理员后再恢复（[2026-12-08 @2432878]）。
  - `listVisibleProjects(actor)` 默认 `includeArchived = false`，使 [我的工作台](./my-tasks.md) 与团队人力自动排除归档项目；项目只读令牌在 `/api/v1/*` 仍可查询已归档项目历史数据（响应追加可选 `archivedAt`）（[2026-12-08 @2432878]）。
  - 前端在页头展示「已归档」徽标与顶部只读横幅（`src/ui/workspace/archived-project-banner.tsx`），全视图进入只读态（[2026-12-08 @2432878]）。

## 彻底删除项目与级联拓扑

- **物理删除决策**：明确不做软删除回收站（结项留存走归档、误建清理走物理删除），彻底消除全站十余处查询漏过滤 `deleted_at` 的风险（[2026-12-08 @2432878]）。
- **权限与二次确认**：严格限定**工作区管理员**（普通项目管理员无权亦不可见）；`DeleteProjectDialog`（`src/ui/projects/delete-project-dialog.tsx`）先调用 `getProjectDeletionSummary` 展示活跃/归档工作项、迭代、有效成员与活跃令牌数量，要求精确输入项目代号 `confirmCode`（大小写敏感）方可提交（[2026-12-08 @2432878]）。
- **外键拓扑清理顺序**（`deleteProject` in `src/server/projects/lifecycle.ts`）：按 `lockWorkspace` → `FOR UPDATE projects` 锁序在单事务内倒序清理：
  1. **协作与派生明细**：`attachment_blobs` → `work_item_attachments`、`work_item_links`、`work_item_comments`、`work_item_checklists`、`work_item_events`、`work_item_field_values`；
  2. **工作项主表**：先置空 `work_items.parent_id`（解除自引用非延迟 FK）再删除 `work_items`；
  3. **配置与视图**：`custom_fields`、`status_transitions`、`project_type_defaults`、`project_workflow_rules`、仅本项目私有 `workflow_templates WHERE project_id = $1`、`project_audit_events`、`project_tokens`、`saved_views`、`range_preferences`、`project_favorites`、`project_item_templates`；
  4. **基础骨架**：`statuses`、`iterations`、`project_counters`、`project_members`、`projects`（[2026-12-08 @2432878]、[2026-12-09 @f4927a7]、[2026-12-10 @1b2804a]）。
- **资产保护与删后效果**：严禁影响账户、其他项目、共享/内置流程模板（`project_id IS NULL`）与团队月度人力容量；删后立即释放 `code` 可复用，旧令牌访问返回 `401`，项目路由返回 `404`（[2026-12-08 @2432878]）。

## 迭代收口与未完成项结转

- **入口与表单**（`src/ui/workspace/iteration-rollover-dialog.tsx`）：项目管理员在活跃迭代页头与项目设置迭代行均可触发，弹窗展示已完成/未完成数与完成率，默认全选未归档且非 `completed` 语义项，支持目标三选一（已有未归档迭代 / 退回待办池 / 行内新建下一迭代）及默认勾选「结转后立即归档当前迭代」（[2026-12-05 @cb15ad5]）。
- **单事务与审计一致性**（`src/server/work-items/rollover.ts`、`src/actions/project-rollover.ts`）：在单事务内锁定项目、源迭代、目标迭代与选中项，复用 `moveItems` 写入共享 `change_id` 的 `moved` 审计事件（原迭代保留 `moved_out`，目标保留 `moved_in`）并按需归档源迭代；无未完成项时可直接归档迭代不写冗余迁移事件；结转按选中项独立迁移，已完成子任务自然留在原历史迭代（[2026-12-05 @cb15ad5]）。

## 工作流模板与安全套用

- **分层可见性**：`workflow_templates`（`db/migrations/007_collaboration_workflows.sql`、`src/server/work-items/templates.ts`）预置 3 套内置模板（「精简三态」「标准产研流」「产研分类型流」）；`project_id IS NULL` 为内置或工作区管理员保存的共享模板（新建项目与全站项目设置可见），`project_id NOT NULL` 为项目私有模板（仅本项目管理员可见，防止跨项目信息泄漏）（[2026-12-05 @cb15ad5]）。
- **防死锁安全套用协议**（`src/server/work-items/workflows.ts`、`src/ui/settings/workflow-settings-panel.tsx`）（[2026-12-05 @cb15ad5]）：
  1. **套用前预览**：弹窗列出将新增的状态、因活跃项保留的旧状态/适用类型、自动停用的未使用状态以及是否启用流转限制与补充迁出边；
  2. **按 `(name, category)` 精确匹配**：同项目存在同名但 `category` 不同的现有状态时直接抛 `conflict` 提示先改名（保障完成语义不可变更）；
  3. **按 `(status, type)` 安全收敛**：仅自动停用不在模板中且无任何未归档工作项占用的旧状态；凡仍有未归档工作项占用某类型 `t` 的旧状态或被模板收窄适用类型的状态，自动保留启用态并将 `t` 并入 `applicable_types`；
  4. **自动补齐防死锁迁出边**：若模板启用 `enforce_transitions = true`，事务内自动为每个额外保留的 `(status, type)` 补齐通往该 `type` 下全部模板状态的单向迁出边，确保历史活跃工作项可迁入新流程绝不死锁，并写入 `project_audit_events` 配置审计（不污染 `work_item_events`）。

## 项目配置克隆与描述模板

### 克隆项目配置规则（`src/server/projects/clone.ts`、`src/ui/management/admin-create-project-form.tsx`）

`/admin` 创建项目支持在「使用流程模板」与「复制已有项目配置」间切换（入参 `templateId` 与 `cloneFromProjectId` 互斥；源项目可选活跃或已归档项目）（[2026-12-08 @2432878]、[2026-12-10 @943ae39]）：

| 配置模块       | 复制与重映射规则                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 工作流与状态   | 以新 UUID 复制启用状态、配色、顺序、适用类型、分类型默认状态与流转边，执行 `assertWorkflowInvariants` 兜底              |
| 自定义字段     | 复制 `enabled = true` 字段定义、选项与展示开关，同步复制 `custom_fields.required` 与 `projects.required_builtin_fields` |
| 工作项描述模板 | 复制源项目 `project_item_templates` 中的非空 Markdown 模板                                                              |
| 团队共享视图   | 仅复制 `owner_id IS NULL` 视图；重映射 `statusIds` 与 `cf:<fieldId>`，清空特定成员筛选（保留 `'unassigned'`）           |
| **明确不复制** | 工作项、父子关系、评论、清单、附件、关联、事件、迭代、成员、个人视图、令牌、私有流程模板、简介与主题色                  |

### 按类型工作项描述模板（`db/migrations/012_project_item_templates.sql`、`src/server/projects/item-templates.ts`）

- 项目管理员可在 `/projects/[projectId]/settings`（`src/ui/settings/item-templates-panel.tsx`）为 `task / requirement / defect` 分别保存 ≤ 10,000 字符的默认 Markdown 模板，并可一键填入 `src/shared/item-templates.ts` 内置推荐模板（默认不强写新项目库）（[2026-12-08 @2432878]）。
- **防误覆盖与快建回退**：`CreateItemDialog` 切换类型时若 `!dirty` 自动替换新类型模板，用户已手工编辑（`dirty`）时不覆盖并仅提供手动套用按钮；服务端 `createItem` 仅当 `description === undefined`（如行内快建未传描述）时自动套用项目模板，显式传入空串 `""` 时严格保留为空（[2026-12-08 @2432878]）。

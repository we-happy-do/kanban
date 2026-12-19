---
title: 领域模型、权限边界与只读契约
category: 产品与领域
summary: 工作项/迭代/状态/自定义字段/必填校验的核心不变量、四层角色与令牌权限边界、以及 /api/v1/* 冻结只读契约
---

# 领域模型、权限边界与只读契约

## 核心领域实体与不变量

- **小团队定位与项目隔离**：面向 5–30 人小团队私有部署，单工作区包含多个项目，项目之间成员、迭代、状态、工作项、自定义字段、视图与编号计数器严格隔离（[2026-12-01 @f5c33e3]）。
- **不可变代号与短编号**：项目代号 `code` 创建时设定且永久不可修改；工作项使用项目内递增且不可重用的短编号 `CODE-N`（迁移迭代或归档均不改变编号），见 `db/migrations/002_accounts_projects.sql` 与 `db/migrations/003_work_items.sql`（[2026-12-01 @f5c33e3]、[2026-12-08 @2432878]）。
- **工作项类型与范围**：固定内置 `task`（任务）、`requirement`（需求）、`defect`（缺陷）三类，统一由 `work_items` 表管理；每项归属单一项目、最多关联一个迭代，未排期时位于该项目待办池（`iteration_id IS NULL`）（[2026-12-01 @f5c33e3]）。
- **外部单号幂等键**：`db/migrations/017_workspace_tokens_and_external_key.sql` 为 `work_items` 增加可选 `external_key`（1–128 字符，去首尾空白、区分大小写）与 `external_url`（`http://` / `https://`，≤ 1000 字符）；局部唯一索引 `work_items_project_external_key_uidx` 按 `(project_id, external_key)` 强制同项目唯一且覆盖已归档项，防止外部同步重复建单（[2026-12-18 @85322f1]）。
- **迭代规则**：结束日期不早于开始日期，允许迭代时间重叠，不按当前时间猜测默认迭代；入口优先采用 URL 显式 `scope`，其次恢复 `range_preferences` 中上次有效范围，否则回退待办池；不提供迭代物理删除（[2026-12-01 @f5c33e3]）。
- **并发与审计边界**：工作项编辑、批量变更、迁移与恢复均校验并递增乐观锁 `version`，且在同事务内写入 `work_item_events`；自定义字段变更递增 `version` 但不写 `work_item_events`；评论、验收清单、附件与关联**既不递增 `version` 也不写 `work_item_events`**，保持变更统计与燃尽口径纯净（[2026-12-01 @f5c33e3]、[2026-12-05 @cb15ad5]、[2026-12-09 @f4927a7]、[2026-12-10 @1b2804a]）。

### 三层归档语义对比

| 归档层级   | 常规视图/统计/工作台可见性 | 存量编辑与移出 | 新建与迁入 | 恢复要求与删除边界                                          |
| ---------- | -------------------------- | -------------- | ---------- | ----------------------------------------------------------- |
| 工作项归档 | 隐藏（仅表格已归档列表）   | 禁止           | 不适用     | 沿用原迭代；原状态停用或不适用时须重选启用状态；无物理删除  |
| 迭代归档   | 折叠于历史迭代，统计仍可读 | 允许           | 禁止       | 管理员可取消归档；无物理删除                                |
| 项目归档   | 退出工作台与默认团队人力   | 禁止（全冻结） | 禁止       | 恢复时强校验至少 1 位有效项目管理员；彻底删除仅限工作区管理 |

## 状态语义与工作流不变量

- **三类固定完成语义**：`statuses.category` 严格限定为 `unstarted | started | completed`，禁止物理删除状态或更改既有状态的语义分类，确保成员完成率、燃尽图与历史事件快照口径稳定（[2026-12-01 @f5c33e3]）。
- **8 色状态配色**：`statuses.color` 支持 `slate | blue | indigo | violet | emerald | amber | orange | rose`，`NULL` 时按分类回退默认色（`unstarted -> slate`、`started -> blue`、`completed -> emerald`），见 `db/migrations/006_status_colors.sql` 与 [网页配色规范](../../DESIGN.md)（[2026-12-05 @cb15ad5]）。
- **分类型状态与默认状态**（`db/migrations/007_collaboration_workflows.sql`、`src/server/work-items/workflow-invariants.ts`）：
  - `statuses.applicable_types` 限定适用类型子集；`project_type_defaults` 为每种类型维护默认未开始状态（`task` 默认值与 `statuses.is_default` 保持同步）（[2026-12-05 @cb15ad5]）。
  - 事务内强制维护三条不变量：① 每个 `type ∈ {task, requirement, defect}` 在三类语义下均至少有 1 个启用且适用该类型的状态；② 被 `project_type_defaults` 引用的状态必须启用、`category = 'unstarted'` 且适用该类型，不可停用或移除对应适用性；③ 仍有未归档工作项占用的 `(status, type)` 不可停用或移除适用性（[2026-12-05 @cb15ad5]）。
- **轻量流转规则与切换类型联动**：
  - `project_workflow_rules.enforce_transitions = true` 时，同类型流转（编辑、看板拖拽、批量更新、`my-tasks` 行内改状态）均校验 `(project_id, item_type, from_status_id, to_status_id)` 存在于 `status_transitions`；新建、归档恢复与跨类型转换不受流转边限制，仅校验目标状态启用且适用目标类型（[2026-12-05 @cb15ad5]）。
  - 修改 `type` 且原状态不适用新类型时必须同次提交适用的启用 `statusId`，否则返回 `invalid`；UI 预选新类型下同语义分类首个启用状态，无则回退默认状态（[2026-12-05 @cb15ad5]）。

## 自定义字段与必填字段规则

- **字段类型与配额**：`custom_fields`（`db/migrations/008_hierarchy_fields.sql`、`src/server/work-items/custom-fields.ts`）支持 `single_select`、`multi_select`、`number` 三类，单项目最多启用 15 个字段；被工作项引用过的选项仅允许软停用（`enabled: false`，历史值只读可读、不可新选），无引用选项可直接移除（[2026-12-05 @cb15ad5]）。
- **必填配置与防死锁**：`db/migrations/015_required_fields.sql` 增加 `projects.required_builtin_fields`（可选集合 `assignee | startDate | dueDate | estimateDays | description`）与 `custom_fields.required`；选择类自定义字段开启必填时，事务内强制要求至少保留 1 个启用选项；停用字段同步重置 `required = false`，杜绝项目建单死锁（[2026-12-10 @943ae39]）。
- **空值判定**：`estimateDays` 与数值自定义字段中 **`0` 视为有效值**；`description` 去空白后为空串视为空；`multi_select` 空数组视为空（`src/shared/work-item-types.ts`）（[2026-12-10 @943ae39]）。

### 各写入口必填校验矩阵（`src/server/work-items/custom-field-mutations.ts`）

| 写入口                          | 校验策略与防清空行为（[2026-12-10 @943ae39]）                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 新建工作项（`createItem`）      | 联合校验全部必填内置与自定义字段，缺失则整事务回滚                                                              |
| 表格/看板行内快建               | 项目存在任意必填字段时，回车自动拉起预填标题/状态/类型的 `CreateItemDialog` 补齐后提交                          |
| 详情添加子任务（带 `parentId`） | 服务端自动继承父项已填且启用的必填自定义字段（**绝不拷贝父项负责人/排期/人天/描述**）；有必填内置字段时拉起弹窗 |
| 行内编辑、批量操作与归档/迁移   | `enforceRequired = false` 不阻断存量未填旧项改其他列，但**严禁显式清空任意必填内置或自定义字段**                |
| 详情主表单保存                  | `saveItemInlineAction` 传 `enforceRequired: true` 联合校验全部必填项（已软停用的历史已选项视作已填）            |

## 角色体系、事务锁与管理员保护

- **账户与会话**：本地账户无公开注册；工作区管理员通过有有效期的一次性临时凭据建号或重置密码，首次登录必须修改密码后才可访问业务数据；重置凭据或停用账户立即使旧会话失效，停用账户不可新指派（[2026-12-01 @f5c33e3]）。
- **锁序与最后一位管理员保护**（`src/server/accounts/admin.ts`、`src/server/projects/access.ts`）：
  - 涉及工作区与项目的并发写事务严格遵循「先 `lockWorkspace(client)` 再 `FOR UPDATE` 项目行」防死锁（[2026-12-08 @2432878]）。
  - 禁止移除、降级、重置凭据或停用导致工作区或任一**活跃项目**失去最后一位已设密码有效管理员的操作（须先补位）；已归档项目不阻断离职账号停用，但恢复归档项目时重新强制执行 `ensureProjectAdmin`（[2026-12-01 @f5c33e3]、[2026-12-08 @2432878]）。

### 角色权限矩阵

| 能力域                                 | 工作区管理员（非成员） | 工作区管理员（兼项目管理员） |  项目管理员  |   项目成员   | 项目只读令牌 |
| -------------------------------------- | :--------------------: | :--------------------------: | :----------: | :----------: | :----------: |
| 账户管理、建项目、克隆配置、全局令牌   |           ✅           |              ✅              |      ❌      |      ❌      |      ❌      |
| 永久删除项目（需输代号 `confirmCode`） |           ✅           |              ✅              |      ❌      |      ❌      |      ❌      |
| 编辑项目基本信息、归档/恢复、调管理员  |     ✅（`/admin`）     |              ✅              | ✅（设置页） |      ❌      |      ❌      |
| 项目设置（迭代/状态/字段/模板/令牌）   |           ❌           |              ✅              |      ✅      |      ❌      |      ❌      |
| 读写工作项、评论、清单、附件、关联     |           ❌           |              ✅              |      ✅      |      ✅      |      ❌      |
| 只读浏览已归档项目 / 导出 / 撤销令牌   |           ❌           |              ✅              |      ✅      | ✅（除撤销） | ✅（仅 API） |

## 令牌体系与 `/api/v1/*` 只读契约

- **项目令牌（`project_tokens`）**：由项目管理员签发并强绑单项目，仅存摘要、明文签发时一次性展示，支持有效期、`allow_comments`（默认关）与 `scope`（`read_only | read_write`），见 `db/migrations/005_tokens.sql`、`db/migrations/016_token_scope.sql` 与 `src/server/integrations/tokens.ts`。除用于 `/api/v1/*` 只读访问外，单项目令牌（含 `scope = 'read_write'`）亦可用于 `POST /api/tb` 远程执行，锁定单项目作用域并在写事务内实时核验签发者仍为该项目活跃管理员，详见 [CLI、TUI 与远程 tb 执行](./cli-and-tb.md)（[2026-12-01 @f5c33e3]、[2026-12-05 @cb15ad5]、[2026-12-16 @c14515a]）。
- **工作区全局令牌（`workspace_tokens`）**：由工作区管理员签发并覆盖全部项目，供零依赖客户端 `skills/traceboard-cli/tb.mjs` 经 `POST /api/tb` 跨项目巡检与幂等同步，见 `src/server/integrations/workspace-tokens.ts` 与 `src/server/tb/remote-policy.ts`。写操作在事务内对令牌加 `FOR SHARE` 锁实时复核未吊销、未过期、`scope = 'read_write'` 且签发者仍为活跃工作区管理员；远程一律禁止建账号、永久删除项目、补位/调整项目管理员以及签发/吊销令牌（[2026-12-18 @85322f1]）。
- **`/api/v1/*` 冻结只读契约**：[只读 JSON API 契约](../api/openapi.yaml) 与 `src/server/integrations/read-model.ts` 保持严格只读且仅接受项目令牌，覆盖项目（含可选 `archivedAt`）、迭代、工作项（含 `parentId`、`childProgress`、`checklistProgress`、`customFields`、`blockedByCount`、`estimateRolledUp`）、评论（需 `allow_comments = true`）、关联、成员统计、变更摘要与原始事件；**严格禁返邮箱、登录名 `login`、工作项描述与任何凭据**（[2026-12-01 @f5c33e3]、[2026-12-05 @cb15ad5]、[2026-12-10 @1b2804a]、[2026-12-18 @85322f1]）。

> 演进：[2026-12-18 @85322f1] P0–P7B 期间内置的 `/api/mcp` 远程 Streamable HTTP 协议层已移除；团队与 OpenCode 交互统一收敛到 `skills/traceboard-cli/tb.mjs` + `POST /api/tb`（详见 [AI 集成说明](../ai-integration.md)），`/api/v1/*` 只读契约保持冻结稳定。

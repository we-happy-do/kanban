# 子任务创建、父任务人天自动汇总与表格批量操作增强设计

## 1. 背景与意图

当前项目工作台已经具备两层父子工作项数据结构（`work_items.parent_id`）和详情页内的标题式子任务添加，但在日常任务拆解与排期维护中存在四处明显断点：

1. **创建子任务入口深**：只能在详情页的「子工作项」卡片里逐条输入标题，表格视图选中父任务后点击「新建工作项」无法直接创建子任务。
2. **父任务预估人天未汇总**：父任务自身的 `estimate_days` 与子任务完全独立，表格、看板、详情与只读 API 仍展示父任务手填值，拆分子任务后容易出现人天口径不一致。
3. **表格勾选导致页面跳动**：勾选行后「已选 N 项」批量条直接插入表格上方文档流，触发整表下跳。
4. **多选与批量操作能力不足**：缺少 Shift 范围连选与分组全选；批量操作仅覆盖状态、负责人、优先级、同项目范围迁移与归档，无法批量修改日期、类型、预估人天、自定义字段，也无法将一批子任务批量迁移到同项目内（含跨迭代/待办池）的另一个父任务名下。

本设计将上述强相关能力作为一期完整交付，打通「拆分子任务 → 自动汇总人天 → 便捷多选与全列批量维护 → 跨迭代批量换父任务」的表格工作流闭环。

## 2. 目标、非目标与反目标

### 目标（Goals）

- **选中父任务即建子任务**：表格中单选 1 个未归档根工作项时，工具栏主按钮切换为「新建子任务」，弹窗带出父任务上下文并支持一键取消关联。
- **父任务人天动态汇总且锁定只读**：存在未归档子任务时，父任务有效 `estimateDays` 自动等于所有未归档子任务之和（全未填则为 `null`），并锁定不可手动编辑；清空或归档全部子任务后自动恢复展示与编辑原手填值。
- **零下跳底部悬浮批量条**：批量操作条改为视口底部悬浮，勾选/取消勾选表格零位移，且不遮挡顶部工具栏。
- **便捷多选**：支持 Shift 范围连选、分组级三态全选、表头可见行三态全选与 `Escape` 取消选择。
- **批量修改任意可编辑列**：支持批量修改全部可编辑内置列（类型、状态、负责人、优先级、开始日期、截止日期、预估人天）与全部启用的自定义字段（单选、多选、数值），均支持设值与清空。
- **同项目内批量迁移到另一个父任务**：支持跨迭代/待办池选择同项目内任意未归档根工作项作为目标父任务，默认同步迁入目标父任务所在范围（可取消勾选仅改父子关系），并支持批量解除父任务关联。

### 非目标（Non-Goals）

- **跨项目迁移工作项**：因工作项编号、状态、迭代、成员、自定义字段、评论与审计事件均强绑定 `project_id` 外键，跨项目迁移明确不纳入本期，留作独立后续议题。
- **三层及以上嵌套层级**：维持现有严格两层层级不变量（根工作项 ↔ 子工作项）。
- **批量修改标题、编号或描述**：标识/正文列不纳入批量修改。
- **数据库 Schema 迁移**：本期不新增 `db/migrations/` 迁移文件。

### 反目标（Anti-Goals）

- 勾选行导致表格任何垂直位移，或批量条遮挡顶部「新建子任务」按钮。
- 报表、工作负载或燃尽图因父任务汇总而对父子人天重复累加。
- 批量操作部分成功、部分失败破坏事务原子性，或破坏只读 API/MCP 的只读兼容性与字段脱敏红线。

## 3. 约束与既有规则

- 严格遵守 6 层单向依赖：`shared / lib ← components/ui ← server ← actions ← ui ← app`（零跨层环）。
- 保留 `work_items.estimate_days` 现有列与 `0..999` 校验约束用于存储单项手填值；汇总值可超过 999，因此同步更新 `docs/api/openapi.yaml` 中 `estimateDays` 的最大值约束。
- 所有受保护写操作均在 `withProjectWriteTx` 事务内加行锁（`FOR UPDATE`）、校验乐观锁 `version`、更新 `version = version + 1` 并按既有规则记录审计事件。
- 仅使用中文 UI 与文档；通过 `architecture-guards.test.ts`、`css-layers.test.ts` 与棘轮基线校验。

## 4. 方案比选（Approaches）

| 方案                                       | 核心做法                                                                                                                                                                                                                             | 权衡与取舍                                                                                                                                         | 结论       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **方案 1：读时动态汇总 + 写时锁定保护**    | `work_items.estimate_days` 保留自身手填值；读取层（表格含排序、看板、详情、CSV、只读 API/MCP）按未归档子任务动态汇总并标记 `estimateRolledUp`；写路径（`editItem` / `bulkUpdateItems`）在存在未归档子任务时拒绝修改 `estimateDays`。 | 表格按 `estimateDays` 排序需用有效汇总表达式；优点是零数据库迁移、所有写路径天然无漂移、汇总值不受 `<= 999` 约束阻塞、子任务清空后原手填值不丢失。 | **已选定** |
| 方案 2：写时事务回写父任务 `estimate_days` | 在创建、编辑、归档、恢复、批量操作等每条写路径事务中重算并回写父任务 `estimate_days`。                                                                                                                                               | 读取层改动小，但写路径分散易漏算漂移、子任务合计超 999 需新增迁移放宽约束、父任务原手填值被覆盖丢失。                                              | 否决       |

批量操作条的防跳动方式也做过比较：**底部悬浮固定条**优于「覆盖顶部工具栏」，因为勾选单个父任务后用户需要直接点击顶部工具栏的「新建子任务」，覆盖工具栏会产生交互冲突。

## 5. 详细设计

### 5.1 父任务预估人天动态汇总与锁定保护

#### 汇总口径

- 仅统计**未归档**直接子任务（`parent_id = parent.id AND archived_at IS NULL`）。
- 若存在 ≥1 个未归档子任务：
  - `estimateRolledUp = true`
  - 有效 `estimateDays` = 所有未归档子任务中非空 `estimate_days` 之和（四舍五入保留两位小数）；若所有未归档子任务 `estimate_days` 均为 `NULL`，有效 `estimateDays = null`（界面显示 `—`，仍保持 `estimateRolledUp = true` 锁定态）。
- 若不存在未归档子任务（含所有子任务均已归档或已解除关联）：
  - `estimateRolledUp = false`
  - 有效 `estimateDays` = 父任务自身 `work_items.estimate_days`，恢复可编辑。

#### 读取层统一覆盖

1. **`loadHierarchySummaries`（`src/server/work-items/hierarchy.ts`）**：
   - 在现有 `child_stats` CTE 中增加 `sum(c.estimate_days) filter (where c.archived_at is null)`（返回 `number | null`），扩展 `HierarchySummary` 增加 `activeChildEstimateSum: number | null` 与 `hasActiveChildren: boolean`（等价于 `total > 0`）。
2. **表格查询与排序（`src/server/views/queries.ts`）**：
   - `TableRow`（`src/shared/view-config.ts`）增加 `estimateRolledUp: boolean`，并将 `estimateDays` 设为有效汇总值（`hasActiveChildren ? activeChildEstimateSum : row.estimateDays`）。
   - 按 `estimateDays` 排序时，SQL 使用有效预估人天表达式（对 `exists` 未归档子任务的父项取 `sum(c.estimate_days)`，否则取 `w.estimate_days`），保持原有 NULL 排末/排首与稳定游标分页语义；`sortSql` / 游标值按扩大后的整数分（`round(effective * 100)::bigint` 或 `numeric` 文本比较）避免超大汇总值溢出 `int4`。
3. **看板（`src/server/views/board.ts`、`src/ui/board/board.tsx`）**：
   - `BoardCard` 增加 `estimateRolledUp: boolean`，`estimateDays` 使用有效汇总值；卡片 Tooltip 在汇总态注明「由子任务汇总：X 天」。
4. **详情页与抽屉（`src/server/work-items/detail.ts`、`src/ui/item-detail/item-detail-editor.tsx`）**：
   - `loadItemDetailPayload` 返回 `estimateRolledUp: activeChildren.length > 0` 及有效汇总值（或直接在 `item.estimateDays` 透出有效值 + 顶层 `estimateRolledUp`）。
   - `ItemDetailEditor` 在 `estimateRolledUp === true` 时：
     - 顶部元信息显示有效汇总值（或「未设置」）并附「由子任务汇总」标识；
     - 表单中预估人天字段改为只读展示（禁用输入框并提示「存在未归档子任务，预估人天由子任务自动汇总」），保存表单时**不发送 `estimateDays` 字段**，以免触发服务端冲突。
5. **CSV 导出（`src/server/views/csv.ts`）**：直接输出表格有效 `estimateDays`。
6. **只读 API 与 MCP（`src/server/integrations/read-model.ts`、`docs/api/openapi.yaml`）**：
   - `workItems` 只读模型返回有效 `estimateDays`，并新增向后兼容的布尔字段 `estimateRolledUp`；同步更新 `docs/api/openapi.yaml`（增加 `estimateRolledUp` 属性，移除 `estimateDays` 的 `maximum: 999` 上限以兼容多子任务合计超 999）。
7. **报表与工作负载（`src/server/reporting/*`）**：
   - 保持现有 `computeSuppressedParentIds` 及仅统计叶子任务逻辑不变；由于 `work_items.estimate_days` 未被改写且活跃父项已被抑制，报表零回归、零重复累加。

#### 写时锁定保护

- **`editItem`（`src/server/work-items/commands.ts`）**：
  - 在 `withProjectWriteTx` 锁住目标工作项后，若 `patch.estimateDays !== undefined && patch.estimateDays !== before.estimateDays`，查询 `select 1 from work_items where project_id=$1 and parent_id=$2 and archived_at is null limit 1`。
  - 若存在未归档子任务，抛出 `DomainError('conflict', '该工作项存在未归档子任务，预估人天由子任务自动汇总，不可直接修改')`。
- **表格行内编辑（`src/ui/table/work-table.tsx`）**：
  - `estimateDays` 单元格当 `row.estimateRolledUp` 为 `true` 时，展示有效汇总值（或 `—`）与轻量的汇总标识，点击不进入编辑态，Tooltip 说明「由子任务汇总，不可直接编辑」。

### 5.2 选中父任务即创建子任务

- **共享选中态容器 `TableWorkspace`（`src/ui/table/table-workspace.tsx`）**：
  - 在 `src/app/projects/[projectId]/page.tsx` 的表格视图分支中，用客户端组件 `TableWorkspace` 包裹 `TableToolbar` 与 `WorkTable`，统一管理 `selected: Id[]`（当 `href` 变更时重置选中态）。
  - 从当前可见行计算 `selectedParent`：当且仅当 `!readOnly && !archived && canCreate && pickedRows.length === 1 && pickedRows[0].parentId === null && !pickedRows[0].archivedAt` 时，`selectedParent = { id, number, title }`；否则为 `null`。
- **`CreateItemDialog` 扩展（`src/ui/workspace/create-item-dialog.tsx`、`src/actions/project.ts`）**：
  - 新增可选 prop `defaultParent?: { id: Id; number: number; title: string } | null`。
  - 当 `defaultParent` 非空时：
    - 工具栏触发按钮文案显示为「新建子任务」（带提示 `在 {CODE}-{number} 下新建子任务`）；
    - 打开弹窗时，弹窗标题为「新建子任务」，内部维护可清除的 `parent` 状态（初始化为 `defaultParent`），顶部展示父任务横幅（`父工作项：{CODE}-{number} · {title}`）与「改建普通工作项」清除按钮；默认类型为 `task`。
  - `CreateItemInlineInput` 与 `createItemInlineAction` 扩展支持可选 `parentId?: Id | null`，透传给 `createItem`。
  - 详情页的「子工作项」快捷添加入口保持不变。

### 5.3 底部悬浮批量操作条与便捷多选

#### 底部悬浮批量操作条（零下跳）

- `.ws-bulk-bar` 改为 `position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);` 居中悬浮布局，保留高对比度边框与阴影，支持窄屏自动折行与最大宽度约束（`max-width: calc(100vw - 32px)`）。
- 表格区域底部预留足够内边距（`padding-bottom: 84px`），确保滚动到最后一行时不被悬浮条遮挡。
- 悬浮条内容保持紧凑：
  `已选 N 项` | 快捷改状态 | 快捷改负责人 | 快捷改优先级 | `批量编辑…` | `迁移…` | `批量归档` | `取消选择`

#### 便捷多选

- **Shift 范围连选**：
  - 维护 `lastClickedId: Id | null`。
  - 点击某行复选框时，若 `event.shiftKey` 为真且 `lastClickedId` 仍在当前可见行列表中，按当前渲染的可见行顺序（已剔除被折叠隐藏的子行）取出 `[anchorIndex, currentIndex]` 闭区间，将区间内所有行统一设为目标勾选态（跟随本次点击的勾选/取消意图）；否则切换单行。更新 `lastClickedId`。
- **分组级三态全选**：
  - 在分组视图中，每个分组标题行左侧增加复选框（叶子分组覆盖该分组下全部可见行，父分组覆盖其所有后代分组的可见行），支持未选 / `indeterminate` 半选 / 全选三态；点击切换该分组下全部可见行的勾选态（不触发折叠/展开）。
- **表头全选与 `Escape` 清空**：
  - 表头复选框支持对当前所有可见行的三态全选/取消全选。
  - 当有选中行且当前没有打开对话框/输入框处于焦点状态时，按 `Escape` 清空选中态。

### 5.4 批量修改任意可编辑列

#### 服务端契约（`src/server/work-items/commands.ts`、`src/actions/table.ts`）

扩展 `bulkUpdateOperationSchema` 为覆盖全部可编辑列的判别联合：

- `{ kind: 'status'; statusId: Id }`（已有）
- `{ kind: 'assignee'; assigneeId: Id | null }`（已有）
- `{ kind: 'priority'; priority: Priority }`（已有）
- `{ kind: 'archive' }`（已有）
- `{ kind: 'type'; type: ItemType; statusId?: Id }`：
  - 若提供 `statusId`，校验其启用且适用于目标 `type`；
  - 若未提供 `statusId`，校验全部所选工作项的当前状态是否均适用于目标 `type`，若存在不适用项则拒绝并返回明确提示（要求指定目标状态）；
  - **状态重映射策略（设计方默认裁定）**：仅对「当前状态不适用于目标 `type`」的工作项将 `status_id` 更新为传入的 `statusId`；当前状态已适用于目标 `type` 的工作项保留原状态，已是目标 `type` 的工作项保持不变。事务内按行更新 `type`（及需要重映射行的 `status_id`）与 `version = version + 1`，按每行实际变化记录 `type` / `status` 审计事件。
- `{ kind: 'startDate'; startDate: string | null }`：
  - 事务内校验每行 `startDate <= item.dueDate`（当两者均非空时），若任意一行违反则整批原子拒绝并指出冲突项编号。
- `{ kind: 'dueDate'; dueDate: string | null }`：
  - 事务内校验每行 `item.startDate <= dueDate`（当两者均非空时），若任意一行违反则整批原子拒绝并指出冲突项编号。
- `{ kind: 'estimateDays'; estimateDays: number | null }`：
  - 使用与 `fieldsSchema.shape.estimateDays` 一致的校验（`0..999` 两位小数或 `null`）；
  - 事务内查询所选 `ids` 中是否存在有未归档子任务的项，若存在则整批原子拒绝并抛出冲突提示（指出存在活跃子任务的父工作项不可直接修改预估人天）。
- `{ kind: 'customField'; fieldId: Id; value: CustomFieldValue | null }`：
  - 复用 `applyCustomFieldPatchInTx`（`src/server/work-items/custom-fields.ts`）的校验与写入逻辑：在事务内逐项应用 `{ [fieldId]: value }`，仅对实际发生变化的项递增 `version = version + 1`。

所有操作继续保持 `withProjectWriteTx` 事务原子性、行锁顺序（`order by w.id for update of w` 防死锁）与乐观锁 `versions` 校验。

#### 前端交互（`BulkEditDialog`）

- 从底部悬浮条点击「批量编辑…」打开对话框。
- 顶部下拉选择要批量修改的列（分组列出「内置字段」：类型、状态、负责人、优先级、计划开始日期、截止日期、预估人天；以及「自定义字段」：所有启用的自定义字段）。
- 根据所选列动态渲染对应控件（复选/清空按钮）：
  - 类型：选择目标类型；若所选行中存在当前状态不适用于目标类型的项，自动展示「目标状态」必选下拉（复用 `allowedStatusOptions`）；
  - 日期：日期选择器 + 「清空日期」选项；
  - 预估人天：数值输入 + 「清空预估人天」选项（若所选行包含 `estimateRolledUp === true` 的项，弹窗内提前给出黄色/提示说明）；
  - 自定义字段：`single_select` 下拉、`multi_select` 多选复选框、`number` 数值输入，均支持「清空该字段」。
- 提交后走现有 `tableMutation` / `bulkUpdate` 通道，成功后弹 Toast 提示更新数量、刷新表格并清空选中态；失败则在弹窗内展示服务端返回的具体中文错误。

### 5.5 同项目内批量迁移到另一个父任务（支持跨迭代/待办池）

#### 服务端契约（`src/server/work-items/commands.ts`、`src/actions/table.ts`）

新增 `bulkReparentItems(actor, projectId, { ids, versions?, parentId, syncScopeWithParent? })`：

- 参数校验：`ids` 去重 `1..1000`；`parentId: Id | null`；`syncScopeWithParent: boolean`（仅 `parentId !== null` 时生效，默认 `false` 由调用方显式传 `true`）。
- 事务内（`withProjectWriteTx`）：
  1. 若 `parentId !== null`：
     - 禁止 `ids.includes(parentId)`（抛出 `DomainError('conflict', '不能将工作项迁移到自身名下')`）；
     - 锁住目标父项（`for update`），校验存在、未归档、且 `parent_id IS NULL`（仅支持两层层级）；
     - 校验 `ids` 中没有任何项已拥有子工作项（含已归档：`select 1 from work_items where project_id=$1 and parent_id=any($2::uuid[]) limit 1`），命中则整批原子拒绝并提示「所选包含已有子工作项的父工作项，无法迁移为子任务」；
     - 若 `syncScopeWithParent === true`，调用 `requireScope(projectId, parentScope, { sql: client, writable: true })` 确认目标父项所在范围可写（非已归档迭代）。
  2. 按 `order by w.id for update of w` 锁住所选 `ids`，校验数量完整、均未归档、乐观锁 `versions` 全部匹配。
  3. 计算实际发生变化的项（`parentId` 变化，或 `syncScopeWithParent` 下 `scope` 变化）：
     - 若无变化返回 `{ updated: 0, moved: 0 }`；
     - 批量 `UPDATE work_items SET parent_id = $3, iteration_id = (按需), version = version + 1`；
     - 对 `scope` 发生变化的项按既有格式批量写入 `moved` 审计事件（共享同一 `changeId` 与时间戳）。
  4. 返回 `{ updated, moved }`。

#### 前端交互（`BulkMoveDialog`）

- 从底部悬浮条点击「迁移…」打开对话框，包含三个清晰模式（Tab / 单选切换）：
  1. **迁移到迭代 / 待办池**：沿用现有目标范围选择与 `moveItems`。
  2. **迁移到父任务（同项目内）**：
     - 搜索选择器（调用 `searchParentCandidatesAction`，客户端过滤掉本次选中的 `picked` IDs，避免选到自己），候选项展示 `{CODE}-{number} · {title}`、所属范围标签（待办池 / 迭代名）与状态。
     - 勾选框：**「同时迁移到目标父任务所在范围」**（默认勾选；若目标父任务所在迭代已归档，提示「目标父任务所在迭代已归档，仅变更父子关系，不迁移迭代」并自动取消勾选且禁用）。
     - 若本次选中行中包含本身已有子任务的行，弹窗内提前提示说明。
  3. **解除父任务关联**：将所选子任务批量转为独立根工作项（`parentId: null`）。

## 6. 留给实施者的决定

- 悬浮条与两个新弹窗（`BulkEditDialog`、`BulkMoveDialog`）的样式细节、响应式断点与 `table.css` / `workspace.css` 令牌选用（需遵守 `css-layers.test.ts` 与棘轮约束）。
- 单元测试、集成测试与 Playwright E2E 用例的具体文件拆分与夹具组织方式。
- `TableWorkspace` 与 `WorkTable` 之间的 props 拆分粒度，确保符合文件行数棘轮与现有组件边界。

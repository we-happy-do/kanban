# P8 · 自定义标签补强、必填字段配置与表格效率升级设计

日期：2026-12-10  
基线：P0–P7A 与 P7B 阶段 A（迁移至 `014_work_item_links.sql`，6 层单向架构 + Tailwind CSS v4 + `shadcn/ui` Base UI 底座）  
视觉基线：严格沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 固定浅色工作台视觉体系与 `--ws-*` / `--ws-status-*` 令牌

---

## 1. 背景、目标与取舍（Intent & Why）

P3 已经引入了项目级自定义字段（`single_select` / `multi_select` / `number`，最多启用 15 个）并接入了表格与看板的基础展示，但在实际 10 人研发团队把**自定义标签作为主要分类维度**（例如直接用标签区分需求 / 缺陷 / 任务或业务模块）并需要规范工作项录入质量时，仍有 4 处高频断层：

1. **新建工作项与必填约束缺失**：`CreateItemDialog` 完全没有自定义字段输入项，新建后必须二次打开抽屉补打标签；无论是自定义字段还是可选内置字段（负责人、计划开始、截止日期、预估人天、描述），目前都无法在项目设置中配置「必填」，成员容易漏填关键字段。
2. **自定义标签辨识度弱、跨视图过滤繁琐**：自定义字段选项虽支持 8 色配置，但表格单元格和看板卡片均以灰底纯文本渲染、未体现配色；**看板工具栏的「筛选」浮层不支持按自定义标签筛选**；表格与看板均无法筛选「未填写该标签」的遗漏项，也没有已选筛选胶囊条。
3. **表格高频编辑与批量维护受限**：表格中 `multi_select` 多选标签为只读芯片，修改必须点开详情抽屉；批量操作条仅支持改状态/负责人/优先级/归档，不支持批量设置或追加自定义标签。
4. **表格缺少分组与表尾人天汇总**：查看一个迭代或按标签/负责人分组时，看不到每组及当前筛选范围的条数与预估人天合计，仍需导出 CSV 手算。

### Goals（本轮达成目标）

仅做一次极简数据库迁移（`015_required_fields.sql`），分 **2 个独立可验收的垂直里程碑（阶段 A / 阶段 B）** 连续交付：

- **阶段 A · 必填字段配置（内置 + 自定义）、标签 8 色展示与跨视图过滤闭环（迁移 `015_required_fields.sql`）**
  1. **内置 + 自定义字段「必填」配置与防死锁不变量**：
     - 为 `projects` 新增 `required_builtin_fields text[] NOT NULL DEFAULT '{}'`，支持按项目配置 5 个可选内置字段为必填：**负责人（`assignee`）、计划开始（`startDate`）、截止日期（`dueDate`）、预估人天（`estimateDays`）、描述（`description`）**（标题/状态/类型/优先级已有系统强制或默认值，无需额外配置）；
     - 为 `custom_fields` 新增 `required boolean NOT NULL DEFAULT false`；禁止对无启用选项的 `single_select` / `multi_select` 字段开启必填，停用字段自动清空 `required`；
     - 项目克隆 `cloneProjectConfigurationInTx` 在勾选克隆自定义字段时同步复制 `required` 与 `required_builtin_fields`。
  2. **统一的「体验优先」必填校验闭环**：
     - `CreateItemDialog` 展示全部启用自定义字段，并为所有必填内置字段和必填自定义字段标 `*` 强校验；
     - 保持现有行内快建入口（平铺表底、顶层状态分组尾、看板列底）；若项目存在任意必填字段（内置或自定义），回车时自动拉起预填好标题、列/组状态、推断类型及描述模板的 `CreateItemDialog`，补全必填项后提交；
     - 详情抽屉/独立页的「+ 添加子任务」：服务端自动继承父项已填且有效的**必填自定义字段**（不自动复制父项负责人/排期/人天/描述，避免误分配或重复计人天）；当项目配置了**必填内置字段**时，回车拉起预填 `parentId`、标题与父项必填自定义字段的 `CreateItemDialog`；若仅配置了必填自定义字段且老父项未填，则展示内联提示引导先补齐父项必填字段；
     - 存量历史未填项在表格/看板修改**其他列**时不阻断，但**所有写入口均禁止清空必填字段**（含表格行内清空与批量清空负责人/标签），且在详情页完整保存时统一校验所有必填内置与自定义字段已补齐。
  3. **标签 8 色视觉统一与跨视图过滤增强**：
     - 表格 `single_select` / `multi_select` 单元格、看板卡片标签芯片、筛选选项与已选条件胶囊统一复用 `--ws-status-*` 8 色令牌；
     - 表格与看板筛选均支持自定义标签的「**未填写**（`__empty__`）」过滤；
     - **看板筛选浮层补齐自定义标签过滤**，表格与看板筛选浮层均将**自定义标签区块置顶展示**；
     - 表格与看板工具栏下方补齐**已选筛选条件胶囊条**（含一键 `×` 清除与「清空筛选」），并支持**点击看板卡片上的标签胶囊一键切换过滤**。

- **阶段 B · 表格多选就地编辑、批量改标签与分组/表尾人天汇总（零新增迁移）**
  1. **表格 `multi_select` 就地编辑**：点击表格中的多选标签单元格打开紧凑弹层，支持勾选/取消（选项 > 8 时带搜索框）、清空（非必填字段）并走工作项乐观锁 `version` 保存。
  2. **表格批量修改自定义标签**：在批量操作条增加「批量改标签」入口，复用 `bulkUpdateItems` 单事务锁与乐观锁版本校验，支持单选（设为 / 清空）与多选（追加 / 覆盖 / 清空），并在事务内校验必填防清空约束。
  3. **表格分组汇总与表尾人天汇总**：
     - 保持现有分组模式每组独立 `<details>` + `<table>` 结构；分组标题行展示「条数 + 预估人天合计」；
     - 平铺分页模式在表格底部渲染列对齐 `<tfoot>` 汇总行，分组模式在全部分组下方渲染一行紧凑全局总计条；
     - 分组模式零额外 SQL，平铺模式经**单条极简 CTE SQL 聚合当前筛选命中的全量工作项**（超过 50 条翻页仍显示准确总计），且严格遵守 `queryCountMax.queryTable <= 9` 门禁；
     - 预估人天汇总沿用 P4 **Leaf-First 父子去重口径**（父项与其至少一个子项同在汇总集合内时，不重复累加父项人天，并悬浮注明）。

### Non-Goals（明确不做）

- **不做 CSV / Excel 批量导入**。
- **不新增自定义字段类型**：本轮保持 `single_select | multi_select | number` 三类，不新增文本、日期、URL 或人员自定义字段。
- **不做按内置工作项类型（`task / requirement / defect`）拆分必填或字段可见性**：内置与自定义字段的必填均按项目级统一生效。
- **不做自定义字段默认值配置、条件联动必填或流转节点必填表单**。
- **不做表格工具栏直出快捷标签下拉**（避免挤爆 9 组既有工具栏控件，改以筛选浮层置顶自定义标签 + 已选筛选胶囊条替代）。
- **不做 `cf:<id>` 自定义字段分组尾的单独快建入口**，也不在表格只读态额外提供点击标签过滤（看板点标签过滤、表格聚焦就地编辑，分工清晰）。
- **不做任意自定义数值字段的分组/表尾自动汇总**（汇总聚焦团队核心关注的条数与预估人天）。
- **不做批量修改数值自定义字段与多选标签批量移除（`remove`）**，聚焦高频的标签覆盖、追加与清空。
- **不做自定义字段排序（`config.sort` 仍仅限内置列）与数值自定义字段区间筛选**，维持游标分页稳定。
- **不修改任何 `@layer legacy` CSS 文件**，不引入外部表格或表单框架。

### Anti-Goals（绝不可破坏的底线）

- **不得导致项目无法新建工作项（必填死锁）**：选择类自定义字段（`single_select` / `multi_select`）开启 `required = true` 时，事务内强制要求至少存在 1 个 `enabled = true` 选项；停用自定义字段时强制同步置 `required = false`。
- **不得阻断存量旧任务的常规流转**：开启必填前已存在且未填该字段的旧工作项，在表格/看板/`/my-tasks` 修改其他字段或批量迁移迭代/归档时绝不可被必填规则卡死。
- **不得在拆子任务时误复制父项人天或负责人**：子任务仅自动继承父项有效必填自定义字段，绝不静默拷贝父项 `estimateDays`、`assigneeId`、`startDate`、`dueDate`、`description`。
- **不得引入父子重复统计人天**：分组与表尾汇总的「预估人天合计」当父子同时命中汇总集合时绝不重复累加父项与子项人天。
- **不得污染 `/changes` 变更审计流**：自定义字段的创建、行内修改与批量修改沿用 P3 约定，不写入 `work_item_events`，不破坏成员完成率与迭代燃尽口径。
- **不得突破工程门禁**：保持 `db/migrations/001..014` 绝对只读；`tests/arch/ratchet-baseline.json` 中 `legacyCssMaxLines` 与 `sourceFileMaxLines` 不得涨行（新功能拆至独立 `<= 500` 行源文件与 Tailwind v4 组件）；`queryCountMax.queryTable <= 9`、`queryBoard <= 11` 必须通过；`/api/v1/*` 与 `/api/mcp` 只读契约向后兼容且严禁泄漏敏感字段；桌面端 `1280×800` 与窄屏 `390×844` 均满足零横向溢出。

---

## 2. 路线方案对比（Approaches）

| 方案                                                 | 做法                                                                                                                                                                                                                                                               | 取舍                                                                                                                            |
| :--------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| **方案 1：极简迁移 + 分两阶段垂直交付（已选）**      | 单次迁移 `015_required_fields.sql`（`projects.required_builtin_fields` + `custom_fields.required`）；拆为阶段 A（内置与自定义必填配置、新建接入、8 色标签展示与表格/看板过滤增强）→ 阶段 B（多选就地编辑、批量改标签、服务端全量表尾与分组人天汇总）依次交付验收。 | 风险隔离清晰，新 UI 按独立模块拆分不触碰 500 行与 legacy CSS 棘轮，平铺超过 50 条翻页时表尾总计依然准确；唯一代价是分两步验收。 |
| 方案 2：单次全量交付（放弃）                         | 将阶段 A 与阶段 B 合并在一个批次中一次性改动全部前后端模块。                                                                                                                                                                                                       | 省去中间一次门禁验收，但单轮横跨 10+ 模块与复杂交互状态，评审体量大、回归定位成本高。                                           |
| 方案 3：分两阶段交付，但表尾仅前端统计当前页（放弃） | 其余同方案 1，但平铺表格表尾不做服务端全量聚合，仅前端对当前页（最多 50 条）求和并标「本页小计」。                                                                                                                                                                 | 零额外 SQL，但工作项超过 50 条翻页时无法看到筛选范围的真实总人天，容易误导排期判断。                                            |

---

## 3. 全局架构与约束（Constraints）

1. **6 层单向依赖与模块拆分（严守 `<= 500` 行与零 legacy CSS 增行）**：
   - `src/shared/`（零框架/`pg` 依赖）：
     - `src/shared/work-item-types.ts`：定义 `builtinRequiredFieldKeys = ['assignee', 'startDate', 'dueDate', 'estimateDays', 'description'] as const`、`BuiltinRequiredFieldKey`、`builtinRequiredFieldSchema`、`builtinRequiredFieldLabels`；为 `CustomFieldDef` 新增 `required: boolean`；导出纯判空辅助函数 `isCustomFieldValueEmpty`、`getMissingBuiltinRequiredFields`。
     - `src/shared/view-config.ts`：扩展 `filtersSchema.customFields` 支持 `'__empty__'` 哨兵值，导出常量 `CUSTOM_FIELD_EMPTY_FILTER = '__empty__'`；更新 `countActiveFilters`（`src/shared/workspace-model.ts`）与 `resolveEffectiveViewConfig` 保留 `'__empty__'`。
     - `src/shared/table-summary.ts`（**新增**）：定义 `TableSummary` 类型，实现纯函数 `computeRowGroupSummary(rows)`（含 Leaf-First 父子去重人天求和）。
     - `src/shared/custom-field-bulk.ts`（**新增**）：定义批量改自定义标签操作契约与纯计算辅助（`computeNextCustomFieldValue`），供服务端事务与单测共用。
   - `src/server/`：
     - `src/server/projects/access.ts`：`ProjectRef` 新增 `requiredBuiltinFields: BuiltinRequiredFieldKey[]`，`projectColumns` 与 `projectColumnsWithAlias` 同步查询 `required_builtin_fields as "requiredBuiltinFields"`（`read-model.ts` 的 `list_projects` 仍显式投影原 5 字段，不影响 `/api/v1` 与 OpenAPI）。
     - `src/server/work-items/custom-fields.ts`：读写 `required` 列、强校验选择类字段必填时至少保留 1 个启用选项、停用时重置 `required = false`；新增 `saveRequiredBuiltinFields(actor, projectId, fields)`（`withProjectWriteTx(actor, projectId, 'admin')`，去重并校验合法枚举）。
     - `src/server/work-items/custom-field-mutations.ts`（**新增**）：承载事务内必填校验（合并内置必填与自定义必填）、子任务必填自定义字段继承与批量改自定义标签写库逻辑，保证 `custom-fields.ts` 与 `commands.ts` 均 `<= 500` 行。
     - `src/server/work-items/types.ts`：`createItemSchema` 新增 `customFields: customFieldPatchSchema.optional()`。
     - `src/server/work-items/commands.ts`：`createItem` 接入内置与自定义必填校验及子任务自定义字段继承；`editItem` 支持 `options?: { enforceRequired?: boolean }` 与防清空必填内置/自定义字段；`bulkUpdateItems` 在 `'assignee'` 必填时禁止批量置 `assigneeId: null`，并扩展 `kind: 'custom_field'`。
     - `src/server/projects/clone.ts`：`cloneProjectConfigurationInTx` 在 `cloneCustomFields` 为真时同步复制 `projects.required_builtin_fields` 与 `custom_fields.required`。
     - `src/server/views/queries.ts` & `src/server/views/table-summary.ts`（**新增**）：`matchingSql` 支持 `'__empty__'` 空值过滤；`queryTable` 在顶部做一次 `requireProject` 后复用内部已鉴权读取以避免重复鉴权查询，并由 `table-summary.ts` 用单条极简 CTE SQL 聚合平铺模式全量条数与去重人天（确保 `queryCountMax.queryTable <= 9`）。
   - `src/actions/`：
     - `src/actions/project-custom-fields.ts`：`SaveCustomFieldInput` 增加 `required?: boolean`；新增 `saveRequiredBuiltinFieldsAction(projectId, fields)`。
     - `src/actions/project.ts`：`CreateItemInlineInput` 增加 `customFields?: CustomFieldPatch` 与 `parentId?: Id | null`；`saveItemInlineAction` 在主表单保存时传 `{ enforceRequired: true }`，仅改 `parentId` 的关联/解绑保持 `false`。
     - `src/actions/table.ts`：同步透传 `bulkUpdateOperationSchema` 中的 `custom_field` 变体。
   - `src/ui/`（新增组件全部采用 Tailwind CSS v4 + `src/components/ui/`，**禁止向 `src/ui/**/*.css` 增加任何行数**）：
     - `src/ui/settings/custom-field-editor-row.tsx`（**新增**）：拆出自定义字段单行编辑器（含「必填」开关）与「内置字段必填配置」紧凑表单条（严守 `custom-fields-panel.tsx <= 508` 行）。
     - `src/ui/workspace/custom-field-tag.tsx`（**新增**）：统一 8 色标签胶囊与色点渲染组件（基于 `data-status-color` 复用 `--ws-status-*` 变量）。
     - `src/ui/workspace/active-filter-bar.tsx`（**新增**）：表格与看板共用的已选筛选胶囊条（支持一键清除单项/全部）。
     - `src/ui/workspace/create-item-custom-fields.tsx`（**新增**）：供 `CreateItemDialog` 复用的自定义字段录入区。
     - `src/ui/table/multi-select-cell.tsx`（**新增**）：表格多选标签就地编辑弹层单元格。
     - `src/ui/table/bulk-custom-field-popover.tsx`（**新增**）：表格批量操作条内的「批量改标签」弹层。
     - `src/ui/table/table-summary-row.tsx`（**新增**）：表格分组标题行汇总徽章、平铺 `<tfoot>` 汇总行与分组底部全局总计条。
2. **文件行数棘轮处理**：
   - `work-table.tsx`（999 / 999）、`toolbar.tsx`（764 / 802）、`custom-fields-panel.tsx`（508 / 508）、`queries.ts`（507 / 507）已贴近或达到棘轮上限，改动时**必须先将新增 UI 与独立子逻辑外提至上述新文件**，确保原有文件行数不超基线。
3. **只读 API / MCP 与隐私边界**：
   - 现有 `GET /api/v1/projects/:projectId/items`、`GET /api/v1/projects` 与 MCP 只读工具返回结构保持完全向后兼容，不暴露任何敏感账户信息。

---

## 4. 详细设计

### 阶段 A · 必填字段配置、标签 8 色展示与跨视图过滤闭环

#### A1. 数据库变更（`db/migrations/015_required_fields.sql`）

```sql
-- Up Migration
ALTER TABLE projects
  ADD COLUMN required_builtin_fields text[] NOT NULL DEFAULT '{}'::text[]
  CHECK (required_builtin_fields <@ ARRAY['assignee','startDate','dueDate','estimateDays','description']::text[]);

ALTER TABLE custom_fields
  ADD COLUMN required boolean NOT NULL DEFAULT false;

-- Down Migration
ALTER TABLE custom_fields
  DROP COLUMN required;

ALTER TABLE projects
  DROP COLUMN required_builtin_fields;
```

- 同步在 `tests/arch/ratchet-baseline.json` 登记 `015_required_fields.sql` 的 SHA-256 校验和。
- 历史项目 `required_builtin_fields` 默认为空数组 `{}`，历史自定义字段 `required` 默认 `false`，零迁移成本。

#### A2. 字段配置规则与防死锁不变量

1. **内置字段必填配置（`saveRequiredBuiltinFields`）**：
   - 仅项目管理员可修改（`withProjectWriteTx(actor, projectId, 'admin')`，归档项目自动拒绝）。
   - 入参经 `z.array(builtinRequiredFieldSchema).max(5)` 去重并按固定顺序规范化后写入 `projects.required_builtin_fields`。
   - **设置页展现**：在 `/projects/[projectId]/settings` 的「自定义字段」卡片顶部增加一行紧凑的「**内置字段必填**」配置区，提供 5 个复选框（`负责人`、`计划开始`、`截止日期`、`预估人天`、`描述`）与「保存必填配置」按钮（注：系统固定项「标题 / 状态 / 类型 / 优先级」不列出，避免误解）。
2. **自定义字段必填配置与防死锁不变量（`saveCustomField`）**：
   - 创建字段时接受 `required?: boolean`（默认 `false`）；若 `enabled === false`，强制 `required = false`。
   - 编辑字段时：
     - 若最终 `nextEnabled === false`，强制 `nextRequired = false`（停用字段自动解除必填）。
     - 若最终 `nextEnabled === true && nextRequired === true` 且 `fieldType !== 'number'`：检查最终 `nextOptions.some((opt) => opt.enabled)`，若为 `false`，抛出 `DomainError('invalid', '选择类自定义字段开启必填时，至少需要保留 1 个启用选项')`。
   - **设置页展现**：新建表单条与每个已有字段的编辑区新增「必填」复选框；启用中的必填字段在标题旁展示紧凑的 `* 必填` 标识；停用字段禁用「必填」复选框。
3. **项目克隆（`src/server/projects/clone.ts`）**：
   - 当 `cloneCustomFields` 为真时，同步复制源项目的 `projects.required_builtin_fields` 与各启用自定义字段的 `required`（若选择类字段无启用选项则防御性回退为 `false`）。

#### A3. 统一必填校验全链路语义（体验优先策略）

空值判定规则：

- **内置字段**：
  - `assignee`：`assigneeId === null` 为空；
  - `startDate`：`startDate === null` 为空；
  - `dueDate`：`dueDate === null` 为空；
  - `estimateDays`：`estimateDays === null` 为空（**`0` 是有效数值，不视为空**）；
  - `description`：`description.trim().length === 0` 为空。
- **自定义字段**：
  - `single_select`：`null` / `undefined` / 空字符串为空；
  - `multi_select`：`null` / `undefined` / 空数组 `[]` 为空；
  - `number`：`null` / `undefined` / 非有限数为空（**`0` 是有效数值，不视为空**）。

各写入口精确行为：

| 写入口                                                                    | 服务端行为                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 前端交互                                                                                                                                                                                                                                                                                                                          |
| :------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 新建工作项 (`createItem`)**                                          | 接受可选 `customFields` 与 `parentId`；先计算最终 `description`（含描述模板回退）、插入 `work_items`、应用 `customFields`；若带 `parentId`，仅对调用方未显式传入的**必填自定义字段**自动继承父项有效值（单选/多选仅继承 `enabled = true` 的选项，数值原样继承；**绝不自动拷贝父项内置字段**）；最后联合校验 `projects.required_builtin_fields` 与全部 `enabled && required` 自定义字段，缺失则整事务回滚并抛 `DomainError('invalid', '请填写必填字段：A、B')`。 | `CreateItemDialog` 展示全部启用自定义字段，并为必填的内置字段与自定义字段标红色 `*` 提示；提交前做前端即时校验并聚焦首个未填必填项；支持受控拉起并预填 `title` / `statusId` / `type` / `parentId` / `customFields`。                                                                                                              |
| **2. 表格底 / 状态分组尾 / 看板列底「回车快建」**                         | 复用 `createItem` 强校验（不绕过）。                                                                                                                                                                                                                                                                                                                                                                                                                            | 维持现有快建位置不变。若项目既无必填内置字段也无启用中的必填自定义字段 → 直接静默创建；若存在任意必填字段 → 回车时自动拉起 `CreateItemDialog`（预填刚输入的标题、列/组状态、推断类型及默认描述模板），顶部展示轻提示「当前项目有必填字段，请补全后创建」。                                                                        |
| **3. 详情抽屉/独立页「+ 添加子任务」**                                    | `createItem(..., { parentId })` 自动继承父项已填且有效的必填自定义字段，并联合校验所有必填内置与自定义字段。                                                                                                                                                                                                                                                                                                                                                    | 若项目配置了**必填内置字段** → 输入子任务标题回车时直接拉起 `CreateItemDialog`（预填 `parentId`、`title`、默认子任务类型 `task` 与父项已填的有效必填自定义字段），补齐必填项后直接创建并刷新子任务区；若仅配置了**必填自定义字段** → 一步静默提交（自动继承父项标签），仅在老父项未填时展示内联提示引导先在右侧补齐父项必填字段。 |
| **4. 表格/看板/`/my-tasks` 行内编辑其他字段 & 批量操作 & 归档/恢复/迁移** | `editItem` 默认 `enforceRequired = false`：**不阻断**存量未填旧项改其他列或迁移/归档。但凡某次编辑**显式尝试将必填内置字段置空**（`assigneeId: null`、`startDate: null`、`dueDate: null`、`estimateDays: null`、空白 `description`）或将启用中的**必填自定义字段置空**（`null` / `[]`），一律拒绝并抛 `DomainError('invalid', '必填字段「xxx」不能为空')`。`bulkUpdateItems` 在 `'assignee'` 必填时同样拒绝 `kind: 'assignee', assigneeId: null`。              | 表格行内控件同步做防误清空：`assignee` 必填时 `MemberCombobox` 禁用清空（历史未分配项仍显示占位 `未分配` 供选人）且批量改负责人禁用 `未分配`；`startDate` / `dueDate` 必填时 `DatePicker` 禁用清除按钮；`estimateDays` / 必填单选与数值单元格清空时拦截提示并回滚原值。                                                           |
| **5. 详情抽屉 / 独立页「保存修改」**                                      | `saveItemInlineAction` 在主表单保存时传 `enforceRequired: true`（仅改 `parentId` 的关联/解绑调用保持 `false`）；服务端联合校验该工作项全部必填内置字段与必填自定义字段（存量历史已选但后来被软停用的选项仍视为已填，除非主动清空）。                                                                                                                                                                                                                            | 详情表单为必填内置字段（负责人/计划开始/截止日期/预估人天/描述）与必填自定义字段标红色 `*`；点击「保存修改」若存在未填必填项，展示 `role="alert"` 明确列出缺失字段名。                                                                                                                                                            |

#### A4. 标签 8 色视觉统一与跨视图过滤增强

1. **统一 8 色标签胶囊组件（`src/ui/workspace/custom-field-tag.tsx`）**：
   - 当选项配置了 `color`（`slate | blue | indigo | violet | emerald | amber | orange | rose`）时，挂 `data-status-color={color}`，复用既有变量 `bg-[var(--ws-status-bg)] text-[var(--ws-status-fg)] border-[var(--ws-status-border)]` 与 `.ws-status-dot`；未配置颜色时回退 `slate`。
   - 落点范围：
     - **表格 `single_select` 单元格**：触发器内展示带色点的彩色胶囊（未选显示 `—`），下拉选项左侧附 8px 色点。
     - **表格 `multi_select` 单元格**：每个已选选项渲染为独立彩色胶囊（自动折行不撑破窄屏）。
     - **看板卡片（`src/ui/board/board.tsx` & `board-helpers.ts`）**：`single_select` 与 `multi_select` 拆分为逐个彩色标签胶囊展示（带 `title="${def.name}: ${opt.label}"`）；`number` 维持 `字段名: 值` 紧凑灰标。
     - **筛选浮层选项列表**：表格与看板的自定义字段筛选选项均在文字前展示 8px 色点。

2. **「未填写（`__empty__`）」空值筛选（`src/shared/view-config.ts` & `src/server/views/queries.ts`）**：
   - `filtersSchema.customFields` 允许每个字段筛选值数组包含 UUID 或字面量 `'__empty__'`（单字段上限 201 项）。
   - `resolveEffectiveViewConfig` 保留已启用 `single_select` / `multi_select` 字段的 `'__empty__'` 与 UUID，忽略已停用字段。
   - `matchingSql` 生成 SQL（同一字段内选项与 `未填写` 取 **OR**，跨字段取 **AND**）：
     - `selectedIds` 非空时生成既有命中子句（单选 `= any(...)`，多选 `?| ...`）；
     - `includeEmpty` 为真时生成：
       ```sql
       not exists (
         select 1 from work_item_field_values v
         where v.project_id=$1 and v.item_id=w.id and v.field_id=$field::uuid
           and (jsonb_typeof(v.value_json) <> 'array' or jsonb_array_length(v.value_json) > 0)
       )
       ```
     - 两者同时存在时以 `(clauseA or clauseB)` 拼接。
   - 同时作用于 `queryTable`、`allMatchingRows`（CSV 导出）与 `queryBoard`（看板），三端口径一致。

3. **看板筛选浮层补齐自定义标签 & 筛选面板自定义标签置顶**：
   - `BoardToolbar` 的 `BoardFilterDraft` 新增 `customFields: Record<Id, string[]>`，与表格共享 `config.filters.customFields` URL 契约，`countBoardFilters` 计入活跃的自定义字段筛选数。
   - 表格与看板的「筛选」浮层都将**自定义标签字段区块置顶**（位于状态/负责人之前），每个字段首项为 `未填写`，其余为带色点的启用选项。

4. **双视图已选筛选胶囊条 + 看板卡片点击标签一键过滤**：
   - **已选筛选胶囊条（`ActiveFilterBar`）**：当 `config.filters` 存在任意有效筛选条件（看板跳过被忽略的 `statusIds`）时，在工具栏正下方渲染一行紧凑胶囊条：
     - 每个已选条件渲染为带色点（如有）和 `×` 按钮的胶囊（例：`分类标签: 缺陷 ×`、`分类标签: 未填写 ×`），点击 `×` 即时移除该单个条件；
     - 末尾提供「清空筛选」按钮（仅清空 `config.filters`，不改写已保存视图）。
   - **看板卡片点击标签一键过滤**：看板卡片上的每个自定义标签胶囊为 `<button type="button">`（阻止事件冒泡与拖拽触发），点击即在 `config.filters.customFields[fieldId]` 中切换（toggle）该 `optionId`，附 `title="点击按「xxx」筛选"` 与激活态高亮；表格点击标签单元格专用于就地编辑，不混用点击过滤。

---

### 阶段 B · 表格多选就地编辑、批量改标签与分组/表尾人天汇总

#### B1. 表格 `multi_select` 就地编辑（`src/ui/table/multi-select-cell.tsx`）

- 非锁定（未归档且非只读）且字段启用时，`multi_select` 单元格渲染为可点击按钮区域（展示已选彩色标签胶囊，空值展示 `—`），附 `aria-label="${def.name} ${short}"`。
- 点击展开紧凑浮层（Base UI `Popover`，防溢出视口，支持 `Escape` 关闭）：
  - 选项总数 > 8 时顶部提供前端搜索框；
  - 列表展示全部启用选项（及该行当前已选的已停用选项，标 `（已停用）`，允许取消但不可重选），每项带色点与复选框；
  - 底部提供「清空」（`def.required === true` 时禁用）与「保存」按钮；
  - 若 `def.required === true` 且草稿为空数组，禁止提交并展示行内提示「该字段为必填项，至少保留一个选项」。
- 点击「保存」且值确有变化时调用既有 `mutate({ kind: 'edit', id: row.id, version: row.version, patch: { customFields: { [def.id]: nextIds.length ? nextIds : null } } })`，严格校验乐观锁 `version`。

#### B2. 表格批量修改自定义标签（`src/server/work-items/commands.ts` & `src/ui/table/bulk-custom-field-popover.tsx`）

1. **服务端操作契约（`src/shared/custom-field-bulk.ts` & `bulkUpdateOperationSchema`）**：

   ```ts
   export const bulkCustomFieldOperationSchema = z.object({
     kind: z.literal('custom_field'),
     fieldId: idSchema,
     mode: z.enum(['set', 'clear', 'add']),
     value: customFieldValueSchema.optional(),
   });
   ```

   合法组合（聚焦高频标签操作，不支持数值字段与 `remove`）：
   - `single_select`：
     - `set`：`value` 须为启用选项 ID（`string`）；
     - `clear`：清空该字段（若 `field.required === true` 抛 `DomainError('invalid', '必填字段「xxx」不可清空')`）；
     - 不支持 `add`。
   - `multi_select`：
     - `set`：`value` 须为非空数组且元素均为启用选项 ID（覆盖原值）；
     - `add`：`value` 须为非空数组且元素均为启用选项 ID（在每项原有有效选项后去重追加）；
     - `clear`：清空该字段（若 `field.required === true` 拒绝）。
   - `number`：返回 `DomainError('invalid', '暂不支持批量修改数值类型自定义字段')`。

2. **事务执行与并发保护（`bulkUpdateItems`）**：
   - 在现有 `withProjectWriteTx` 中复用工作项行锁（`order by w.id for update of w`）、未归档校验与 `versions` 乐观锁校验。
   - 读取目标 `custom_fields` 定义（须同项目、`enabled = true` 且为单选/多选）并单次查询所选 `ids` 当前的 `work_item_field_values`。
   - 计算每项 `nextValue`，过滤出真正变更的项 `changed`（无变化返回 `{ updated: 0 }`），通过单条批量 `INSERT ... ON CONFLICT DO UPDATE` 或 `DELETE ... ANY($3::uuid[])` 写库，并批量递增 `work_items.version = version + 1`（不写入 `work_item_events`）。

3. **批量操作条 UI（`src/ui/table/bulk-custom-field-popover.tsx`）**：
   - 当项目存在至少 1 个启用中的 `single_select` / `multi_select` 字段时，在现有批量操作条（`role="region" aria-label="批量操作"`）新增按钮「**批量改标签**」，点击展开紧凑弹层：
     1. 选择标签字段（显示字段名 + 单选/多选 + 必填标记）；
     2. 选择操作模式（单选：`设为 / 清空`；多选：`追加标签 / 覆盖为 / 清空`；必填字段隐藏或禁用 `清空`）；
     3. 选择选项（带色点）；
     4. 点击「应用到已选 N 项」提交 `bulk-update`，成功后刷新表格并 Toast 提示。

#### B3. 表格分组汇总与表尾人天汇总（`src/shared/table-summary.ts` & `src/server/views/table-summary.ts` & `src/ui/table/table-summary-row.tsx`）

1. **汇总数据结构（`src/shared/table-summary.ts`）**：

   ```ts
   export type TableSummary = {
     totalCount: number;
     estimateDaysSum: number;
     estimateDaysCount: number;
     dedupedParentCount: number; // 因同集合内存在子项而被去重人天的父项数量
   };
   ```
   - `RowGroup<T>` 扩展增加 `summary: TableSummary`。
   - `TableResult` 的 `flat` 与 `grouped` 分支均扩展增加 `summary: TableSummary`（`group_limit` 保持不变）。

2. **精确统计口径**：
   - **条数（`totalCount`）**：命中当前范围与全部筛选条件的工作项总数（分组标题行对应本组全部叶子条目数，包含嵌套子组）。
   - **预估人天合计（`estimateDaysSum`）**：沿用 P4 **Leaf-First 防重复统计口径**——在当前汇总集合 $S$ 中，若工作项 $p \in S$ 存在至少 1 条子项 $c \in S$（`c.parentId === p.id`），则 $p$ 的 `estimateDays` 不计入总和，并使 `dedupedParentCount += 1`；若父项的子项不在集合 $S$ 内，则保留父项自身人天不漏算。
   - **精度与展示**：累加保留至多 2 位小数（`Math.round(v * 100) / 100`），UI 沿用 `formatDays`（最多 1 位小数去尾零 + `天`）。

3. **服务端查询与 `queryCountMax.queryTable <= 9` 预算控制**：
   - **分组模式（`grouping.length > 0`）**：在内存中由 `computeRowGroupSummary` 递归计算各级 `RowGroup.summary` 与顶层 `result.summary`，**0 条额外 SQL**。
   - **平铺模式（`grouping.length === 0`）**：
     - 在 `queryTable` 入口执行一次 `await requireProject(actor, projectId, 'read')` 后，内部调用已鉴权版本辅助（省去 3 次冗余 `project_members` 查询）；
     - 新增 `queryTableSummaryInScope`（`src/server/views/table-summary.ts`），基于 `baseWhere` / `baseParams`（游标分页前的全量命中集）用 **1 条极简 CTE SQL** 算出全量条数与去重人天：
       ```sql
       WITH matched AS (
         SELECT w.id, w.parent_id, w.estimate_days
         FROM <tableRowFrom>
         WHERE <baseWhere>
       )
       SELECT
         count(*)::int AS "totalCount",
         coalesce(sum(CASE WHEN NOT EXISTS (SELECT 1 FROM matched c WHERE c.parent_id = m.id) THEN m.estimate_days ELSE NULL END), 0) AS "estimateDaysSum",
         count(*) FILTER (WHERE m.estimate_days IS NOT NULL AND NOT EXISTS (SELECT 1 FROM matched c WHERE c.parent_id = m.id))::int AS "estimateDaysCount",
         count(*) FILTER (WHERE m.estimate_days IS NOT NULL AND EXISTS (SELECT 1 FROM matched c WHERE c.parent_id = m.id))::int AS "dedupedParentCount"
       FROM matched m
       ```
     - 平铺模式总 SQL 次数约 **6–7 次**（严格满足 `queryCountMax.queryTable <= 9`），翻页时表尾总计保持不变。

4. **前端展示（`src/ui/table/table-summary-row.tsx`）**：
   - **分组模式结构保持**：维持现有每叶子组独立 `<details className="work-group"><summary>...</summary><table className="work-table">...</table></details>` 结构，不破坏既有 E2E 选择器。
   - **分组标题行（`<summary>`）**：在既有 `{g.label}（{g.count}）` 旁追加紧凑小计（当 `estimateDaysCount > 0` 时显示 `· 预估 X天`；当 `dedupedParentCount > 0` 时挂 `title="已自动去重 ${dedupedParentCount} 个含子任务父项的预估人天"`）。
   - **平铺模式表尾汇总行（`<tfoot>`）**：当 `result.kind === 'flat'` 且 `summary.totalCount > 0` 时渲染在唯一 `<table>` 的 `<tfoot>` 中：`title` 列（遵守 `titlePinned`）显示 `合计（共 N 项）`，`estimateDays` 列显示 `X天`（`estimateDaysCount === 0` 显示 `—`），其余列留空。
   - **分组模式底部总计条**：当 `result.kind === 'grouped'` 且 `summary.totalCount > 0` 时，在所有 `<details>` 分组下方渲染一行紧凑的总计条（`总计：共 N 项 · 预估 X天`），跨组父子人天去重时通过 `title` 注明。

---

## 5. 留给实施者的裁量空间（Left to the Builder）

- 拆分新文件时的内部辅助函数划分、组件 props 命名与 Tailwind 工具类微调（严守 6 层 DAG、`<= 500` 行棘轮、不增 legacy CSS 行数、沿用 `--ws-*` / `--ws-status-*` 令牌）。
- `multi-select-cell` 浮层内的键盘导航细节与芯片折行样式。
- `queryTable` 内部共享已鉴权辅助函数的命名与放置位置。
- 单测、集成测试与 E2E 测试夹具组织方式。

---

## 6. 验收标准（分阶段门禁）

### 阶段 A 验收

1. `npm run db:migrate` 在干净库与从 `014` 升级的库上均通过（含 down/up 可逆），`ratchet-baseline.json` 校验和与架构守卫全部通过。
2. 单元测试与集成测试覆盖：
   - 内置必填字段配置（`saveRequiredBuiltinFields` 权限/校验/去重）、选择类自定义字段无启用选项时禁止设必填、停用字段自动取消必填、项目克隆同步复制 `required` 与 `required_builtin_fields`；
   - `createItem` 内置 + 自定义联合必填校验、子任务仅继承父项有效必填自定义字段（不拷贝父项内置人天/负责人）、缺失必填项回滚；
   - `editItem` 防清空必填内置/自定义字段、`bulkUpdateItems` 在负责人必填时禁止批量置未分配、存量未填旧项改其他字段放行、`enforceRequired: true` 详情保存拦截未填必填项；
   - 自定义字段 `'__empty__'` 空值筛选（单选/多选、与选项 OR 组合、跨字段 AND 组合）在 `queryTable`、`queryBoard`、`exportTableCsv` 一致生效。
3. E2E 测试覆盖：设置内置 + 自定义必填 → 新建弹窗校验 → 表格/看板回车快建与子任务创建自动拉起预填弹窗 → 8 色标签展示 → 看板筛选自定义标签与 `未填写` → 已选筛选胶囊清除 → 点击看板标签一键过滤，以及 `1280×800` / `390×844` 零横向溢出。

### 阶段 B 验收

1. 单元测试与集成测试覆盖：
   - `bulkUpdateItems` 批量修改自定义标签（单选 `set/clear`、多选 `set/add/clear`）、版本号冲突回滚、必填字段禁止清空、不写 `work_item_events`；
   - `computeRowGroupSummary` 与 `queryTable` 平铺分页（> 50 条）表尾全量汇总、Leaf-First 父子人天去重；
   - `tests/integration/query-budgets.test.ts` 中 `queryTable <= 9` 与 `queryBoard <= 11` 全部通过。
2. E2E 测试覆盖：表格多选标签就地编辑（含必填禁止全清）→ 表格批量追加/覆盖/清空自定义标签 → 分组汇总与平铺表尾人天汇总核对，以及 `1280×800` / `390×844` 零横向溢出。
3. 全量门禁 `npm run verify`（含 `check`、`build`、集成、E2E）通过。

# P7B · 工作项关联、前置依赖与时间线排期视图设计

日期：2026-12-10  
基线：P0–P7A 全部交付（迁移至 `013_work_item_attachments.sql`，6 层单向架构 + Tailwind CSS v4 + `shadcn/ui` Base UI 底座）  
视觉基线：严格沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 固定浅色工作台视觉体系与 `--ws-*` 令牌

---

## 1. 背景、目标与取舍（Intent & Why）

P0–P7A 已打通约 10 人研发团队的表格/看板/抽屉、评论与附件、分类型状态流、两层父子拆解、自定义字段、统计燃尽、跨项目人力与项目全生命周期，但在**依赖协作与可视排期**上仍有两处紧密关联的缺口：

1. **缺少工作项之间的横向关联与阻塞表达**：目前只有「需求 → 子任务」两层父子关系（`parent_id`），无法表达「缺陷关联需求」「任务 A 阻塞任务 B」「重复缺陷」等高频研发关系；站会和看板里也无法一眼看出哪些任务正被未完成前置项卡住。
2. **缺少直观的时间轴排期视图**：P4 已补齐 `start_date`、`due_date`、`estimate_days` 与跨项目人力撞期热力图，但成员排期仍只能在表格逐行手填日期，看不到全迭代/待办池的横道进度、父子时间包络，也看不到前置依赖的先后排期是否倒挂。

将这两项紧密关联的能力合并为 **P7B**，分 **2 个独立可验收的垂直里程碑（阶段 A / 阶段 B）** 连续交付，仅需一次数据库迁移（`014_work_item_links.sql`）：

### Goals（本轮达成目标）

- **阶段 A · 工作项关联与前置依赖（迁移 `014_work_item_links.sql`）**
  1. **同项目内 2 种核心工作项关系**：有向 `blocks`（前端分视角展示为「前置依赖（被阻塞）」与「阻塞以下工作项」）与无向 `relates_to`（普通关联）；支持跨迭代/待办池关联。
  2. **数据库 + 事务级一致性守卫**：禁止自关联、禁止无向重复边、禁止双向 `blocks` 对冲边；写入 `blocks` 边时在项目写锁事务内执行有向无环图（DAG）检测，彻底禁止环路依赖（含经过已归档项的潜在环）。
  3. **全局「被阻塞」可见性与轻量软提醒（方案 A）**：
     - 详情抽屉/独立页新增「关联与依赖」卡片与顶部阻塞预警条；
     - 表格标题行、看板卡片（被阻塞时始终展示，无需独立开关）展示紧凑的「阻塞 N」徽章；
     - 表格、看板、时间线快捷筛选栏新增「**已阻塞**（`blocked`）」胶囊；
     - 不硬拦截状态流转：详情页、表格、看板与 `/my-tasks` 将被阻塞项流转至 `started` / `completed` 语义状态时统一直接放行并弹出 Toast 风险提示。
  4. **只读 API / MCP 与项目物理删除闭环**：`list_items` 向后兼容追加 `blockedByCount`，新增 `GET /api/v1/projects/:projectId/items/:itemId/links` 与 MCP `list_item_links`；`deleteProject` 同步清理 `work_item_links`。

- **阶段 B · 甘特图 / 时间线排期视图（零新增迁移）**
  1. **项目工作台新增 `时间线` 页签**：位于 `表格 | 看板 | 时间线 | 成员统计 | 变更记录`（路由 `/projects/[projectId]?tab=timeline`），复用当前 `scope`（迭代/待办池）、搜索 `q`、快捷筛选 `qf`（含 `已阻塞`）、筛选条件与右侧 `?item=<id>` 详情抽屉。
  2. **自研轻量 React + Tailwind v4 + SVG 时间线**：
     - 左侧固定任务列 + 右侧独立横向滚动时间轴，支持 `日 / 周` 2 档刻度、`定位今天`、迭代起止虚线、今日竖线与周末浅灰底色；
     - 支持 `层级树（默认）` 与 `按负责人` 两种分组模式，支持折叠父需求/负责人分组；
     - 父需求自身未排期时自动绘制子任务最小～最大日期包络条；单边日期项以单日节点/短条展示并可拖拉补齐区间；完全未排期项收口在底部可折叠「未排期工作项」区，支持一键落点排期；
     - 支持横道条拖拽平移与左右手柄调期（直接复用 `editItem` 与乐观锁 `version`，冲突或报错即时回滚）。
  3. **前置依赖连线与排期倒挂预警**：在时间轴 SVG 浮层中为同屏可见的 `blocks` 边绘制 Finish-to-Start 折线箭头；若前置项未完成且后置项开始日早于前置项截止日，连线高亮为警示色并悬浮说明冲突（不做自动级联改期）。

### Non-Goals（明确不做）

- **不做跨项目关联**：严格限定同项目内关联，不跨越单项目权限、单项目只读 Token 与物理删库边界。
- **不做默认状态流转硬拦截（方案 B 留待后续按需叠加）**：本轮不新增项目级强制拦截开关，不侵入 `assertTransitions`。
- **不做依赖自动级联排期（WBS 自动顺延）**：拖拽前置项时不自动修改下游工作项日期，避免误改他人排期与大范围版本冲突。
- **不做基线对比、关键路径（CPM）自动计算、里程碑实体、资源自动平衡**。
- **不引入第三方甘特图库**（如 `gantt-task-react`、`dhtmlx-gantt` 等），不修改任何 `@layer legacy` CSS 文件。
- **不为关联增删递增 `work_items.version` 或写入 `work_item_events`**（与评论、清单、附件保持一致，避免乐观锁冲突与 `/changes` / 燃尽口径污染）。

### Anti-Goals（绝不可破坏的底线）

- **绝不破坏统计、燃尽与人力负载口径**：新增关联与时间线视图不得改变 `statuses.category`、`work_item_events`、成员完成率、迭代燃尽或跨项目人力插值算法（时间线拖拽修改 `start_date`/`due_date` 复用 `editItem`，保持完全一致的数据语义）。
- **绝不突破查询预算与源码棘轮**：
  - `queryTable`（上限 9）、`queryBoard`（上限 11）、`readListItems`（上限 8）的 SQL 查询次数不得增加（`blockedByCount` 通过主查询标量子查询计算，增加 0 次额外 SQL 往返）；
  - 不修改历史迁移 `001..013`；`014_work_item_links.sql` 含完整 `-- Down Migration` 并登记 SHA-256；
  - 严禁向 10 个 `@layer legacy` `.css` 文件增加任何行数；
  - 新增源文件均遵守 `<= 500` 行；尤其注意 `src/server/views/queries.ts`（当前 507/507 行，已贴上限）不得净增行数，所有关联 SQL 片段抽离至 `src/server/work-items/links.ts`；
  - 桌面端 `1280×800` 与窄屏 `390×844` 下所有页面均满足 `document.documentElement.scrollWidth <= window.innerWidth`。
- **绝不破坏只读 API / MCP 隐私与兼容性**：不暴露邮箱、登录名、工作项描述或凭据；仅向后兼容追加字段和只读工具。

---

## 2. 路线方案对比（Approaches）

### 2.1 关联与前置依赖策略（已选方案 A）

| 方案                                      | 做法                                                                                                    | 取舍                                                                                            |
| :---------------------------------------- | :------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------- |
| **方案 A：轻量软提醒 + 全局可见（已选）** | 同项目 3 种关系 + DAG 防环 + 详情/表格/看板「阻塞 N」徽章与 `已阻塞` 筛选 + 软提醒确认 + 只读 API/MCP。 | 站会/排期一眼见瓶颈，同时不因上游忘点完成卡死推进；不侵入分类型流转规则，后续可平滑叠加硬拦截。 |
| 方案 B：方案 A + 项目级硬拦截开关（未选） | 在 `/settings` 增加「前置未完成禁止流转」开关并在 `editItem`/`bulkUpdateItems` 强拒绝。                 | 与分类型流转规则叠加增加配置与多端回滚复杂度，对 10 人团队偏重。                                |
| 方案 C：仅详情页关联列表（放弃）          | 只在详情抽屉展示/编辑关联，不进表格、看板、筛选与 API。                                                 | 列表和看板看不到阻塞风险，对排期和站会价值大幅缩水。                                            |

### 2.2 时间线视图与合体交付策略（已选路线 1）

| 路线                                                         | 做法                                                                                                                                  | 取舍                                                                                          |
| :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------- |
| **路线 1：自研 React + SVG 时间线 + 2 阶段垂直交付（已选）** | 阶段 A 先交付关联与依赖（迁移 `014`）；阶段 B 零迁移交付 `?tab=timeline` 自研时间线（拖拽复用 `editItem` + SVG 依赖连线与倒挂提醒）。 | 零新增第三方重包，完全契合 `--ws-*` 令牌、React 19 与窄屏规范；两阶段独立验收、风险隔离清晰。 |
| 路线 2：引入第三方甘特库（放弃）                             | 引入开源甘特组件包。                                                                                                                  | 与 React 19、Tailwind v4、`--ws-*` 浅色风格及 390px 防溢出冲突大，拖拽和 E2E 难控。           |
| 路线 3：路线 1 + 拖拽级联自动顺延（放弃）                    | 拖后前置项时递归推后所有下游任务日期。                                                                                                | 易静默误改他人跨迭代排期，触发并发版本冲突且难撤销。                                          |

---

## 3. 全局架构与模块拆分（Constraints & Layout）

严格遵守 6 层单向依赖：`lib / shared ← components/ui ← server ← actions ← ui ← app`。

### 3.1 阶段 A 模块清单

1. **`db/migrations/014_work_item_links.sql`**：新增 `work_item_links` 表、复合外键、规范化约束与索引（含完整 `-- Down Migration`），同步登记 SHA-256 至 `tests/arch/ratchet-baseline.json`。
2. **`src/shared/work-item-links.ts`**（零框架/`pg` 依赖）：
   - 常量：`LINK_MAX_PER_ITEM = 50`、`workItemLinkTypes = ['blocks', 'relates_to'] as const`、`linkDirections = ['blocks', 'blocked_by', 'relates_to'] as const`。
   - Zod Schema 与类型：`WorkItemLinkType`、`WorkItemLinkDirection`、`WorkItemLinkTarget`、`WorkItemLinkItem`、`LinkCandidate`、`CreateWorkItemLinkInput`。
   - 纯函数：`isBlockedStatusTransition(currentCategory, targetCategory, activeBlockerCount)`（仅当 `activeBlockerCount > 0` 且目标为 `started` 或 `completed` 且目标分类与当前不同时触发软提醒——**设计决策：我方敲定**，同分类间换状态如「开发中→提测中」不反复弹窗，但进入 `started` 或 `completed` 时提示）。
3. **`src/shared/quick-filters.ts` / `src/shared/view-config.ts` / `src/shared/board-model.ts`**：
   - `quickFilterKeys` 追加 `'blocked'`；`boardQuickFilters` 保留 `'blocked'`（仅过滤 `'open'`）。
   - `TableRow` 与 `BoardCard` 追加 `blockedByCount: number`（看板卡片在 `blockedByCount > 0` 时始终展示阻塞徽章，不增加额外字段开关）。
4. **`src/server/work-items/links.ts`**（新建，避免撑爆 `commands.ts` 与 `queries.ts`）：
   - 导出的纯 SQL 片段常量：`blockedByCountSelectSql`（用于 `tableRowSelect`、`cardSelect`、`timelineSelect`）与 `blockedQuickFilterSql`（用于 `appendQuickFilterClauses`）。
   - `listItemLinks(actor, projectId, itemId)`：校验项目读权限与工作项存在，返回该工作项全部关联（按方向语义归一化，含目标项摘要与范围）。
   - `loadBlockedByCounts(actor, projectId, itemIds)`：供单项查询（如 API `list_items?itemId=...`）批量读取未完成前置数。
   - `listLinkCandidates(actor, projectId, { itemId, direction, search, cursor })`：游标分页（每页 20 条）检索同项目未归档候选工作项，排除自身及已存在同方向/同对约束的项，支持标题或 `CODE-N` 模糊搜索。
   - `createWorkItemLink(actor, projectId, { itemId, targetItemId, direction })`：在 `withProjectWriteTx(actor, projectId, 'write', ...)` 内执行端点存在与未归档校验、数量上限（`50`）校验、无向规范化、冲突检查与 `blocks` DAG 环路检测并写入。
   - `deleteWorkItemLink(actor, projectId, { itemId, linkId })`：在 `withProjectWriteTx(actor, projectId, 'write', ...)` 内校验操作侧工作项未归档、关联存在且归属 `(projectId, itemId)` 后物理删除。
5. **`src/server/work-items/detail.ts`**：`loadItemDetailPayload` 并行加载 `links: WorkItemLinkItem[]`。
6. **`src/server/views/quick-filters.ts`、`src/server/views/queries.ts`、`src/server/views/board.ts`**：
   - `quick-filters.ts` 接入 `'blocked'` 分支（引用 `blockedQuickFilterSql`）。
   - `queries.ts`（注意保持总行数 `<= 507`）在 `tableRowSelect` 引入 `blockedByCountSelectSql`、`TableRowDb` 映射 `blockedByCount`。
   - `board.ts` 在 `cardSelect` 引入 `blockedByCountSelectSql` 并透传至 `BoardCard`。
7. **`src/server/projects/lifecycle.ts`**：`deleteProject` 在删除 `work_items` 之前执行 `DELETE FROM work_item_links WHERE project_id = $1`。
8. **`src/server/integrations/read-model.ts`、`src/server/integrations/mcp.ts`、`src/app/api/v1/[...path]/route.ts`**：
   - `list_items` 返回项追加 `blockedByCount`。
   - 新增 `list_item_links` 操作、REST 路由 `GET /api/v1/projects/:projectId/items/:itemId/links` 与 MCP 工具注册；同步更新 `docs/api/openapi.yaml` 与 `docs/ai-integration.md`。
9. **`src/actions/work-item-links.ts`**（`'use server'`，全部走 `withProtectedAction` 并登记至 `tests/support/action-permission-matrix.ts`）：
   - `searchLinkCandidatesAction`（`project-read`，归档项目允许 `allow`）
   - `createWorkItemLinkAction`（`project-write`，归档项目拒绝 `reject`）
   - `deleteWorkItemLinkAction`（`project-write`，归档项目拒绝 `reject`）
10. **UI 组件（全部 Tailwind v4 + `src/components/ui/*`，零 legacy CSS 增量）**：
    - `src/ui/item-detail/links-section.tsx`：工作项关联与依赖管理卡片（3 组展示、搜索添加、移除、跳抽屉/详情页）。
    - `src/ui/item-detail/blocked-banner.tsx`：详情页顶部未完成前置阻塞提示条。
    - `src/ui/item-detail/item-detail-editor.tsx`：极薄接入上述 2 组件并在跨入 `started`/`completed` 且被阻塞时通过 `notifyWarning` 弹出软提醒（确保总行数 `<= 891`）。
    - `src/ui/workspace/quick-filter-bar.tsx`：追加 `{ key: 'blocked', label: '已阻塞' }`。
    - `src/ui/table/work-table.tsx`、`src/ui/board/board.tsx`：展示「阻塞 N」徽章，以及行内/拖拽改状态且目标进入 `started`/`completed` 且 `blockedByCount > 0` 时的风险提示 Toast。

### 3.2 阶段 B 模块清单

1. **`src/shared/workspace-model.ts`**：`WorkspaceTab` 扩展为 `'table' | 'board' | 'timeline' | 'stats' | 'changes'`；`ScopeRedirectQuery` 增加 `scale?: TimelineScale`、`group?: TimelineGroupBy`；`resolveScopeRedirect` 支持 `tab=timeline` 透传。
2. **`src/shared/timeline-model.ts`**（零框架/`pg` 依赖）：
   - 常量与类型：`TimelineScale = 'day' | 'week'`、`TimelineGroupBy = 'hierarchy' | 'assignee'`、`TIMELINE_MAX_ITEMS = 500`、`TimelineItem`、`TimelineEdge`、`TimelineRow`、`TimelineViewport`、`TimelineConnectorPath`。
   - 纯几何与排期算法：
     - `resolveTimelineRange(items, iteration, todayIso, scale)`：计算时间轴起止日期与刻度列数组（日/周表头与周末标记）。
     - `resolveItemBar(item, childItems)`：计算真实条 / 单边日期条 / 父需求子任务包络条 / 未排期分类。
     - `buildTimelineRows(items, groupBy, collapsedIds)`：构建可见行列表（含层级折叠或负责人分组头）与底部未排期列表。
     - `computeDependencyConnectors(rows, edges, viewport)`：计算可见行之间的 SVG FS 折线坐标及排期倒挂标志（`conflict`）。
     - `computeDraggedDates(originalStart, originalDue, mode, deltaDays)`：纯函数计算平移 / 左拖 / 右拖后的 `[startDate, dueDate]`，保证 `startDate <= dueDate`。
     - `computeQuickScheduleDates(estimateDays, iteration, todayIso)`：计算未排期项一键排入时间轴的默认起止日期。
3. **`src/server/views/timeline.ts`**：
   - `queryTimeline(actor, projectId, scope, { filters, search, quickFilters })`：复用 `matchingSql`，单次查询加载最多 `500` 条活跃工作项（含 `blockedByCount` 与 `hasActiveChildInScope` 布尔列，返回 `truncated` 与 `totalCount`），并行查询 `loadHierarchySummaries` 与同屏项之间的 `blocks` 边（1 次批量查询），返回 `{ items, edges, totalCount, truncated, todayIso }`。
4. **`src/actions/timeline.ts`**（`'use server'`，登记至 `tests/support/action-permission-matrix.ts`）：
   - `updateTimelineScheduleAction(projectId, itemId, version, { startDate, dueDate })`：走 `withProtectedAction`（`project-write` / `reject`），校验日期并调用 `editItem(actor, projectId, itemId, version, { startDate, dueDate })`，完成后 `revalidatePath`（项目页、`/stats`、`/workload`）。
5. **UI 组件（`src/ui/timeline/`，全部 Tailwind v4 + `src/components/ui/*`，每个文件 `<= 500` 行）**：
   - `src/ui/timeline/timeline-view.tsx`：顶层容器，管理缩放刻度、分组模式、折叠态、依赖连线开关、乐观排期状态与服务端保存。
   - `src/ui/timeline/timeline-toolbar.tsx`：复用 `QuickFilterBar` 与筛选浮层，提供搜索、层级/负责人切换、日/周刻度、`今天` 定位、`依赖连线` 开关与 `+ 新建工作项`。
   - `src/ui/timeline/timeline-grid.tsx`：左侧固定任务列表 + 右侧横向滚动时间轴网格、迭代起止边界虚线、今日竖线与周末底色。
   - `src/ui/timeline/timeline-bar.tsx`：横道条、单边日期短条、父需求包络条、拖拽平移与左右拉手交互、阻塞徽章与悬浮日期提示。
   - `src/ui/timeline/timeline-connectors.tsx`：SVG 浮层渲染 `blocks` 折线箭头、悬浮高亮与排期倒挂红线提示。
   - `src/ui/timeline/timeline-unscheduled.tsx`：底部可折叠「未排期工作项」列表与「一键排期」入口。
6. **页面与页头接入**：
   - `src/ui/workspace/project-header.tsx`：`tabHrefs` 追加可选 `timeline?: string`（或必填 `timeline: string`）并渲染 `时间线` 页签。
   - `src/app/projects/[projectId]/page.tsx`：支持 `tab=timeline`、`scale`、`group` 参数，调用 `queryTimeline` 并挂载 `<TimelineView />`；与 `table` / `board` 共用 `<ItemDetailDrawer />`。
   - `src/app/projects/[projectId]/stats/page.tsx` 与 `changes/page.tsx`：同步补充 `tabHrefs.timeline`。

---

## 4. 详细设计

### 阶段 A · 工作项关联与前置依赖

#### A1. 数据库迁移（`db/migrations/014_work_item_links.sql`）

```sql
-- Up Migration
CREATE TABLE work_item_links (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  source_id uuid NOT NULL,
  target_id uuid NOT NULL,
  link_type text NOT NULL CHECK (link_type IN ('blocks', 'relates_to')),
  created_by uuid NOT NULL REFERENCES accounts(id),
  created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (project_id, source_id) REFERENCES work_items(project_id, id),
  FOREIGN KEY (project_id, target_id) REFERENCES work_items(project_id, id),
  CHECK (source_id <> target_id),
  CHECK (link_type = 'blocks' OR source_id < target_id)
);

CREATE UNIQUE INDEX work_item_links_unique_edge
  ON work_item_links (project_id, source_id, target_id, link_type);

CREATE UNIQUE INDEX work_item_links_blocks_pair_unique
  ON work_item_links (project_id, LEAST(source_id, target_id), GREATEST(source_id, target_id))
  WHERE link_type = 'blocks';

CREATE INDEX work_item_links_by_source
  ON work_item_links (project_id, source_id, link_type);

CREATE INDEX work_item_links_by_target
  ON work_item_links (project_id, target_id, link_type);

-- Down Migration
DROP TABLE work_item_links;
```

- **约束说明**：
  - 复合外键 `(project_id, source_id)` 与 `(project_id, target_id)` 从数据库层杜绝跨项目错联。
  - `CHECK (link_type = 'blocks' OR source_id < target_id)` 配合 `work_item_links_unique_edge` 确保无向关系（`relates_to`）按 UUID 升序规范落库，同一对工作项不可能存入两条互逆重复边。
  - `work_item_links_blocks_pair_unique` 从数据库层杜绝 `A blocks B` 与 `B blocks A` 并发同时写入。
  - 同一对工作项允许存在不同大类关系吗？**设计决策（我方敲定）**：无向与有向按 `link_type` 各自去重（如先建普通关联后再补前置依赖，互不冲突，避免多余限制）。

#### A2. 方向映射、防环算法与边界规则

前端站在当前工作项 `itemId` 的视角传入 `direction`：

| `direction`（当前项视角） | 中文展示标签       | 落库 `link_type` | 落库 `(source_id, target_id)`                            |
| :------------------------ | :----------------- | :--------------- | :------------------------------------------------------- |
| `blocked_by`              | 前置依赖（被阻塞） | `blocks`         | `(targetItemId, itemId)`（对方阻塞当前项）               |
| `blocks`                  | 阻塞以下工作项     | `blocks`         | `(itemId, targetItemId)`（当前项阻塞对方）               |
| `relates_to`              | 普通关联           | `relates_to`     | `(min(itemId, targetItemId), max(itemId, targetItemId))` |

- **创建校验（单事务持项目写锁 `withProjectWriteTx`）**：
  1. 校验 `itemId !== targetItemId`（否则 `invalid`：「工作项不能关联自身」）。
  2. 锁定并查询两端工作项（`ORDER BY id FOR UPDATE`）：任一不存在抛 `not_found`；任一已归档抛 `conflict`（「已归档工作项不能新增关联」）。
  3. 校验两端当前关联总数均 `< 50`（`LINK_MAX_PER_ITEM`，否则抛 `conflict`：「单个工作项最多建立 50 条关联」）。
  4. 查重：若已存在同 `link_type` 边（对 `blocks` 同时检查双向对冲），抛 `conflict`（如「已存在相同关联」或「两项之间已存在反向前置依赖，不能形成循环」）。
  5. **DAG 防环（仅 `link_type = 'blocks'`）**：以 `source_id = S`、`target_id = T` 为待插入边，在同项目全部 `blocks` 边（含已归档工作项上的边，防止恢复归档项时产生环路）上执行 `WITH RECURSIVE` 从 `T` 出发正向遍历 `source_id -> target_id`（`NOT (next = ANY(path))`，深度上限 200）；若能到达 `S`，抛 `conflict`（「创建该前置依赖会形成循环依赖，请检查链路」）。
- **删除校验（单事务持项目写锁）**：
  1. 校验关联记录 `(project_id, id)` 存在且 `source_id = itemId OR target_id = itemId`（否则 `not_found`）。
  2. 校验操作侧工作项 `itemId` 未归档（若 `itemId` 已归档抛 `conflict`）；**允许移除指向已归档对方项的残留关联**（设计决策：方便活跃任务清理历史归档关联）。
- **「被阻塞」统一判定口径**：
  - 工作项 `w` 处于被阻塞状态，当且仅当：`w.archived_at IS NULL AND w_status.category <> 'completed'`，且存在至少一条 `work_item_links` 满足 `link_type = 'blocks' AND target_id = w.id` 且前置项 `bw.archived_at IS NULL AND bs.category <> 'completed'`。
  - `blockedByCount` 在 `w` 已归档或已 `completed` 时固定为 `0`；否则等于上述未完成未归档前置项数量。
  - **零额外 SQL 往返**：`blockedByCountSelectSql` 作为标量子查询嵌入 `tableRowSelect`、`cardSelect` 与 `timelineSelect`，走索引 `work_item_links_by_target(project_id, target_id, link_type)`，确保 `queryTable`、`queryBoard`、`readListItems` 的 SQL 查询次数严格保持在既有基线以内。

#### A3. 交互与软提醒规则

- **详情抽屉 / 独立页（`ItemDetailEditor`）**：
  - 主栏顶部（标题下方）：当当前项未归档、非 `completed` 且存在未完成未归档前置项时，渲染 `BlockedBanner`（琥珀/玫瑰浅底提示条：「当前被 N 个未完成前置项阻塞：DEV-12 接口鉴权重构（进行中）…」，最多直接列出前 3 项，可点击直接跳转）。
  - 主栏「子工作项」下方：渲染 `LinksSection`，展示 4 个分组（仅显示有记录的组，全空时展示轻提示）；每条关联显示状态色点与状态名、编号 `CODE-N`、标题（点击抽屉内切换 `?item=<id>`，独立页跳详情）、类型标签、范围名（如跨迭代时标出所属迭代/待办池；对方已归档时标「已归档」），非只读态提供「移除」按钮。
  - 点击「+ 添加关联」展开内联行：选择关系方向（4 选 1，默认「前置依赖（被阻塞）」）+ 候选工作项搜索框（Combobox，复用 `listLinkCandidates`，输入标题或 `CODE-N` 实时检索），选中后即刻提交并刷新列表与顶部阻塞条。
  - **状态流转软提醒**：在 `ItemDetailEditor` 保存时，若当前项 `activeBlockers.length > 0` 且 `statusId` 发生变化、且目标状态语义跨入 `started` 或 `completed`，直接放行保存并通过 `notifyWarning` 弹出警告 Toast「状态已更新，但仍有 N 个前置依赖未完成」（与表格、看板、`/my-tasks` 保持完全一致，不再叠弹窗打断）。
- **表格 / 看板 / 我的工作台**：
  - 表格标题列：当 `row.blockedByCount > 0` 时在标题后渲染紧凑徽章 `阻塞 N`（`title="有 N 个未完成前置依赖"`）。
  - 看板卡片：当 `card.blockedByCount > 0` 时始终展示 `阻塞 N` 徽章（仅被阻塞时出现，无额外卡片字段开关）。
  - 快捷筛选栏：`QuickFilterBar` 追加 `已阻塞`（`qf=blocked`），可与 `我负责的 / 未完成 / 已逾期 / 高优` 及已保存视图筛选组合取交集（AND）。
  - 表格行内改状态、看板拖拽/改状态、`/my-tasks` 行内改状态：若目标状态语义进入 `started` 或 `completed` 且当前项 `blockedByCount > 0`，直接放行持久化，成功后使用 `sonner` 的 `toast.warning` 提示「状态已更新，但仍有 N 个前置依赖未完成」。
  - `/my-tasks` 列表（**设计决策：我方敲定**）：`/my-tasks` 行数据顺带查询 `blockedByCount` 并在标题旁展示「阻塞 N」徽章，保持跨项目个人待办一致体验。

#### A4. 只读 REST API 与 MCP 增量扩展

1. **`WorkItem`（`GET /api/v1/projects/:projectId/items` & MCP `list_items`）**：
   - 追加必返字段 `blockedByCount`（`integer`, `minimum: 0`）。
2. **新增 `GET /api/v1/projects/:projectId/items/:itemId/links` 与 MCP `list_item_links`**：
   - 鉴权：任意有效项目只读 Bearer Token（不需要 `allow_comments`，关联属于工作项结构元数据，不涉及描述或评论正文）。
   - 支持读取已归档工作项的关联；若工作项不存在或跨项目返回 `404 not_found`。
   - 响应结构（`additionalProperties: false`）：
     ```json
     {
       "projectId": "<uuid>",
       "itemId": "<uuid>",
       "items": [
         {
           "id": "<link-uuid>",
           "linkType": "blocks",
           "direction": "blocked_by",
           "target": {
             "id": "<uuid>",
             "number": 12,
             "shortNumber": "DEV-12",
             "title": "接口鉴权重构",
             "type": "requirement",
             "statusId": "<uuid>",
             "statusCategory": "started",
             "scope": { "kind": "iteration", "iterationId": "<uuid>" },
             "archivedAt": null,
             "url": "https://.../projects/.../items/..."
           },
           "createdAt": "2026-12-10T01:00:00.000Z"
         }
       ]
     }
     ```
   - 排序：按 `direction` 固定优先级（`blocked_by`, `blocks`, `relates_to`）、再按 `target.number ASC, id ASC`。
   - 严格不暴露邮箱、登录名、工作项描述、评论或凭据；同步更新 `docs/api/openapi.yaml` 与 `docs/ai-integration.md`。

---

### 阶段 B · 甘特图 / 时间线排期视图

#### B1. 路由、筛选与数据加载（`src/server/views/timeline.ts`）

- **入口 URL**：`/projects/[projectId]?scope=<scope>&tab=timeline`
  - 可选查询参数：`scale=day|week|month`（默认 `week`）、`group=hierarchy|assignee`（默认 `hierarchy`）、`q`、`qf`、`view`、`config`、`item`。
  - 切换 `scope` 时，`resolveScopeRedirect` 保留 `tab=timeline`、`scale`、`group`、`q`、`qf`、`view`、`config`。
  - 时间线视图固定只展示**未归档**工作项（与看板一致，切至时间线时忽略 `archived=1`）。
- **查询实现（`queryTimeline`）**：
  - 复用 `matchingSql(actor, projectId, scope, { filters: config.filters, search, quickFilters, archived: false })`。
  - 按 `coalesce(w.start_date, w.due_date, '9999-12-31'::date) ASC, w.number ASC, w.id ASC` 排序，最多加载 `500` 条（查 `501` 条判断 `truncated`，截断时额外提示「当前范围超过 500 项，仅展示前 500 项，请通过筛选缩小范围」）。
  - 并行调用：
    1. `loadHierarchySummaries(actor, projectId, itemIds)`（获取父编号、归档态与子任务进度）；
    2. `listBlocksEdgesAmongItems(actor, projectId, itemIds)`（单次 SQL：`SELECT id, source_id, target_id FROM work_item_links WHERE project_id=$1 AND link_type='blocks' AND source_id = ANY($2::uuid[]) AND target_id = ANY($2::uuid[])`）。
  - 服务端使用 `todayInTimezone(resolveTimezone())` 计算 `todayIso` 并传给客户端，确保「今日线」与 `APP_TIMEZONE` 一致。

#### B2. 时间轴几何、缩放与父子包络规则（`src/shared/timeline-model.ts`）

- **2 档刻度**：
  - `day`（日）：`36px / 天`，顶部双行表头「`YYYY年M月` + `日（周一~日）`」，周末列浅灰底色。
  - `week`（周，默认）：`18px / 天`，顶部双行表头「`YYYY年M月` + `W周 / 周一日期`」，周末列浅灰底色。
- **时间窗口自适应**：
  - 迭代范围：以 `[iteration.startsOn, iteration.endsOn]` 与所有已排期项日期的并集为内容区间；待办池范围：以已排期项日期区间为内容区间（若无任何已排期项则默认 `[today - 7d, today + 35d]`）。
  - 左右各留缓冲（`day`: 左 7 天 / 右 14 天；`week`: 左 7 天 / 右 21 天），并向左侧对齐到周一（`week`）。
  - 迭代范围在时间轴上用垂直虚线清晰标出「迭代开始」「迭代结束」边界；`todayIso` 在窗口内时渲染蓝色竖线标出「今天」；点击工具栏「今天」按钮平滑滚动至今日线居中位置。
- **行排布与父子包络**：
  - **层级树模式（`hierarchy`，默认）**：
    - 顶层行 = 根工作项 + 父项不在当前结果集内的孤立子项（带 `↳ CODE-N` 标签）；
    - 父项下方缩进展示本范围命中筛选的子项（可点击左侧展开/折叠箭头，默认全部展开）；
    - **父需求包络条**：若父项自身 `startDate === null && dueDate === null`，且其至少有 1 个在当前范围已排期的子项，则为该父项计算只读包络区间 `[min(child.effectiveStart), max(child.effectiveEnd)]`，渲染为带上下端点小三角的半透明汇总条（展示 `子任务进度` 与起止汇总提示，不提供拖拽手柄，拖动子任务时实时随动重算）。若父项自己已填日期，则按自身日期渲染可拖拽横道条。
  - **按负责人模式（`assignee`）**：
    - 按负责人分组（有效成员按姓名排序，停用/退出成员随后，「未分配」放最后），每组展示可折叠分组头（负责人名 + 已排期项数 + 人天合计）；组内按开始日期升序排列，保留父编号徽章但不做二次缩进。
    - **包络条与人天防重算口径（设计决策：我方敲定）**：
      1. 切至「按负责人」模式时，沿用与「层级树」完全一致的 `resolveItemBar` 判定，保证已排期 / 未排期集合不因切换分组而跳变；仅靠子任务生成的父项包络条保留细窄半透明括号样式，并附提示「父项未单独排期，按子任务日期自动包络」，与个人实心任务条清晰区分。
      2. 分组头「人天合计」严格沿用 P4 叶子优先去重口径（`suppressedEstimate`）：在 `queryTimeline` 的主查询中增加布尔列 `exists (select 1 from work_items c where c.project_id = w.project_id and c.parent_id = w.id and c.archived_at is null and c.iteration_id is not distinct from w.iteration_id) as "hasActiveChildInScope"`（0 额外 SQL 查询），汇总人天时自动跳过 `hasActiveChildInScope === true` 的父项，杜绝父需求与子任务人天重复累加。
- **单边日期与未排期兜底**：
  - 仅有 `startDate` 或仅有 `dueDate` 的工作项：令 `effectiveStart = effectiveEnd = 已有日期`，渲染为最小可见宽度（如 `max(pxPerDay, 20px)`）的单日圆角节点条（视觉加虚线边框区分「仅填单边日期」），允许左右拉手拖拽直接补齐完整 `[startDate, dueDate]` 区间，或整体平移。
  - **未排期工作项区**：既无自身日期、又无子任务包络条的工作项不占空时间轴行，统一收口在时间轴下方的可折叠面板「未排期工作项（N）」（默认若已排期项为 0 则自动展开，否则默认折叠以节省纵向空间）。每行显示编号、标题（点击开抽屉）、类型、负责人、预估人天，非只读态提供「**一键排期**」按钮：
    - 默认落点规则（`computeQuickScheduleDates`）：
      - 起始日：迭代范围取 `max(todayIso, iteration.startsOn)`（若 `todayIso > iteration.endsOn` 则取 `iteration.startsOn`）；待办池取 `todayIso`；
      - 持续自然日数：`Math.max(1, Math.ceil(estimateDays ?? 1))` 天，截止日 = 起始日 + `(days - 1)`（迭代范围内尽量不超过 `iteration.endsOn`，若超出则截断至 `iteration.endsOn` 并保证 `dueDate >= startDate`）；
      - 点击后直接调用 `updateTimelineScheduleAction`，成功后该项立即移入上方时间轴并短暂高亮。

#### B3. 横道条拖拽交互与并发控制

- **交互方式**：
  - **点击条身（移动距离 `< 4px`）**：打开右侧 `?item=<id>` 详情抽屉（不触发保存）。
  - **拖拽条身（`mode = 'move'`）**：保持原跨度平移 `startDate` 与 `dueDate`（单边日期项平移后同步补齐两端为同一天，或保持原单边？**设计决策：我方敲定**——平移单边日期项时保留其单边属性，仅更新原非空侧日期；拉动左右手柄时补齐为完整 `[startDate, dueDate]` 区间，避免意外填出用户没指定的另一侧日期）。
  - **拖拽左拉手（`mode = 'resize-start'`）**：修改 `startDate`，钳制不超过 `effectiveEnd`（若原 `dueDate` 为空，同时将 `dueDate` 补齐为原 `startDate`）。
  - **拖拽右拉手（`mode = 'resize-end'`）**：修改 `dueDate`，钳制不早于 `effectiveStart`（若原 `startDate` 为空，同时将 `startDate` 补齐为原 `dueDate`）。
- **视觉与保存**：
  - 条身颜色复用项目状态配色（`resolveStatusColor`），条内展示 `CODE-N 标题`（宽条时顺带展示负责人或人天）、被阻塞项在条左侧显示警示小图标；
  - 拖拽过程中实时在鼠标旁展示目标日期浮标（如 `04-03 ~ 04-08`），松手时若日期确实发生变化，乐观更新本地位置并调用 `updateTimelineScheduleAction(projectId, item.id, item.version, nextDates)`；
  - 服务端返回新 `WorkItem`（含新 `version`）后同步更新本地缓存并 `router.refresh()`；若返回乐观锁冲突或校验错误，立即回滚条位置并弹出错误 Toast。
  - **只读态**：与表格、看板及详情抽屉既有契约保持完全一致——仅在**项目已归档**（`project.archivedAt !== null`）或**工作项已归档**时禁用拖拽、改期与「一键排期」；历史已归档迭代内仍遵循既有 `editItem` 与 `ItemDetailEditor` 行为（仅禁用工具栏 `+ 新建工作项`，允许微调存量项排期与查看/编辑详情，不破坏 `stateful-model.property.test.ts` 既有不变量）。

#### B4. 前置依赖连线与排期倒挂预警（`timeline-connectors.tsx`）

- **可见性**：工具栏「依赖连线」开关默认开启（状态可存组件态或 `localStorage`，不污染 URL）。
- **绘制规则**：
  - 仅在 `source` 和 `target` 两个工作项均处于当前展开可见行且拥有有效时间条（含父包络条）时绘制。
  - 连线类型为 Finish-to-Start（FS）：从 `source` 条右边缘垂直中点出发，经正交折线连至 `target` 条左边缘垂直中点并带方向箭头（当 `targetX` 位于 `sourceEndX` 左侧或间距过窄时，自动绕行中线折返避免穿透条身）。
  - **排期倒挂检测（`conflict`）**：当 `source.statusCategory !== 'completed'` 且 `targetBar.effectiveStart < sourceBar.effectiveEnd` 时（即前置尚未完成，但后置已计划在前置结束之前开工），该连线判定为 `conflict = true`，使用玫瑰红 `#e11d48` 实线高亮；正常连线使用低饱和灰蓝 `#94a3b8`，鼠标悬停在任一关联任务行或连线上时，相关连线加粗并高亮为主蓝 `#2563eb`（冲突线保持强调红），`<title>` / Tooltip 展示「`DEV-12` 阻塞 `DEV-15`（排期倒挂：前置截止 04-10，后置计划 04-08 开始）」。
  - 拖拽任务条过程中，SVG 连线随乐观坐标实时重绘，排期倒挂状态即时反馈，松手即见效果。

#### B5. 响应式与无障碍约束

- 桌面端（`1280×800`）：左侧任务列宽 `260px`（`sticky left-0`），右侧时间轴占满剩余宽度并独立横向滚动；时间轴容器固定最大高度或自然纵向延伸，表头 `sticky top-0`。
- 窄屏（`390×844`）：工具栏自动换行折排；时间线卡片内部使用 `overflow-x-auto` 隔离横向滚动，左侧任务列缩窄至 `150px`，确保 `document.documentElement.scrollWidth <= window.innerWidth` 严格成立。
- 键盘与读屏：任务行按钮支持 `Enter` / `Space` 打开详情抽屉（完整键盘可达的日期选择器）；时间线工具栏按钮、`role="region" aria-label="时间线排期"`、状态与冲突文字均具完整中文语义，不单靠颜色传达信息。

---

## 5. 留给实施者的裁量空间（Left to the Builder）

- `work-table.tsx`、`board.tsx` 内部如果因新增徽章接近棘轮行数上限，可将徽章与提醒小逻辑抽成独立小组件（如 `src/ui/workspace/blocked-badge.tsx`）。
- SVG 正交折线圆角半径、箭头尺寸、网格行高（建议 `40px`）与分组头高度（建议 `34px`）的具体像素微调。
- 依赖连线开关与折叠态在客户端的状态持久化细节（如 `localStorage` 键名）。
- 测试夹具与单测/集成/E2E 文件拆分粒度。

---

## 6. 验收标准与测试矩阵

每个阶段（阶段 A / 阶段 B）完成时均须通过：

1. **迁移与机器守卫**：
   - `014_work_item_links.sql` 在全新库与从 `013` 升级的库上 `npm run db:migrate`（含回滚校验）无错，SHA-256 登记入 `tests/arch/ratchet-baseline.json`。
   - `npm run check`（`format:check` + `lint` + `typecheck` + `test:unit`）全绿，零新增 legacy CSS 行数、源码行数与 6 层依赖守卫全绿，`ACTION_PERMISSION_MATRIX` 全覆盖。
2. **核心单元与集成测试**：
   - **阶段 A**：关联 CRUD、无向规范化防重、双向 `blocks` 对冲拦截、多跳 DAG 环路检测（含经已归档项的环）、50 条上限、活跃项清理归档目标关联、归档项目/归档工作项只读拦截、`blockedByCount` 与 `qf=blocked` 在表格/看板/我的工作台的准确性、项目物理删除级联清理、REST API 与 MCP `list_items` / `list_item_links` 契约与隐私校验、`tests/integration/query-budgets.test.ts` 零超预算。
   - **阶段 B**：`timeline-model.ts` 纯函数全覆盖单测（缩放刻度、窗口缓冲、父子包络条、`hasActiveChildInScope` 人天去重汇总、单边日期、拖拽平移/拉伸钳制、一键排期落点、FS 折线与排期倒挂判定）；`queryTimeline` 权限隔离、筛选/搜索/`blocked` 组合、500 项截断与同屏 `blocks` 边查询；`updateTimelineScheduleAction` 乐观锁冲突、非法日期区间与已归档项目/已归档工作项拒绝。
3. **Playwright E2E 与双视口防溢出**：
   - 端到端覆盖：详情抽屉添加前置依赖/普通关联 → 表格与看板展示「阻塞 1」徽章与 `已阻塞` 筛选 → 详情流转弹出软提醒并确认继续 → 切至 `时间线` 页签验证父子包络条、SVG 依赖连线、排期倒挂红线、拖拽调期落库、未排期工作项一键排期与打开抽屉；
   - 桌面端 `1280×800` 与窄屏 `390×844` 全量通过零横向溢出检查；
   - `npm run verify`（含 build + 全量单元/集成/E2E）通过。

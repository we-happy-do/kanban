# P3 · 飞书项目高价值与易用性特性对齐设计

日期：2026-12-04（2026-12-05 复核补全阶段 B / C 边界）  
视觉蓝图：7 张 Stitch 桌面端设计稿（[`.stitch/metadata.json`](../../../.stitch/metadata.json) 与 `.stitch/designs/p3-*.png`），沿用 [`Team Kanban Light Workspace`](../../../.stitch/DESIGN.md) 设计系统。

---

## 1. 背景与目标（Intent & Why）

P0–P2 已经建立了约 10 人研发团队的核心闭环（项目、迭代/待办池、表格/看板、成员完成率、变更审计、AI 只读 API/MCP 与统一浅色视觉），但在日常高频使用与团队协作深度上仍有明显断层：

1. **高频操作摩擦大**：点击工作项整页跳转丢失上下文；新建弹窗仅支持标题/状态且提交后强制跳页；看板缺少搜索、筛选与状态管理入口，容易让用户误以为系统固定只有 3 个状态；变更记录页需要手输带时区 ISO 字符串；表格多选仅支持批量迁迭代。
2. **协作与流程深度不足**：工作项详情缺少评论、单项历史动态、Markdown 与验收清单；任务/需求/缺陷共用同一套平铺状态，缺少自定义颜色、分类型状态、轻量流转限制与模板复用；无法表达需求到子任务的父子拆解；缺少自定义结构化字段；成员跨项目查看个人待办困难；迭代结束缺少引导式结转。

### Goals（本轮达成目标）

基于当前工作区（保留未提交的表格/看板/报表分页与负责人单元格改动），按三个独立可验收的垂直里程碑连续交付全部 9 项能力：

- **阶段 A（高频易用性升级）**：右侧滑出详情抽屉 + 增强新建弹窗与就地回车快建 + 看板工具栏/自定义状态配色/管理员就地管理状态 + 快捷筛选胶囊 + 变更页日期选择器与预设 + 表格批量改字段。
- **阶段 B（协作与流程深度）**：工作项评论（含 `@成员`）、单项变更动态、Markdown 渲染与验收清单（Checklist）+ 按工作项类型独立状态、轻量状态流转规则与状态模板。
- **阶段 C（结构化与跨项目闭环）**：需求→子任务两层父子拆解（树形表格与进度徽章）+ 轻量自定义字段（单选/多选标签/数字）+ 跨项目「我的工作台」+ 迭代收口与未完成项结转。

### Non-Goals（明确不做）

- 飞书项目完整串并行**节点流**画布、节点表单与模板版本升级。
- 甘特图、WBS 自动排期、基线对比、工时填报。
- 字段级细粒度 RBAC、跨空间全景 MQL 查询、外部通知推送（Webhook / 飞书机器人 / 邮件）。
- 引入 Tailwind、组件库或 WebSocket 实时推送（继续坚持零外部 UI 依赖、原生 CSS 变量、Server Actions + `router.refresh()`）。

### Anti-Goals（绝不可破坏的底线）

- **不得破坏三类完成语义口径**：`statuses.category` 仍严格限定为 `unstarted | started | completed`；自定义状态颜色、分类型状态或流转规则不得破坏成员完成率、变更摘要或已有历史快照的正确性。
- **不得引入父子重复统计**：成员统计默认按单一工作项类型（`task`）计数，需求与其子任务天然不重复计数；切换至 `all` 时维持现有独立条目口径与说明。
- **不得静默丢数据或引入 XSS**：Markdown 渲染禁止执行或注入原始 HTML/危险链接协议；迭代结转、批量编辑、模板套用必须通过事务与审计事件可追溯；停用状态/自定义字段不得破坏历史记录或已归档项。
- **不得破坏既有 API / MCP 向后兼容**：现有 `/api/v1/*` 与 MCP 只读工具返回结构保持向后兼容（仅追加字段或新增可选工具，不泄漏账户邮箱、密码摘要或令牌）。
- **不得出现窄屏整页横向溢出**：所有新增/改造页面在桌面端 `1280×800` 与窄屏 `390×844` 下均满足 `document.documentElement.scrollWidth <= window.innerWidth`。

---

## 2. 路线方案对比（Approaches）

| 方案                                          | 做法                                                                                                                                                | 取舍                                                                                       |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **方案 1：分 3 个垂直里程碑依次落地（已选）** | 拆分为阶段 A（迁移 `006`）→ 阶段 B（迁移 `007`）→ 阶段 C（迁移 `008`），每阶段完成数据库、服务层、UI 与全量单测/集成/E2E/构建验证后再进入下一阶段。 | 风险隔离清晰，与工作区现有未提交改动平滑衔接，每一阶段都形成完整可运行、可回归的产品增量。 |
| 方案 2：单次大迁移全量开发（放弃）            | 一次性合并所有新表并同时重写表格、看板、详情、设置、报表与接口，最后统一联调测试。                                                                  | 动态自定义字段、树形表格、分类型工作流与抽屉交互高度耦合，单次变更面过大，定位回归成本高。 |

---

## 3. 全局架构与视觉约束（Constraints）

1. **技术栈与持久化**：沿用 Next.js App Router + React 19 + TypeScript + PostgreSQL 原生 SQL（`pg`）+ Zod + `node-pg-migrate`（SQL 迁移文件顺序递增：`006` / `007` / `008`）。
2. **权限模型**：沿用既有工作区管理员（`workspace_admin`）、项目管理员（`admin`）、项目成员（`member`）与项目只读令牌（`token`）四层边界。所有写操作在 Server Action 校验登录态、`requireSameOrigin()` 与项目角色权限，并在数据库事务中持有项目锁（`lockProject`）。
3. **视觉落地修正（对齐 Stitch 7 张设计稿与 `DESIGN.md`）**：
   - 全站严格使用现有 `.ws-page` 与 `--ws-*` 令牌，主操作色统一为 `--ws-primary: #2563eb`（修正 `p3-project-settings.png` 稿中的偏靛蓝主色）。
   - 项目工作台保持无左侧栏的双行横向页头（修正 `p3-item-drawer.png` 与 `p3-iteration-rollover.png` 背景遮罩里 Stitch 自动带出的虚化侧栏）。
   - `p3-board-workspace.png` 卡片底部状态选择器实现为清晰可读的原生中文 `<select>`，列区最右侧保留管理员专属「`+ 添加状态列`」虚线入口（使用 `<div>` 而非 `<article>`，保证既有卡片计数语义）。
   - 保留既有关键无障碍与测试语义（如表格 `role="region" aria-label="批量操作"`、`迁移选中项`、看板 `role="region" aria-label="<状态名>"`、`CreateItemDialog` 的 `新建标题`/`初始状态` 标签）。对发生明确 UI 升级的既有 P2 样式测试（如变更页日期输入、设置页卡片结构）随对应阶段同步更新测试断言。

---

## 4. 详细设计

### 阶段 A · 高频易用性升级（迁移 `006_status_colors.sql`）

#### A1. 状态自定义配色

- **数据变更**：`ALTER TABLE statuses ADD COLUMN color text CHECK (color IS NULL OR color IN ('slate','blue','indigo','violet','emerald','amber','orange','rose'));`
- **回退策略**：`color` 为 `NULL` 时按 `category` 回退默认色（`unstarted -> slate`、`started -> blue`、`completed -> emerald`），历史数据零迁移成本。
- **展现**：在 `workspace.css` 定义 8 组低饱和浅底/深字/细边框变量（`data-status-color`），应用于表格状态选择器、状态胶囊、看板列头色点与项目设置色点选择器；状态始终保留完整中文名称，不单靠颜色区分。

#### A2. 看板工具栏、卡片字段开关、就地状态管理与列底快建（对齐 `p3-board-workspace.png`）

- **工具栏**：看板页引入与表格风格一致的单行工具栏：
  - 左侧：搜索框（`q`，与表格共享 URL 参数）、快捷筛选胶囊（`我负责的`、`已逾期`、`高优`）、筛选浮层（负责人/类型/优先级；若 URL 带有表格的 `statusIds` 筛选仍保持原提示「表格的状态筛选不作用于看板」）、`按负责人分泳道` 开关、`卡片字段 ▾` 浮层（开关编号/类型/优先级/负责人/截止日期，阶段 C 自动纳入子任务进度与开启看板展示的自定义字段；偏好按项目存 `localStorage`）。
  - 右侧：项目管理员可见 `管理状态` 次按钮，以及唯一主按钮 `+ 新建工作项`。
- **管理员就地状态管理**：
  - 点击工具栏 `管理状态` 或最右侧虚线列 `+ 添加状态列`（或列头 `⋯` 菜单的「编辑状态/左移/右移/停用」），在当前看板页打开状态管理弹窗，复用 `saveStatus`、`reorderStatus`、`setStatusEnabled`、`setDefaultStatus` 服务端事务与全部安全不变量（默认状态不可停用、每类语义至少保留 1 个启用状态、仍有未归档工作项占用的状态不可停用）。
  - 修改完成后 `revalidatePath` + `router.refresh()`，看板列即时刷新，无需跳离看板。
- **列底就地快速新建**：
  - 当范围可写（待办池或未归档迭代）时，每列底部展示 `+ 快速新建` 按钮；点击展开行内输入框（回车提交、Esc 取消），以当前列 `statusId` 直接创建工作项并留在看板当前位置，附 `role="status"` 轻提示（含打开详情入口）。

#### A3. 增强新建弹窗与表格行内快建（对齐 `p3-table-workspace.png`）

- `CreateItemDialog` 保留 `新建标题`、`初始状态`，新增可选字段：`类型`（默认任务）、`负责人`（默认未分配，仅列有效成员）、`优先级`（默认普通）、`截止日期`。
- 新建提交改为 Server Action 返回结果（`{ ok: true, item }` / `{ ok: false, error }`），**创建成功后停留在当前表格或看板视图并刷新列表**，显示轻提示「已创建 `CODE-N`」与「查看详情」按钮，支持连续录入。
- 表格在活跃可写状态下，于每个状态分组末尾（按状态分组时自动带入该组 `statusId`）或平铺表尾提供一行轻量的 `+ 快速新建工作项，回车保存...` 行内输入框。

#### A4. 右侧滑出工作项详情抽屉（对齐 `p3-item-drawer.png`）

- **交互与路由**：在表格和看板点击工作项标题时，通过 URL 查询参数 `?item=<itemId>` 在当前视图右侧滑出宽抽屉（桌面端宽约 `min(820px, 64vw)`，窄屏 `100vw`），保留独立路由 `/projects/[projectId]/items/[itemId]`，抽屉顶栏提供「独立页打开 ↗」链接与 `×` 关闭按钮；支持点击遮罩、按 `Escape` 或浏览器后退关闭，不丢失当前筛选、分页与滚动位置。
- **数据加载与并发控制**：提供项目鉴权的 `getItemDetail(projectId, itemId)` 读取操作（返回工作项、可用状态、成员、迭代，阶段 B/C 自动附带评论、操作记录、清单、子任务与自定义字段）；抽屉内支持一次保存多字段、归档与恢复，保持与独立详情页完全一致的乐观锁 `version` 校验和冲突提示。
- **组件复用**：抽屉与独立详情页共用同一核心编辑视图组件，避免双份表单逻辑漂移。

#### A5. 快捷筛选胶囊与变更页日期选择器（对齐 `p3-table-workspace.png`、`p3-changes-enhanced.png`）

- **快捷筛选（`qf` 查询参数）**：
  - 支持多选组合的快捷标识：`mine`（我负责的：`w.assignee_id = actor.userId`）、`open`（未完成：`s.category <> 'completed'`，仅表格生效）、`overdue`（已逾期：`w.due_date < CURRENT_DATE AND s.category <> 'completed'`）、`high`（高优：`w.priority IN ('high','urgent')`）。
  - 快捷筛选与已保存视图的 `config.filters` 取交集（AND），**不覆盖或污染已保存视图**；提供「重置」快捷清除。
- **变更记录日期选择器与快捷预设**：
  - 保留后端 `from` / `to`（带时区偏移 ISO 时间）查询契约与 URL 兼容，确保 API、MCP 和历史书签链接全部可用。
  - 前端升级为分段快捷预设：`今天`、`近 7 天`、`本周`、`当前迭代`（迭代范围时可用）、`自定义`，下方配两个标准 `<input type="date">`（开始日期、结束日期）与本地时区展示；提交时由浏览器按本地时区换算为 `[start 00:00:00±HH:MM, end+1day 00:00:00±HH:MM)` 并写入 `from`/`to` 参数；同时在日期不合法或 URL 传入非法 `from`/`to` 时保持清晰的 `role="alert"` 提示。

#### A6. 表格批量编辑字段（对齐 `p3-table-workspace.png`）

- 在现有上下文批量操作条（`role="region" aria-label="批量操作"`）保留 `已选 N 项`、`迁移到`、`迁移选中项`、`取消选择`，新增 4 个批量动作：
  - `批量改状态`（选择启用状态并执行）
  - `批量改负责人`（选择有效成员或 `未分配`）
  - `批量改优先级`（低 / 普通 / 高 / 紧急）
  - `批量归档`
- 后端新增单事务命令 `bulkUpdateItems(actor, projectId, input)`：
  - 锁定项目与全部选中工作项（`order by w.id for update of w`），校验全部存在、同项目、均未归档、目标状态/负责人合法（阶段 B 启用流转规则时同步逐项校验流转合法性）。
  - 任一项校验失败整批回滚并提示原因；成功时每项递增 `version`，按实际变更写入共享同一 `change_id` 与 `occurred_at` 的审计事件（`status` / `assignee` / `archived`），跳过无实质变化的项避免冗余事件。

---

### 阶段 B · 协作与流程深度（迁移 `007_collaboration_workflows.sql`）

#### B1. 评论（`@成员`）、单项操作动态、Markdown 与验收清单（对齐 `p3-item-drawer.png`）

- **数据库新增表**：
  - `work_item_comments`：`id uuid PK`, `project_id uuid NOT NULL`, `item_id uuid NOT NULL`, `author_id uuid NOT NULL REFERENCES accounts(id)`, `body text NOT NULL CHECK (length(btrim(body)) > 0 AND length(body) <= 10000)`, `mentioned_user_ids uuid[] NOT NULL DEFAULT '{}'`, `created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()`, `updated_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()`, `deleted_at timestamptz(3)`；复合外键 `(project_id, item_id) REFERENCES work_items(project_id, id)`；索引 `(project_id, item_id, created_at ASC)`。
  - `work_item_checklists`：`id uuid PK`, `project_id uuid NOT NULL`, `item_id uuid NOT NULL`, `title text NOT NULL CHECK (length(btrim(title)) > 0 AND length(title) <= 240)`, `completed boolean NOT NULL DEFAULT false`, `position integer NOT NULL CHECK (position > 0)`, `created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()`；复合外键 `(project_id, item_id)`；索引 `(project_id, item_id, position, id)`。
- **评论与 `@成员` 规则**：
  - 有效项目成员均可发表评论；输入 `@` 弹出当前项目有效成员候选列表，选择后插入 `@显示名` 并在提交时提取对应 `mentioned_user_ids`（仅限当前项目成员 ID）。
  - 评论作者或项目管理员可编辑/软删除评论（已删评论不展示正文）。已归档工作项禁止新增或修改评论/清单，保留只读查看。
- **单项操作动态时间线**：
  - 直接复用已有 `listItemEvents(actor, projectId, itemId)`，联查操作者姓名、状态名、负责人名和迭代名，与评论按时间顺序混排；提供 `全部` | `评论 (N)` | `操作记录 (M)` 分段切换。
- **安全 Markdown 描述**：
  - 自研轻量化零依赖安全 Markdown 渲染器（输出 React 元素树而非 `dangerouslySetInnerHTML`），支持标题、粗体/斜体/删除线、行内代码与代码块、有序/无序列表、引用块、以及仅允许 `http://` / `https://` 协议的链接；详情内提供 `编辑 / 预览` 切换，底层继续以纯文本存入 `work_items.description`。
- **验收清单（Checklist）**：
  - 支持新增、勾选/取消、行内改名、上下调序、删除；顶部展示 `已完成 / 总数` 计数与进度条。
- **只读 API / MCP 扩展（已确认）**：
  - `project_tokens` 新增列 `allow_comments boolean NOT NULL DEFAULT false`：在 `/settings/tokens` 签发令牌时可显式勾选「允许读取评论」（默认关闭，已有令牌不受影响，保持原有元数据只读边界）。
  - 新增 `GET /api/v1/projects/:projectId/items/:itemId/comments` 与 MCP 只读工具 `list_item_comments`：仅对 `allow_comments = true` 的令牌开放（未授权时返回 `forbidden` / HTTP 403），采用与 `list_items` / `list_changes` 一致的游标分页（每页 50 条，按 `created_at ASC, id ASC` 排序，返回 `{ projectId, itemId, items, nextCursor }`），支持读取已归档工作项的评论，仅返回未删除评论（含 `id, author: { id, displayName }, body, mentionedUserIds, createdAt, updatedAt`，严格不暴露邮箱、登录名、任务描述或凭据）；同步更新 `docs/api/openapi.yaml` 与 `docs/ai-integration.md`。
- **并发锁与审计隔离（设计决策：默认建议已确认）**：
  - 评论与验收清单的增删改独立持久化，**不递增 `work_items.version`**（避免抽屉内勾选清单或发评论时与正在编辑的描述/属性互相触发乐观锁冲突），也**不写入 `work_item_events`**（保持 `/changes` 变更摘要口径纯净）。

#### B2. 按工作项类型独立状态、轻量流转规则与状态模板（对齐 `p3-project-settings.png`）

- **数据模型扩展**：
  - `statuses` 增加列：`applicable_types text[] NOT NULL DEFAULT ARRAY['task','requirement','defect']`（CHECK 非空且为 `ARRAY['task','requirement','defect']` 子集）。
  - 新增 `project_type_defaults`：`(project_id uuid, item_type text CHECK (item_type IN ('task','requirement','defect')), status_id uuid NOT NULL, PRIMARY KEY (project_id, item_type))`，复合外键 `(project_id, status_id) REFERENCES statuses(project_id, id)`。未单独配置某类型默认状态时，回退至项目 `statuses.is_default = true`。
  - 新增 `project_workflow_rules`：`(project_id uuid, item_type text, enforce_transitions boolean NOT NULL DEFAULT false, PRIMARY KEY (project_id, item_type))`。
  - 新增 `status_transitions`：`(project_id uuid, item_type text, from_status_id uuid, to_status_id uuid, PRIMARY KEY (project_id, item_type, from_status_id, to_status_id))`，复合外键关联 `statuses`。
  - 新增 `workflow_templates`：`id uuid PK`, `project_id uuid REFERENCES projects(id)`（`NULL` 表示内置或工作区共享模板，非空表示该项目私有模板，确保跨项目隔离不泄漏名称与状态配置；设计决策：由实施方敲定）, `created_by uuid REFERENCES accounts(id)`, `name text NOT NULL`, `description text NOT NULL DEFAULT ''`, `is_builtin boolean NOT NULL DEFAULT false`, `definition jsonb NOT NULL`, `created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()`，`UNIQUE NULLS NOT DISTINCT (project_id, name)`。
  - 新增 `project_audit_events`：`id uuid PK`, `project_id uuid NOT NULL REFERENCES projects(id)`, `actor_id uuid NOT NULL REFERENCES accounts(id)`, `kind text NOT NULL CHECK (kind IN ('workflow_template_applied'))`, `payload jsonb NOT NULL`, `occurred_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()`（索引 `(project_id, occurred_at DESC, id DESC)`），用于在不污染 `work_item_events` / `/changes` 工作项统计口径的前提下，为模板套用提供事务级审计留痕，并在 `/settings` 流程卡底部展示最近配置变更（设计决策：由实施方敲定）。
- **核心业务不变量（全部在事务内强校验）**：
  1. 对每个 `type ∈ {task, requirement, defect}`，三类语义（`unstarted / started / completed`）下均至少存在 1 个启用且适用该 `type` 的状态。
  2. `statuses.is_default`（受 `003_work_items.sql` 唯一索引约束）与 `task` 在 `project_type_defaults` 中的默认未开始状态保持同步；`project_type_defaults` 指向的状态必须处于启用态、`category = 'unstarted'` 且 `applicable_types` 包含该 `item_type`。任何被 `project_type_defaults` 引用的状态均不可停用或移除对应适用类型（设计决策：默认建议已确认）。
  3. 移除某个状态对类型 `t` 的适用性或停用该状态前，检查该项目下是否存在 `type = t` 且 `status_id = s.id` 的未归档工作项；存在则拒绝并报错 `conflict`。
  4. 当 `enforce_transitions = true` 时，所有同类型状态流转入口（`editItem`、`updateBoardStatus`、`bulkUpdateItems`、`/my-tasks` 行内改状态）均校验 `(project_id, type, before.statusId, after.statusId)` 存在于 `status_transitions`；非法流转返回明确错误（前端回滚卡片并提示允许的目标状态）。新建、归档恢复与跨类型转换（同次提交变更 `type`）不受流转边限制，仅校验目标状态启用且适用目标类型（设计决策：由我方敲定）。
  5. 修改工作项 `type` 时，若原状态不适用于新 `type`，必须同时提供适用于新 `type` 的启用状态 `statusId`（否则返回 `invalid`）。详情表单在切换类型时自动把状态下拉同步为新类型允许列表，并在原状态不适用时默认预选新类型下**同语义分类**的首个启用状态（若无则选新类型默认状态）；表格行内切换 `类型` 时，若当前状态仍适用新类型则照旧一步直改，若不适用则弹出轻量目标状态确认浮层（同上预选规则），确认后一次提交 `{ type, statusId }`（已确认方案 A）。
- **看板与表格适配**：
  - 表格状态下拉、新建弹窗状态下拉、详情状态下拉均按当前工作项 `type` 过滤出适用状态（启用流转限制时在状态选择中仅开放允许流转的目标状态并保留当前状态）。
  - 表格状态分组尾与看板列底的「快速新建」自动选取适用于该状态的类型（优先 `task`，其次当前筛选的单一类型，否则取 `applicable_types[0]`），避免在需求/缺陷专属状态列快建报错（设计决策：默认建议已确认）。
  - 看板未按单一类型筛选时展示所有启用状态列；按单一类型筛选时仅展示适用该类型的状态列；跨列拖拽到不适用当前卡片类型或违反流转规则的列时明确提示并回滚；看板内 `StatusManagerDialog` 同步支持编辑 `applicable_types`，并保留跳转 `/settings` 管理流转规则与模板的入口。
- **状态模板与安全套用规则**：
  - 迁移预置 3 套内置模板（`project_id IS NULL, is_builtin = true`）：「精简三态（默认）」、「标准产研流（待评估 / 待开发 / 开发中 / 提测中 / 已完成）」、「产研分类型流（需求 5 态 + 缺陷 4 态 + 任务 3 态，带默认流转规则）」。
  - **可见性与归属**：内置模板与工作区管理员创建的共享模板（`project_id IS NULL`）在 `/admin` 新建项目和所有项目的 `/settings` 中均可见；工作区管理员直接在项目 `/settings` 保存模板时可勾选「存为工作区共享模板」并编辑/删除非内置共享模板（不在 `/admin` 另造独立流程编辑器）；普通项目管理员保存的模板绑定当前 `project_id`（仅本项目管理员可见与管理，防止跨项目信息泄漏和重名冲突）。
  - **套用前预览与安全匹配、防死锁策略**：
    1. 在 `/settings` 点击「应用模板」先弹出轻量确认框，预览将新增的状态、保留活跃占用的旧状态或类型适用性、自动停用的未使用状态以及是否启用流转限制（含自动补充的迁出边），确认后再提交事务（设计决策：默认建议已确认）。
    2. 按 `(name, category)` 精确匹配现有状态；若项目内已有同名但 `category` 不同的状态（因 `category` 不可变更以保统计口径），直接返回 `conflict` 提示先改名。
    3. 按 `(status, type)` 维度安全收敛（设计决策：防死锁补全，由我方敲定）：不在模板中且**没有任何未归档工作项使用**的旧状态自动停用（`enabled = false`），保持看板整洁；对不在模板中的旧状态，以及**同名命中但模板收窄了 `applicable_types` 的现有状态**，凡仍有未归档工作项占用某类型 `t` 的，均自动保留该状态启用态并将 `t` 并入其最终 `applicable_types`（确保既有 P0–P2 活跃项目可直接一键套用「产研分类型流」）。
    4. 若套用的模板开启了 `enforce_transitions = true`，事务内自动为每个因活跃工作项而额外保留的 `(status, type)` 补齐通往该 `type` 下所有模板状态的单向迁出边（写入 `status_transitions`），确保历史活跃工作项可顺利迁入新流程而绝不会死锁；同时写入一条 `project_audit_events` 记录。

---

### 阶段 C · 结构化与跨项目闭环（迁移 `008_hierarchy_fields.sql`）

#### C1. 需求 → 子任务父子拆解（对齐 `p3-table-workspace.png`、`p3-board-workspace.png`、`p3-item-drawer.png`）

- **数据变更**：`work_items` 增加 `parent_id uuid`，复合外键 `(project_id, parent_id) REFERENCES work_items(project_id, id)`，约束 `CHECK (parent_id IS NULL OR parent_id <> id)`，索引 `(project_id, parent_id) WHERE parent_id IS NOT NULL`。
- **严格两层树规则与跨范围语义（设计决策：由实施方敲定）**：
  - 事务内校验：作为父项的目标工作项本身必须 `parent_id IS NULL` 且未归档；且**已有任意子项（含已归档子项）**的工作项不可再被设为他人的子项——彻底封堵「归档子项 → 父项挂到新父项 → 恢复子项形成三层树」的漏洞。
  - **允许跨范围父子关联**：同一项目内父项与子项可位于不同迭代或待办池（例如需求跨迭代推进、已完成子任务留在历史迭代）。父项选择器按同项目未归档根工作项检索；`moveItems` 与 `rolloverIteration` 均按选中工作项独立迁移（结转弹窗默认勾选迭代内全部未完成工作项，已完成子项自然留在归档迭代）。
  - 子项默认类型为 `task`，可挂在 `requirement` / `task` / `defect` 之下（UI 优先引导从需求拆解子任务）。
- **界面呈现与分页/分组规则（设计决策：由实施方敲定）**：
  - **表格平铺分页**：UI 表格平铺模式按**顶层行**（根工作项 + 命中筛选但其父项未命中筛选的孤立子项）执行每页 50 条游标分页，并单次批查询加载本页父项下所有命中当前范围与筛选的子项挂在父项下方，避免父子被分页截断；API/MCP 的 `list_items` 继续保持扁平 50 条分页不受影响。
  - **表格多级分组**：仅在**同一叶子分组内**将子项缩进嵌套到父项下方；若父项与子项分属不同分组（如父项「进行中」、子项「已完成」），子项留在自身真实分组中以保证组计数准确，并显示轻量父编号徽章 `↳ DEV-101`。
  - **看板与进度统计口径**：含活跃子项的卡片（及表格父行、详情主栏）显示 `2/3` 子任务进度徽章，统一按**该项目下该父项的全部未归档子项**（跨迭代，已完成语义数 / 活跃子项总数）统计，确保看板卡片与详情子工作项列表口径一致（设计决策：默认建议已确认）。
  - **详情抽屉 / 独立页**：主栏展示「子工作项」区（进度徽章、`+ 添加子任务` 行内快速创建，自动继承 `parentId` 与当前 `scope`）；若当前项本身是子项，在顶部或属性栏显示可点击的「父工作项 `DEV-101`」（若父项已归档则附注「已归档」）并支持解除关联。
- **统计与归档边界**：
  - 成员完成率按 `type` 过滤查询不变，不重复计数。
  - 归档父项不自动级联归档子项（UI 提示子项数量）；恢复已归档子项时保留其 `parent_id`（因两层校验已包含归档子项，不会破坏层级约束）。

#### C2. 轻量自定义字段（对齐 `p3-project-settings.png`、`p3-table-workspace.png`、`p3-board-workspace.png`、`p3-item-drawer.png`）

- **数据库新增表**：
  - `custom_fields`：`id uuid PK`, `project_id uuid NOT NULL REFERENCES projects(id)`, `name text NOT NULL CHECK (length(btrim(name)) > 0 AND length(name) <= 60)`, `field_type text NOT NULL CHECK (field_type IN ('single_select','multi_select','number'))`, `options jsonb NOT NULL DEFAULT '[]'`, `position integer NOT NULL CHECK (position > 0)`, `show_in_table boolean NOT NULL DEFAULT true`, `show_in_board boolean NOT NULL DEFAULT false`, `enabled boolean NOT NULL DEFAULT true`, `UNIQUE (project_id, id)`。
    - 每项目最多启用 15 个自定义字段；`options` 项格式 `{ id: uuid, label: string, color?: StatusColor, enabled: boolean }`。改名保持 `id` 不变；已有工作项引用的选项改为**软停用**（`enabled: false`，历史与归档项仍可读标签、不可新选），无任何引用的选项允许直接移除（设计决策：由实施方敲定）。
  - `work_item_field_values`：`project_id uuid NOT NULL`, `item_id uuid NOT NULL`, `field_id uuid NOT NULL`, `value_json jsonb NOT NULL`, `PRIMARY KEY (item_id, field_id)`；复合外键至 `work_items(project_id, id)` 与 `custom_fields(project_id, id)`；索引 `(project_id, field_id)`。
    - 值格式：`single_select` 存选项 `id` 字符串；`multi_select` 存选项 `id` 字符串数组；`number` 存有限数值（清空时删除该行）。
- **全链路接入与查询规则（设计决策：由实施方敲定）**：
  - **项目设置**：`自定义字段` 分区支持新建、编辑名称与选项、切换表格/看板展示开关、排序与停用（停用字段不再允许新填，历史值在详情中只读保留）。
  - **表格 & 保存视图（已确认方案 1）**：`viewConfigSchema` 兼容扩展列键/分组键 `cf:<fieldId>`（分组支持启用中的 `single_select` 字段）和筛选键 `customFields: Record<fieldId, string[]>`（`single_select` 与 `multi_select` 字段内多选均为 **OR** 语义、跨字段 **AND**，与 P0 一致；`number` 字段暂不做区间筛选，`config.sort` 保持仅限内置列以维持游标分页简单稳定）。表格单元格支持对启用中的**单选（`single_select`）与数字（`number`）**自定义字段直接行内编辑（走工作项乐观锁 `version` 校验，保存后即时更新所属分组与可见性）；**多选标签（`multi_select`）**在表格单元格只读展示芯片，统一在详情抽屉/独立页编辑；自定义字段值变更不写入 `work_item_events`。
  - **默认视图与停用回退**：启用且 `show_in_table = true` 的字段自动附加到 `defaultView` 列末（按 `position` 排序）；已保存视图显式维护自己的列清单；当某自定义字段被停用时，视图查询与表格/导出自动静默忽略该 `cf:<fieldId>` 列/分组/筛选而不报错，详情页对已有值保持只读展示。CSV 导出同步输出可见自定义字段列（沿用防公式注入转义）。
  - **看板**：`show_in_board = true` 的字段以紧凑标签/数字芯片展示在卡片上，并可经 `卡片字段 ▾` 浮层按需开关。
  - **详情抽屉 / 独立页**：右侧属性栏「自定义字段」区块统一编辑并随 `saveItem` 事务一并校验乐观锁写入。
- **只读 API / MCP 增量扩展（设计决策：由实施方敲定）**：
  - `GET /api/v1/projects/:projectId/items` 与 MCP `list_items` 向后兼容地追加 4 个只读摘要字段：`parentId`、`childProgress`（`{ completed, total } | null`）、`checklistProgress`（`{ completed, total }`）与 `customFields`（已填自定义字段的 `{ fieldId, name, type, value, displayValue }[]`），并同步更新 `docs/api/openapi.yaml`。

#### C3. 跨项目「我的工作台」（对齐 `p3-my-tasks.png`）

- **路由与导航**：新增 `/my-tasks`；登录后默认首页仍保持 `/projects`（设计决策：默认建议已确认），全局 `AppTopBar`（`/my-tasks`、`/projects`、`/admin`）增加 `我的工作台` 与 `我的项目` 导航链接；`ProjectHeader` 顶行面包屑更新为 `我的工作台 / 我的项目 / ...`。
- **数据与交互（设计决策：由实施方敲定）**：
  - 后端新增 `listMyWorkItems(actor, filters)`：仅查询当前登录用户在有效项目成员身份下、归属自己（`w.assignee_id = actor.userId`）、未归档且**不在已归档迭代中**（`w.iteration_id IS NULL OR i.archived_at IS NULL`）的工作项，跨项目严格隔离权限，避免历史归档迭代的旧事项污染个人待办。
  - 顶部 3 张 KPI 概览卡（`待处理`：`unstarted`、`进行中`：`started`、`已逾期 / 近 3 天到期`：非 `completed` 且 `due_date <= CURRENT_DATE + 3`）按**当前项目筛选范围**（全部可见项目或指定单个项目）独立聚合统计，不随下方的状态分段/仅看逾期/搜索词变动而归零。
  - 筛选栏：项目下拉、状态语义分段（`全部未完成` 默认 / `未开始` / `进行中` / `已完成`）、`仅看已逾期` 开关、标题/编号搜索，以及 `按项目分组 | 按截止日期` 切换。
  - 列表行支持**行内直接改状态**（严格遵循对应项目的状态流转规则与版本校验）以及点击标题直接滑出右侧详情抽屉。

#### C4. 迭代收口与未完成项结转（对齐 `p3-iteration-rollover.png`）

- **入口**：项目管理员在活跃迭代的工作台页头（`结束并结转` 按钮）与项目设置页迭代行（`结束并结转`）均可打开结转弹窗。
- **弹窗内容**：
  - 展示该迭代实时汇总：已完成数、未完成（待结转）数、整体完成率。
  - 展示全部未归档且非 `completed` 语义的工作项列表（默认全选，支持勾选调整）。
  - 目标范围三选一：已有未归档迭代（默认预选开始日期紧随其后的下一迭代）、`退回待办池`、或 `+ 快速新建下一迭代`（行内填名称/起止日期）。
  - 勾选框：`结转完成后立即归档「当前迭代」`（默认勾选）。
- **事务与审计口径**：
  - 新增 `rolloverIteration(actor, projectId, input)`：在单事务内锁定项目、源迭代、目标迭代（或先新建目标迭代）与全部选中的未完成工作项；复用 `moveItems` 同款迁移与事件写入逻辑（逐条写入 `kind='moved'`、共享 `change_id` 和 `occurred_at`），使原迭代保留 `moved_out` 历史、目标迭代/待办池记录 `moved_in` 历史；若勾选归档则在同事务将源迭代设为 `archived_at = clock_timestamp()`。
  - 若迭代内无未完成项，仍可直接确认归档迭代（不产生多余迁移事件）。

---

## 5. 留给实施者的裁量空间（Left to the Builder）

- CSS 文件拆分与类名组织（只要遵循 `.ws-*` / `.app-*` 令牌规范且不引入外部样式框架）。
- 服务端模块与 Server Action 文件拆分（如 `src/server/work-items/comments.ts`、`workflows.ts`、`custom-fields.ts`、`my-tasks.ts`）。
- 安全 Markdown 解析器的具体实现细节（正则/行级 AST 转 React 元素）。
- 表单草稿状态管理与客户端轻量 `localStorage` 键名规范（用于看板卡片字段开关）。
- 测试夹具组织方式与分阶段提交粒度。

---

## 6. 验收标准（分阶段门禁）

每个阶段（A / B / C）结束时均须通过：

1. `npm run db:migrate` 在干净数据库和从前一阶段升级的数据库上均无报错。
2. `npm run lint && npm run typecheck && npm run build` 全部通过。
3. 全部单元测试（`npm run test:unit`）、集成测试（`npm run test:integration`）与 Playwright E2E 测试（`npm run test:e2e`，覆盖新增核心用户旅程及 `1280×800` / `390×844` 零横向溢出检查）全部通过。
4. 原有 P0/P1/P2 核心链路（权限隔离、统计口径、变更摘要、CSV 防注入、只读 API 与 MCP 协议）零回归。

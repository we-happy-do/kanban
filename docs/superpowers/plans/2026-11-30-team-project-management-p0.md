# Team Project Management P0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为约 10 人的团队交付「待办排入迭代 → 分组表格和看板更新 → 按负责人统计 → AI 查证进度变化」的可部署 Web 应用。

**Architecture:** Next.js App Router 负责网页、JSON API 和 MCP 入口。服务端各领域模块共享 PostgreSQL 及授权服务；工作项写入与追加事件同事务提交。统计和历史查询独立于界面筛选，所有入口复用同一查询并由各自的授权身份约束。

**Tech Stack:** Node.js 24 LTS、npm、Next.js App Router、TypeScript、PostgreSQL 17、`pg`、`node-pg-migrate`、Zod、`@dnd-kit/core`、官方 MCP TypeScript SDK、Vitest、Playwright、Docker Compose；生产版本在任务 1 锁定。

**Spec:** [2026-11-30-team-project-management-p0-design.md](../specs/2026-11-30-team-project-management-p0-design.md)

## Global Constraints

- 一个团队工作区可有多个项目，各有独立成员和迭代。工作区管理员不因此获得工作项访问权；所有业务数据按项目授权。
- 任务、需求、缺陷共用状态流；不做节点流、自定义流转图、永久删除、自动结转或结算锁定。
- 三类状态语义固定且各有至少一个启用状态。工作项与迭代、状态及成员引用不能跨项目；工作项短编号不复用。
- 三级分组、按钮调序、只读 AI、CSV 导出；不做表格拖拽调序、Excel／Jira 导入、内置聊天、AI 写入或任意 SQL。
- 变更历史查询区间 `[from, to)`；增量事件不可由最新工作项反推。应用、JSON API、MCP、CSV 不维护独立数据副本。
- 中文界面，桌面表格优先；需提供键盘可用的状态菜单替代拖拽。配置 `APP_BASE_URL`，单机 HTTPS 部署，PostgreSQL 不向公网发布端口。
- 每个任务先跑反例再实现，集成测试使用真实测试库而非 SQLite；不要用生产连接执行测试。仅提交当前任务明确列出的文件；不修改已有的未追踪 `.vscode/`。

## Review Focus

- 两位管理员同时失去资格：最多一个请求成功，任何项目及工作区都不会失去最后一个管理员（任务 2）。
- 迁移与归档迭代同时发生：按取得锁的先后决定结果，无成功迁入已归档迭代，也无部分成功（任务 3）。
- 同时修改类型／负责人及状态后再次迁移：历史按事件前后快照归类，落在 `to` 的事件不计（任务 5）。
- CSV 中带前导空白的公式及包含引号、逗号、换行的标题：安全处理且仍能正确解析成一格（任务 4B）。
- 外部 AI 客户端持另一项目令牌探测已知任务／迭代 ID：拒绝访问且不泄露字段、记录或存在性（任务 7）。

---

## 文件职责与公共约定

- `db/migrations/`：按任务追加 SQL 迁移，不改已上线迁移；`src/server/db.ts`：连接、事务、测试连接；`src/server/contracts.ts`：公共 ID、范围、枚举、解析及错误。
- `src/server/{accounts,projects,work-items,views,reporting,integrations}/`：各领域自有查询和写操作。只允许在服务端引入 `pg`、会话和令牌代码。
- `src/app/`：路由和授权后的服务调用；`src/ui/`：客户端组件，不直接访问数据库。网页写操作用 Server Actions，动作内重新鉴权、解析参数，再调用领域服务。避免在页面或工具里重写 SQL。
- `tests/unit/`：纯数据行为；`tests/integration/`：真实 PostgreSQL；`tests/e2e/`：浏览器／端到端用户流程。测试夹具由 `tests/support/fixtures.ts` 管理，数据库经排他测试连接重置；集成用例不并行重置同库。
- 公共 TS 约定：`Id = string`（应用生成的 UUID）；`Scope = {kind:'backlog'} | {kind:'iteration'; iterationId:Id}`；`ItemType = 'task'|'requirement'|'defect'`；`TypeFilter = ItemType|'all'`；`StatusCategory = 'unstarted'|'started'|'completed'`；`Priority = 'low'|'normal'|'high'|'urgent'`；`DateRange = {from:string;to:string}`（显式偏移的 ISO 字符串）；`Page<T> = {items:T[]; nextCursor:string|null}`。
- `Actor = {kind:'user'; userId:Id} | {kind:'token'; tokenId:Id; projectId:Id}`，只能由认证层构造；业务入口收到 ID 后再鉴权，客户端传来的角色、项目或用户身份不可信。`DomainError(code)` 使用 `unauthenticated`、`not_found`（含越权 ID）、`forbidden`（已可见但不能操作）、`invalid`、`conflict`。公开 JSON 用 401／404／403／400／409 对应。默认分页 50、上限 200，以稳定排序和唯一 ID 续页，不允许来自其他作用域的游标。
- 共享测试命令：`npm run test:unit -- <文件>`；`npm run test:integration -- <文件>`；`npm run test:e2e -- <文件>`；目录全量复验省略文件名。测试环境脚本需明确 `TEST_DATABASE_URL`，拒绝与业务 URL 相同的数据库。

### 任务 1：初始化可验证的应用与 PostgreSQL

**Files:** `package.json`, `package-lock.json`, `src/app/{layout,page}.tsx`, `src/app/api/health/route.ts`, `src/server/{db,contracts}.ts`, `db/migrations/001_initial.sql`, `compose.dev.yaml`, `.env.example`, `.gitignore`, `tests/support/{fixtures,setup-db}.ts`, `tests/integration/bootstrap.test.ts`, `vitest.config.ts`, `playwright.config.ts`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`。

**Interfaces:** `db.query<T>(sql, params)`；`transaction<T>(run:(client:PoolClient)=>Promise<T>):Promise<T>`；`GET /api/health` 数据库可连接时返回 `{status:'ok'}`，不可连接时返回 503。不在健康端点公开连接详情。后续使用上节公共类型。

- [ ] 初始化 Next.js＋TypeScript 和上述测试命令；应用引导、数据库迁移和测试脚本纳入此可运行切片。预留 `lint`、`typecheck`、`build` 与 `db:migrate` 命令，提交 npm lockfile。
- [ ] 写 `migrates_empty_database_and_rolls_back_failed_transaction`：迁移在新库成功，事务写入后抛错，断言回滚前后的探针表行数相同；健康端点不回传 DSN。
- [ ] `docker compose -f compose.dev.yaml up -d postgres` 后执行 `npm run test:integration -- tests/integration/bootstrap.test.ts`，确认因连接／迁移实现缺失失败，而非容器未运行或未配置测试库。
- [ ] 实现 `db.ts`、迁移链、健康路由与测试重置；在事务的所有路径释放连接。开发 Compose 单独提供业务库与测试库，测试重置只运行在测试库。为 HTTP 集成测试配置独立端口和连接到测试库的 Next.js 进程；开发库和测试库均不使用生产凭据。
- [ ] 重跑 bootstrap 测试，再跑 `npm run typecheck && npm run build`，全部通过后提交 `chore: bootstrap project management app`。

### 任务 2：账户、项目与授权

**Files:** `db/migrations/002_accounts_projects.sql`, `src/server/accounts/{auth,passwords,admin}.ts`, `src/server/projects/access.ts`, `src/app/{login,change-password,admin}/`, `src/app/auth-actions.ts`, `scripts/bootstrap-admin.ts`, `package.json`, `tests/integration/access.test.ts`, `tests/e2e/access.spec.ts`。

**Interfaces:** `authenticate(sessionCookie:string):Promise<UserSession|null>`，会话含 `userId` 与 `mustChangePassword`；`requireBusinessActor(sessionCookie:string):Promise<Actor>`，未换密一律拒绝，不产生业务 `Actor`；`requireProject(actor:Actor,projectId:Id,permission:'read'|'write'|'admin'):Promise<void>`；`listVisibleProjects(actor:Actor):Promise<ProjectRef[]>`；`createProject(actor:Actor,input:{code:string;name:string;adminUserId:Id}):Promise<ProjectRef>`，其中 `ProjectRef={id:Id;code:string;name:string}`。另提供工作区管理元数据查询、账户初始化／重置、补位和成员维护动作；读取 AI 身份时只允许所属项目的 `read`。

- [ ] 写 `reset_and_disable_revoke_sessions`、`workspace_admin_can_replace_project_admin_but_cannot_read_items`、`concurrent_removals_preserve_last_admin`：断言临时凭据只可换密、重置后旧 cookie 失效、仅见项目与管理员元数据，两个并发降级请求至多成功一个。增加 `temporary_session_cannot_call_business_entrypoints_directly`（直接访问受保护页面、调用管理动作和请求导出均不可读写，只有换密、退出可用）；E2E 验证发放、强制换密和本地 HTTP 正常登录；真实 HTTPS 验证生产会话有 `Secure`。
- [ ] `npm run test:integration -- tests/integration/access.test.ts`，确认上述断言因授权／认证尚未实现而红。
- [ ] 实现账户与项目成员迁移和服务。用 Node `crypto.scrypt`（固定记录参数和随机盐）存密码，随机 opaque 会话／临时凭据仅存摘要，临时凭据有有效期、单次消费；Cookie 固定 `HttpOnly; SameSite=Lax; Path=/`；生产要求 `APP_BASE_URL` 为 HTTPS 并始终设置 `Secure`，不受容器内部 HTTP 或请求头影响，仅显式使用本地环回 HTTP 的开发／测试可不设 `Secure`。所有受保护页面、Server Actions 和会话型 Route Handlers 必须先通过 `requireBusinessActor`；换密限制不是 UI 重定向。错误登录做速率限制，所有写入经服务端认证与来源检查。对账户停用、成员移除和资格变更先锁工作区，再按项目 ID 锁项目；账户停用锁住其全部仍有效的项目成员关系涉及的项目，包括普通成员所在项目。成员关系变更与停用遵循同一锁序；锁内校验最后管理员不变量。账户提供必填的非空展示名，与登录标识／邮箱分开；成员退出保留身份引用与展示名。项目代号唯一且创建后不可改。
- [ ] 实现账户／项目管理 UI，注册 `npm run admin:bootstrap`；工作区管理员补位不自动成为另一项目的成员。项目管理并发校验同时保护工作区与所有受影响项目。执行 `npm run test:integration -- tests/integration/access.test.ts && npm run test:e2e -- tests/e2e/access.spec.ts`，通过后提交 `feat: add local accounts and project authorization`。

### 任务 3：迭代、工作项写入及历史事件

**Files:** `db/migrations/003_work_items.sql`, `src/server/work-items/{types,settings,commands,events}.ts`, `src/server/projects/access.ts`, `src/app/projects/[projectId]/{settings/page.tsx,page.tsx,actions.ts}`, `src/app/projects/[projectId]/items/[itemId]/page.tsx`, `tests/integration/work-items.test.ts`。

**Interfaces:** `WorkItem` 含 `id,projectId,number,title,description,type,statusId,statusCategory,assigneeId,priority,dueDate,scope,version,archivedAt,createdAt`；`WorkItemFields` 对应可编辑的 `title,description,type,statusId,assigneeId,priority,dueDate`。`createItem(actor, projectId, input: Partial<WorkItemFields> & {title:string;scope:Scope}):Promise<WorkItem>`；`editItem(actor, projectId, id, version:number, patch:Partial<WorkItemFields>):Promise<WorkItem>`；`archiveItem(actor,projectId,id,version):Promise<WorkItem>`；`restoreItem(actor,projectId,id,version,replacementStatusId?:Id):Promise<WorkItem>`；`moveItems(actor,projectId,input:{ids:Id[];source:Scope;target:Scope}):Promise<{moved:number}>`。设置层负责迭代增改归档、状态增改调序设默认与停用；读取端提供 `listIterations`、`listStatuses`、`getItem`。

- [ ] 写 `last_active_status_cannot_be_disabled_even_concurrently`、`moves_preserve_concurrent_title_edits`、`rejects_atomic_move_when_source_or_target_changes`、`optimistic_edit_rejects_stale_version`、`creation_in_completed_status_emits_only_created`、`restore_from_disabled_status_emits_restore_and_status`、`keeps_inactive_assignee_on_unrelated_edit_but_rejects_new_assignment`（省略负责人或提交与数据库现值相同的旧负责人时可改标题；改派给其他停用／退出成员失败；清空和改派给有效成员成功）、`assignment_after_member_deactivation_fails_under_shared_project_lock`（用双连接验证停用先提交则新指派失败；指派先提交则允许日后保留该历史负责人）。用两个项目验证跨项目 ID 不可引用、短编号单调且归档不复用；用两连接控制归档迭代与迁移先后，断言无部分更新。
- [ ] `npm run test:integration -- tests/integration/work-items.test.ts`，应因对应领域命令未实现为红。
- [ ] 编写数据库约束（主键与项目复合外键、计数器、事件索引）及服务。约定项目级写锁串行化状态、迭代与工作项写入，在其内按 ID 顺序锁工作项；这与任务 2 的成员停用／退出共用同一项目锁；取得锁后重查写权限及目标成员有效性。创建时非空负责人须有效；编辑只在负责人实际变更且新值非空时校验新负责人，比较数据库锁内现值而非客户端旧值，不因旧负责人停用阻塞无关字段编辑。创建项目同事务初始化三类默认状态和计数器；编号与状态版本不因别名更改。设置入口校验结束日期与归档限制，恢复可保留历史迭代。单项用版本乐观锁、批量校验源范围但不检查无关版本；拒绝重复 ID 及相同源／目标。追加事件保存 `created/status/assignee/type/moved/archived/restored`、前后快照、提交时间与变更标识；状态分类在读端映射完成及重开。除创建的空前快照外，明确区分 `backlog` 与无快照。
- [ ] 接入项目设置、基于 URL 的范围选择和直达详情；详情支持编辑、归档、恢复和状态重选，上次范围偏好由任务 4B 接入。重跑集成测试。通过后提交 `feat: add iterations work items and transactional history`。

### 任务 4A：分组表格与批量维护

**Files:** `src/server/views/queries.ts`, `src/ui/table/`, `src/app/projects/[projectId]/page.tsx`, `tests/unit/grouping.test.ts`, `tests/integration/table.test.ts`, `tests/e2e/table.spec.ts`。

**Interfaces:** `Filters={statusIds?:Id[];assignees?:Array<Id|'unassigned'>;types?:ItemType[];priorities?:Priority[]}`；`ViewConfig={filters:Filters;columns:ColumnKey[];sort:SortKey[];groupBy:GroupKey[];titlePinned:boolean}`，`GroupKey='status'|'assignee'|'type'|'priority'`；`queryTable(actor,projectId,scope,input:{config:ViewConfig;search?:string;archived?:boolean;cursor?:string}):Promise<TableResult>`，分组结果完整或 `{kind:'group_limit'}`。任务 4B 的导出与任务 6 的看板复用同一标题／编号搜索和筛选谓词。

- [ ] 写 `groups_filtered_rows_and_rejects_over_limit_without_truncation`（匹配 1,001 条返回 `group_limit`），断言同字段 OR、跨字段 AND、状态顺序及空组隐藏。浏览器测试三级分组、按钮调序、标题冻结、行内编辑后提示、归档恢复与选中项批量迁移。
- [ ] 分别运行 `npm run test:unit -- tests/unit/grouping.test.ts`、`npm run test:integration -- tests/integration/table.test.ts`、`npm run test:e2e -- tests/e2e/table.spec.ts`，确认缺失查询或界面导致失败。
- [ ] 实现统一参数化 SQL 谓词及文字通配符转义；平铺／归档分页、分组上限 1,000 项，超限提示收窄范围或切回平铺；排序用稳定 ID 兜底。提供临时表格配置、工具栏和批量操作，复用任务 3 命令；本任务不持久化视图。
- [ ] 重跑三份测试，通过后提交 `feat: add grouped tables and bulk editing`。

### 任务 4B：保存视图、范围偏好和 CSV

**Files:** `db/migrations/004_views_preferences.sql`, `src/server/views/{preferences,csv}.ts`, `src/ui/table/`, `src/app/projects/[projectId]/{page.tsx,view-actions.ts,export/route.ts}`, `tests/integration/views.test.ts`, `tests/e2e/views-export.spec.ts`。

**Interfaces:** 消费任务 4A 的 `ViewConfig` 及查询谓词；`resolveScope(actor,projectId,explicit?:Scope):Promise<Scope>`；`exportTableCsv(actor,projectId,scope,input:{config:ViewConfig;search?:string;archived?:boolean}):Promise<Response>`。`listViews/saveView/deleteView` 用稳定 ID，搜索词不进入视图配置。

- [ ] 写 `saved_filter_survives_status_rename`、`returns_to_backlog_if_remembered_iteration_is_archived`、`csv_neutralizes_formulas_and_round_trips_delimiters`（前导空白的 `=1+1`、带引号／逗号／换行文本）；E2E 断言别人的个人视图不可读，只有管理员可改团队视图，删除后回退，导出包含分页之外的授权匹配行。
- [ ] 分别运行 `npm run test:integration -- tests/integration/views.test.ts` 和 `npm run test:e2e -- tests/e2e/views-export.spec.ts`，确认因持久化和导出尚未实现而失败。
- [ ] 保存列、筛选、排序、分组与冻结配置；范围偏好按用户＋项目记录，显式 URL 仍可打开归档迭代。CSV 复用表格授权与谓词，按可见列输出匹配行，不受分页或折叠影响，遵循 RFC 4180 并中和公式样式文本。
- [ ] 重跑两份测试及 4A 的 `npm run test:e2e -- tests/e2e/table.spec.ts`，通过后提交 `feat: add saved views scope preferences and csv export`。

### 任务 5：成员快照、事件下钻和完整摘要

**Files:** `src/server/reporting/{types,members,changes,queries}.ts`, `src/ui/reporting/`, `src/app/projects/[projectId]/{page.tsx,stats/page.tsx,changes/page.tsx}`, `tests/integration/reporting.test.ts`, `tests/e2e/reporting.spec.ts`。

**Interfaces:** `getIterationMemberStats(actor,projectId,iterationId,type?:TypeFilter):Promise<MemberStats>`（默认 `task`）；`listMemberItems(actor,projectId,iterationId,input:{type:TypeFilter;assigneeId:Id|null;completedOnly:boolean;cursor?:string}):Promise<Page<WorkItem>>`；`listChanges(actor,projectId,scope,input:DateRange & {type?:TypeFilter;category?:ChangeCategory;cursor?:string}):Promise<Page<Change>>`（不传类型为 `all`）；`getIterationChangeSummary(actor,projectId,iterationId,input:DateRange & {type?:TypeFilter}):Promise<ChangeSummary>`（默认 `task`）。`ChangeCategory='completed'|'reopened'|'moved_in'|'moved_out'|'created'|'created_completed'`；无类别的列表也展示其他原始事件。摘要返回解析后的范围、时间、类型及每类 `{eventCount,distinctItemCount}`，没有分页字段。

- [ ] 写 `stats_default_to_tasks_and_match_drilldown`（零任务比例 `null`、未分配、已退出、归档排除）、`historical_summary_counts_repeat_completions_and_creation_separately`（同项两次完成→`2/1`；另项直接完成→新建即完成 `1/1`，流转完成不加一）、`same_timestamp_cursor_and_half_open_range`（不丢同时间不同事件，`to` 排除）、`uses_snapshot_type_and_scope_even_after_edit_and_move`（迁出用前值，其余后值；返回待办池迁出方向）。E2E 断言成员明细与报表一致，待办池没有统计但有历史。
- [ ] 运行 `npm run test:integration -- tests/integration/reporting.test.ts`，预计缺失统计／历史行为测试失败。
- [ ] 实现统计先从未归档工作项汇总，再合并有效成员、仍有工作项的旧成员及未分配行；比例返回比例数值或 `null`，展示层格式化。对 `listChanges` 和摘要共用事件分类与过滤 SQL：状态同类不算，完成/重开定义依 spec，迁出/迁入按查询范围展现同一事件，`created_completed` 为 `created` 子集；非迁移按提交后范围过滤。按 `(timestamp,id)` 续页，聚合不依赖分页。拒绝无显式时区及 `from >= to` 的日期。
- [ ] 接入网页统计和变更 Tab，显示范围与类型、用户本地时区和可点来源；执行 `npm run test:integration -- tests/integration/reporting.test.ts && npm run test:e2e -- tests/e2e/reporting.spec.ts`，通过后提交 `feat: add iteration stats and attributable change history`。

### 任务 6：与表格联动的看板

**Files:** `src/server/views/board.ts`, `src/ui/board/`, `src/app/projects/[projectId]/{page.tsx,actions.ts}`, `tests/unit/board.test.ts`, `tests/e2e/board.spec.ts`。

**Interfaces:** `queryBoard(actor,projectId,scope,input:{filters:Filters;search?:string;swimlanes:boolean}):Promise<BoardResult>`；`canDrop(source:{statusId:Id;laneId:string},target:{statusId:Id;laneId:string}):boolean`；拖动和菜单通过任务 3 的 `editItem` 仅改 `statusId`。

- [ ] 写 `ignores_only_status_filter_and_preserves_empty_active_columns`、`orders_cards_with_null_due_last_and_id_tiebreak`、`rejects_same_column_and_cross_lane_drops`。浏览器测试 `finishes_card_from_table_filtered_to_open_statuses`：切入显示提示，拖入完成列后仍看见卡片，切回表格完成项隐藏，成员统计和详情同步反映。
- [ ] 运行 `npm run test:unit -- tests/unit/board.test.ts && npm run test:e2e -- tests/e2e/board.spec.ts`，确认看板未接入导致失败。
- [ ] 实现状态列顺序、可选泳道及稳定排序（同优先级按到期日、创建时间升序、ID）；保留表格筛选状态但传给看板的谓词排除状态。看板和表格共享范围状态。卡片拖动失败回滚、提示并保留替代菜单，不修改负责人。
- [ ] 重跑上述命令，通过后提交 `feat: add shared-data kanban board`。

### 任务 7：只读 JSON、OpenAPI、MCP 与项目令牌

**Files:** `db/migrations/005_tokens.sql`, `src/server/integrations/{tokens,read-model,mcp}.ts`, `src/app/api/v1/[...path]/route.ts`, `src/app/api/mcp/route.ts`, `src/app/projects/[projectId]/settings/tokens/{page.tsx,actions.ts}`, `docs/api/openapi.yaml`, `docs/ai-integration.md`, `tests/integration/{tokens,api,mcp}.test.ts`。JSON 与 MCP 集成测试对任务 1 测试夹具管理的临时 Next.js 实例发请求，共用独立测试库。

**Interfaces:** `issueToken(userActor,projectId,input:{name:string;expiresAt:string}):Promise<{id:Id;secret:string}>`；`revokeToken(userActor,projectId,tokenId):Promise<void>`；`authenticateToken(secret:string):Promise<Actor|null>`。JSON GET `/api/v1/projects`、`/projects/:id/iterations`、`/projects/:id/items`、`/projects/:id/iterations/:iterationId/member-stats`、`/projects/:id/changes`、`/projects/:id/iterations/:iterationId/change-summary`（均在 `/api/v1` 下）。MCP 工具 `list_projects`, `list_iterations`, `list_items`, `get_iteration_member_stats`, `list_changes`, `get_iteration_change_summary` 共用 `read-model` 和领域查询；以显式 `projectId` 和 `scope` 校验参数。来源链接由 `APP_BASE_URL` 和授权详情路径生成，绝不由请求 `Host` 生成。

- [ ] 写 `project_can_rotate_named_tokens_without_showing_secret_again`（管理员换人后旧令牌仍读、现任可撤销、过期立即拒绝）；`api_and_mcp_have_same_redacted_report_and_history`（任务描述／邮箱／凭据不在响应，摘要无分页、同参数的单类来源可续页）；`rejects_cross_project_ids_without_existence_leak`（已知越权 ID 与不存在 ID 结果相同）。增加 `concurrent_mcp_requests_keep_authenticated_projects_isolated`（两项目令牌并发、交叉 ID 均不可见），`mcp_accepts_absent_origin_but_rejects_untrusted_origin`（无 Origin＋有效 Bearer 成功、无 Bearer 不成功、非信任 Origin 含 `null` 拒绝），以及已退出负责人仍返回展示名、不回退到邮箱或登录名。用官方客户端初始化、列工具及调用；断言 GET MCP 405，工具列表无写入，JSON POST 不提供写路由。
- [ ] 运行 `npm run test:integration -- tests/integration/tokens.test.ts tests/integration/api.test.ts tests/integration/mcp.test.ts`，确认预期失败。
- [ ] 实现高熵令牌、单次明文显示、列表仅元数据与摘要持久化；每次调用校验有效期和撤销，服务端构造身份。每个 MCP POST 构造独立 SDK server 和 transport，工具闭包仅捕获该请求已认证的 Actor；禁用会话 ID，不共享可变身份、处理器或 transport，请求结束释放实例。按协议处理初始化、通知和协议版本。无 `Origin` 的客户端允许通过 Origin 检查，但仍须 Bearer；显式 Origin 只接受与 `APP_BASE_URL` 同源，拒绝 `null` 与其他来源，不给通配 CORS。JSON 和 MCP 用显式字段白名单，返回 ID、范围、链接、审核允许的事件前后值及成员／负责人的公开展示名（含留存的已退出成员，不用登录名或邮箱兜底）。授权内项目可列待办池事件，选定迭代才可查统计和摘要。
- [ ] 完成 OpenAPI 与客户端示例，重跑三份集成测试，通过后提交 `feat: expose scoped read-only api and mcp integration`。

### 任务 8：单机部署及首批验收

**Files:** `Dockerfile`, `.dockerignore`, `compose.yaml`, `deploy/Caddyfile`, `scripts/{backup,restore}.sh`, `README.md`, `docs/deployment.md`, `tests/e2e/release.spec.ts`。

**Interfaces:** Compose 服务 `postgres`、一次性 `migrate`、`web`、HTTPS 反向代理；环境变量 `DATABASE_URL`（业务连接）、`TEST_DATABASE_URL`（仅测试）、`APP_BASE_URL`（外部 HTTPS URL）。初始化管理员通过 `npm run admin:bootstrap` 的受控部署命令，不使用默认账号密码；凭据通过受控输入传入，不写日志。应用健康路径 `/api/health`。

- [ ] 编写 `release.spec.ts`：以两项目、两迭代及已退出／未分配成员夹具走完设计稿 1–5，任务短编号贯穿表格、看板、详情与 AI 来源；至少一次在真实浏览器完成表格过滤后拖入完成列。添加可复跑的部署验收步骤：写一项，备份，重启后确认仍在，再将备份恢复到隔离测试实例并复核。
- [ ] 在生产形态验证命令 `docker compose config --quiet` 与 `docker compose up --build -d`；记录首次缺少完整部署时的失败，不把 Docker 不可用误认成测试通过。
- [ ] 实现多阶段 Docker 构建：`web` target 仅含非 root Next.js 运行时；`ops` target 来自同一版本源码，包含 SQL 文件、迁移执行器和管理员初始化命令所需依赖，由 Compose 的一次性 `migrate` 及受控初始化命令使用，不依赖 Web standalone 镜像中不存在的工具。等待 PostgreSQL 健康后迁移，迁移退出 0 才启动 Web；失败时 Web 不就绪。配置持久卷、HTTPS 反代及备份／恢复。受保护文档列首次初始化、升级迁移、备份复原与 AI 连接。生产默认不加载测试数据、不暴露数据库端口。恢复只针对明确目标、先备份且提示覆盖风险。
- [ ] 执行 `npm ci && npm run lint && npm run typecheck && npm run test:unit && npm run test:integration && npm run build && npm run test:e2e`，再验证空卷部署中 ops 镜像迁移成功且 Web 只在其后就绪，在真实 HTTPS 响应中检查会话 `Secure`，最后执行 Compose 重启和隔离恢复检查；逐条记录证据。全部满足后提交 `docs: ship deployment and verify p0 acceptance`。未验证外部飞书租户就不标记全量一比一对齐。

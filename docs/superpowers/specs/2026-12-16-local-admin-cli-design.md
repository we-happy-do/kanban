# TraceBoard 本地管理员 CLI（`npm run tb`）设计文档

> **日期**：2026-12-16
> **适用规模**：5–30 人小团队私有部署
> **设计哲学**：刚刚好（Just-Enough）——直连本地数据库、零远程写接口、100% 复用 `src/server/` 业务层，面向 OpenCode 等本机 AI Agent 的 computer use 场景优化。

---

## 1. 背景、意图与核心定位

在小团队私有部署场景下，团队管理员的日常高频操作是：

1. 将外部表格、文档或需求清单批量导入/更新到 TraceBoard 工作项表格，并执行各类表格级增删改查；
2. 创建与维护项目的全部设置（常规资料、迭代、状态列、成员、工作流与模板、自定义字段、内容模板、生命周期与只读令牌）。

这些操作均在**本机/私有服务器终端内由 OpenCode（本机 AI Agent）代为执行**，不需要对外开放远程写 API 或维护 MCP 协议层。因此，本方案构建一个专职业务数据与项目设置管理的本地管理员 CLI（`npm run tb`），与现有专职服务启停/数据库/TUI 的运维 CLI（`npm run cli`）职责分离、互补共存。

### 1.1 目标（Goals）

- **表格全量增删改查**：覆盖工作项的查询（筛选/搜索/排序/归档/自定义字段）、详情、新建（含父子层级与自定义字段）、编辑、批量更新、批量改父任务、跨迭代/Backlog 移动、归档/恢复、关联与阻塞依赖管理、已保存视图管理，以及 JSON/CSV 批量导入（含 `--dry-run` 与按编号 upsert）和导出。
- **项目设置 100% 覆盖**：覆盖项目设置页（`src/app/projects/[projectId]/settings/page.tsx` 及 `tokens/page.tsx`）的全部配置项——常规与生命周期（创建/克隆/更新/归档/恢复/删除）、迭代与结转（rollover）、状态列、成员与角色（含工作区账号查询）、工作流规则与模板、自定义字段与内置必填配置、内容模板、只读 API 令牌。
- **OpenCode 优先体验**：统一 `--json` 输出、确定性退出码、结构化错误对象、批量/高危操作 `--dry-run` 预览、人类可读标识自动解析（项目代号、任务编号 `PROJ-12`、状态名、迭代名、成员登录名/姓名），并配套精简的 `SKILL.md`。
- **架构与安全底线**：零远程网络暴露；100% 复用 `src/server/` 业务函数（事务、锁、权限与审计事件）；严格遵守 6 层单向依赖、单文件行数上限与测试库隔离保护。

### 1.2 非目标与反目标（Non-Goals & Anti-Goals）

- **不做 `.xlsx` 解析或交互式 TUI 向导**：OpenCode 可直接读取 Excel/飞书/Markdown 等任意源并转换为结构化 JSON 或标准 CSV 传入 CLI，不引入重型电子表格解析依赖。
- **不暴露任何远程 HTTP 写接口或 MCP 服务**：`/api/v1/*` 保持只读冻结，写能力仅存在于本地终端。
- **不替代或删除 `npm run cli`**：`npm run cli` 继续负责本地一键启动 TUI、PostgreSQL/Next.js 服务启停、初始管理员密码重置与 `test seed|check-invariants`。
- **反目标**：禁止绕过 `src/server/` 直接手写 `INSERT/UPDATE/DELETE` 业务 SQL（除 CLI 启动阶段读取管理员账号解析 `Actor` 外）；禁止对重名状态/迭代/成员做静默猜测。

---

## 2. 架构方案对比（Approaches）

| 维度                | 方案 A（已选定）：独立业务 CLI `npm run tb`                                     | 方案 B（已否决）：并入 `npm run cli` 子命令树                      |
| :------------------ | :------------------------------------------------------------------------------ | :----------------------------------------------------------------- |
| **入口与职责**      | `npm run cli` 管服务/数据库/TUI 运维；`npm run tb` 专管业务数据与项目设置       | 单一 `npm run cli` 承载全部运维 + 业务命令                         |
| **OpenCode 友好度** | `--help` 仅暴露业务资源与动作，短命令、零运维噪音、避免 Agent 误触启停/删库命令 | `--help` 混杂 `launch/server/db/tui` 参数，易干扰 Agent 决策       |
| **可维护性**        | 按资源拆分为 `scripts/tb/*` 小模块，自然满足单文件行数约束                      | `scripts/cli.ts` 已近 600 行且强耦合运维选项解析，继续膨胀难以维护 |
| **取舍**            | 仓库存在两个清晰分工的 CLI 入口                                                 | 入口唯一但内部耦合重                                               |

**结论**：采用 **方案 A**，保留 `npm run cli`，新增 `npm run tb`（`scripts/tb.ts` + `scripts/tb/*`）及 OpenCode 技能文档 `docs/skills/traceboard-cli/SKILL.md`。

---

## 3. 运行时模型、鉴权与环境隔离

### 3.1 数据库连接与优雅退出

- **目标数据库解析优先级（防误写铁律）**：
  1. 显式传入 `--target test`：**最高优先级，强制覆盖任何已导出的 `DATABASE_URL`**，仅连接 `TEST_DATABASE_URL`（未设置时回退 `127.0.0.1:55433/kanban_test`），并强制校验主机与库名满足本地测试库白名单，杜绝误写业务库；
  2. 默认业务库模式（未传 `--target` 或 `--target dev`）：优先使用进程环境变量 `DATABASE_URL`；若未设置，则解析仓库根目录 `.env` 中的 `DATABASE_URL`（完整支持私有部署自定义主机/端口/账号/库名，不套用 `scripts/cli/db.ts` 仅限 `.env.example` 的开发库白名单）；若 `.env` 亦不存在，再回退读取 `.env.example` 中的 `DATABASE_URL`。
- 在 `src/server/db.ts` 新增导出 `closeDb(): Promise<void>`（安全关闭单例 `pool` 并重置引用），CLI 主入口在 `finally` 中调用 `closeDb()`，确保命令执行完立即退出不挂起。

### 3.2 本地管理员身份（`Actor` 解析）

- 所有 `src/server/` 业务函数均要求传入 `Actor`（`{ kind: 'user', id, login, name, ... }`）。
- 解析优先级：
  1. 显式 `--as <login>` 参数；
  2. 环境变量 `TB_ACTOR`；
  3. 自动查找 `accounts` 表中处于活跃状态（`disabled_at is null`）的工作区管理员：
     - 若存在 `login = 'admin'` 的活跃管理员则默认选用；
     - 否则若存在唯一活跃工作区管理员则选用；
     - 否则报错并提示通过 `--as <login>` 指定。
- 若指定的账号不存在、已停用或不是有效账号，立即以 `AUTH_ERROR` 退出，不执行任何写入。
- **权限行为**：所有操作依然经过 `src/server/` 的 `requireProject` / `requireWorkspaceAdmin` / 事务锁校验；若调用的是工作区级操作（如建项目、查全员账号），要求所选 `Actor` 为工作区管理员；若调用的是项目设置操作，要求为该项目管理员（或工作区管理员通过项目成员身份操作，若需操作某个非成员项目，OpenCode 可先用工作区管理员执行项目成员补充或切换 `--as`）。

### 3.3 全局约定（Agent 优先契约）

- **全局参数**：
  - `--json`：输出纯 JSON 到 `stdout`（无彩色转义码、无额外日志）；默认输出紧凑人类可读摘要，OpenCode 技能文档约定始终加 `--json`。
  - `--as <login>`：指定执行身份。
  - `--target <dev|test>`：选择目标数据库（默认 `dev`）。
  - `--dry-run`：适用于批量导入（`items import`）、批量更新（`items bulk-update`）、迭代结转（`settings iterations rollover`）、应用工作流模板（`settings workflow templates apply`）和删除项目（`projects delete`）。
  - `--input <path>` / `--stdin`：凡复杂结构载荷（如批量导入、自定义字段选项、工作流流转矩阵、视图配置）均支持从 JSON 文件路径或 `-`（stdin）读取，避免 Shell 转义地狱。
- **结构化输出与退出码**：
  - 成功（退出码 `0`）：`{ "ok": true, "command": "...", "dryRun": false, "data": ... }`
  - 参数/校验/业务错误（退出码 `1`）：`{ "ok": false, "error": { "code": "INVALID_INPUT | NOT_FOUND | AMBIGUOUS | CONFLICT | FORBIDDEN | AUTH_ERROR | INTERNAL", "message": "...", "details": ... } }`
  - 批量导入局部失败：默认采用**预校验全通过再写入（all-or-nothing 预检）**，在写入前逐行校验并汇总所有行错误（含行号与字段名）一次性返回，避免导入一半留脏数据；仅在显式传 `--continue-on-error` 时允许跳过错误行并输出 `succeeded` / `failed` 明细。

### 3.4 人类可读标识解析器（`scripts/tb/resolve.ts`）

所有接受 `--project`、`--item`、`--scope`、`--status`、`--assignee`、`--iteration`、`--parent`、`--field` 的命令均支持**UUID 或可读名**自动解析：

- **项目**：UUID 或项目代号 `code`（大小写不敏感匹配，数据库 `code` 唯一）。
- **工作项**：UUID、完整编号 `PROJ-12` 或纯数字 `12`（在已指定项目上下文下）。
- **范围（`--scope`）**：`backlog`、迭代 UUID、或迭代名称（精确匹配；若重名则报 `AMBIGUOUS` 并列出候选 ID）。
- **状态**：UUID 或状态名（支持当前项目中文名及内置英文别名，精确匹配；重名报 `AMBIGUOUS`）。
- **负责人**：`none` / `unassigned` / `""`（清空负责人）、UUID、登录名 `login` 或显示名 `name`（重名报 `AMBIGUOUS`）。
- **自定义字段**：UUID、字段 key 或字段显示名 `name`（精确匹配，重名报 `AMBIGUOUS`）。

---

## 4. 命令体系总览

所有命令统一通过 `npm run tb -- <resource> <action> [options]` 调用。

### 4.1 工作区账号辅助（用于成员配置与负责人解析）

| 命令                                                            | 复用业务函数            | 说明                                      |
| :-------------------------------------------------------------- | :---------------------- | :---------------------------------------- |
| `tb accounts list`                                              | `listWorkspaceAccounts` | 列出所有账号（id/login/name/role/active） |
| `tb accounts create --login <l> --name <n> [--workspace-admin]` | `createAccount`         | 创建团队成员账号（返回初始临时密码）      |

### 4.2 项目生命周期与常规设置（`tb projects`）

| 命令                                                                                                                                                        | 复用业务函数                                    | 说明                                                           |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------- | :------------------------------------------------------------- |
| `tb projects list [--include-archived]`                                                                                                                     | `listVisibleProjects` / `listWorkspaceProjects` | 列出项目（含 id/code/name/archivedAt）                         |
| `tb projects get --project <p>`                                                                                                                             | `getProject` + `loadProjectWorkspaceMeta`       | 查看项目完整概况与当前设置摘要                                 |
| `tb projects create --code <c> --name <n> [--description <d>] [--color <c>] [--admin <user>] [--template <id>] [--clone-from <p>] [--clone-options <json>]` | `createProject`                                 | 新建或从模板/已有项目克隆创建项目                              |
| `tb projects update --project <p> [--name <n>] [--description <d>] [--color <c\|none>]`                                                                     | `updateProjectProfile`                          | 修改项目常规资料（项目 `code` 依领域规则创建后不可变）         |
| `tb projects set-admin --project <p> --user <ref>`                                                                                                          | `updateWorkspaceProjectAdmin`                   | 工作区管理员指定或移交项目管理员                               |
| `tb projects archive --project <p>`                                                                                                                         | `setProjectArchived(..., true)`                 | 归档项目                                                       |
| `tb projects unarchive --project <p>`                                                                                                                       | `setProjectArchived(..., false)`                | 恢复已归档项目                                                 |
| `tb projects delete --project <p> [--dry-run] [--confirm-code <code>]`                                                                                      | `getProjectDeletionSummary` / `deleteProject`   | 预览删除影响摘要；真实删除必须传 `--confirm-code` 匹配项目代号 |

### 4.3 表格与工作项全量增删改查（`tb items` / `tb links` / `tb views`）

| 命令                                                                                                                                                                                                                                                                                                                                 | 复用业务函数                                          | 说明                                                         |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------- | :----------------------------------------------------------- |
| `tb items list --project <p> [--scope <backlog\|iter\|all>] [--search <q>] [--type <t>] [--status <s>] [--assignee <a>] [--priority <p>] [--archived] [--sort <col:asc\|desc>] [--limit <n>]`                                                                                                                                        | `allMatchingRows` / `queryTable` + `listCustomFields` | 表格全量查询（含自定义字段值与父子信息）                     |
| `tb items get --project <p> --item <ref>`                                                                                                                                                                                                                                                                                            | `getItemDetail`                                       | 获取工作项完整详情（含自定义字段、子任务、关联依赖、版本号） |
| `tb items create --project <p> [--scope <backlog\|iter>] --title <t> [--type task\|requirement\|defect] [--status <s>] [--assignee <a>] [--priority low\|normal\|high\|urgent] [--start-date YYYY-MM-DD] [--due-date YYYY-MM-DD] [--estimate-days <n>] [--parent <ref>] [--description <md>] [--fields <json>] [--input <json\|->] ` | `createItem`                                          | 单条新建工作项（支持命令行参数或 JSON 载荷）                 |
| `tb items update --project <p> --item <ref> [同上可变字段，支持显式 null/none 清空] [--version <n>] [--input <json\|->]`                                                                                                                                                                                                             | `editItem`                                            | 单条编辑工作项（未传 `--version` 时自动读取当前版本）        |
| `tb items bulk-update --project <p> --items <ref1,ref2,...> --op <json\|-> [--dry-run]`                                                                                                                                                                                                                                              | `bulkUpdateItems`                                     | 批量更新状态/负责人/优先级/类型/日期/预估/自定义字段         |
| `tb items move --project <p> --items <ref1,ref2,...> --to <backlog\|iter>`                                                                                                                                                                                                                                                           | `moveItems`                                           | 批量跨迭代/Backlog 移动工作项                                |
| `tb items reparent --project <p> --items <ref1,ref2,...> --parent <ref\|none>`                                                                                                                                                                                                                                                       | `bulkReparentItems`                                   | 批量调整或清除父任务                                         |
| `tb items archive --project <p> --item <ref>`                                                                                                                                                                                                                                                                                        | `archiveItem`                                         | 归档工作项（工作项采用归档而非物理删除）                     |
| `tb items restore --project <p> --item <ref>`                                                                                                                                                                                                                                                                                        | `restoreItem`                                         | 恢复已归档工作项                                             |
| `tb items import --project <p> [--scope <backlog\|iter>] --file <path\|-> [--format auto\|json\|csv] [--mode upsert\|create-only\|update-only] [--dry-run] [--continue-on-error]`                                                                                                                                                    | `createItem` / `editItem` / `moveItems`               | 批量导入表格数据（详见第 5 节）                              |
| `tb items export --project <p> [--scope <backlog\|iter>] [--format json\|csv] [--archived] [--search <q>] [--out <path>]`                                                                                                                                                                                                            | `exportTableCsv` / `allMatchingRows`                  | 导出表格数据为标准 CSV（与前端导出同源）或 JSON              |
| `tb links list --project <p> --item <ref>`                                                                                                                                                                                                                                                                                           | `listItemLinks`                                       | 查看工作项关联与阻塞依赖                                     |
| `tb links create --project <p> --from <ref> --to <ref> --type <blocks\|relates_to>`                                                                                                                                                                                                                                                  | `createWorkItemLink`                                  | 创建工作项关联或阻塞关系                                     |
| `tb links delete --project <p> --item <ref> --link-id <id>`                                                                                                                                                                                                                                                                          | `deleteWorkItemLink`                                  | 删除工作项关联关系                                           |
| `tb views list --project <p>`                                                                                                                                                                                                                                                                                                        | `listViews`                                           | 列出项目已保存表格视图                                       |
| `tb views save --project <p> --input <json\|->`                                                                                                                                                                                                                                                                                      | `saveView`                                            | 新建或更新已保存表格视图（含列、排序、分组、过滤配置）       |
| `tb views delete --project <p> --view-id <id>`                                                                                                                                                                                                                                                                                       | `deleteView`                                          | 删除已保存视图                                               |

### 4.4 项目设置全量管理（`tb settings`）

严格 1:1 映射 `src/app/projects/[projectId]/settings/page.tsx` 与 `tokens/page.tsx` 的全部面板：

| 板块           | 命令                                                                                                                                                                                                                     | 复用业务函数                                                                                                          |
| :------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- |
| **总览导出**   | `tb settings show --project <p>`                                                                                                                                                                                         | `loadProjectWorkspaceMeta` + `listWorkflowTemplates` + `listTokens`（一次性输出全部设置快照，方便 OpenCode 先读后改） |
| **迭代**       | `tb settings iterations list --project <p>`                                                                                                                                                                              | `listIterations`                                                                                                      |
|                | `tb settings iterations save --project <p> [--id <iter>] --name <n> --start-date YYYY-MM-DD --end-date YYYY-MM-DD`                                                                                                       | `saveIteration`                                                                                                       |
|                | `tb settings iterations archive --project <p> --id <iter>` / `unarchive`                                                                                                                                                 | `setIterationArchived`                                                                                                |
|                | `tb settings iterations rollover --project <p> --from <iter> (--to <backlog\|iter> \| --to-new-name <n> --to-new-start-date YYYY-MM-DD --to-new-end-date YYYY-MM-DD) [--item-ids <refs>] [--archive-source] [--dry-run]` | `getRolloverPreview` / `rolloverIteration`                                                                            | 未传 `--item-ids` 时默认结转源迭代全部未完成项；`--archive-source` 默认 `false`（显式传入才归档源迭代） |
| **状态列**     | `tb settings statuses list --project <p>`                                                                                                                                                                                | `listStatuses`                                                                                                        |
|                | `tb settings statuses save --project <p> [--id <status>] --name <n> --category <unstarted\|started\|completed> [--color <c>] [--types <task,requirement,defect>]`                                                        | `saveStatus`                                                                                                          |
|                | `tb settings statuses enable / disable --project <p> --id <status>`                                                                                                                                                      | `setStatusEnabled`                                                                                                    |
|                | `tb settings statuses set-default --project <p> --id <status>`                                                                                                                                                           | `setDefaultStatus`                                                                                                    |
|                | `tb settings statuses reorder --project <p> --order <s1,s2,s3,...>`                                                                                                                                                      | `reorderStatuses`                                                                                                     |
| **成员**       | `tb settings members list --project <p>`                                                                                                                                                                                 | `listProjectMembers`                                                                                                  |
|                | `tb settings members add --project <p> --user <login>`                                                                                                                                                                   | `addProjectMember`                                                                                                    |
|                | `tb settings members set-role --project <p> --user <ref> --role <admin\|member>`                                                                                                                                         | `setProjectMembership`                                                                                                |
|                | `tb settings members remove --project <p> --user <ref>`                                                                                                                                                                  | `setProjectMembership(..., null)`                                                                                     |
|                | `tb settings members supplement-admin --project <p> --user <ref>`                                                                                                                                                        | `supplementProjectAdmin`（工作区管理员补位进入非成员项目）                                                            |
| **工作流**     | `tb settings workflow show --project <p>`                                                                                                                                                                                | `getProjectWorkflowConfig`                                                                                            |
|                | `tb settings workflow set-default --project <p> --type <task\|requirement\|defect> --status <s>`                                                                                                                         | `setTypeDefaultStatus`                                                                                                |
|                | `tb settings workflow save-rules --project <p> --input <json\|->`                                                                                                                                                        | `saveWorkflowRules`                                                                                                   |
|                | `tb settings workflow templates list --project <p>`                                                                                                                                                                      | `listWorkflowTemplates`                                                                                               |
|                | `tb settings workflow templates create / update / delete`                                                                                                                                                                | `saveWorkflowTemplate` / `updateWorkflowTemplate` / `deleteWorkflowTemplate`                                          |
|                | `tb settings workflow templates apply --project <p> --template-id <id> [--dry-run]`                                                                                                                                      | `previewApplyWorkflowTemplate` / `applyWorkflowTemplate`                                                              |
| **自定义字段** | `tb settings fields list --project <p>`                                                                                                                                                                                  | `listCustomFields`                                                                                                    |
|                | `tb settings fields save --project <p> --input <json\|->`                                                                                                                                                                | `saveCustomField`                                                                                                     |
|                | `tb settings fields reorder --project <p> --order <f1,f2,...>`                                                                                                                                                           | `reorderCustomFields`                                                                                                 |
|                | `tb settings fields set-required-builtins --project <p> --fields <comma-list>`                                                                                                                                           | `saveRequiredBuiltinFields`                                                                                           |
| **内容模板**   | `tb settings templates list --project <p>`                                                                                                                                                                               | `listProjectItemTemplates`                                                                                            |
|                | `tb settings templates set --project <p> --type <task\|requirement\|defect> (--body <md> \| --file <path\|->)`                                                                                                           | `saveProjectItemTemplate`                                                                                             |
| **只读令牌**   | `tb settings tokens list --project <p>`                                                                                                                                                                                  | `listTokens`                                                                                                          |
|                | `tb settings tokens create --project <p> --name <n> [--allow-comments] [--expires-in-days <n>]`                                                                                                                          | `issueToken`                                                                                                          |
|                | `tb settings tokens revoke --project <p> --id <tokenId>`                                                                                                                                                                 | `revokeToken`                                                                                                         |

---

## 5. 表格批量导入契约（`tb items import`）

### 5.1 输入格式

1. **JSON（推荐，OpenCode 首选）**：数组 `[ { ... }, ... ]` 或对象 `{ "items": [ ... ] }`，支持从文件路径或 `--file -`（stdin）读入。
2. **CSV（标准 RFC 4180，零第三方依赖手写解析器，支持 UTF-8 BOM、引号内逗号与换行）**：
   - 兼容中文列头（与 `src/server/views/csv.ts` 导出完全对齐：`编号`、`标题`、`状态`、`负责人`、`类型`、`优先级`、`计划开始`、`截止日期`、`预估人天`、`迭代`、`父任务`、`描述` + 任意自定义字段名）以及英文列头（`number`/`key`、`title`、`status`、`assignee`、`type`、`priority`、`startDate`、`dueDate`、`estimateDays`、`scope`/`iteration`、`parent`、`description` + 自定义字段 key/name）。
   - 自动剥离导出 CSV 防公式注入的前导单引号（仅当位于单元格开头且后接 `= + - @` 等触发符时，与 `csv.ts` 对称）。

### 5.2 字段语义与 Upsert 规则

- **新建 vs 更新判定（`--mode upsert`，默认）**：
  - 行中包含 `id` 或 `number`/`key`（如 `PROJ-12` 或 `12`）→ 定位已有工作项并调用 `editItem`（若同时指定了不同的 `scope`/`iteration`，同步调用 `moveItems`）；
  - 行中无 `id`/`number`/`key` → 调用 `createItem` 新建。
  - `--mode create-only`：忽略或拒绝带编号的行；`--mode update-only`：无编号或编号不存在直接报错。
- **父子层级导入顺序**：
  - 支持在同一批 JSON/CSV 中先建父任务、后建子任务：允许使用行内临时键 `ref`（如 `"ref": "epic-1"`）并在子任务中用 `"parentRef": "epic-1"` 引用；同时支持直接用已有工作项编号（如 `"parent": "PROJ-10"`）。
  - 导入执行前做拓扑排序与环检测：检测到环或未知 `parentRef` 时在预检阶段即报错。
- **两阶段预检 + 真正单事务原子写入（Dry-run & 安全写入）**：
  - 第一阶段（预检，零写入）：解析全部行、解析所有可读名（状态/负责人/迭代/父任务/自定义字段及选项）、校验字段类型与必填约束、检测父子引用环，生成结构化计划摘要：`{ total, toCreate, toUpdate, errors: [{ row, field, message }] }`。
  - `--dry-run` 时直接输出该摘要并返回退出码 `0`（有错误时返回 `1`）。
  - **默认原子模式**：预检存在任何错误即零写入退出 `1`；预检通过后，在**单个 `withProjectWriteTx` 事务**内按拓扑序调用 `createItemInTx` / `editItemInTx` / `moveItemsInTx`（`moveItemsInTx` 已存在，`createItemInTx` / `editItemInTx` 从 `src/server/work-items/commands.ts` 轻量抽出，原 `createItem` / `editItem` 直接委托，零行为变化）。任一行触发服务端业务规则（如工作流流转限制、父任务工时约束）时整体回滚，确保绝不留半截脏数据。
  - **`--continue-on-error` 模式**：显式开启时跳过单行错误，按拓扑序逐条独立事务执行，最终返回 `{ succeeded, failed }` 明细。

---

## 6. 代码组织与仓库规范对齐

### 6.1 目录结构

所有新增 CLI 脚本均位于 `scripts/` 下，不反向污染 `src/` 分层；对 `src/` 仅做两处极小、纯增量改动：

1. `src/server/db.ts` 导出 `closeDb()` 供 CLI 优雅退出；
2. `src/server/work-items/commands.ts` 轻量抽出 `createItemInTx` / `editItemInTx`（与已有 `moveItemsInTx` 一致）以支持单事务原子批量导入，原 `createItem` / `editItem` 保持原签名与零行为变化。

```text
scripts/
  tb.ts                       # 入口：参数解析、全局选项、错误格式化、closeDb 清理
  tb/
    types.ts                  # CliResult、TbError、全局上下文类型
    runtime.ts                # DATABASE_URL / --target 解析、Actor 解析、stdin/文件读取
    resolve.ts                # 项目/工作项/迭代/状态/成员/自定义字段可读名解析器
    csv.ts                    # 零依赖 RFC 4180 CSV 解析器与列头映射
    import-items.ts           # 两阶段预检、拓扑排序与批量导入执行器
    cmd-accounts.ts           # accounts 子命令
    cmd-projects.ts           # projects 子命令
    cmd-items.ts              # items / links / views 子命令
    cmd-settings-core.ts      # settings show / iterations / statuses / members / tokens
    cmd-settings-advanced.ts  # settings workflow / fields / templates
docs/
  skills/
    traceboard-cli/
      SKILL.md                # 面向 OpenCode 的精简使用手册与工作流约定
```

- 每个模块保持精简（远低于 500 行上限），且可独立被 Vitest 单元测试与集成测试直接调用（注入自定义 `stdout`/`stderr`/`stdin`，无需反复起子进程）。
- `package.json` 新增脚本：`"tb": "tsx scripts/tb.ts"`。

### 6.2 留给实现者决定的细节（Left to the Builder）

- 命令行 flag 解析的具体内部工具函数实现（延续仓库零额外 CLI 框架依赖风格，不使用 `commander`/`yargs` 以保持轻量）。
- 非 `--json` 模式下的人类可读终端排版细节。
- 测试用例的数据构造与断言组织方式（单元测试覆盖 CSV 解析、参数解析、可读名歧义报错、拓扑排序与环检测；集成测试直连 `kanban_test` 覆盖端到端导入、CRUD 与全量项目设置修改）。

---

## 7. 验证与验收标准

本改动不涉及前端 UI/样式改动，属于高可信后端写入与脚本能力，按仓库风险分级执行以下验收：

1. **单元测试**：覆盖 CSV 解析（含 BOM、引号换行、防注入单引号还原）、可读名解析与重名 `AMBIGUOUS` 保护、导入预检与父子环检测、参数解析与退出码语义。
2. **集成测试（`kanban_test`）**：端到端验证：
   - `tb projects` 全生命周期（创建、克隆、更新、归档、恢复、删除预览与 `--confirm-code` 校验）；
   - `tb items` 全量 CRUD、`bulk-update`、`move`、`reparent`、`archive`/`restore`、`links`、`views`；
   - `tb items import`（JSON & CSV、`--dry-run`、父子 `parentRef` 拓扑导入、按 `PROJ-N` upsert、预检失败零写入）与 `export`；
   - `tb settings` 全部 8 个板块（迭代与 rollover、状态列启停/默认/排序、成员增改移、工作流规则与模板应用、自定义字段与必填内置字段、内容模板、只读令牌）；
   - 权限与安全底线（禁止绕过 `src/server/`、禁止移除最后一位有效管理员、停用账号无法作为 `--as` 执行）。
3. **仓库门禁**：`npm run check`、`npm run test:integration`、`npm run check:pr-commits` 全部通过。

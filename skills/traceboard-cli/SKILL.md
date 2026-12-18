---
name: traceboard-cli
description: Use when managing TraceBoard projects, querying cross-project tasks/reports, syncing external requirements/issues by externalKey, or notifying assignees via standalone `skills/traceboard-cli/tb.mjs` over LAN/HTTPS or host-local `npm run tb` (OpenCode / agent CLI).
---

# TraceBoard 独立客户端与业务 CLI（`tb.mjs`）操作手册

本技能专供本机或内网编码 Agent（如 OpenCode）通过终端安全检索、同步与管理 TraceBoard 全工作区业务数据与项目设置。默认采用**零依赖独立客户端（方案 B）**：

- **默认第一公民调用（`node <skill目录>/tb.mjs ... --json`）**：纯 Node.js 24 ESM 单文件客户端，零 npm 依赖，**无需克隆代码库或执行 `npm install`**。仅需将 `skills/traceboard-cli/` 目录（含 `SKILL.md` 与 `tb.mjs`）复制到任意机器，经 `POST /api/tb` 远程执行；可设置 `alias tb="node <skill目录>/tb.mjs"` 或软链到 `PATH` 后直接运行 `tb ... --json`。`--file`、`--input`、`--op`、`--clone-options`、`items create|update --fields` 与 `--out` 均自动在客户端本机读写文件并桥接传输（单次请求体上限 `5 MiB`，HTTP 超时 `30s`）。
- **部署机本地直连模式（`npm run tb -- --local ... --json`）**：仅在服务端部署机仓库内直连 PostgreSQL 时使用（或传入 `--as <login>` / `--target test`）。`tb.mjs` 传入 `--local` / `--target` / `--as` 会明确拒绝并提示改用部署机仓库内的 `npm run tb`。

## 0. 首次配置与全局令牌连接

OpenCode 默认使用**工作区全局令牌**（签发后对工作区**全部项目**生效，无需逐项目维护档案）：

1. **检查本机是否已有远程配置**：
   ```bash
   node <skill目录>/tb.mjs config show --json
   ```
2. **向工作区管理员索取服务地址与全局令牌**：
   - **服务地址**：内网 IP+端口（如 `http://192.168.1.10:3000`）或 HTTPS 地址（如 `https://tb.lan`）；
   - **全局令牌**：由工作区管理员在 Web「**工作区管理 → 全局令牌**」（`/admin?section=tokens`）签发（可选 `仅读` 或 `读写`，如需读取工作项评论须勾选「允许读取评论」；部署机也可本地运行 `npm run tb -- --local tokens create --name "OpenCode" --scope read_write --allow-comments --json`）。
3. **一次配置默认档案**（配置文件落盘在 `~/.config/traceboard/tb.json`，`0600` 权限，可用 `TB_CONFIG` / `XDG_CONFIG_HOME` 覆盖；**禁止在日志或回复中明文回显完整令牌**）：
   ```bash
   # 方式 A：传完整 URL（推荐）
   node <skill目录>/tb.mjs config set --profile default --url https://tb.lan --token "<SECRET>" --default --json

   # 方式 B：传内网 IP + 端口（默认 http，HTTPS 加 --protocol https）
   node <skill目录>/tb.mjs config set --profile default --host 192.168.1.10 --port 3000 --token "<SECRET>" --default --json
   ```
   （临时连接或 CI/脚本场景也可不写配置文件，直接通过环境变量 `TB_URL` + `TB_TOKEN` 或 `--url` + `--token` 指定。）
4. **验证连通性与全局权限**：
   ```bash
   node <skill目录>/tb.mjs projects list --json
   node <skill目录>/tb.mjs accounts list --json
   ```
5. **多环境切换与旧单项目令牌兼容**：
   ```bash
   # 如需连接测试服/正式服等多套环境，可切换档案
   node <skill目录>/tb.mjs --profile staging projects list --json
   node <skill目录>/tb.mjs config use --profile staging --json
   node <skill目录>/tb.mjs config remove --profile staging --json
   ```
   - 若用户提供的是旧版「项目设置 → 项目令牌」（单项目 `project_tokens`），仍可配置并访问 `POST /api/tb`，但仅限操作绑定项目（不可跨项目查询，且禁止 `accounts list`、`reports workload`、`projects create`、`--projects` 与 `--shared` 工作流模板）。
6. **常见错误码处理**：
   - `AUTH_ERROR`（401）：令牌无效、已过期或已吊销，请管理员重新签发并用 `config set` 更新；
   - `FORBIDDEN`（403）：仅读令牌执行了写命令、未开启 `allowComments` 却读取评论、签发令牌的管理员已被停用/撤销管理员权限，或旧单项目令牌跨项目访问；
   - `CONFLICT`（409）：`items import` 匹配到已归档工作项的 `externalKey`、乐观锁版本冲突或项目内 `externalKey` 唯一冲突；
   - `INTERNAL`：网络不可达、超时或反向代理返回非 JSON 响应，检查内网地址连通性。

## 1. 调用约定与权限边界

- **始终加 `--json`**：确保 stdout 为纯 JSON，退出码固定为 `0`（成功）或 `1`（失败）：
  - 成功：`{ "ok": true, "command": "...", "dryRun": false, "data": ... }`
  - 失败：`{ "ok": false, "error": { "code": "...", "message": "...", "details": ... } }`
- **先查后改，高危预演**：先 `projects list` / `settings show` 确认标识 → 批量导入、批量更新、迭代结转、应用工作流模板先加 `--dry-run` 预演 → 正式写入后查询复核。
- **人类可读标识**：
  - `--project` 支持项目代号（如 `PROJ`）、项目名称或 UUID；`--projects` 支持逗号分隔多个项目；
  - `--item` 支持 `PROJ-12`、数字编号 `12`、UUID 或 **`ext:<externalKey>`**（如 `--item ext:REQ-1024`）；
  - `--scope` 在 `items list` 中省略时默认 `active`（需求池 + 该项目下全部未归档迭代），支持 `active`、`backlog`（或 `需求池`）、`all`（含已归档迭代），单项目模式下还支持具体迭代名或 UUID；`items create` / `items import` / `items export` 省略 `--scope` 默认 `backlog`；
  - `--status`、`--assignee`、`--fields` 键名与选项均支持中英文可读名或账号 `login`；遇到重名会返回 `AMBIGUOUS` 与候选 ID 列表。
- **远程权限边界**：
  - 全局 `read_only`：允许跨项目 `projects list|get`、`items list|get|export`、`items comments list`（需 `allowComments`）、`links list`、`views list`、`reports changes|analytics|workload`、`accounts list`、`settings show` 及各类 `settings ... list|show`；
  - 全局 `read_write`：额外允许 `projects create|update|archive|unarchive`、`items create|update|bulk-update|move|reparent|archive|restore|import`、`links create|delete`、`views save|delete`、`settings iterations|statuses|members|workflow|fields|templates` 写操作（含 `--shared` 共享工作流模板）；
  - **远程一律禁止**（防止权限扩散与不可逆删库，仅部署机本地 `npm run tb -- --local` 可执行）：`tokens *`、`accounts create`、`projects delete`、`projects set-admin`、`settings members supplement-admin`、`settings tokens create|revoke`。

## 2. 完整命令速查

以下远程示例默认使用 `tb`（即 `node <skill目录>/tb.mjs` 的别名或软链）。

### 配置、账号与全局令牌

```bash
# 本机远程配置（~/.config/traceboard/tb.json）
tb config show [--profile default] --json
tb config set [--profile default] (--url https://tb.lan | --host 192.168.1.10 [--port 3000] [--protocol http|https]) --token "<SECRET>" [--default] --json
tb config use --profile <name> --json
tb config remove --profile <name> --json

# 工作区账号（list 支持全局令牌远程只读；create 仅部署机本地）
tb accounts list --json
npm run tb -- --local accounts create --login alice --name "Alice" [--email alice@team.local] --json

# 全局令牌管理（仅部署机本地 CLI 或 Web「工作区管理 → 全局令牌」）
npm run tb -- --local tokens list --json
npm run tb -- --local tokens create --name "OpenCode 巡检与同步" [--scope read_only|read_write] [--allow-comments] [--expires-in-days 90 | --expires-at <ISO>] --json
npm run tb -- --local tokens revoke --id <token-id> --json
```

### 项目生命周期

```bash
tb projects list [--include-archived] --json
tb projects get --project PROJ --json
tb projects create --code PROJ --name "核心研发" [--description "..."] [--color blue] [--admin alice] [--template <id>] [--clone-from OLD] [--clone-options '{"workflow":true}'] --json
tb projects update --project PROJ [--name "新名称"] [--description "..."] [--color emerald|none] --json
tb projects archive --project PROJ --json
tb projects unarchive --project PROJ --json

# 仅部署机本地直连可执行
npm run tb -- --local projects set-admin --project PROJ --user alice --json
npm run tb -- --local projects delete --project PROJ --dry-run --json
npm run tb -- --local projects delete --project PROJ --confirm-code PROJ --json
```

### 跨项目查询、外部编号定位、评论与 CRUD

```bash
# 跨项目巡检：省略 --project / --projects 时默认查全部未归档项目、全部未归档作用域（active）
tb items list [--project PROJ | --projects P1,P2] [--include-archived-projects] [--scope active|backlog|all|<迭代名>] --json

# 高价值巡检筛选（SQL 层直接下推，均可组合）
tb items list --open --due-in-days 3 --include-overdue --json
tb items list --overdue --json
tb items list --open --blocked --json
tb items list --status-category unstarted,started [--due-after 2026-12-01] [--due-before 2026-12-31] --json
tb items list [--unassigned] [--unscheduled] [--unestimated] [--archived] [--search "..."] --json
tb items list --type task,defect --priority high,urgent --assignee alice --json
tb items list --external-key "REQ-*" --json

# 单项目专属筛选：--status（支持逗号多值）与 --field（可重复，空值用 none 或 未填写）
tb items list --project PROJ --status "进行中,待验收" --field "模块=核心,外围" --field "故事点=3,5,none" --json

# 排序与条数（column 支持 number|title|status|assignee|type|priority|startDate|dueDate|estimateDays；limit 0 仅统计 total）
tb items list --open --sort dueDate:asc,priority:desc --limit 50 --json

# 详情与外部单号查找（返回 projectCode/shortNumber/assigneeLogin/externalKey/externalUrl/url）
tb items get --project PROJ --item PROJ-12 --json
tb items get --project PROJ --item ext:REQ-1024 --json

# 只读分页评论（需令牌开启 allowComments，每条 author 含 login）
tb items comments list --project PROJ --item PROJ-12 [--cursor <c>] [--limit 50] --json

# 单条创建与更新（支持 --external-key / --external-url，清空传 none）
tb items create --project PROJ [--scope backlog|"Sprint 1"] --title "实现登录" --type task --priority high [--assignee alice] [--start-date 2026-12-18] [--due-date 2026-12-21] [--estimate-days 2] [--parent PROJ-1] [--description "..."] [--external-key REQ-1024] [--external-url https://pm.lan/req/1024] [--fields '{"模块":"核心"}'] [--input ./item.json] --json
tb items update --project PROJ --item ext:REQ-1024 [--version 1] --status 进行中 --assignee none [--external-url none] --json

# 批量操作、导入与导出
tb items bulk-update --project PROJ --items PROJ-1,PROJ-2 --op '{"kind":"priority","priority":"urgent"}' [--dry-run] --json
tb items move --project PROJ --items PROJ-1,PROJ-2 --to "Sprint 1" --json
tb items reparent --project PROJ --items PROJ-2 --parent PROJ-1|none --json
tb items archive --project PROJ --item PROJ-12 [--version 1] --json
tb items restore --project PROJ --item PROJ-12 [--version 1] --json
tb items export --project PROJ [--scope backlog|"Sprint 1"] [--format csv|json] [--archived] [--search "..."] [--out ./export.csv] --json
tb items import --project PROJ [--scope backlog|"Sprint 1"] --file ./tasks.json|--file - [--format auto|json|csv] [--mode upsert|create-only|update-only] [--dry-run] [--continue-on-error] --json
```

> `items list` / `items get` 每条工作项均包含：`projectId`、`projectCode`、`projectName`、`shortNumber`（如 `PROJ-12`）、`statusName`、`statusCategory`、`assigneeId`、`assigneeName`、`assigneeLogin`（域账号/工号）、`iterationName`、`externalKey`、`externalUrl`、`url`（任务 Web 直达链接）。

### 关联依赖与视图

```bash
tb links list --project PROJ --item PROJ-1 --json
tb links create --project PROJ --from PROJ-1 --to PROJ-2 --type blocks|blocked_by|relates_to --json
tb links delete --project PROJ --item PROJ-1 --link-id <id> --json

tb views list --project PROJ --json
tb views save --project PROJ --input '{"name":"高优视图","kind":"team","config":{"filters":{"priorities":["high","urgent"]}}}' --json
tb views delete --project PROJ --view-id <id> --json
```

### 变更流水、迭代统计与团队负荷报表

```bash
# 变更流水（--from / --to 必须为带时区的 ISO 时间；--scope 默认 all）
# 跨项目或 --scope all 模式：--category 支持 created | completed | reopened | moved | created_completed
tb reports changes [--project PROJ | --projects P1,P2] [--include-archived-projects] --from 2026-12-11T00:00:00+08:00 --to 2026-12-18T23:59:59+08:00 [--type all|task|requirement|defect] [--category completed] [--cursor <c>] --json
# 单项目 + 具体作用域（backlog 或迭代名）：--category 改用 moved_in | moved_out
tb reports changes --project PROJ --scope "Sprint 1" --from 2026-12-11T00:00:00+08:00 --to 2026-12-18T23:59:59+08:00 [--category moved_in] --json

# 单项目迭代分析（members 返回 assigneeLogin）
tb reports analytics --project PROJ --iteration "Sprint 1" [--period iteration|month|week] [--month 2026-12] [--week 2026-12-14] [--type all|task|requirement|defect] [--unit days|count] [--tz Asia/Shanghai] --json

# 跨项目团队人力负荷（全局令牌或本地可用；旧单项目令牌禁止；members 返回 assigneeLogin）
tb reports workload [--projects P1,P2] [--period month|week] [--month 2026-12] [--week 2026-12-14] [--type all|task|requirement|defect] [--status-scope active|open] [--only-overloaded] [--tz Asia/Shanghai] --json
```

### 项目设置（全部 8 个设置面板）

```bash
# 一次性读取全部项目设置快照
tb settings show --project PROJ --json

# 迭代与结转
tb settings iterations list --project PROJ --json
tb settings iterations save --project PROJ [--id <iter>] --name "Sprint 1" --start-date 2026-12-01 --end-date 2026-12-14 --json
tb settings iterations archive|unarchive --project PROJ --id "Sprint 1" --json
tb settings iterations rollover --project PROJ --from "Sprint 1" (--to backlog|<目标迭代> | --to-new-name "Sprint 2" --to-new-start-date 2026-12-15 --to-new-end-date 2026-12-28) [--item-ids PROJ-1,PROJ-2] [--archive-source] [--dry-run] --json

# 状态列
tb settings statuses list --project PROJ --json
tb settings statuses save --project PROJ [--id <status>] --name "待验收" --category started [--color amber] [--types task,requirement] --json
tb settings statuses enable|disable|set-default --project PROJ --id "待验收" --json
tb settings statuses reorder --project PROJ --order "未开始,进行中,待验收,已完成" --json

# 成员与角色（members list 每位成员返回 login 与 email；supplement-admin 仅本地）
tb settings members list --project PROJ --json
tb settings members add --project PROJ --user alice --json
tb settings members set-role --project PROJ --user alice --role admin|member --json
tb settings members remove --project PROJ --user alice --json
npm run tb -- --local settings members supplement-admin --project PROJ --user admin --json

# 工作流与工作流模板（全局 read_write 令牌创建模板时支持 --shared）
tb settings workflow show --project PROJ --json
tb settings workflow set-default --project PROJ --type task --status "未开始" --json
tb settings workflow save-rules --project PROJ --input '{"itemType":"task","enforceTransitions":true,"transitions":[{"from":"未开始","to":"进行中"}]}' --json
tb settings workflow templates list [--project PROJ] --json
tb settings workflow templates create --project PROJ --name "研发标准流" [--description "..."] [--shared] --json
tb settings workflow templates update [--project PROJ] --template-id <id> --name "新名称" [--description "..."] --json
tb settings workflow templates delete [--project PROJ] --template-id <id> --json
tb settings workflow templates apply --project PROJ --template-id <id> [--dry-run] --json

# 自定义字段与内置必填
tb settings fields list --project PROJ --json
tb settings fields save --project PROJ --input '{"name":"模块","fieldType":"single_select","showInTable":true,"required":false,"options":[{"label":"核心"},{"label":"外围"}]}' --json
tb settings fields reorder --project PROJ --order "模块,故事点" --json
tb settings fields set-required-builtins --project PROJ --fields "assignee,dueDate" --json

# 工作项内容模板 & 单项目旧令牌（create/revoke 仅本地或 Web 操作）
tb settings templates list --project PROJ --json
tb settings templates set --project PROJ --type task (--body "## 验收标准" | --file ./tpl.md) --json
tb settings tokens list --project PROJ --json
npm run tb -- --local settings tokens create --project PROJ --name "LAN Single Project" --scope read_write [--allow-comments] [--expires-in-days 90] --json
npm run tb -- --local settings tokens revoke --project PROJ --id <token-id> --json
```

## 3. 两条标准工作流范式

### 范式 A：外部需求/问题 MCP 拉取 → 按 `externalKey` + `externalUrl` 幂等入库

当需要把外部需求平台、问题单平台或 Excel/飞书清单同步进 TraceBoard 时，务必使用 `externalKey`（同项目区分大小写唯一）实现多次反复拉取不重复建单：

1. **组装导入 JSON**：每条带上稳定的 `externalKey`（如 `REQ-1024`、`ISSUE-42`、`gh:org/repo#42`）和 `externalUrl`（须 `http://` 或 `https://` 开头）。
   - **增量更新原则**：首次同步带上 `title`、`type`、`priority`、`assignee`（可直接填域账号 `login`）等；再次同步时**只传要更新的字段**（如 `title`、`priority`、`externalUrl`），`items import` 命中同项目活跃项会自动转为 `update`，保留看板内已有状态、排期、负责人与自定义字段。
   - **父子与原子性**：同一批次内用 `ref` / `parentRef` 任意顺序声明父子层级，CLI 自动拓扑排序并拦截环依赖；默认单事务原子提交，任一行失败整批回滚（仅显式传 `--continue-on-error` 才跳过错误行）。
   - **归档防重**：若 `externalKey` 对应工作项已归档，预检会报 `CONFLICT` 拦截，避免静默重复建单（如需同步请先 `items restore` 或更换外部编号）。
   - **CSV 支持**：若输入 CSV，表头同样支持 `externalKey` / `external_key` / `外部编号` 与 `externalUrl` / `external_url` / `外部链接`。
2. **先执行 `--dry-run` 预检，再正式写入**：
   ```bash
   cat <<'EOF' | node <skill目录>/tb.mjs items import --project PROJ --scope "Sprint 1" --file - --format json --dry-run --json
   [
     { "externalKey": "REQ-1024", "externalUrl": "https://pm.lan/req/1024", "ref": "epic-1", "title": "支付重构", "type": "requirement", "priority": "high", "assignee": "alice", "fields": { "模块": "核心" } },
     { "externalKey": "ISSUE-42", "externalUrl": "https://bug.lan/42", "parentRef": "epic-1", "title": "修复回调幂等校验", "type": "defect", "estimateDays": 2, "assignee": "bob" }
   ]
   EOF

   # 确认预检无 errors 且 toCreate / toUpdate 符合预期后，去掉 --dry-run 正式执行：
   cat <<'EOF' | node <skill目录>/tb.mjs items import --project PROJ --scope "Sprint 1" --file - --format json --json
   ...
   EOF
   ```
3. **核对结果**：正式写入返回 `{ created, updated, failed, results }`，`results[]` 每项包含 `action`（`create` / `update`）、`key`（如 `PROJ-15`）、`externalKey` 与完整 `item`。

### 范式 B：跨项目 3 天到期未完成巡检 → 提取 `assigneeLogin` + `url` 直连内网 TM 精准通知

当用户要求“查一下最近 3 天快到期的任务并提醒相关人”或做每日风险巡检时，按以下步骤执行：

1. **跨项目拉取到期及已逾期未完成工作项**（省略 `--project` 默认覆盖全工作区所有未归档项目及未归档作用域）：
   ```bash
   node <skill目录>/tb.mjs items list --open --due-in-days 3 --include-overdue --json
   ```
   - 如需补充风险上下文，可追加执行：
     - 阻塞任务：`node <skill目录>/tb.mjs items list --open --blocked --json`
     - 过载成员：`node <skill目录>/tb.mjs reports workload --only-overloaded --json`
     - 近期变更：`node <skill目录>/tb.mjs reports changes --from 2026-12-17T00:00:00+08:00 --to 2026-12-18T23:59:59+08:00 --json`
     - 评论上下文（需令牌已勾选 `allowComments`）：`node <skill目录>/tb.mjs items comments list --project PROJ --item PROJ-12 --json`
2. **提取 TM 通知所需字段**：从 `data.items[]` 读取：
   - `assigneeLogin`：内网 TM 域账号/工号（若为 `null` 表示未指派负责人，需改为提醒对应项目管理员及时分配）；
   - `projectCode` / `shortNumber`（如 `PROJ-12`）；
   - `title`、`dueDate`、`statusName`、`priority`；
   - `url`：任务 Web 直达链接（如 `https://tb.lan/projects/<projectId>/items/<itemId>`）。
3. **按 `assigneeLogin` 分组并调用内网 TM 工具触达相关人**：每条提醒明确列出 `shortNumber`、`title`、`dueDate` 与 `url`，便于接收人一键直达看板处理。

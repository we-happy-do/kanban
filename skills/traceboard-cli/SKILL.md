---
name: traceboard-cli
description: Use when managing TraceBoard projects, importing/exporting table work items, or modifying project settings locally or remotely over LAN via the `npm run tb` admin CLI (OpenCode / agent computer use).
---

# TraceBoard 管理员 CLI（`npm run tb`）操作手册

本技能专供本机或内网编码 Agent（如 OpenCode）通过终端安全管理 TraceBoard 业务数据与项目设置。支持两种执行模式：

- **内网远程模式（推荐，零数据库直连）**：将内网 IP、端口与项目令牌持久化到本地配置文件 `~/.config/traceboard/tb.json`（权限 `0600`，位于仓库外防误提交；可用 `TB_CONFIG` 覆盖路径），后续所有命令自动读取默认档案并经 `POST /api/tb` 远程执行；`--file` 与 `--out` 自动在客户端本机读写并桥接传输，且可省略 `--project`。
- **本地直连模式**：在部署机直连本地数据库并复用 `src/server/` 业务事务与校验（若本机已保存远程配置，可加 `--local` / `--as` / `--target` 显式走本地库）。

## 0. 内网远程首次配置与切换（由本技能直接操作）

在内网非部署机首次使用时，按以下流程操作：

1. **先检查本机是否已有远程配置**：
   ```bash
   npm run tb -- config show --json
   ```
2. **若尚未配置或需新增项目档案**：向用户索取 **内网 IP、端口号（或完整 URL）** 与 **项目令牌**（由主/备项目管理员在 Web「项目设置 → 项目令牌」签发，选「仅读」或「读写」），然后调用 `config set` 落盘保存（**禁止在日志或回复中明文回显完整令牌**）：
   ```bash
   # 方式 A：直接传内网 IP + 端口（默认 http，HTTPS 加 --protocol https）
   npm run tb -- config set --profile PROJ --host 192.168.1.10 --port 3000 --token "<SECRET>" --default --json

   # 方式 B：传完整 URL
   npm run tb -- config set --profile PROJ --url https://tb.lan --token "<SECRET>" --default --json
   ```
3. **验证连通性与权限**：
   ```bash
   npm run tb -- settings show --json
   ```
4. **多项目切换与清理**：
   ```bash
   # 临时指定某个项目档案执行命令
   npm run tb -- --profile PROJ2 items list --scope all --json

   # 切换默认项目档案 / 移除档案
   npm run tb -- config use --profile PROJ2 --json
   npm run tb -- config remove --profile PROJ2 --json
   ```
5. **异常处理**：
   - 返回 `AUTH_ERROR`（401）：令牌无效、已过期或已撤销，提示用户重新签发并用 `config set` 覆盖更新；
   - 返回 `FORBIDDEN`（403）：可能是仅读令牌执行了写命令、跨项目操作，或签发令牌的管理员已被停用/降级。

## 1. 调用约定（务必遵守）

- **始终加 `--json`**：确保 stdout 为纯 JSON，格式稳定：
  - 成功（exit `0`）：`{ "ok": true, "command": "...", "dryRun": false, "data": ... }`
  - 失败（exit `1`）：`{ "ok": false, "error": { "code": "...", "message": "...", "details": ... } }`
- **推荐工作流**：先查状态（`projects list` / `settings show`）→ 高影响操作先 `--dry-run` 预演 → 确认无误后正式执行 → 查询复核。
- **人类可读标识**：`--project` 支持项目代号（如 `PROJ`）或 UUID；`--item` 支持 `PROJ-12`、`12` 或 UUID；`--scope` 支持 `backlog`、迭代名或 UUID；`--status`、`--assignee`、`--fields` 键名与选项均支持直接填中文/英文可读名。遇到重名会返回 `AMBIGUOUS` 与候选 ID 列表。
- **执行身份与连接模式**：
  - **内网远程模式**：配置写入 `~/.config/traceboard/tb.json` 后自动生效（或通过 `--profile <name>` / `TB_PROFILE` / `TB_URL`+`TB_TOKEN` 指定），走 `POST /api/tb`。单项目令牌可省略 `--project`，不可跨项目操作，也不可执行 `accounts *`、`projects create|delete|set-admin`、`settings members supplement-admin`、`settings tokens create|revoke` 与 `--shared` 工作流模板；若签发者被停用或不再担任项目管理员，令牌立即失效。
  - **本地模式**：未配置远程档案或显式传入 `--local` / `--as` / `--target` 时直连本地库；默认选用活跃的工作区管理员（优先 `admin`），可用 `--as <login>` 或 `TB_ACTOR` 覆盖；演练或测试时加 `--target test` 强绑定本地 `kanban_test`。
  - 若本地默认管理员不是某项目成员，可先执行 `tb settings members supplement-admin --project <CODE> --user admin --json` 补位接管。

## 2. 常用命令速查

### 工作区账号与项目生命周期

```bash
npm run tb -- accounts list --json
npm run tb -- accounts create --login alice --name "Alice" [--email alice@team.local] --json

npm run tb -- projects list [--include-archived] --json
npm run tb -- projects get --project PROJ --json
npm run tb -- projects create --code PROJ --name "核心研发" [--description "..."] [--color blue] [--clone-from OLD] --json
npm run tb -- projects update --project PROJ --name "新名称" [--description "..."] [--color emerald|none] --json
npm run tb -- projects set-admin --project PROJ --user alice --json
npm run tb -- projects archive --project PROJ --json
npm run tb -- projects unarchive --project PROJ --json
npm run tb -- projects delete --project PROJ --dry-run --json
npm run tb -- projects delete --project PROJ --confirm-code PROJ --json
```

### 表格工作项、关联依赖与视图（全量 CRUD）

```bash
npm run tb -- items list --project PROJ [--scope backlog|<迭代名>|all] [--search "..."] [--type task|requirement|defect] [--status 进行中] [--assignee alice] [--priority high] [--archived] [--sort number:asc] [--limit 50] --json
npm run tb -- items get --project PROJ --item PROJ-12 --json
npm run tb -- items create --project PROJ --scope backlog --title "实现登录" --type task --priority high --estimate-days 2 [--assignee alice] [--parent PROJ-1] [--fields '{"模块":"核心"}'] --json
npm run tb -- items update --project PROJ --item PROJ-12 --status 进行中 --assignee none --json
npm run tb -- items bulk-update --project PROJ --items PROJ-1,PROJ-2 --op '{"kind":"priority","priority":"urgent"}' [--dry-run] --json
npm run tb -- items move --project PROJ --items PROJ-1,PROJ-2 --to "Sprint 1" --json
npm run tb -- items reparent --project PROJ --items PROJ-2 --parent PROJ-1|none --json
npm run tb -- items archive --project PROJ --item PROJ-12 --json
npm run tb -- items restore --project PROJ --item PROJ-12 --json

npm run tb -- items export --project PROJ --scope backlog --format csv|json [--out ./export.csv] --json
npm run tb -- items import --project PROJ --scope backlog --file ./tasks.json|--file - [--format auto|json|csv] [--mode upsert|create-only|update-only] [--dry-run] [--continue-on-error] --json

npm run tb -- links list --project PROJ --item PROJ-1 --json
npm run tb -- links create --project PROJ --from PROJ-1 --to PROJ-2 --type blocks|blocked_by|relates_to --json
npm run tb -- links delete --project PROJ --item PROJ-1 --link-id <id> --json

npm run tb -- views list --project PROJ --json
npm run tb -- views save --project PROJ --input '{"name":"高优视图","kind":"team","config":{"filters":{"priorities":["high","urgent"]}}}' --json
npm run tb -- views delete --project PROJ --view-id <id> --json
```

### 项目设置（全部 8 个设置面板）

```bash
# 一次性读取全部项目设置快照
npm run tb -- settings show --project PROJ --json

# 迭代与结转
npm run tb -- settings iterations list --project PROJ --json
npm run tb -- settings iterations save --project PROJ [--id <iter>] --name "Sprint 1" --start-date 2026-12-01 --end-date 2026-12-14 --json
npm run tb -- settings iterations archive|unarchive --project PROJ --id "Sprint 1" --json
npm run tb -- settings iterations rollover --project PROJ --from "Sprint 1" (--to backlog|<目标迭代> | --to-new-name "Sprint 2" --to-new-start-date 2026-12-15 --to-new-end-date 2026-12-28) [--item-ids PROJ-1,PROJ-2] [--archive-source] [--dry-run] --json

# 状态列
npm run tb -- settings statuses list --project PROJ --json
npm run tb -- settings statuses save --project PROJ [--id <status>] --name "待验收" --category started [--color amber] [--types task,requirement] --json
npm run tb -- settings statuses enable|disable|set-default --project PROJ --id "待验收" --json
npm run tb -- settings statuses reorder --project PROJ --order "未开始,进行中,待验收,已完成" --json

# 成员与角色
npm run tb -- settings members list --project PROJ --json
npm run tb -- settings members add --project PROJ --user alice --json
npm run tb -- settings members set-role --project PROJ --user alice --role admin|member --json
npm run tb -- settings members remove --project PROJ --user alice --json
npm run tb -- settings members supplement-admin --project PROJ --user admin --json

# 工作流与工作流模板
npm run tb -- settings workflow show --project PROJ --json
npm run tb -- settings workflow set-default --project PROJ --type task --status "未开始" --json
npm run tb -- settings workflow save-rules --project PROJ --input '{"itemType":"task","enforceTransitions":true,"transitions":[{"from":"未开始","to":"进行中"}]}' --json
npm run tb -- settings workflow templates list|create|update|delete|apply --project PROJ ... --json

# 自定义字段与内置必填
npm run tb -- settings fields list --project PROJ --json
npm run tb -- settings fields save --project PROJ --input '{"name":"模块","fieldType":"single_select","showInTable":true,"required":false,"options":[{"label":"核心"},{"label":"外围"}]}' --json
npm run tb -- settings fields reorder --project PROJ --order "模块,故事点" --json
npm run tb -- settings fields set-required-builtins --project PROJ --fields "assignee,dueDate" --json

# 工作项内容模板 & 项目令牌（read_only | read_write）
npm run tb -- settings templates list --project PROJ --json
npm run tb -- settings templates set --project PROJ --type task (--body "## 验收标准" | --file ./tpl.md) --json
npm run tb -- settings tokens list --project PROJ --json
npm run tb -- settings tokens create --project PROJ --name "LAN OpenCode" --scope read_write [--expires-in-days 90] --json
npm run tb -- settings tokens revoke --project PROJ --id <token-id> --json
```

## 3. 批量导入（JSON / CSV）最佳范式

当用户给出一份 Excel、飞书表格或 Markdown 任务清单时，OpenCode 应先将其整理为 JSON（优先通过 `--file -` stdin 传入），先 `--dry-run` 预检再落库：

```bash
cat <<'EOF' | npm run tb -- items import --project PROJ --scope "Sprint 1" --file - --format json --dry-run --json
[
  { "ref": "epic-1", "title": "支付重构", "type": "requirement", "priority": "high", "fields": { "模块": "核心" } },
  { "ref": "sub-1", "parentRef": "epic-1", "title": "对接回调", "type": "task", "estimateDays": 2, "assignee": "alice" },
  { "key": "PROJ-10", "status": "进行中", "priority": "urgent" }
]
EOF
```

- **单事务原子保证**：默认模式在单事务内执行，任一行校验或流转规则失败都会整批回滚、零脏数据；只有显式传 `--continue-on-error` 时才会跳过错误行。
- **父子层级**：使用 `ref` 与 `parentRef` 可在同一批次内任意顺序声明父子关系，CLI 自动拓扑排序并拦截环依赖。

# AI 与 OpenCode 集成指南

TraceBoard 提供两种面向 AI Agent 与外部脚本的集成通道：

1. **OpenCode / 团队客户端（推荐）**：通过零依赖单文件客户端 `skills/traceboard-cli/tb.mjs` + **工作区全局令牌** 访问受控端点 `POST /api/tb`，支持跨全部项目检索、按 `externalKey` 幂等同步与项目维护。
2. **项目级只读 JSON API（冻结契约）**：通过单项目只读令牌访问 `/api/v1/*`，适合轻量化单项目报表脚本，严格不返回账号邮箱、登录名、任务描述与凭据。

---

## 一、OpenCode 集成：独立客户端 `tb.mjs` 与全局令牌（推荐）

### 1. 分发与安装（无需克隆仓库）

- 将仓库内的 [`skills/traceboard-cli/`](../skills/traceboard-cli/SKILL.md) 目录（仅含 `SKILL.md` 与零依赖 Node.js 24 单文件 [`tb.mjs`](../skills/traceboard-cli/tb.mjs)）复制到团队成员或 OpenCode 所在机器，或执行 `npx skills add <owner>/<repo> --skill traceboard-cli` 安装。
- **零外部依赖**：仅要求本机已安装 Node.js 24 LTS，无需 `git clone` 整仓或 `npm install`。
- （部署机本机直连数据库或管理全局令牌时，可在仓库目录内使用 `npm run tb -- --local`。）

### 2. 签发工作区全局令牌

工作区管理员可通过以下任一方式签发全局令牌（`workspace_tokens`，对工作区全部项目生效）：

- **Web UI**：进入「**工作区管理 → 全局令牌**」（`/admin?section=tokens`），点击「签发全局令牌」，填写名称、权限范围（`仅读（跨项目只读查询与报表）` 或 `读写（OpenCode 跨项目同步与维护）`）、有效期，按需勾选「允许读取评论」。明文令牌只在签发后展示一次，可一键复制令牌及客户端配置命令。
- **部署机本地 CLI**：
  ```sh
  npm run tb -- --local tokens create --name "OpenCode 巡检与同步" --scope read_write --allow-comments --expires-in-days 90 --json
  ```

不要将明文令牌写入项目文档、聊天记录、脚本仓库或 URL。轮换时先签发新令牌并在客户端更新，再吊销旧令牌。

### 3. 一次配置与常用调用

在 OpenCode 所在机器仅需配置一次（落盘在 `~/.config/traceboard/tb.json`，`0600` 权限，可用 `TB_CONFIG` 覆盖；也可直接通过环境变量 `TB_URL` + `TB_TOKEN` 传入）：

```sh
node skills/traceboard-cli/tb.mjs config set --profile default --url https://tb.lan --token "<SECRET>" --default --json

# 跨项目巡检：查找全部未归档项目中已逾期 + 未来 3 天内到期的未完成任务（返回 assigneeLogin 与 url）
node skills/traceboard-cli/tb.mjs items list --open --due-in-days 3 --include-overdue --json

# 外部需求/缺陷幂等入库（先 --dry-run 预检，再正式写入；按 externalKey 自动创建或增量更新）
node skills/traceboard-cli/tb.mjs items import --project PROJ --scope "Sprint 1" --file ./tasks.json --dry-run --json

# 团队过载报表与变更流水
node skills/traceboard-cli/tb.mjs reports workload --only-overloaded --json
node skills/traceboard-cli/tb.mjs reports changes --from 2026-12-11T00:00:00+08:00 --to 2026-12-18T23:59:59+08:00 --json
```

完整命令速查、参数说明与两条标准 OpenCode 工作流范式见 [TraceBoard CLI 技能手册](../skills/traceboard-cli/SKILL.md)。

### 4. 安全边界与向后兼容

- **事务内实时鉴权**：`POST /api/tb` 写操作在事务内对令牌行加锁，实时复核令牌未过期、未吊销、具备 `read_write` 权限且签发者仍为活跃工作区管理员（或单项目管理员）；一旦签发者停用或被撤权，远程请求立即失效（`403`）。
- **远程高危禁令**：即使是全局 `read_write` 令牌，远程通道一律禁止自我签发/吊销令牌（`tokens *`、`settings tokens create|revoke`）、创建账号（`accounts create`）、删除项目（`projects delete`）、补位管理员（`projects set-admin`、`settings members supplement-admin`）及读取服务端本地磁盘路径。
- **评论与旧单项目令牌兼容**：`items comments list` 与 `items get` 的评论返回严格受令牌 `allowComments` 开关控制；原有「项目设置 → 项目令牌」（`project_tokens`）仍可访问 `POST /api/tb`，但严格锁定单个项目且禁止 `accounts list`、`reports workload`、`projects create`、`--projects` 与 `--shared` 工作流模板。

---

## 二、项目级只读 JSON API（`/api/v1/*`，冻结契约）

在「项目设置 → 管理 AI 只读令牌」创建具名且有到期时间的**单项目令牌**（`project_tokens`；工作区全局令牌不用于 `/api/v1/*`）。明文只在签发结果展示，复制至客户端的秘密存储；不要粘贴到项目文档、聊天或 URL。轮换时先签发并试用新令牌，再由当前项目管理员撤销旧令牌。

- JSON：`GET https://<站点>/api/v1/projects`，并发送 `Authorization: Bearer <令牌>`。路径、筛选和字段见 [OpenAPI](api/openapi.yaml)。
- 评论读取需要在签发令牌时勾选「允许读取评论」。现有令牌及未勾选的令牌仅限元数据，请重新签发以启用评论权限。对当前项目读取评论时，仅元数据令牌会收到 HTTP `403`（`forbidden`）。
- 评论可通过 `GET /api/v1/projects/{projectId}/items/{itemId}/comments` 读取。归档工作项的未删除评论也可读取。每页最多 50 条，将 `nextCursor` 原样传给同一工作项的下一次调用，值为 `null` 时已到末页。
- 工作项范围显式传入 `scope=backlog` 或 `scope=<iterationId>`。统计和完整摘要只接受迭代。越权 ID 和不存在的 ID 不作区分，统一返回 `404`。
- `GET /api/v1/projects/{projectId}/items` 返回的工作项包含 `startDate`（计划开始日期 `YYYY-MM-DD` 或 `null`）、`dueDate`、`estimateDays`（预估人天 `0–999` 或 `null`）、`parentId`（父工作项 UUID 或 `null`）、`childProgress`（子工作项 `{ completed, total }` 或 `null`）、`checklistProgress`（检查清单 `{ completed, total }`）、`blockedByCount`（当前未完成且未归档的前置依赖数；工作项本身已归档或已进入 `completed` 分类状态时固定为 `0`）及 `customFields` 数组；其中 `customFields` 仅列出已填写的自定义字段（每项含 `fieldId`、`name`、`type`、`value`、`displayValue`，已软停用的历史选项仍保留显示名称）。
- 关联与前置依赖可通过 `GET /api/v1/projects/{projectId}/items/{itemId}/links` 读取；任意有效项目只读令牌均可访问（无需 `allow_comments`），支持读取已归档工作项的关联，返回 `{ projectId, itemId, items }`（按 `direction` 优先级 `blocked_by`、`blocks`、`relates_to` 及目标编号升序排列）。跨项目或不存在的工作项 ID 返回 HTTP `404`。
- `GET /api/v1/projects/{projectId}/iterations/{iterationId}/member-stats` 在每个成员行返回 `open`（未完成事项数）与 `estimateDays`（`{ total, completed, open }`，单位人天；同迭代同筛选类型下若父项存在未归档子项，父项自身预估人天不重复计入汇总）。
- `GET /api/v1/projects/{projectId}/iterations/{iterationId}/analytics` 返回单迭代的周期统计分析，支持可选参数 `period`（`iteration | month | week`，默认 `iteration`）、`month`（`YYYY-MM`）、`week`（`YYYY-MM-DD`）、`type`（`task | requirement | defect | all`，默认 `task`）与 `tz`（IANA 时区，默认服务端 `APP_TIMEZONE` 即 `Asia/Shanghai`）。非法 `tz` / `month` / `week` 返回 HTTP `400`，跨项目访问返回 HTTP `404`。
- 归档、状态和类型按事件发生时的快照查证；迁出用前值，其他用后值。查询时间使用 `[from,to)`，两端都要带时区。摘要默认 `task`，且 `created_completed` 是 `created` 的子集，不是流转完成。
- 接口不接受写入任务或任意 SQL；不返回账户邮箱、登录名、任务描述或凭据。

### `fetch` 调用示例

在受控终端或秘密存储中提供 `TRACEBOARD_TOKEN`，不要将密钥写入脚本：

```js
const { TRACEBOARD_TOKEN, TRACEBOARD_URL, PROJECT_ID, ITERATION_ID } = process.env;
if (!TRACEBOARD_TOKEN || !TRACEBOARD_URL || !PROJECT_ID || !ITERATION_ID) throw new Error('Missing configuration');

const now = Date.now();
const query = new URLSearchParams({
  type: 'task',
  from: new Date(now - 7 * 86400_000).toISOString(),
  to: new Date(now).toISOString(),
});
const res = await fetch(
  new URL(`/api/v1/projects/${PROJECT_ID}/iterations/${ITERATION_ID}/change-summary?${query}`, TRACEBOARD_URL),
  { headers: { Authorization: `Bearer ${TRACEBOARD_TOKEN}` } },
);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
console.log(await res.json());
```

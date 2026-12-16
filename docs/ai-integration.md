# 只读 JSON API 接入

在「项目设置 → 管理 AI 只读令牌」创建具名且有到期时间的令牌。明文只在签发结果展示，复制至客户端的秘密存储；不要粘贴到项目文档、聊天或 URL。轮换时先签发并试用新令牌，再由当前项目管理员撤销旧令牌。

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

## `fetch` 调用示例

在受控终端或秘密存储中提供 `KANBAN_TOKEN`，不要将密钥写入脚本：

```js
const { KANBAN_TOKEN, KANBAN_URL, PROJECT_ID, ITERATION_ID } = process.env;
if (!KANBAN_TOKEN || !KANBAN_URL || !PROJECT_ID || !ITERATION_ID) throw new Error('Missing configuration');

const now = Date.now();
const query = new URLSearchParams({
  type: 'task',
  from: new Date(now - 7 * 86400_000).toISOString(),
  to: new Date(now).toISOString(),
});
const res = await fetch(
  new URL(`/api/v1/projects/${PROJECT_ID}/iterations/${ITERATION_ID}/change-summary?${query}`, KANBAN_URL),
  { headers: { Authorization: `Bearer ${KANBAN_TOKEN}` } },
);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
console.log(await res.json());
```

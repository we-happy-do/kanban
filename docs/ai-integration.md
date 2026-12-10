# AI 只读接入

在「项目设置 → 管理 AI 只读令牌」创建具名且有到期时间的令牌。明文只在签发结果展示，复制至客户端的秘密存储；不要粘贴到项目文档、聊天或 URL。轮换时先签发并试用新令牌，再由当前项目管理员撤销旧令牌。

- JSON：`GET https://<站点>/api/v1/projects`，并发送 `Authorization: Bearer <令牌>`。路径、筛选和字段见 [OpenAPI](api/openapi.yaml)。
- MCP：地址 `https://<站点>/api/mcp`，协议 Streamable HTTP，同样使用 Bearer 头。只接收 POST；无 SSE、无服务器会话。显式 `Origin` 必须与 `APP_BASE_URL` 同源，无 `Origin` 的服务端客户端也必须认证。
- 评论读取需要在签发令牌时勾选「允许读取评论」。现有令牌及未勾选的令牌仅限元数据，请重新签发以启用评论权限。对当前项目读取评论时，仅元数据令牌会收到 HTTP `403`（`forbidden`），MCP 会返回 `isError: true` 和 `forbidden`。
- 评论可通过 `GET /api/v1/projects/{projectId}/items/{itemId}/comments` 或 `list_item_comments`（`{ projectId, itemId, cursor? }`）读取。归档工作项的未删除评论也可读取。每页最多 50 条，将 `nextCursor` 原样传给同一工作项的下一次调用，值为 `null` 时已到末页。
- 工作项范围显式传入 `{"kind":"backlog"}` 或 `{"kind":"iteration","iterationId":"…"}`。统计和完整摘要只接受迭代。越权 ID 和不存在的 ID 不作区分。
- `GET /api/v1/projects/{projectId}/items` 与 MCP `list_items` 返回的工作项包含 `startDate`（计划开始日期 `YYYY-MM-DD` 或 `null`）、`dueDate`、`estimateDays`（预估人天 `0–999` 或 `null`）、`parentId`（父工作项 UUID 或 `null`）、`childProgress`（子工作项 `{ completed, total }` 或 `null`）、`checklistProgress`（检查清单 `{ completed, total }`）、`blockedByCount`（当前未完成且未归档的前置依赖数；工作项本身已归档或已进入 `completed` 分类状态时固定为 `0`）及 `customFields` 数组；其中 `customFields` 仅列出已填写的自定义字段（每项含 `fieldId`、`name`、`type`、`value`、`displayValue`，已软停用的历史选项仍保留显示名称）。
- 关联与前置依赖可通过 `GET /api/v1/projects/{projectId}/items/{itemId}/links` 或 MCP `list_item_links`（`{ projectId, itemId }`）读取；任意有效项目只读令牌均可访问（无需 `allow_comments`），支持读取已归档工作项的关联，返回 `{ projectId, itemId, items }`（按 `direction` 优先级 `blocked_by`、`blocks`、`relates_to` 及目标编号升序排列），每项含 `id`、`linkType`、`direction`、`target`（`id`、`number`、`shortNumber`、`title`、`type`、`statusId`、`statusCategory`、`scope`、`archivedAt`、`url`）与 `createdAt`。跨项目或不存在的工作项 ID 返回 HTTP `404`（MCP 返回 `not_found`）。
- `GET /api/v1/projects/{projectId}/iterations/{iterationId}/member-stats` 与 MCP `get_iteration_member_stats` 在每个成员行额外返回 `open`（未完成事项数）与 `estimateDays`（`{ total, completed, open }`，单位人天；同迭代同筛选类型下若父项存在未归档子项，父项自身预估人天不重复计入汇总）。
- `GET /api/v1/projects/{projectId}/iterations/{iterationId}/analytics` 与 MCP `get_iteration_analytics` 返回单迭代的周期统计分析，支持可选参数 `period`（`iteration | month | week`，默认 `iteration`）、`month`（`YYYY-MM`）、`week`（`YYYY-MM-DD`）、`type`（`task | requirement | defect | all`，默认 `task`）与 `tz`（IANA 时区，默认服务端 `APP_TIMEZONE` 即 `Asia/Shanghai`）。返回结构包含 `projectId`、`iterationId`、`period`、`range`、`type`、`timezone`、`url`、`kpis`（`plannedDays`、`completedDays`、`openDays`、`overdueDays`、`deliveredDays`、`previousDeliveredDays`、`unscheduledCount`、`unestimatedCount`）、`statusBreakdown`、`typeBreakdown`、`burndown`（逐日 `date`、`idealDays`、`remainingDays`、`totalDays`、`completedDays`、`remainingCount`、`totalCount`、`completedCount`）与 `members`（`assigneeId`、`displayName`、`active`、`assignedDays`、`capacityDays`、`loadRate`、`status`、`completedCount`、`openCount`、`totalCount`）。其中 `period=iteration` 时 `previousDeliveredDays` 为 `null`；「未分配」与已退出成员（`active: false`）行的 `capacityDays`、`loadRate`、`status` 固定为 `null`。非法 `tz` / `month` / `week` 返回 HTTP `400`（MCP 返回 `invalid`），跨项目访问返回 HTTP `404`（MCP 返回 `not_found`）。
- 归档、状态和类型按事件发生时的快照查证；迁出用前值，其他用后值。查询时间使用 `[from,to)`，两端都要带时区。摘要默认 `task`，且 `created_completed` 是 `created` 的子集，不是流转完成。
- 下钻时调用 `list_changes`，显式传入摘要返回的类型与时间、同一迭代范围和单个类别；将 `nextCursor` 原样传给下一次同参数调用。工作项来源链接供有网页访问权限的团队成员打开。

## 官方 TypeScript SDK 示例

在受控终端或秘密存储中提供 `KANBAN_TOKEN`，不要将密钥写入脚本。以下示例需要 Node.js 24 和 `@modelcontextprotocol/sdk`：

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const { KANBAN_TOKEN, KANBAN_URL, PROJECT_ID, ITERATION_ID } = process.env;
if (!KANBAN_TOKEN || !KANBAN_URL || !PROJECT_ID || !ITERATION_ID) throw new Error('Missing configuration');
const client = new Client({ name: 'weekly-report', version: '1.0.0' });
const transport = new StreamableHTTPClientTransport(new URL('/api/mcp', KANBAN_URL), {
  requestInit: { headers: { Authorization: `Bearer ${KANBAN_TOKEN}` } },
});
await client.connect(transport);
try {
  const now = Date.now();
  const result = await client.callTool({
    name: 'get_iteration_change_summary',
    arguments: {
      projectId: PROJECT_ID,
      iterationId: ITERATION_ID,
      type: 'task',
      from: new Date(now - 7 * 86400_000).toISOString(),
      to: new Date(now).toISOString(),
    },
  });
  if (result.isError) throw new Error('Summary not available for these selectors');
  console.log(result.structuredContent);
} finally {
  await client.close();
}
```

其他工具：`list_projects`、`list_iterations`、`list_items`、`list_item_comments`、`list_item_links`、`get_iteration_member_stats`、`get_iteration_analytics`、`list_changes`。工具不接受写入任务或任意 SQL；不返回账户邮箱、登录名、任务描述或凭据。

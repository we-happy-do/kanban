import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DomainError, type Actor } from '@/shared/contracts';
import { read, readInputs, type ReadOperation } from './read-model';

const descriptions: Record<ReadOperation, string> = {
  list_projects: 'List the projects authorized for this token.',
  list_iterations: 'List iterations for the specified project, including historical iterations.',
  list_items: 'List work items in an explicit backlog or iteration scope. Use nextCursor for subsequent pages.',
  list_item_comments:
    'List non-deleted comments for one work item, including archived items. Requires a token with comment access. Use nextCursor for subsequent pages.',
  list_item_links:
    'List all links and blocking dependencies for one work item, including archived items, ordered by direction priority and target number.',
  get_iteration_member_stats: 'Read current member totals for one iteration, by type (default task).',
  get_iteration_analytics:
    'Read iteration analytics (KPIs, status/type breakdown, daily burndown, and member workload/capacity) for one iteration by period (iteration, month, or week), type (default task), and optional IANA timezone.',
  list_changes: 'List event sources in [from,to) with explicit offset, scope, optional type/category and cursor.',
  get_iteration_change_summary:
    'Count every event and distinct work item by category for one iteration and interval; default type task. Use list_changes with the same inputs and one category for source pages.',
};

export async function executeMcp(request: Request, actor: Actor): Promise<Response> {
  const server = new McpServer({ name: 'team-kanban', version: '1.0.0' });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 65_536,
  });
  for (const name of Object.keys(readInputs) as ReadOperation[]) {
    server.registerTool(
      name,
      {
        description: descriptions[name],
        inputSchema: readInputs[name],
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (raw: unknown): Promise<CallToolResult> => {
        try {
          const data = await read(name, actor, raw);
          return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
        } catch (error) {
          const code = error instanceof DomainError ? error.code : 'internal';
          return { isError: true, content: [{ type: 'text', text: code }] };
        }
      },
    );
  }
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    // JSON responses have already been queued; no session or SSE stream survives the request.
    await server.close();
  }
}

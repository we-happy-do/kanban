<div align="center">
  <h1>TraceBoard (Team Kanban)</h1>
  <p><strong>Lightweight self-hosted Kanban &amp; sprint workspace with a built-in read-only MCP server.</strong></p>
  <p>Manage backlogs, iterations, grouped tables, and team capacity on your own server — while Claude &amp; Cursor safely query sprint burndowns, blockers, and auditable change logs with zero write permissions and zero PII leaks.</p>

  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#connect-claude--cursor-via-mcp">MCP Integration</a> ·
    <a href="docs/api/openapi.yaml">OpenAPI Spec</a> ·
    <a href="docs/deployment.md">HTTPS Deployment</a> ·
    <a href="README.zh-CN.md">简体中文</a>
  </p>

  <img src="docs/assets/03-board-en.png" alt="TraceBoard Sprint Kanban View" width="100%" />
</div>

---

## Why TraceBoard?

Most self-hosted project tools are either too heavy (requiring a cluster of services like Jira/Plane) or completely blind to AI workflows. Handing full write API keys or database credentials to an LLM agent is a security risk.

**TraceBoard** is built for small, desktop-first engineering teams who want:

- **Safe AI visibility by design**: Native stateless Streamable HTTP MCP (`/api/mcp`) and read-only JSON API (`/api/v1/*`). Project admins issue named, expiring Bearer tokens. Comment access is opt-in per token. Emails, login names, task descriptions, and credentials are never exposed.
- **Real sprint intelligence**: ECharts sprint burndown charts, member capacity &amp; workload rates, dependency blocking (`blockedByCount`), sub-item &amp; checklist progress, saved grouped tables, and snapshot-based change provenance (`get_iteration_change_summary` + `list_changes`).
- **Zero-bloat self-hosting**: Single-node Docker Compose + Caddy automatic HTTPS (`compose.yaml`), or host standalone mode managed via an interactive TUI console (`@clack/prompts`) and pure JSON CLI.
- **High-trust engineering**: Next.js 16 + React 19 + Tailwind v4 + PostgreSQL, enforced by a strict 6-layer one-way DAG architecture, automated ESLint/AST guards, dual-database test isolation, Playwright E2E, and Stryker mutation testing.

---

## Connect Claude / Cursor via Read-Only MCP

1. Open **Project Settings → AI Read-Only Tokens** and issue a named, expiring token (optionally check **Allow reading comments**).
2. Point any Streamable HTTP MCP client to `https://<your-host>/api/mcp` with `Authorization: Bearer <token>` (POST-only, stateless, no SSE, no server-side sessions).

<p align="center">
  <img src="docs/assets/04-mcp-tokens-en.png" alt="AI Read-Only Token Management" width="100%" />
</p>

### Built-in Read-Only MCP Tools

| Tool                                            | Purpose                                                                                                             |
| :---------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `list_projects` / `list_iterations`             | Discover accessible projects and sprint ranges                                                                      |
| `list_items`                                    | Query backlog or sprint items with dates, estimates, `blockedByCount`, child/checklist progress &amp; custom fields |
| `list_item_links` / `list_item_comments`        | Inspect dependencies (`blocked_by`, `blocks`, `relates_to`) and paginated comments (opt-in)                         |
| `get_iteration_analytics`                       | Sprint/month/week KPIs, daily burndown series, status/type breakdown &amp; member load rates                        |
| `get_iteration_member_stats`                    | Per-member open/completed counts and non-double-counted estimate days                                               |
| `get_iteration_change_summary` / `list_changes` | Auditable change summaries and cursor-paginated change provenance with source links                                 |

### TypeScript MCP SDK Example

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'sprint-brief', version: '1.0.0' });
const transport = new StreamableHTTPClientTransport(new URL('/api/mcp', process.env.KANBAN_URL), {
  requestInit: { headers: { Authorization: `Bearer ${process.env.KANBAN_TOKEN}` } },
});

await client.connect(transport);
const res = await client.callTool({
  name: 'get_iteration_analytics',
  arguments: { projectId: process.env.PROJECT_ID, iterationId: process.env.ITERATION_ID },
});
console.log(res.structuredContent);
await client.close();
```

Full contract and security rules: [AI Integration Guide](docs/ai-integration.md) · [OpenAPI 3.1](docs/api/openapi.yaml).

---

## More Screenshots

|                                Projects Workspace                                 |                                 Public Demo &amp; Login                                  |
| :-------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------: |
| <img src="docs/assets/02-projects-en.png" alt="Projects Overview" width="100%" /> | <img src="docs/assets/01-login-en.png" alt="Sign In with One-Click Demo" width="100%" /> |

---

## Quick Start

Requires **Node.js 24 LTS** and **Docker Compose**.

### Option 1: Interactive TUI Console (Fastest Local Start)

```sh
git clone https://github.com/we-happy-do/kanban.git && cd kanban
bash setup.sh   # or: fish setup.fish
```

The interactive `@clack/prompts` console starts PostgreSQL (`55432`), runs migrations, guides you through setting the initial `admin` password, and lets you switch between `dev` and lightweight `prod` standalone mode with one keystroke.

### Option 2: Single-Node Production HTTPS (Docker + Caddy)

```sh
git clone https://github.com/we-happy-do/kanban.git && cd kanban
# Configure DATABASE_URL, POSTGRES_PASSWORD, and HTTPS APP_BASE_URL in .env
docker compose up -d --build
```

See [Deployment, Bootstrap &amp; Backup Runbook](docs/deployment.md) for HTTPS setup and disaster-recovery drills. For public English demo hosting (with auto-fill credentials &amp; periodic reset), see `compose.demo.yaml` and [GCP Demo Runbook](docs/marketing/gcp-demo-runbook.md).

---

## Architecture &amp; Verification

The codebase enforces a strict 6-layer one-way dependency DAG (`shared/lib ← components/ui ← server ← actions ← ui ← app`) with zero runtime cycles:

```sh
npm run check     # format:check + lint + typecheck (next typegen && tsc --noEmit) + unit & architecture guards
npm run verify    # full gate: check + standalone build + integration tests + Playwright E2E
```

- **UI Language**: Built-in `English` / `简体中文` switcher on the login screen and workspace navigation rail (`APP_DEFAULT_LOCALE=en` sets English as default).

---

## Explicit Non-Goals

- **Desktop-first only** (`1280×800` and `1920×1080`): No mobile UI compromises on dense tables or sprint boards.
- **Strictly read-only AI**: MCP will never mutate tasks or run arbitrary SQL.
- **Not a Jira / Feishu clone**: Built for small teams that value speed, clarity, and clean self-hosting.

---

## License

[MIT](LICENSE)

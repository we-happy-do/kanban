<div align="center">
  <h1>TraceBoard</h1>
  <p><strong>Lightweight self-hosted desktop Kanban &amp; sprint workspace for small teams (5–30 people).</strong></p>
  <p>Built on a <strong>"Just-Enough"</strong> design philosophy — run cleanly on a single node with zero ops bloat, focusing on backlogs, sprint boards, grouped tables, timeline scheduling, and team capacity without enterprise clutter.</p>

  <p>
    <a href="#target-team-size--just-enough-philosophy">Philosophy</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="docs/api/openapi.yaml">Read-Only OpenAPI</a> ·
    <a href="docs/deployment.md">HTTPS Deployment</a> ·
    <a href="README.zh-CN.md">简体中文</a>
  </p>

  <img src="docs/assets/03-board-en.png" alt="TraceBoard Sprint Kanban View" width="100%" />
</div>

---

## Target Team Size &amp; "Just-Enough" Philosophy

- **Target team size**: **Private self-hosting for small product &amp; engineering teams (5–30 people)** — runs comfortably on a single Docker host or local server without clusters or dedicated ops.
- **"Just-Enough" design philosophy**:
  - **High-frequency essentials only**: Backlogs, sprint boards, grouped tables, timeline schedules, parent/child rollups, blocking dependencies, custom fields, and member capacity — no bloated enterprise approval workflows, multi-tenancy, or heavy remote integration platforms.
  - **Desktop-first without compromise**: Designed for `1280×800` and `1920×1080` desktop browsers so dense tables and boards stay fast and clear.
  - **OpenCode-first &amp; controlled private-network boundary**: Cross-project inspection, `externalKey`-idempotent sync, and project maintenance run primarily through the zero-dependency standalone client `skills/traceboard-cli/tb.mjs` with a workspace global token (issued under **Workspace Admin → Global Tokens** and executed via `POST /api/tb`), while host-local direct DB access uses `npm run tb`; legacy single-project `project_tokens` remain supported, and `/api/v1/*` stays strictly read-only without exposing emails, login names, task descriptions, or credentials.

---

## Key Capabilities

- **Focused sprint workspace**: Multi-dimensional tables (filter, group, inline edit, bulk actions, saved views), Kanban board, timeline scheduling, item detail drawer, subtask estimate rollups, dependency blocking (`blockedByCount`), and custom fields.
- **Real sprint &amp; workload visibility**: ECharts sprint burndown charts, member capacity &amp; load rates, personal "My Tasks" dashboard, and snapshot-based auditable change logs.
- **Zero-bloat self-hosting**: Single-node Docker Compose + Caddy automatic HTTPS (`compose.yaml`), or host standalone mode managed via an interactive TUI console (`@clack/prompts`) and local CLI.
- **High-trust engineering**: Next.js 16 + React 19 + Tailwind v4 + PostgreSQL, enforced by a strict 6-layer one-way DAG architecture, automated ESLint/AST guards, dual-database test isolation, and Playwright E2E.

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
git clone https://github.com/we-happy-do/traceboard.git && cd traceboard
bash setup.sh   # or: fish setup.fish
```

The interactive `@clack/prompts` console starts PostgreSQL (`55432`), runs migrations, guides you through setting the initial `admin` password, and lets you switch between `dev` and lightweight `prod` standalone mode with one keystroke. For non-interactive automation, use `npm run cli -- <subcommand>` (see `config.example.json`).

### Option 2: Single-Node Production HTTPS (Docker + Caddy)

```sh
git clone https://github.com/we-happy-do/traceboard.git && cd traceboard
# Configure DATABASE_URL, POSTGRES_PASSWORD, and HTTPS APP_BASE_URL in .env
docker compose up -d --build
```

See [Deployment, Bootstrap &amp; Backup Runbook](docs/deployment.md) for HTTPS setup and disaster-recovery drills. For public English demo hosting (with auto-fill credentials &amp; periodic reset), see `compose.demo.yaml`.

### OpenCode &amp; Business CLI (Standalone Remote Client + Local Direct)

For OpenCode and everyday team automation, TraceBoard provides a zero-dependency standalone Node.js 24 client `skills/traceboard-cli/tb.mjs` — **no repository clone or `npm install` required**. Copy `skills/traceboard-cli/` (or install via `npx skills add <owner>/<repo> --skill traceboard-cli`), configure once with your server URL and a global token issued under **Workspace Admin → Global Tokens**, and run cross-project due/blocked queries (returning `assigneeLogin` and direct web `url` for internal messaging notifications), `externalKey`-idempotent imports, change/analytics/workload reports, and project settings maintenance (host-local direct DB operations use `npm run tb -- --local` inside the repository; `POST /api/tb` re-verifies token validity and active admin issuers inside every write transaction, and blocks remote token management, account creation, and project deletion; restrict `/api/tb` at your reverse proxy if exposed publicly):

```sh
node skills/traceboard-cli/tb.mjs config set --profile default --url https://tb.lan --token "<SECRET>" --default --json
node skills/traceboard-cli/tb.mjs items list --open --due-in-days 3 --include-overdue --json
node skills/traceboard-cli/tb.mjs items import --project PROJ --scope backlog --file ./tasks.json --dry-run --json
```

See the [TraceBoard CLI Skill Guide](skills/traceboard-cli/SKILL.md) and [AI &amp; OpenCode Integration Guide](docs/ai-integration.md) for full commands and OpenCode workflows (`npm run cli` remains dedicated to server/DB/TUI operations).

### Optional: Project-Scoped Read-Only JSON API

For single-project read-only reporting scripts, project admins can issue named, expiring Bearer tokens under **Project Settings → AI Read-Only Tokens** and query the frozen `/api/v1/*` endpoints (strictly read-only; comment access is opt-in per token; never returns login names, emails, or descriptions). See [AI &amp; OpenCode Integration Guide](docs/ai-integration.md) and [OpenAPI 3.1](docs/api/openapi.yaml).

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
- **Not a bloated enterprise suite**: No multi-tenancy, heavy approval engines, or remote protocol layers (remote MCP server removed).
- **No public write API platform**: `/api/v1/*` stays strictly read-only and frozen; the controlled `POST /api/tb` endpoint is scoped to private-network maintenance (supporting workspace global tokens and legacy single-project tokens, while always blocking remote token issuance/revocation, account creation, and project deletion; for public deployments, restrict `/api/tb` at the reverse proxy or only issue `read_only` tokens).

---

## License

[MIT](LICENSE)

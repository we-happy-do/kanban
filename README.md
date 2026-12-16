<div align="center">
  <h1>TraceBoard (Team Kanban)</h1>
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
  - **Local-first &amp; scoped single-project boundary**: Deployment, administration, and bulk maintenance run via `npm run tb` CLI (local direct DB access, or private-network single-project execution via `POST /api/tb` using an explicit `read_write` project token); `/api/v1/*` stays strictly read-only and never exposes emails, login names, task descriptions, or credentials.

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
git clone https://github.com/we-happy-do/kanban.git && cd kanban
bash setup.sh   # or: fish setup.fish
```

The interactive `@clack/prompts` console starts PostgreSQL (`55432`), runs migrations, guides you through setting the initial `admin` password, and lets you switch between `dev` and lightweight `prod` standalone mode with one keystroke. For non-interactive automation, use `npm run cli -- <subcommand>` (see `config.example.json`).

### Option 2: Single-Node Production HTTPS (Docker + Caddy)

```sh
git clone https://github.com/we-happy-do/kanban.git && cd kanban
# Configure DATABASE_URL, POSTGRES_PASSWORD, and HTTPS APP_BASE_URL in .env
docker compose up -d --build
```

See [Deployment, Bootstrap &amp; Backup Runbook](docs/deployment.md) for HTTPS setup and disaster-recovery drills. For public English demo hosting (with auto-fill credentials &amp; periodic reset), see `compose.demo.yaml`.

### Admin Business CLI (Local Direct &amp; Private-Network Remote Modes)

For administrators and coding agents (e.g. OpenCode), TraceBoard ships a dual-mode business CLI `npm run tb` (reusing `src/server/` transactions and validation): run directly against the local database on the host, or target a single project over a private network via `POST /api/tb` using an explicit `read_write` project token (locked to one project, re-verifying token validity and active project-admin issuer inside every write transaction; restrict `/api/tb` at your reverse proxy if exposed publicly):

```sh
npm run tb -- projects list --json
npm run tb -- items import --project PROJ --scope backlog --file ./tasks.json --dry-run --json
npm run tb -- settings show --project PROJ --json
```

See the [TraceBoard CLI Skill Guide](skills/traceboard-cli/SKILL.md) for full commands and OpenCode workflows (installable via `npx skills add <owner>/<repo> --skill traceboard-cli`; `npm run cli` remains dedicated to server/DB/TUI operations).

### Optional: Project-Scoped Read-Only JSON API

For read-only reporting scripts, project admins can issue named, expiring Bearer tokens under **Project Settings → AI Read-Only Tokens** and query `/api/v1/*` (strictly read-only; comment access is opt-in per token). See [Read-Only JSON API Guide](docs/ai-integration.md) and [OpenAPI 3.1](docs/api/openapi.yaml).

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
- **No public write API platform**: `/api/v1/*` stays strictly read-only; the controlled `POST /api/tb` endpoint is scoped to private-network single-project maintenance tokens (for public deployments, restrict `/api/tb` at the reverse proxy or only issue `read_only` tokens) and never exposes workspace-wide or cross-project writes.

---

## License

[MIT](LICENSE)

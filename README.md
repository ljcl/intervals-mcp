# Intervals Extra (intervals-mcp)

[![CI](https://github.com/ljcl/intervals-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/ljcl/intervals-mcp/actions/workflows/ci.yml)
[![Storybook](https://img.shields.io/badge/Storybook-live-ff4785?logo=storybook&logoColor=white)](https://ljcl.github.io/intervals-mcp/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

A single-user remote MCP server for intervals.icu run data and analysis, with interactive MCP Apps.

All text tools and every MCP App talk to intervals.icu directly and
are verified against a real account; see [docs/tools.md](docs/tools.md) for
the full catalog. Configuration is checked at startup: a bad variable stops
the server with a message naming it, and the key's presence is reported on
`/health`.

**History.** This project began as [strava-mcp](https://github.com/ljcl/strava-mcp)
and was migrated to intervals.icu as its data source; nothing in the server
talks to Strava today.

## Setup

### 1. Get an intervals.icu API key

1. Log in to [intervals.icu](https://intervals.icu)
2. Go to Settings, Developer Settings
3. Copy your personal API key

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` with your values:

```env
INTERVALS_API_KEY=your_api_key
```

All variables are listed in [docs/operations.md](docs/operations.md#environment-variables).

### 3. Run it

Local development (needs [Bun](https://bun.sh/)):

```bash
bun install
bun run dev
```

Docker:

```bash
docker compose up -d
```

Compose publishes the port on `127.0.0.1` only, which is all a tunnel needs.
To reach the server from other machines on your LAN, set `BIND_ADDR=0.0.0.0`
in `.env`, and set `MCP_AUTH_TOKEN` too
([operations.md](docs/operations.md#docker-notes)).

Prefer the prebuilt image? Pull `ghcr.io/ljcl/intervals-mcp:latest`, the
newest release (also on the
[MCP registry](https://registry.modelcontextprotocol.io) as
`io.github.ljcl/intervals-mcp`), and point your compose `image:` at it instead
of building; you still supply your own API key. `:edge` tracks unreleased
`main`. Published images carry SBOM/provenance attestations you can verify; see
[operations.md](docs/operations.md#verifying-a-pulled-image).

`GET /health` reports liveness without spending an intervals.icu API request;
with `MCP_AUTH_TOKEN` it also reports config and rate-limit state. Response
shapes and monitoring guidance: [operations.md](docs/operations.md#health-check).

Point any client at `http://localhost:3000/mcp`. Repo layout, task runner,
tests, coverage gates, and Storybook workflow: [docs/development.md](docs/development.md).
Agent conventions live in [AGENTS.md](AGENTS.md).

## Connecting to AI Tools

Most AI tools (Claude Desktop, Claude Code, etc.) need an HTTPS URL to reach
your MCP server. Since the server runs on your local network, you'll need a
tunnel to expose it.

### Tailscale Funnel (Recommended)

[Tailscale Funnel](https://tailscale.com/kb/1223/funnel) exposes a local port to the internet over HTTPS with no configuration:

```bash
tailscale funnel --bg 3000
# → https://your-machine.tail1234.ts.net
```

Set `PUBLIC_URL` in your `.env` to the resulting URL.

### Cloudflare Tunnel

```bash
cloudflared tunnel --url http://localhost:3000
```

### Securing the endpoint

A tunnel makes `/mcp` reachable by anyone who discovers the URL, so they can
use the intervals.icu API key configured on the server (the key itself is
never exposed to them). Set `MCP_AUTH_TOKEN` to a
long random secret (`openssl rand -hex 32`) and every `/mcp` request requires
`Authorization: Bearer <token>`; each client snippet below shows where the
header goes. The secret also gates the detailed half of `/health`, again only as that
header, never as a URL parameter. Full
details: [operations.md](docs/operations.md#securing-the-endpoint).

Set it in `.env` alongside your API key; `docker-compose.yml` forwards it
automatically.

```text
AI Tool (Claude Desktop, Claude Code, etc.)
    │  HTTPS
HTTPS Tunnel (Tailscale / Cloudflare)
    │  HTTP (localhost:3000)
intervals-mcp Server (Docker / Bun)
    │  HTTPS
intervals.icu API
```

### Client configuration

The server works with any MCP client that supports the Streamable HTTP
transport. In every snippet below, replace `https://your-public-url` with
your tunnel URL (or `http://localhost:3000` for local development), and
include the `Authorization` header only if you set `MCP_AUTH_TOKEN`.

#### Claude Desktop

Add to your Claude configuration
(`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "intervals-mcp": {
      "type": "url",
      "url": "https://your-public-url/mcp",
      "headers": { "Authorization": "Bearer your-mcp-auth-token" }
    }
  }
}
```

Restart Claude Desktop to load the new configuration.

#### Claude Code

```bash
claude mcp add --transport http intervals-mcp https://your-public-url/mcp \
  --header "Authorization: Bearer your-mcp-auth-token"
```

#### Cursor

Add to `.cursor/mcp.json` in your project (or `~/.cursor/mcp.json` for all projects):

```json
{
  "mcpServers": {
    "intervals-mcp": {
      "url": "https://your-public-url/mcp",
      "headers": { "Authorization": "Bearer your-mcp-auth-token" }
    }
  }
}
```

#### VS Code

Add to `.vscode/mcp.json` in your workspace (or run **MCP: Add Server** from the command palette):

```json
{
  "servers": {
    "intervals-mcp": {
      "type": "http",
      "url": "https://your-public-url/mcp",
      "headers": { "Authorization": "Bearer your-mcp-auth-token" }
    }
  }
}
```

#### Other clients (generic Streamable HTTP)

Any client that speaks [Streamable HTTP](https://modelcontextprotocol.io/docs/concepts/transports) can connect to the `/mcp` endpoint directly. The endpoint serves the 2026-07-28 revision: clients send stateless requests carrying the `io.modelcontextprotocol/*` envelope keys and the `Mcp-Method`/`Mcp-Name` headers (`server/discover` advertises capabilities). A 2025-era client (one that opens with `initialize`) is served statelessly too, because claude.ai loads MCP Apps that way, but it gets no write tool: `log-activity`, `update-activity`, `update-wellness` and `update-gear` need a 2026-07-28 client. POST JSON-RPC messages with an `Accept: application/json, text/event-stream` header. Protocol details: [docs/architecture.md](docs/architecture.md#runtime-and-transport).

## Tools

The full catalog of tools, prompts and skills, permission behaviour, and
example requests live in [docs/tools.md](docs/tools.md). The server also ships
[skills over MCP](docs/tools.md#skills), which Claude and Claude Code load when
a task needs them. All text tools and every MCP
App's data handler talk to intervals.icu directly.

## Documentation

| Doc | Contents |
| --- | -------- |
| [docs/tools.md](docs/tools.md) | Full catalog of tools, prompts and skills, permission behaviour, example requests |
| [docs/operations.md](docs/operations.md) | Environment variables, the API key, health endpoint, rate limits, endpoint security |
| [docs/architecture.md](docs/architecture.md) | Server architecture: transport, HTTP layer, cache, error taxonomy, analysis math |
| [docs/api-notes.md](docs/api-notes.md) | Calling the intervals.icu API: auth, endpoints, verified behaviour from Phases 1 and 2 |
| [docs/mcp-apps.md](docs/mcp-apps.md) | MCP App packages: shared shell, mobile, theming, per-app details |
| [docs/development.md](docs/development.md) | Monorepo mechanics: Turborepo, coverage gates, Storybook gates, Docker build |
| [docs/releasing.md](docs/releasing.md) | Release automation: Conventional Commit PR titles, release-please, publishing |
| [docs/project.md](docs/project.md) | Issue tracking and project board |
| [docs/Intervals_MCP_Server.md](docs/Intervals_MCP_Server.md) | Capability reference to upload as project knowledge in a Claude project, for a client without skills over MCP. Generated from `apps/server/skills/`: edit the skills, not this file |

PRs are squash-merged and the **PR title becomes the commit on `main`**, so write it as a [Conventional Commit](https://www.conventionalcommits.org/) (`fix:` patch, `feat:` minor, any `!` or `BREAKING CHANGE:` footer major; `chore:`/`docs:`/`refactor:`/`ci:` release nothing). A CI check rejects non-conforming titles; see [docs/releasing.md](docs/releasing.md).

## Troubleshooting

**Server exits at startup:** The message names the variable to fix, one line per bad variable. See [operations.md](docs/operations.md#environment-variables).

**AI tool can't reach the server** — MCP requires an HTTPS URL. Use a tunnel (Tailscale Funnel or Cloudflare Tunnel) to expose your local server. See [Connecting to AI Tools](#connecting-to-ai-tools).

**API key errors:** Check `/health` first: `api_key_configured` tells you whether the server has a key set at all. If it is `true` but calls still fail, read `upstream.intervals.last_failure`: a `401` or `403` there means the key is wrong or revoked; generate a new one at intervals.icu, Settings, Developer Settings, and update `INTERVALS_API_KEY`. See [operations.md](docs/operations.md#intervalsicu-api-key).

**Today's run is missing, or dates are a day off:** Check `time_zone` and `time_zone_source` on `/health`. With `TZ` unset (or `UTC`), the server uses your intervals.icu time zone; set `TZ` to choose one. See [operations.md](docs/operations.md#time-zone).

**"Cloudflare … answered with a challenge":** Cloudflare, in front of intervals.icu, stopped the request before it reached intervals.icu, so this is not an API key problem. Wait a few minutes and retry. See [operations.md](docs/operations.md#rate-limits-and-resilience).

**Client can't connect (401 or unsupported protocol version):** Each refused `/mcp` request writes one `mcp_rejected` line to the server log with its status, JSON-RPC code and, when the client sent it, its name. A 401 means the bearer token is missing or wrong. Code `-32022` means the client's envelope names an MCP revision the server does not serve. See [operations.md](docs/operations.md#rejected-requests).

**Is the server up and reachable?** `curl https://your-public-url/health`. It answers without touching the intervals.icu API, so it works even when your rate limit is exhausted.

**Client re-prompts for read tools after I granted them** — A release likely renamed a tool or changed its input schema; grants are stored per tool identity, so that drops the grant. Releases say so in the changelog. Otherwise persistence lives in the client — check both connector-level and per-tool settings. See [docs/tools.md](docs/tools.md#tool-permissions).

## License

MIT

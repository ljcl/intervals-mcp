# Documentation

Reference documentation for intervals-mcp. Start here when a task leaves the
files below; the always-loaded agent context lives in
[AGENTS.md](../AGENTS.md), and the user-facing README covers install and
connection.

| Doc | Read it when |
| --- | ------------ |
| [architecture.md](architecture.md) | Changing server internals: transport, HTTP layer, cache, error taxonomy, analysis math, tool metadata, protocol testing |
| [mcp-apps.md](mcp-apps.md) | Adding or changing an MCP App package, or anything in `packages/ui` / `packages/data` |
| [tools.md](tools.md) | Adding, renaming, or describing tools, prompts and skills; the single catalog for all three |
| [api-notes.md](api-notes.md) | Calling the intervals.icu API; record verified behaviour here |
| [operations.md](operations.md) | Running or configuring a deployed instance: env vars, auth, health, rate limits, security |
| [development.md](development.md) | Monorepo mechanics: Turborepo, boundaries, coverage ratchets, Storybook gates, Docker image build |
| [releasing.md](releasing.md) | Shipping: Conventional Commit titles, release-please, image and registry publishing |
| [project.md](project.md) | Filing or triaging issues, editing the project board |
| [Intervals_MCP_Server.md](Intervals_MCP_Server.md) | Setting up a Claude project that uses this server, for a client without skills over MCP; upload as project knowledge. Generated from the skills ([tools.md](tools.md#skills)) |

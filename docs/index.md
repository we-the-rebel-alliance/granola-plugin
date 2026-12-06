# Granola

**Granola's official MCP server in OpenCode: meetings as events, notes, transcripts and exports.**

Granola for OpenCode is for people whose meeting notes live in Granola. It reads the signed-in person's meetings as
events for automations, reports who is signed in, and passes Granola's 20 MCP tools through to the agent: find a
meeting, read a summary, search a transcript, create a folder, update notes. Each account alias is its own Granola MCP
server, so two accounts never share an OAuth session, permission rule or cursor.

## Start here

| Goal | Page |
|---|---|
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Read your first meeting | [Quick start](getting-started/quickstart.md) |
| Set options and access | [Configuration](configuration.md) |
| Add a second account | [Accounts](accounts.md) |
| Read meetings on a timer | [Automations](automations.md) |
| Fix a failure | [Troubleshooting](guides/troubleshooting.md) |

## What it declares

The plugin has five methods of its own (`status`, `probe`, `events_list`, `plan_export_markdown` and
`export_markdown`), 20 pass-through `mcp:<tool>` rows, two sources, `granola.meetings` and `granola.meetings.list`,
and one action, `granola.meetings.export`. It emits no bus event. The complete declaration is in
[Capabilities](capabilities.md); the error codes are in [Errors](reference/errors.md).

## How a read works

```mermaid
flowchart LR
  A[Agent or automation] --> B[events_list]
  B --> C[OpenCode MCP executor]
  C --> D[Granola MCP server for the alias]
  D --> E[search_meetings and get_meetings]
  E --> F[Meeting events]
  F --> G[Cursor]
```

OpenCode owns the transport, the sign-in and the permission rule. Granola owns the tool inputs and results. The plugin
declares the account, maps the answer and returns a page with a cursor; it stores nothing.

## Help

- [Troubleshooting](guides/troubleshooting.md) for a sign-in, an account or a cursor.
- [Security](reference/security.md) for what leaves the machine and what an event carries.
- [Architecture](development/architecture.md) for the provider and the OpenCode APIs.

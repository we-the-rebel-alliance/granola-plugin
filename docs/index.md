# Granola

**Granola's official MCP server in OpenCode: meetings as events, notes, transcripts and exports.**

Granola for OpenCode is for people whose meeting notes live in Granola. It reads the signed-in person's meetings as
events for automations, reports who is signed in, and declares Granola's 20 MCP tools: raw reads pass through, the seven action-backed raw
mutating tools are hook-guarded, `update_folder` and `update_summary` follow their `write` class, and preview-then-commit pairs handle changes to notes, titles, summaries and folders. Under contract v0.8.3 permissions allow by default under `all` unless a user OpenCode rule asks or denies, `ask-changes` asks for mutating methods, and `read-only` denies them. Each
account alias is its own Granola MCP server, so two accounts never share an OAuth session, permission rule or cursor.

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

The plugin has twenty methods of its own (`status`, `accounts_list`, `probe`, `events_list`, `plan_export_markdown`,
`export_markdown`, and the fourteen `plan_*` and `commit_*` methods of the seven Granola writes, including folder
membership previews showing title, visibility, audience and role from `list_meeting_folders`), 20 pass-through `mcp:<tool>` rows, three sources,
`granola.meetings`, `granola.meetings.list` and `granola.folders`, and eight actions. It emits one bus event, `changed`. The complete declaration is in
[Capabilities](capabilities.md); the error codes are in [Errors](reference/errors.md).

## How a read works

| From | To |
|---|---|
| Agent or automation | `events_list` |
| `events_list` | OpenCode MCP executor |
| OpenCode MCP executor | Granola MCP server for the alias |
| Granola MCP server for the alias | `search_meetings` and `get_meetings` |
| `search_meetings` and `get_meetings` | Meeting events |
| Meeting events | Cursor |

OpenCode owns the transport, the sign-in and the permission rule. Granola owns the tool inputs and results. The plugin
declares the account, maps the answer and returns a page with a cursor. Pending previews and commit results are kept
locally in `opencode/plugin-data/granola/execution.sqlite` under `$XDG_DATA_HOME` (default `~/.local/share`); see
[Security](reference/security.md).

## Help

- [Troubleshooting](guides/troubleshooting.md) for a sign-in, an account or a cursor.
- [Security](reference/security.md) for what leaves the machine and what an event carries.
- [Architecture](development/architecture.md) for the provider and the OpenCode APIs.

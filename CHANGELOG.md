# Changelog

## 0.0.2 (2026-12-01)

- The plugin runs on plugin-contract v0.1.1, and `status` records each account's sign-in state change as an event:
  `account.signed_in.v1` when an alias becomes ready, and `account.signed_out.v1` when it needs sign-in again.
- `SHA256SUMS` names each release file by its bare name, so `sha256sum -c SHA256SUMS` passes where the files were
  downloaded.
- `cross-spawn` is held at 7.1.2, past GHSA-ghv9-86vm-4v8m. The plugin ships no runtime dependency.

## 0.0.1 (2026-12-01)

- The README reads to the repository standard and states the contract: what the plugin is for, what it publishes, what
  it consumes and who runs it.

## 0.0.0 (2026-11-25)

- Rebuilt greenfield on plugin-contract v0: one `register` call, `status` through `statusAnswer`, `probe`,
  `events_list` and `export_markdown`, and every reachable Granola MCP tool (all but the hidden `sign_out`) declared as a pass-through method with its class.
- The bundled skills `granola` and `granola-meeting-brief` are registered at setup through `ctx.skill.transform`, so
  OpenCode loads them after install; the contract's `register` does not register skills.
- Accounts through the `accounts` module: one remote MCP server per alias, `granola` and `granola-<alias>`, each with
  its own OAuth session.
- Two sources, `granola.meetings` (events) and `granola.meetings.list` (a list snapshot), private and free.
- No bus events: the plugin's own write is a local Markdown file, and pass-through writes are executed by Granola's MCP
  server.

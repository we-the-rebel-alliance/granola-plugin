# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `accounts` | object | none | One profile per account alias. The MCP server holds each alias's sign-in, so a profile has no fields of its own. |
| `exportDirectory` | string | `"~/Granola"` | Folder for Markdown exports. Absolute, or starting with ~/. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
| `oauth` | object | none |  |
<!-- /generated:configuration -->

## Configure two accounts

```json
{
  "access": "ask-changes",
  "accounts": { "work": {}, "personal": {} },
  "exportDirectory": "/home/ana/Granola",
  "allowUntestedHost": false
}
```

- `access` is the ceiling. `all` runs every method except the ones with an ask or deny, `ask-changes` asks before a
  non-read and `read-only` refuses one. Every export and non-local commit, `give_feedback` and the two transcript reads
  ask at every level, `all` included; the seven action-backed raw mutating MCP tools ask every time on direct calls (off
  at `read-only`), while `update_folder` and `update_summary` follow their `write` class.
- `accounts` is one profile per alias, in the order status lists them. A profile has no fields: the MCP server holds
  the sign-in.
- `exportDirectory` is where `export_markdown` writes the file `plan_export_markdown` previewed. It may be absolute or
  start with `~/`; the default is `~/Granola`.
- `allowUntestedHost` is accepted and has no effect. The plugin targets OpenCode `2.6.7`; another release starts and
  `status` reports it as untested. Only a missing required host API refuses, naming each missing API.

## One account

With no `accounts` option there is exactly one `default` account, served by the MCP server `granola`:

```json
{ "access": "read-only" }
```

Methods that take an `account` may leave it out when the plugin has one account.

# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | all allows every non-denied method; ask-changes asks before a change; read-only allows reads only. |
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

- `access` is the permission level. `all` allows every non-denied method by default, `ask-changes` asks before a
  mutating method and `read-only` denies one. A manifest `effect: "deny"` and explicit user OpenCode rules always
  apply. The two transcript reads stay class `read` and return verbatim speech; `give_feedback` is a direct `send` that
  no action reaches and is offered only when the user asks; `update_folder` and `update_summary` follow their `write`
  class.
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

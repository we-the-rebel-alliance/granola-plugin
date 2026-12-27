# Errors

Every failure reads `CODE: What happened. Next step: What to do.` Status reasons are redacted and cut to 160
characters. The plugin adds no codes of its own; they come from the contract. The generated table in the repository
README is the complete list. This page says what to do about each one.

## Sign-in and accounts

| Code | What to do |
|---|---|
| `NEEDS_SIGN_IN` | Open `/mcps` and choose the server (`granola` or `granola-<alias>`), or run `opencode mcp auth <server>`. |
| `SCOPE_MISSING` | Confirm the scope OpenCode asks for. The plugin requests no scope of its own. |
| `ACCOUNT_REQUIRED` | Pass `account`, one of the aliases `status` lists. |
| `ACCOUNT_UNKNOWN` | The alias is not configured. Add it under `accounts` and sign in to its server. |
| `ACCOUNT_MISMATCH` | The item belongs to another account than the alias signed in. Sign the alias in with the right account, then retry. |

## Reads

| Code | What to do |
|---|---|
| `CURSOR_INVALID` | Read again without the cursor, or pass it with the account, provider-reported current owner and grant revision that issued it. |
| `CURSOR_EXPIRED` | Granola no longer keeps the history the cursor names. Read again without it. |
| `RATE_LIMITED` | Wait a minute, then retry with fewer, narrower calls. |
| `BUDGET_EXCEEDED` | Raise the person's budget for the source, or read a smaller window. |
| `SOURCE_DISABLED` | Turn the source back on for the person. |
| `TOO_LARGE` | Read a smaller window; `granola.meetings` has `maxBytes` 262144 and `granola.meetings.list` has `maxBytes` 65536. |
| `UNAVAILABLE` | Retry once, then call `status`; Granola may be unreachable or the answer unreadable as a whole. |

## Exports

| Code | What to do |
|---|---|
| `INPUT_INVALID` | Fix the input against the method's schema. `meeting_ids` takes 1 to 20 IDs, `content` is `notes`, `transcript` or `both`, and `path` is relative. |
| `TOO_LARGE` | The export would pass 8 MB. Export fewer meetings or less content. |
| `UNAVAILABLE` | A provider read failed, so nothing was written. Retry once, then call `status`. |

## Input, host and permissions

| Code | What to do |
|---|---|
| `SOURCE_UNKNOWN` | The plugin declares no such source. Use `granola`. |
| `SCHEMA_VIOLATION` | An answer did not keep the contract's shape, or a bundled skill file is malformed. The error names the file. |
| `PERMISSION_DENIED` | The person's own rule refused the call. Change the rule or the `access` level. See [Access](access.md). |
| `PLAN_INVALID` | The plan is missing or belongs to another method. Plan again. |
| `PLAN_USED` | The plan is already in flight or failed after it started, including an explicit failure, an unreadable answer or a thrown write call. Check Granola, then plan a new change; do not reuse the spent plan. |
| `GRANT_INVALID` | The action grant did not verify or was already spent. Ask the person again. |
| `HOST_UNTESTED` | Unused on startup: OpenCode `2.6.7` is the supported target, other releases start and `status` reports them as untested, and `allowUntestedHost` has no effect. Only a missing required host API refuses startup with `UNAVAILABLE`. |
| `OPTIONS_INVALID` | The options do not match their schema. See [Configuration](../configuration.md). |

## A malformed skill file

Setup reads every `skills/<id>/SKILL.md` and parses its frontmatter as YAML. A block scalar (`>`, `|`, `>-`, `|-`)
registers its text; a bare marker, invalid YAML or a missing field fails setup with `SCHEMA_VIOLATION` and a next step.
Reinstall the plugin or fix the file named in the error.

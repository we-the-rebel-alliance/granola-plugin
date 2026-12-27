# Accounts

Several aliases at once, each signed in separately.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

The profile has no fields.
<!-- /generated:accounts -->

## Sign in

The mechanism is `mcp`: Granola's official MCP server holds the credentials. OpenCode adds one remote server per
alias, named `granola` for `default` and `granola-<alias>` for every other alias. Each server has its own OAuth
session, so two aliases are two independent sign-ins.

Sign in through OpenCode's MCP sign-in, once per alias. In a terminal, `opencode mcp auth granola-work` opens the
sign-in page for the `work` alias. To sign out, use `opencode mcp logout granola-work`; the plugin declares no
sign-out method, so an agent cannot end a session for the person.

The profile has no fields: the MCP server holds the sign-in, and the plugin has nothing else to configure per alias.

## Picking an account

Pass `account: "<alias>"` on every method that takes one: `events_list`, `probe`, `plan_export_markdown` and every
`plan_*` write preview. With two aliases and no account, the call is refused with `ACCOUNT_REQUIRED`, whose next step
lists the aliases. A commit runs as the account its plan was made for: `export_markdown` and every `commit_*` take no
account, and the register resolves one from the plan. A preview binds the host account alias, server,
provider-reported owner and, when reported, active workspace from `get_account_info`; a commit re-reads that answer and
refuses a plan for another account, server, owner or workspace with `PLAN_INVALID` or `ACCOUNT_MISMATCH` before any
write. Folder membership previews read `list_meeting_folders` to show title, visibility, audience and role, and
re-check those facts before committing. An alias the
plugin does not serve is `ACCOUNT_UNKNOWN`.

Granola's own MCP tools take no `account`: each alias is a different server, so `tools["granola-work"].search_meetings`
reads the `work` account and no other. A permission rule for one alias never reaches another alias's tools.

Cursors are bound to the account, its provider-reported current owner and the host grant revision. A cursor issued for
`work` under one owner or grant revision and passed under another alias, owner or grant revision is `CURSOR_INVALID`,
never a silent restart.

## Status and account listing

`status` lists every alias in the order the options name them, with `ready`, `needs_sign_in` or `error`. `accounts_list`
takes no account and returns every configured alias with its server, non-secret identity label and `active` state
without changing active credentials. Disconnecting or revoking one alias clears only that alias's cached owner and
plan state. The owner is present once `probe` or `events_list` has read it for that alias. A failure's reason is one line of
at most 160 characters, with query values, bearer credentials and token-shaped words replaced.

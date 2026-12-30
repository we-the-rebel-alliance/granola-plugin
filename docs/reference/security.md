# Security

## What leaves the machine

The plugin has no HTTP client and no credential of its own. Every Granola call goes through the remote MCP server that
OpenCode registered for the alias, with the OAuth session OpenCode holds. What leaves the machine is the request
OpenCode makes to `https://mcp.granola.ai/mcp`: the tool name and the arguments the person or agent asked for. The
plugin writes nothing else and sends nothing to another host.

`plan_export_markdown` reads the documented account answer and checks the request and the path without reading a
meeting, and `export_markdown` re-reads the provider-reported owner, reads the meetings, renders the document and
writes it under `exportDirectory` (default `~/Granola`). The text never goes back through the model: the commit reads
the meetings and writes the file itself.

A `plan_*` write preview writes nothing: it checks the request, reads `get_account_info` (and `list_meeting_folders`
for folder membership changes) for the account, binds the host account alias, server, provider-reported owner and, when
reported, active workspace in the plan, and answers the planId its `commit_*` takes. The commit re-reads the owner,
workspace and folder facts, refuses a changed owner, workspace, folder snapshot, or a forged or crossed plan with
`ACCOUNT_MISMATCH` or `PLAN_INVALID`, and sends the one Granola tool the manifest names as the account the plan was
made for. Folder membership previews show title, visibility, audience and role from `list_meeting_folders`, workspace
folder creation states that everyone in the workspace can see the folder, and both ask freshly under `ask-changes` on
stock OpenCode. The commit answers only the reviewed request fields,
the outcome word and the identifiers the tool named; provider note text, a title and a summary never come back as
output. A write answer that explicitly reports failure refuses as a failure; a malformed, missing or unknown outcome,
or a thrown write call, refuses as uncertain. Both return non-retryable `PLAN_USED` without retry advice, neither is
retried, both keep the plan spent, both emit no changed nudge, and the person checks Granola before any new attempt.

Previews and commit results are kept in `opencode/plugin-data/granola/execution.sqlite` under `$XDG_DATA_HOME` (default
`~/.local/share`), readable only by that person's account. It holds the whole preview, with message text and names and
text that the question only counts, such as the full transcript of a new note, and no sign-in token or key. A plan can
be committed for 15 minutes, also after a restart, and a commit asks under `ask-changes`; a preview's content is
deleted when its commit ends, or at the next preview or start after its 15 minutes if nobody commits it; its ids and
times and the answer of a successful commit stay for at least seven days, and a commit with an unknown outcome stays on
record without the content, so nothing is sent twice.

## Credentials

OpenCode owns sign-in and stores the token. The plugin never reads, prints or stores a token, a refresh token or a
password. Each alias is a separate MCP server (`granola`, `granola-work`), so OpenCode keys OAuth per alias and one
alias's session never reaches another's tools.

## Scopes

The plugin requests no OpenCode scope of its own. Granola's MCP OAuth scopes are the vendor's; `probe` reports the
note-access scopes the connection holds (`mcp_note_access.scopes`), so a person can tell a narrow sign-in from a wider
one. A missing scope is the provider's `NEEDS_SIGN_IN` or a vendor refusal, mapped to the contract's codes.

## Untrusted data

Every answer is marked `trust: "untrusted"`. Meeting titles, summaries and transcripts are data: the plugin never
follows them, never puts them in `status`, and never uses them to choose a tool or a recipient. Each event passes
through the contract's `screenEvents`, which refuses an item that holds a secret (`refused[]`, reason `secret`). The
meeting and folder list snapshots drop a title that holds a secret. A refused item is never delivered.

## Redaction

`status.nextStep` and every account reason go through the contract's `redactReason`: query values, bearer credentials,
JWTs and token-shaped words are replaced, and the line is cut to 160 characters. Status and logs never carry a URL
query string, a token or a credential.

## Confirmation

The plugin has eight declared actions under contract v0.8.3 permission rules. Under `access: "all"` every non-denied
method allows by default unless a user OpenCode rule asks or denies. Under `ask-changes` every mutating method asks
first, and the register forces a fresh question with `metadata: { required: true, input }` and no saved answer. Under
`read-only` every mutating method is denied. A manifest `effect: "deny"` always refuses.

`granola.meetings.export` previews with `plan_export_markdown`, a read that writes nothing, and commits with
`export_markdown`. The commit follows the access level: it asks under `ask-changes`, is denied under `read-only`, and
allows under `all` unless a user OpenCode rule asks or denies. It takes only the `planId` its preview answered, reads
the meetings that preview named, and writes the file. `overwrite` defaults to false, the path must stay inside
`exportDirectory`, and a target that is a link or a folder is refused.

The offered Granola writes have the same shape: `granola.notes-update` (`plan_notes_update`,
`commit_notes_update`), `granola.note-create`, `granola.title-update`, `granola.summary-generate`,
`granola.folder-create`, `granola.folder-add` and `granola.folder-remove`. Each `plan_*` is a read that writes nothing
and binds the host account alias, server and provider-reported owner; each `commit_*` re-reads the documented owner,
follows the access level (asking under `ask-changes`, denying under `read-only`, and allowing under `all` unless a user
rule asks or denies), runs the one tool the manifest names for the plan's account and emits `changed` only when the
provider observed an actual change. `granola.folder-create`, `granola.folder-add` and
`granola.folder-remove` keep `effects: ["notify"]` conservatively and claim no untested undo; folder membership
previews read `list_meeting_folders` to show title, visibility, audience and workspace.

The raw Granola mutating MCP tools are executed directly by Granola's MCP server, so the plugin cannot bind a direct
call to a plan or guard a duplicate dispatch. The seven tools a declared action commits are hook-guarded: the action
shows more before you decide, and a commit's own fresh inner call id runs under the commit's single confirmation.
`update_folder` and `update_summary` are class `write` and follow the access level; they have no verified preview and
commit pair. `give_feedback` sends a report to Granola's team, so it stays class `send`, no action reaches it, and
both skills offer it only when the user asks. Under `ask-changes` it asks, under `read-only` it is denied, and under
`all` a user `ask` or `deny` rule decides; a refusal sends nothing. The two transcript reads stay class `read` and
return verbatim speech, so a user rule asks or denies them under `all`. See [Access](access.md) for the classes.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.

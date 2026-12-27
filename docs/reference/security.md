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
folder creation states that everyone in the workspace can see the folder, and both ask freshly every time on stock
OpenCode. The commit answers only the reviewed request fields,
the outcome word and the identifiers the tool named; provider note text, a title and a summary never come back as
output. A write answer that explicitly reports failure refuses as a failure; a malformed, missing or unknown outcome,
or a thrown write call, refuses as uncertain. Both return non-retryable `PLAN_USED` without retry advice, neither is
retried, both keep the plan spent, both emit no changed nudge, and the person checks Granola before any new attempt.

Previews and commit results are kept in `opencode/plugin-data/granola/execution.sqlite` under `$XDG_DATA_HOME` (default
`~/.local/share`), readable only by that person's account. It holds the whole preview, with message text and names and
text that the question only counts, such as the full transcript of a new note, and no sign-in token or key. A plan can
be committed for 15 minutes, also after a restart, and the commit asks as always; a preview's content is deleted when
its commit ends, or at the next preview or start after its 15 minutes if nobody commits it; its ids and times and the
answer of a successful commit stay for at least seven days, and a commit with an unknown outcome stays on record without
the content, so nothing is sent twice.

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
list snapshot drops a title that holds a secret. A refused item is never delivered.

## Redaction

`status.nextStep` and every account reason go through the contract's `redactReason`: query values, bearer credentials,
JWTs and token-shaped words are replaced, and the line is cut to 160 characters. Status and logs never carry a URL
query string, a token or a credential.

## Confirmation

The plugin has six declared actions. `granola.meetings.export` previews with `plan_export_markdown`, a read that
writes nothing, and commits with `export_markdown`, which carries `effect: "ask"`:

- under `access: "all"` it still asks first, including when the export includes verbatim transcripts;
- under `ask-changes` it asks first;
- under `read-only` it is refused.

The commit takes only the `planId` its preview answered, reads the meetings that preview named, and writes the file.
`overwrite` defaults to false, the path must stay inside `exportDirectory`, and a target that is a link or a folder is
refused.

The offered Granola writes have the same shape: `granola.notes-update` (`plan_notes_update`,
`commit_notes_update`), `granola.note-create`, `granola.title-update`, `granola.summary-generate` and
`granola.folder-create` (private folders only). Each `plan_*` is a read that writes nothing and binds the host
account alias, server and provider-reported owner; each `commit_*` carries `effect: "ask"`, re-reads the documented
owner, runs the one tool the manifest names for the plan's account and emits `changed` only when the provider
observed an actual change. `granola.folder-create`, `granola.folder-add` and `granola.folder-remove` keep
`effects: ["notify"]` conservatively and claim no untested undo; folder membership previews read `list_meeting_folders`
to show title, visibility, audience and workspace. The raw `add_note_to_folder` and `remove_note_from_folder` MCP
tools carry `effect: "ask"` and ask every time on direct calls (off at `read-only`), while a commit runs its fresh inner
call id under the commit's single confirmation.

The raw Granola mutating MCP tools are executed directly by Granola's MCP server, so the plugin cannot bind a direct
call to a plan or guard a duplicate dispatch. The seven tools a declared action commits carry `effect: "ask"` and
ask every time on direct calls (off at `read-only`); the action shows more before you decide, and a commit's own fresh
inner call id runs under the commit's single confirmation. `update_folder` and `update_summary` are class `write` and
follow the access level; they have no verified preview
and commit pair. `give_feedback` sends a report to Granola's team, so it carries `effect: "ask"`: the
generated rule asks the person under every access level, including `all`, and a refusal sends nothing. The namespace
line and every skill say the same, and the ask does not depend on the model reading them. See [Access](access.md) for
the classes.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.

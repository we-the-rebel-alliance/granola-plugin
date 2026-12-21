# Security

## What leaves the machine

The plugin has no HTTP client and no credential of its own. Every Granola call goes through the remote MCP server that
OpenCode registered for the alias, with the OAuth session OpenCode holds. What leaves the machine is the request
OpenCode makes to `https://mcp.granola.ai/mcp`: the tool name and the arguments the person or agent asked for. The
plugin writes nothing else and sends nothing to another host.

`plan_export_markdown` checks the request and the path without reading a meeting, and `export_markdown` reads the
meetings, renders the document and writes it under `exportDirectory` (default `~/Granola`). The text never goes back
through the model: the commit reads the meetings and writes the file itself.

A `plan_*` write preview calls Granola not at all: it checks the request and answers the planId its `commit_*` takes.
The commit sends the one Granola tool the manifest names, as the account the plan was made for, and answers only the
outcome word and the identifiers the tool named. Note text, a title and a summary never come back as output. A commit
also checks that the plan's output names the account it runs as, so a plan the register kept for another alias is
refused with `PLAN_INVALID` before any tool runs.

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

The plugin has eight declared actions. `granola.meetings.export` previews with `plan_export_markdown`, a read that
writes nothing, and commits with `export_markdown`:

- under `access: "all"` it runs without an ask, and the tool's description says so;
- under `ask-changes` it asks first;
- under `read-only` it is refused.

The commit takes only the `planId` its preview answered, reads the meetings that preview named, and writes the file.
`overwrite` defaults to false, the path must stay inside `exportDirectory`, and a target that is a link or a folder is
refused.

The seven Granola writes have the same shape: `granola.notes-update` (`plan_notes_update`, `commit_notes_update`),
`granola.note-create`, `granola.title-update`, `granola.summary-generate`, `granola.folder-create`,
`granola.folder-add` and `granola.folder-remove`. Each `plan_*` is a read that calls Granola not at all; each
`commit_*` runs the one tool the manifest names for the plan's account and emits `changed`.
`commit_folder_add` is class `share`, because a note added to a workspace folder is shared with everyone in the
workspace, and its action carries `effect: "notify"`, so the grant it takes names a person's confirmation.
`commit_folder_remove` is class `delete`. A folder write says in its preview that adding a note shares it with everyone
who can see the folder, and that removing one may revoke their access.

The pass-through Granola writes (`update_*`, `remove_*`, `give_feedback`) are executed by Granola's MCP
server; the plugin declares each one's class, and the access module generates its rule. `give_feedback` sends a report
to Granola's team, so it carries `effect: "ask"`: the generated rule asks the person under every access level,
including `all`, and a refusal sends nothing. The namespace line and every skill say the same, and the ask does not
depend on the model reading them. See [Access](access.md) for the classes.

## Reporting

Report a vulnerability through GitHub's private vulnerability reporting on this repository. Do not open a public issue
with a credential, a token or a person's data in it.

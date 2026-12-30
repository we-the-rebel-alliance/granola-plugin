# Access

`access` is the level the plugin generates into every agent's OpenCode permission rules:

| Level | Reads | Writes, sends, shares, deletes and exports |
|---|---|---|
| `all` (default) | run | run unless a user rule asks or denies, or the method denies |
| `ask-changes` | run | ask first |
| `read-only` | run | never run |

Contract v0.8.3 uses allow-by-default permissions: under `all` every non-denied method runs without a forced prompt,
and the person adds OpenCode permission rules or sets `options.access` when they want prompts or denials. A manifest
`effect: "deny"` turns a method off at every level. Explicit user OpenCode rules always apply, and a rule for `work`
never reaches another alias's tools.

## The classes

Every method has one class, and the class decides how `access` treats it:

- **read** runs at every level. Every `plan_*` write preview is a read: it checks the request and reads only the
  documented account answer and folder list to bind the observed owner and folder facts; it writes nothing.
- **write** changes a note, a title, a summary or a folder description, and the raw `update_folder` and `update_summary`
  tools are class `write` too. Four `commit_*` methods are writes (`commit_notes_update`, `commit_note_create`,
  `commit_title_update` and `commit_summary_generate`).
- **send** reaches another person or Granola's team. `give_feedback` sends a report to Granola, is never part of an
  action, and is offered only when the user asks. Under `ask-changes` it asks first while `read-only` denies it, and
  under `all` a user ask or deny rule decides.
- **share** widens access to a folder's audience. Raw `add_note_to_folder` shares a note. `commit_folder_create` and
  `commit_folder_add` are `share`; workspace folder creation states that everyone in the workspace can see the folder,
  and folder membership shows the folder's title, visibility and audience from `list_meeting_folders`.
- **delete** removes a note from a folder and revokes folder-derived access. Raw `remove_note_from_folder` and
  `commit_folder_remove` are `delete`.
- **export** writes a local Markdown file. `export_markdown` is the one class `export` method.

The two transcript reads, `get_meeting_transcript` and `search_transcripts`, are class `read` and return verbatim
speech by other people, so a user OpenCode rule asks or denies them. `give_feedback` is a direct `send`, never exposed
through an action, and the plugin never sends it on its own.

## Confirmation

Under `ask-changes`, every mutating method asks first, and the register forces a fresh question with
`metadata: { required: true, input }` and no saved answer. Under `read-only`, every mutating method is denied and hidden
from the model. Under `all`, every non-denied method allows by default, so a person who wants a prompt or a refusal adds
an OpenCode permission rule for that method or MCP tool. `effect: "deny"` always refuses.

`give_feedback` keeps its `send` class, and no action reaches it. Under `ask-changes` it asks through the generated
rule; under `read-only` it is denied; under `all` a user `ask` or `deny` rule decides. Both skills offer it only when
the user asks to report a Granola problem and never to retry after a decline.

The seven raw mutating Granola MCP tools a declared action commits are hook-guarded: the action shows more before you
decide, and the commit's own fresh inner `call_<uuid>` runs under its single confirmation. `update_folder` and
`update_summary` are class `write` and follow the access level. The vendor executes the raw tools directly, so the
plugin cannot bind a direct call to a plan or stop a duplicate dispatch; use the preview and commit pair for the seven
covered changes to see more before you decide.

Eight declared actions preview, then commit. `plan_export_markdown` and `export_markdown` are the local export: the
preview reads the documented account answer, checks the request and the path and answers the file it will write,
and the commit re-reads the owner and writes it. The offered Granola writes have the same shape:

| Action | Preview | Commit | Class and action effects |
|---|---|---|---|
| `granola.meetings.export` | `plan_export_markdown` | `export_markdown` | export, local |
| `granola.notes-update` | `plan_notes_update` | `commit_notes_update` | write, local |
| `granola.note-create` | `plan_note_create` | `commit_note_create` | write, local |
| `granola.title-update` | `plan_title_update` | `commit_title_update` | write, local |
| `granola.summary-generate` | `plan_summary_generate` | `commit_summary_generate` | write, local |
| `granola.folder-create` | `plan_folder_create` | `commit_folder_create` | share, notify |
| `granola.folder-add` | `plan_folder_add` | `commit_folder_add` | share, notify |
| `granola.folder-remove` | `plan_folder_remove` | `commit_folder_remove` | delete, notify |

A `plan_*` method writes nothing, reads `get_account_info` (and `list_meeting_folders` for folder membership changes),
binds the host account alias, host server, provider-reported owner and, when reported, active workspace in the plan,
and answers the planId its `commit_*` takes. The commit re-reads that answer (and folder facts for membership
changes), runs the one Granola tool the manifest names as the account the plan was made for, and emits `changed`
for `granola.meetings` only when the provider observed an actual change. A plan for another account, server,
provider-reported owner or workspace is refused with `PLAN_INVALID` or `ACCOUNT_MISMATCH` before any write. An explicit
failure write answer refuses as a failure; a malformed or unknown answer or a thrown write call refuses as uncertain.
Both return non-retryable `PLAN_USED` without retry advice, emit no changed nudge and leave no reusable plan.
`overwrite` defaults to false on the export, and the export path must stay inside the export folder.

`granola.folder-create`, `granola.folder-add` and `granola.folder-remove` keep `effects: ["notify"]` conservatively
and claim no untested undo. Folder membership previews show title, visibility, audience and role from
`list_meeting_folders`, and workspace folder creation states that everyone in the workspace can see the folder. No
folder write claims an untested undo action.

The plugin emits one bus event, `changed`, when an observed write actually changed `granola.meetings`.

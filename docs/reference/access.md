# Access

`access` is the ceiling for every method:

| Level | Reads | Writes, sends, shares, deletes and exports |
|---|---|---|
| `all` (default) | run | run, except the methods that always ask or deny |
| `ask-changes` | run | ask first |
| `read-only` | run | never run |

The two transcript reads and `give_feedback` ask first at every access level. `get_meeting_transcript` and
`search_transcripts` return verbatim speech by other participants. `give_feedback` sends a report to Granola's team, so
it can never run silently, not even under `access: "all"` and not even when Granola's own server instructions invite an
agent to report a tool error. Every own export and every non-local commit carries `effect: "ask"` as well, so it asks
under `all` too. The seven raw mutating MCP tools a declared action commits (`update_private_notes`,
`create_meeting_note_from_transcript`, `update_meeting_title`, `generate_summary`, `create_folder`,
`add_note_to_folder` and `remove_note_from_folder`) carry `effect: "ask"` so direct calls ask every time (off at
`read-only`), while a commit's own fresh inner call id runs without a second question. The other raw mutating tools (`update_folder`
and `update_summary`) are class `write` and follow the access level. A rule for `work` never reaches another alias's
tools.

## The classes

Every method has one class, and the class decides how `access` treats it:

- **read** runs at every level, except the two transcript reads, which ask first. Every `plan_*` write preview is a
  read: it checks the request and reads only the documented account answer to bind the observed owner; it writes
  nothing.
- **write** changes a note, a title or a summary, and the raw `update_folder` and `update_summary` tools are class
  `write` too. Four `commit_*` methods are writes (`commit_notes_update`, `commit_note_create`, `commit_title_update` and `commit_summary_generate`), each with `effect: "ask"` and a fresh forced question on stock OpenCode.
- **send** reaches another person or Granola's team. `give_feedback` sends a report to Granola and carries
  `effect: "ask"`, so the host asks the person before it sends, whatever the level.
- **share** widens access to a folder's audience. Raw `add_note_to_folder` shares a note, carries `effect: "ask"` and
  asks every time on direct calls (off at `read-only`). `commit_folder_create` is `share` with `effect: "ask"`, creates
  a private or workspace folder, asks freshly every time and states that a workspace folder is visible to everyone in
  the workspace. `commit_folder_add` is `share` with `effect: "ask"`, asks freshly every time and shows the folder's
  title, visibility and audience from `list_meeting_folders`.
- **delete** removes a note from a folder and revokes folder-derived access. Raw `remove_note_from_folder` carries
  `effect: "ask"` and asks every time on direct calls (off at `read-only`); `commit_folder_remove` is `delete` with
  `effect: "ask"`, asks freshly every time and shows the folder's title, visibility and audience from
  `list_meeting_folders`.
- **export** writes a local Markdown file. `export_markdown` is the one class `export` method and carries
  `effect: "ask"`, because an export can include verbatim transcripts.

## Confirmation

Under `ask-changes`, every non-read asks first. Under `read-only`, every non-read is denied and hidden from the model.
A person's own narrower rule still wins.

`give_feedback` asks under every level, because its `effect: "ask"` narrows the rule its class would otherwise
generate. The generated rule is `granola_give_feedback` for `default` and `granola-<alias>_give_feedback` for another
alias, and OpenCode's native permission prompt stands between the model and the send. A refusal sends nothing.

The seven raw mutating Granola MCP tools a declared action commits ask every time on direct calls (off at `read-only`):
they carry `effect: "ask"` and the permission hook forces a fresh question unless the call is the commit's own fresh
inner call id. `update_folder` and `update_summary` are class `write` and follow the access level. The vendor executes
the tools directly, so the plugin cannot bind a direct call to a plan or stop a duplicate dispatch; use the preview and
commit pair for the seven covered changes to see more before you decide.

Eight declared actions preview, then commit. `plan_export_markdown` and `export_markdown` are the local export: the
preview reads the documented account answer, checks the request and the path and answers the file it will write,
and the commit re-reads the owner and writes it. The offered Granola writes have the same shape:

| Action | Preview | Commit | Class and effect |
|---|---|---|---|
| `granola.notes-update` | `plan_notes_update` | `commit_notes_update` | write, ask, local |
| `granola.note-create` | `plan_note_create` | `commit_note_create` | write, ask, local |
| `granola.title-update` | `plan_title_update` | `commit_title_update` | write, ask, local |
| `granola.summary-generate` | `plan_summary_generate` | `commit_summary_generate` | write, ask, local |
| `granola.folder-create` | `plan_folder_create` | `commit_folder_create` | share, ask, notify |
| `granola.folder-add` | `plan_folder_add` | `commit_folder_add` | share, ask, notify |
| `granola.folder-remove` | `plan_folder_remove` | `commit_folder_remove` | delete, ask, notify |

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
and claim no untested undo. Workspace folders and folder membership ask freshly every time; folder membership previews
show title, visibility, audience and role from `list_meeting_folders`, and workspace folder creation states that
everyone in the workspace can see the folder. No folder write claims an untested undo action.

The plugin emits one bus event, `changed`, when an observed write actually changed `granola.meetings`.

# Access

`access` is the ceiling for every method:

| Level | Reads | Writes, sends, shares, deletes and exports |
|---|---|---|
| `all` (default) | run | run, except the methods that always ask |
| `ask-changes` | run | ask first |
| `read-only` | run | never run |

Three methods always ask first, at every access level. `get_meeting_transcript` and `search_transcripts` return
verbatim speech by other participants. `give_feedback` sends a report to Granola's team, so it can never run silently,
not even under `access: "all"` and not even when Granola's own server instructions invite an agent to report a tool
error. A pass-through MCP tool keeps its own server's rules, one per alias, so a rule for `work` never reaches another
alias's tools.

## The classes

Every method has one class, and the class decides how `access` treats it:

- **read** runs at every level, except the two transcript reads, which ask first. Every `plan_*` write preview is a
  read: it checks the request and calls Granola not at all.
- **write** changes a note, a folder, a title or a summary. Five `commit_*` methods are writes (`commit_notes_update`, `commit_note_create`, `commit_title_update`, `commit_summary_generate` and `commit_folder_create`).
- **send** reaches another person or Granola's team. `give_feedback` sends a report to Granola and carries
  `effect: "ask"`, so the host asks the person before it sends, whatever the level.
- **share** reaches everyone who can see a folder. `add_note_to_folder` shares a note, so confirm it is wanted, and so
  does `commit_folder_add`; the action `granola.folder-add` carries `effect: "notify"` for the same reason.
- **delete** removes a note from a folder. `commit_folder_remove` is this class, as `remove_note_from_folder` is.
- **export** writes a local Markdown file. `export_markdown` is the one class `export` method.

## Confirmation

Under `ask-changes`, every non-read asks first. Under `read-only`, every non-read is denied and hidden from the model.
A person's own narrower rule still wins.

`give_feedback` asks under every level, because its `effect: "ask"` narrows the rule its class would otherwise
generate. The generated rule is `granola_give_feedback` for `default` and `granola-<alias>_give_feedback` for another
alias, and OpenCode's native permission prompt stands between the model and the send. A refusal sends nothing.

A pass-through Granola write is executed by Granola's MCP server, not by the plugin. The plugin declares its class, and
the access module generates the rule.

Eight declared actions preview, then commit. `plan_export_markdown` and `export_markdown` are the local export: the
preview checks the request and the path and answers the file it will write, and the commit writes it. The seven Granola
writes have the same shape:

| Action | Preview | Commit | Class and effect |
|---|---|---|---|
| `granola.notes-update` | `plan_notes_update` | `commit_notes_update` | write, local |
| `granola.note-create` | `plan_note_create` | `commit_note_create` | write, local |
| `granola.title-update` | `plan_title_update` | `commit_title_update` | write, local |
| `granola.summary-generate` | `plan_summary_generate` | `commit_summary_generate` | write, local |
| `granola.folder-create` | `plan_folder_create` | `commit_folder_create` | write, local |
| `granola.folder-add` | `plan_folder_add` | `commit_folder_add` | share, notify |
| `granola.folder-remove` | `plan_folder_remove` | `commit_folder_remove` | delete, local |

A `plan_*` method writes nothing, calls Granola not at all, and answers the planId its `commit_*` takes. The commit
runs the one Granola tool the manifest names, as the account the plan was made for, and emits `changed` for
`granola.meetings`. `overwrite` defaults to false on the export, the export path must stay inside the export folder,
and the access rule is the confirmation for every commit.

`commit_folder_add` is class `share` and its action carries `effect: "notify"`, because a note added to a workspace
folder is shared with everyone in the workspace. A host shows that people are reached before the commit runs, and the
grant the commit needs names a person's confirmation.

The plugin emits one bus event, `changed`, after every commit.

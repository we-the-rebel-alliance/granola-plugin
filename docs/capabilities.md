# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `accounts_add` | admin | none | none |
| `accounts_remove` | admin | none | none |
| `probe` | read | optional | `get_account_info` |
| `events_list` | read | optional | `get_account_info`, `search_meetings`, `get_meetings`, `list_meeting_folders` |
| `plan_export_markdown` | read | optional | `get_account_info` |
| `export_markdown` | export | none | `get_account_info`, `get_meetings`, `get_meeting_transcript` |
| `plan_notes_update` | read | optional | `get_account_info` |
| `commit_notes_update` | write | none | `get_account_info`, `update_private_notes` |
| `plan_note_create` | read | optional | `get_account_info` |
| `commit_note_create` | write | none | `get_account_info`, `create_meeting_note_from_transcript` |
| `plan_title_update` | read | optional | `get_account_info` |
| `commit_title_update` | write | none | `get_account_info`, `update_meeting_title` |
| `plan_summary_generate` | read | optional | `get_account_info` |
| `commit_summary_generate` | write | none | `get_account_info`, `generate_summary` |
| `plan_folder_create` | read | optional | `get_account_info` |
| `commit_folder_create` | share | none | `get_account_info`, `create_folder` |
| `plan_folder_add` | read | optional | `get_account_info`, `list_meeting_folders` |
| `commit_folder_add` | share | none | `get_account_info`, `list_meeting_folders`, `add_note_to_folder` |
| `plan_folder_remove` | read | optional | `get_account_info`, `list_meeting_folders` |
| `commit_folder_remove` | delete | none | `get_account_info`, `list_meeting_folders`, `remove_note_from_folder` |
| `mcp:add_note_to_folder` | share | none | `add_note_to_folder` |
| `mcp:create_folder` | write | none | `create_folder` |
| `mcp:create_meeting_note_from_transcript` | write | none | `create_meeting_note_from_transcript` |
| `mcp:generate_summary` | write | none | `generate_summary` |
| `mcp:get_account_info` | read | none | `get_account_info` |
| `mcp:get_agent_brief` | read | none | `get_agent_brief` |
| `mcp:get_meeting_attachment` | read | none | `get_meeting_attachment` |
| `mcp:get_meeting_transcript` | read | none | `get_meeting_transcript` |
| `mcp:get_meetings` | read | none | `get_meetings` |
| `mcp:give_feedback` | send | none | `give_feedback` |
| `mcp:list_meeting_folders` | read | none | `list_meeting_folders` |
| `mcp:list_templates` | read | none | `list_templates` |
| `mcp:query_granola_meetings` | read | none | `query_granola_meetings` |
| `mcp:remove_note_from_folder` | delete | none | `remove_note_from_folder` |
| `mcp:search_meetings` | read | none | `search_meetings` |
| `mcp:search_transcripts` | read | none | `search_transcripts` |
| `mcp:update_folder` | write | none | `update_folder` |
| `mcp:update_meeting_title` | write | none | `update_meeting_title` |
| `mcp:update_private_notes` | write | none | `update_private_notes` |
| `mcp:update_summary` | write | none | `update_summary` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `granola.meetings` | events | `meeting` | `events_list` | meeting | true | `get_account_info`, `search_meetings`, `get_meetings` | free |
| `granola.meetings.list` | snapshot | `list` | `events_list` | meeting | true | `search_meetings`, `get_meetings` | free |
| `granola.folders` | snapshot | `list` | `events_list` | meeting | true | `list_meeting_folders` | free |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `granola.meetings.export` | local | `plan_export_markdown` | `export_markdown` |
| `granola.notes-update` | local | `plan_notes_update` | `commit_notes_update` |
| `granola.note-create` | local | `plan_note_create` | `commit_note_create` |
| `granola.title-update` | local | `plan_title_update` | `commit_title_update` |
| `granola.summary-generate` | local | `plan_summary_generate` | `commit_summary_generate` |
| `granola.folder-create` | notify | `plan_folder_create` | `commit_folder_create` |
| `granola.folder-add` | notify | `plan_folder_add` | `commit_folder_add` |
| `granola.folder-remove` | notify | `plan_folder_remove` | `commit_folder_remove` |

### Bus events

`rpc.granola.changed`
<!-- /generated:capabilities -->

## Notes

- **`status`** reads no account. It reports the plugin's version, the OpenCode host, one entry per alias with its live
  MCP connection state and the owner once a probe has answered, the agents whose rules lack the generated access
  effects, and a redacted next step. No content and no credential.
- **`probe`** reads `get_account_info` once for an account and answers the owner (the Granola address under `mailto:`)
  and the note-access scopes. It reads no meeting.
- **`events_list`** reads the `granola.meetings` source for one account: meetings as normalised events, oldest first,
  with the title, start, note link, attendees and Granola's summary. A cursor is bound to the plugin, source, account,
  provider-reported current owner and host grant revision; another account, owner or grant revision is
  `CURSOR_INVALID`. It carries the last meeting's start and id, so a page boundary inside one timestamp neither skips
  nor repeats an event. With `list: "meetings"` it answers the `granola.meetings.list` snapshot instead: up to 50
  recent meeting titles, newest first, `editable: false`. With `list: "folders"` it answers the `granola.folders`
  snapshot: folder titles from `list_meeting_folders`, in provider order, `editable: false`, with secret and
  over-budget titles dropped to stay within 64 KB.
- **`plan_export_markdown`** previews one local Markdown file for 1 to 20 meetings: notes, transcripts or both. It is
  a read: it reads the documented account answer, checks the request and the path, writes nothing, binds the observed
  owner in the plan, and answers the file's path, meetings, content and `overwrite`. It is the preview of the action
  `granola.meetings.export`.
- **`export_markdown`** commits that preview: it takes only the `planId`, re-reads the owner, reads the meetings, writes
  the file the preview named, and answers its path, size and SHA-256 checksum. Under `ask-changes` it asks first, under
  `read-only` it is refused, and under `all` it allows unless a user OpenCode rule asks or denies. `overwrite` defaults
  to false.
- **The offered Granola writes plan, then commit.** Each `plan_*` method is a read: it checks the request, reads the
  documented account answer and binds the host account alias, host server and provider-reported owner in the plan.
  The plugin has no trusted issuer or workspace contract, so it claims neither and does not silently omit or invent
  them. Each `commit_*` method takes only the `planId`, re-reads the same documented answer, runs the one tool the
  manifest names for the account the plan was made for, follows the access level (asking under `ask-changes`,
  refusing under `read-only`, and allowing under `all` unless a user rule asks or denies), and emits `changed` for
  `granola.meetings` only when the provider observed an actual change. A plan for another account, server or
  provider-reported owner is refused before any write. The offered pairs are `plan_notes_update` and
  `commit_notes_update` (`update_private_notes`), `plan_note_create` and `commit_note_create`
  (`create_meeting_note_from_transcript`), `plan_title_update` and `commit_title_update` (`update_meeting_title`),
  `plan_summary_generate` and `commit_summary_generate` (`generate_summary`), `plan_folder_create` and
  `commit_folder_create` (`create_folder`), `plan_folder_add` and `commit_folder_add` (`add_note_to_folder`), and
  `plan_folder_remove` and `commit_folder_remove` (`remove_note_from_folder`). The preview's answer names what will
  change, so a host confirms it in one sentence list.
- **Workspace folders and folder membership show their audience.** `plan_folder_create` and `commit_folder_create`
  accept `visibility: "workspace"`, and `plan_folder_add`, `commit_folder_add`, `plan_folder_remove` and
  `commit_folder_remove` are offered actions with truthful `share` and `delete` classes. Folder membership previews
  read `list_meeting_folders` to show title, visibility, audience and role, refuse unlisted folders, and re-check those
  facts plus the active workspace before committing; workspace folder creation states that everyone in the workspace
  can see the folder. Under `ask-changes` each mutating call asks freshly with `metadata: { required: true, input }` and
  no saved answer; under `all` permissions allow by default unless a user rule asks or denies. The raw
  `add_note_to_folder` and `remove_note_from_folder` MCP tools stay hook-guarded.
- **`commit_note_create` bounds the transcript to 40,000 characters.** The host keeps at most 64 KB of one plan, so a
  longer transcript is sent in parts, each part its own preview and commit; the first part's answer names the
  `upload_id` the next one sends.
- **The MCP tools** are declared individually, not as `mcp:*`, because their classes differ: `add_note_to_folder` shares
  a note with the folder's audience, `remove_note_from_folder` deletes and revokes folder-derived access,
  `give_feedback` sends to Granola's team, and the rest read or write. Their account is the server an agent calls
  (`granola`, `granola-work`), so the methods take no `account`. The seven raw tools a declared action commits are
  hook-guarded; `update_folder` and `update_summary` are class `write` and follow the access level, with no verified
  preview and commit pair. `get_meeting_transcript` and `search_transcripts` are class `read` and return verbatim speech
  by other people; `give_feedback` is class `send`, no action reaches it, and both skills offer it only when the user
  asks. Under contract v0.8.3 permissions allow by default under `all` unless a user OpenCode rule asks or denies,
  `ask-changes` asks for mutating methods, `read-only` denies them, and a refusal sends nothing.
- **Granola sign-out (`"sign_out"`)** is served by Granola but is not declared: the plugin does not expose it, and sign-out stays
  `opencode mcp logout granola` (or `granola-<alias>`). Declaring it would promise a method the plugin does not
  register.
- **The sources** are `granola.meetings` (an events feed of `meeting` items, private, free, 256 KB per answer, note
  URLs on `notes.granola.ai`), `granola.meetings.list` (a `list` snapshot, private, free, 64 KB) and `granola.folders`
  (a `list` snapshot of folder titles from `list_meeting_folders`, private, free, 64 KB). The two meeting sources share
  the service `granola.meetings`; folders use their own `granola.folders` service, so a person turns each service on or
  off.
- **Eight actions, one bus event.** The plugin's actions are `granola.meetings.export`, `granola.notes-update`,
  `granola.note-create`, `granola.title-update`, `granola.summary-generate`, `granola.folder-create`,
  `granola.folder-add` and `granola.folder-remove`. No action is invented for a declared tool without a verified input
  schema or for `give_feedback`: `update_folder` and `update_summary` stay raw `write` tools, and Granola declares no
  meeting-share tool. Each offered Granola write commit changes a note or a folder the `granola.meetings` source lists,
  so an observed change emits `changed`, and an app re-reads through `events_list` instead of guessing; the local
  export commit emits nothing. An explicit failure answer (`error`, `failed` and similar) refuses as a failure; a
  malformed or unknown answer or a thrown write call refuses as uncertain. Both return non-retryable `PLAN_USED`
  without retry advice, neither emits a nudge and neither is retried. Granola's MCP server executes the raw tools, not
  the plugin, so no plan can make a direct call duplicate-safe.

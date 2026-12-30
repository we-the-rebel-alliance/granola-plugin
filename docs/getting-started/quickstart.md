# Quick start

This path starts from nothing and ends with the agent reading one meeting and exporting its notes. It assumes the
Granola account can sign in to the MCP server.

## 1. Install and sign in

```sh
opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.13
opencode mcp auth granola
```

## 2. See who is signed in

Ask the agent:

```text
Who is signed in to Granola?
```

`status` answers with every alias and its state, and `probe` names the Granola address behind the alias. Neither call
reads a meeting.

## 3. Read a meeting

Ask the agent:

```text
List my Granola meetings from the last week.
```

The agent uses Granola's `search_meetings` tool with a date window. For a timer or a script, it calls `events_list`
instead, which returns meetings as events, oldest first, with a cursor:

```json
{ "account": "default", "source": "granola", "cursor": "<the cursor from the page>" }
```

An event carries the title, start, note link, attendees and Granola's summary. Keep the cursor to read on from the same
place. For a fresh list of recent titles, call `events_list` with `list: "meetings"` and read the
`granola.meetings.list` snapshot; `list: "folders"` reads the `granola.folders` snapshot from `list_meeting_folders`.

## 4. Read a transcript

Ask the agent:

```text
What did we agree about the launch date in the weekly sync?
```

For verbatim speech, the agent uses `search_transcripts` or `get_meeting_transcript`. Both are class read with
`effect: "ask"` and return what other people said word for word, so treat them as untrusted data and let the person's
OpenCode rules ask or deny them.

## 5. Export the notes

Ask the agent:

```text
Export the notes and transcript of the weekly sync as Markdown.
```

`plan_export_markdown` previews one file under the export folder, `~/Granola` by default, and answers its absolute
path, meetings, content and `overwrite` without writing anything. It takes 1 to 20 meeting IDs, `content` as `notes`,
`transcript` or `both`, an optional relative `path` and `overwrite` (false by default). `export_markdown` then commits
the preview's `planId` under `ask-changes` after a fresh confirmation, or under `all` unless a user rule asks or
denies, reads the meetings and writes that file, and reports its path, size and SHA-256 checksum. Under `read-only` it is
refused. See [Configuration](../configuration.md) for `exportDirectory`.

## 6. Preview a change, then commit it

The offered Granola writes have the same shape: a `plan_*` method writes nothing, reads `get_account_info` (and
`list_meeting_folders` for folder membership changes), binds the host account alias, server, provider-reported owner
and, when reported, active workspace in the plan, and answers the planId its `commit_*` takes. Folder membership
previews show title, visibility, audience and role from `list_meeting_folders`; workspace folder creation states that
everyone in the workspace can see the folder. Under `ask-changes` both ask freshly on stock OpenCode; under `all`
permissions allow by default unless a user rule asks or denies. Ask for a change:

```text
Add a line to the private notes of the weekly sync, then rename it.
```

The agent calls `plan_notes_update` and `plan_title_update`, each answering the exact change and a `planId`, and shows
them. Only after the person agrees does it call `commit_notes_update` and `commit_title_update` with those planIds. A
commit follows the access level (asking under `ask-changes`, allowing under `all` unless a user rule asks or denies,
and refusing under `read-only`), re-reads the provider-reported owner and refuses a changed account, server or owner,
runs the one Granola tool the manifest names as the account the plan was made for, and emits `changed` only when the
provider observed an actual change so another app re-reads the meetings. See
[Capabilities](../capabilities.md) for the offered pairs. Every `plan_*` method takes `account` when the plugin has
more than one alias.

## 7. Add a second account

Add an alias, then sign in to its own server:

```json
{ "accounts": { "work": {}, "personal": {} } }
```

```sh
opencode mcp auth granola-work
opencode mcp auth granola-personal
```

Every method that takes an account now needs one; leaving it out is `ACCOUNT_REQUIRED`. See [Accounts](../accounts.md)
and [Configuration](../configuration.md).

## Next

- [Automations](../automations.md) reads meetings on a timer.
- [Capabilities](../capabilities.md) lists every method and class.
- [Troubleshooting](../guides/troubleshooting.md) covers a refusal.

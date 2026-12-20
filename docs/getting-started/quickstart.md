# Quick start

This path starts from nothing and ends with the agent reading one meeting and exporting its notes. It assumes the
Granola account can sign in to the MCP server.

## 1. Install and sign in

```sh
opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.10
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
`granola.meetings.list` snapshot.

## 4. Read a transcript

Ask the agent:

```text
What did we agree about the launch date in the weekly sync?
```

For verbatim speech, the agent uses `search_transcripts` or `get_meeting_transcript`. Both ask first at every access
level, because they return what other people said word for word.

## 5. Export the notes

Ask the agent:

```text
Export the notes and transcript of the weekly sync as Markdown.
```

`plan_export_markdown` previews one file under the export folder, `~/Granola` by default, and answers its absolute
path, meetings, content and `overwrite` without writing anything. It takes 1 to 20 meeting IDs, `content` as `notes`,
`transcript` or `both`, an optional relative `path` and `overwrite` (false by default). `export_markdown` then commits
the preview's `planId`, reads the meetings and writes that file, and reports its path, size and SHA-256 checksum. See
[Configuration](../configuration.md) for `exportDirectory`.

## 6. Add a second account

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

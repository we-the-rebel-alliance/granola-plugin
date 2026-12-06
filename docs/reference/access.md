# Access

`access` is the ceiling for every method:

| Level | Reads | Writes, sends, shares, deletes and exports |
|---|---|---|
| `all` (default) | run | run |
| `ask-changes` | run | ask first |
| `read-only` | run | never run |

Two reads always ask first, at every access level: `get_meeting_transcript` and `search_transcripts` return verbatim
speech by other participants. A pass-through MCP tool keeps its own server's rules, one per alias, so a rule for `work`
never reaches another alias's tools.

## The classes

Every method has one class, and the class decides how `access` treats it:

- **read** runs at every level, except the two transcript reads, which ask first.
- **write** changes a note, a folder, a title or a summary.
- **send** reaches another person or Granola's team. `give_feedback` sends a report to Granola; call it only when the
  person asks.
- **share** reaches everyone who can see a folder. `add_note_to_folder` shares a note, so confirm it is wanted.
- **delete** removes a note from a folder.
- **export** writes a local Markdown file. `export_markdown` is the plugin's only own write.

## Confirmation

Under `ask-changes`, every non-read asks first. Under `read-only`, every non-read is denied and hidden from the model.
A person's own narrower rule still wins.

A pass-through Granola write is executed by Granola's MCP server, not by the plugin. The plugin declares its class, and
the access module generates the rule.

The local export is one declared action, `granola.meetings.export`. `plan_export_markdown` is its read-only preview:
it checks the request and the path and answers the file it will write, and it reads no meeting and writes nothing.
`export_markdown` is the commit: it takes only the `planId`, reads the meetings and writes that file. `overwrite`
defaults to false, the path must stay inside the export folder, and the access rule is the confirmation.

The plugin emits no bus events.

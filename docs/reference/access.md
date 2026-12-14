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

- **read** runs at every level, except the two transcript reads, which ask first.
- **write** changes a note, a folder, a title or a summary.
- **send** reaches another person or Granola's team. `give_feedback` sends a report to Granola and carries
  `effect: "ask"`, so the host asks the person before it sends, whatever the level.
- **share** reaches everyone who can see a folder. `add_note_to_folder` shares a note, so confirm it is wanted.
- **delete** removes a note from a folder.
- **export** writes a local Markdown file. `export_markdown` is the plugin's only own write.

## Confirmation

Under `ask-changes`, every non-read asks first. Under `read-only`, every non-read is denied and hidden from the model.
A person's own narrower rule still wins.

`give_feedback` asks under every level, because its `effect: "ask"` narrows the rule its class would otherwise
generate. The generated rule is `granola_give_feedback` for `default` and `granola-<alias>_give_feedback` for another
alias, and OpenCode's native permission prompt stands between the model and the send. A refusal sends nothing.

A pass-through Granola write is executed by Granola's MCP server, not by the plugin. The plugin declares its class, and
the access module generates the rule.

The local export is one declared action, `granola.meetings.export`. `plan_export_markdown` is its read-only preview:
it checks the request and the path and answers the file it will write, and it reads no meeting and writes nothing.
`export_markdown` is the commit: it takes only the `planId`, reads the meetings and writes that file. `overwrite`
defaults to false, the path must stay inside the export folder, and the access rule is the confirmation.

The plugin emits no bus events.

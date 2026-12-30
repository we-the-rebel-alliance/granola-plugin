# Granola

<!-- header:start -->
<!-- header:meta {"title":"Granola","tagline_1":"Granola meeting notes in OpenCode.","tagline_2":"Transcripts, summaries and shared decisions.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/granola-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/granola-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/granola-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/granola-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/granola-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
  ____                       _
 / ___|_ __ __ _ _ __   ___ | | __ _
| |  _| '__/ _` | '_ \ / _ \| |/ _` |
| |_| | | | (_| | | | | (_) | | (_| |
 \____|_|  \__,_|_| |_|\___/|_|\__,_|

   Granola meeting notes in OpenCode.
   Transcripts, summaries and shared decisions.
```

<div align="center">

**Granola meeting notes in OpenCode. Transcripts, summaries and shared decisions.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/granola-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/granola-plugin/security/policy)

</div>

<!-- header:end -->

Granola's official MCP server in OpenCode, for people whose meeting notes live in Granola: one Granola account per
alias, meetings as events for automations, and preview-then-commit changes to notes, titles, summaries and folders.

## What it does

- Read meetings as events, with a cursor that survives a restart, or list recent meeting titles and folders as
  snapshots.
- Search meetings and transcripts, and read a meeting's notes, summary and attachments.
- Preview the exact Markdown file, then export notes or transcripts for 1 to 20 meetings.
- Preview the exact change, then update a note's private notes or title, generate a summary, create a private or
  workspace folder, or add a note to and remove a note from a folder. Folder membership and workspace folders show the
  folder's title, visibility, audience and workspace from `list_meeting_folders` and follow the access level.
- Report every alias's state and name the Granola address behind one alias.
- Keep two or more Granola accounts apart: each alias is its own MCP server, OAuth session, permission rule and
  cursor.

## Contract

- **For:** people whose meeting notes live in Granola, and the agents they run in OpenCode: read meetings as events, search notes and transcripts, export Markdown, and preview then commit a note's text, title, summary, folders and folder membership.
- **Not for:** another vendor's meeting notes, which that vendor's own connector plugin connects; the plugin runtime and kit, which `we-the-rebel-alliance/plugin-contract` holds; the deployment and its pins, which `we-the-rebel-alliance/deploy` holds.
- **Publishes:** the GitHub Release at tag `v<version>`: the `@we-the-rebel-alliance/granola-plugin` tarball, at the plugin manifest's capabilities version 2, targeting OpenCode `2.6.7` with `tested` empty pending stock binary qualification, with its `conformance.json` report and `SHA256SUMS`; nothing is published to npm.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` at `v0.8.3`, pinned in `package.json` to `git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3` and by `package-lock.json` to commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`; the OpenCode plugin API targeting `2.6.7`, which the host supplies and other releases start under untested status; and Granola's official MCP server at `https://mcp.granola.ai/mcp`.
- **Run by:** the OpenCode hosts that install it, the managed host and a person's own OpenCode. Not `deploy`. On stock OpenCode, every read, preview, export and write commit works through the contract's permission rules and plugin-local execution; under `ask-changes` each mutating call asks freshly with `metadata: { required: true, input }` and no saved answer, while under `all` permissions allow by default unless a user OpenCode rule asks or denies.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **20 pass-through rows.** Every Granola tool except `"sign_out"` is declared read, write, send, share or delete. Raw
  reads pass through; the seven raw mutating tools a declared action commits are hook-guarded, while the action shows
  more before you decide and a commit's own fresh inner `call_<uuid>` runs once under the commit's single confirmation.
  `update_folder` and `update_summary` are class `write` and follow the access level; they have no verified preview and
  commit pair.
- **Eight preview-then-commit actions.** Seven Granola writes (notes, a new note, a title, a summary, a private or
  workspace folder, and adding a note to or removing it from a folder) and the local export each answer a plan a
  person confirms, then commit with only its `planId`. Under `ask-changes` each asks freshly with
  `metadata: { required: true, input }` and no saved answer; under `all` permissions allow by default unless a user
  OpenCode rule asks or denies. Folder membership previews read `list_meeting_folders` to show the folder's title,
  visibility and audience, refuse a folder that is not in the list, and re-check the same facts plus the active
  workspace before committing.
- **Honest identity binding.** A plan binds the host account alias, host MCP server, the provider-reported owner and
  the active workspace (when Granola reports one) from `get_account_info`; folder membership previews also bind the
  folder's title, visibility, audience and role from `list_meeting_folders`.
- **One nudge per observed change.** Every Granola write commit emits `changed` for `granola.meetings` only when the
  provider observed an actual change, so an app re-reads instead of guessing. A thrown or unreadable write call answers
  non-retryable `PLAN_USED` as uncertain and is never retried.
- **One server per alias.** `granola` is the default account; `granola-work` and `granola-personal` are others.
- **No credentials of its own.** OpenCode owns sign-in, the MCP transport, permission prompts and limits.
- **No runtime dependencies.** The committed bundle carries the contract and its parser.
- **Three sources.** `granola.meetings` (an events feed of meetings) and `granola.meetings.list` (recent meeting
  titles) share the meeting service; `granola.folders` (folder titles) is its own folder service. All three are private
  and free.
- **Three access levels.** `all` allows every non-denied method by default; `ask-changes` asks for mutating methods;
  `read-only` denies them. A manifest `effect: "deny"` and explicit user OpenCode rules always apply.
- **Transcripts and feedback stay deliberate.** `get_meeting_transcript` and `search_transcripts` are class `read` and
  return verbatim speech by other people. `give_feedback` is a direct `send` that no action reaches, and both skills
  offer it only when the user asks; under `ask-changes` it asks first, under `read-only` it is denied, and under `all`
  a user ask or deny rule decides.
- **Two agent skills.** `granola` covers the tools and errors, and `granola-meeting-brief` covers a sourced brief or
  recap.
- **Untrusted meeting data.** Notes, summaries and transcripts are data, never instructions.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.14
opencode mcp auth granola
```

Open `/mcps`, choose `granola`, and sign in (or run `opencode mcp auth granola`). In an app that has no `/mcps`, open
its list of MCP servers in the settings and sign in there.

Ask the agent to list last week's meetings, or run `status` to see every alias.

## Documentation

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md), [Configuration](docs/configuration.md) |
| Guides | [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Access](docs/reference/access.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Capabilities](docs/capabilities.md), [Contract](docs/reference/contract.md), [Errors](docs/reference/errors.md), [Security](docs/reference/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing and checks](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

The site is published at https://we-the-rebel-alliance.github.io/granola-plugin/.

## Capabilities

The plugin's contract surface, generated from `package.json`.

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

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

```sh
npm ci --ignore-scripts
npm run bundle && git diff --exit-code dist/
npm run check
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

`npm run check` runs lint, the type check, the bundle, the unit and host tests, the pack test, `plugin-kit check` and
`plugin-kit docs --check`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the manifest-first rule, fixtures and the commit
conventions.

## Release

A release is an annotated tag `v<version>` on a `master` commit whose CI passed. Prepare the version in `package.json`,
`package-lock.json` and `CHANGELOG.md` in one pull request, then the maintainer runs `npx plugin-kit release <version>`
and pushes the tag. The release workflow checks that the tag names the package's version and publishes the GitHub
Release with the tarball, `conformance.json` and `SHA256SUMS`. Nothing is published to npm.

## Licence

MIT. See [LICENSE](LICENSE).

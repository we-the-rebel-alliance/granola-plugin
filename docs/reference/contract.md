# Contract

What this repository is for, where its concerns end, and what it gives to and takes from other repositories. The
short form is the README's `## Contract`.

## For

People whose meeting notes live in Granola, and the agents they run in OpenCode. The plugin turns Granola's official MCP
server into twenty methods of its own and 20 pass-through tools:

- `status` reports the plugin, the OpenCode host and every alias.
- `accounts_list` names every configured alias and whether its sign-in is active.
- `probe` names the Granola account and the note-access scopes behind one alias.
- `events_list` reads meetings as events, with a cursor, for automations, and answers the `granola.meetings.list`
  and `granola.folders` list snapshots with `list: "meetings"` or `list: "folders"`.
- `plan_export_markdown` previews, and `export_markdown` commits, a local Markdown file of notes or transcripts for 1
  to 20 meetings. They are the preview and commit of the action `granola.meetings.export`.
- Fourteen methods preview and commit seven Granola writes: the offered write pairs cover `update_private_notes`,
  `create_meeting_note_from_transcript`, `update_meeting_title`, `generate_summary`, `create_folder` (private or
  workspace), `add_note_to_folder` and `remove_note_from_folder`. Each offered preview reads Granola's documented
  `get_account_info` answer and binds the host account alias, host server and provider-reported owner in the plan; each
  commit re-reads that owner, follows the contract's allow-by-default access table (allowing under `all` unless a user
  OpenCode rule asks or denies, prompting under `ask-changes` and refusing under `read-only`) and emits `changed` for
  `granola.meetings` only when the provider observed an actual change. Folder membership previews read
  `list_meeting_folders` to show title, visibility, audience and workspace, and re-check them before committing. The
  seven action-backed raw mutating MCP tools are hook-guarded: the action shows more before you decide and a commit's
  own fresh inner call runs under its single confirmation. `update_folder` and `update_summary` are class `write`,
  follow the access level and have no verified pair. The audit found no declared meeting-share tool and no verified
  input schema for `update_folder` or `update_summary`, so no action is invented for them and `give_feedback` stays a
  direct `send` that no action reaches and is offered only when the user asks.

Each alias is its own Granola MCP server, OAuth session, permission rule and cursor, so two accounts stay apart; a
cursor is also tied to the provider-reported current owner and grant revision. See [Capabilities](../capabilities.md)
for the whole declaration.

## Not for

| Not this | Where it lives |
|---|---|
| Another vendor's meeting notes | that vendor's own connector plugin, on `we-the-rebel-alliance/plugin-contract` |
| The plugin runtime, conformance kit and `plugin-kit` | `we-the-rebel-alliance/plugin-contract` |
| The deployment that runs a host, and the pins it carries | `we-the-rebel-alliance/deploy` |
| Recording, transcribing or storing a meeting | Granola's own service |
| The MCP transport, sign-in, permission prompts and limits | OpenCode |

The plugin holds no credential and calls no Granola endpoint with an HTTP client of its own. It reads through the MCP
tool executors OpenCode registered for the alias, so the OAuth token never reaches the plugin.

## Publishes

A release is an annotated tag `v<version>` on a `master` commit whose CI passed. The GitHub Release carries:

| Artefact | Holds | Schema or API version |
|---|---|---|
| `@we-the-rebel-alliance/granola-plugin` tarball | `dist/index.js`, the two skills, the icons, `presentation.v1.json`, `README.md`, `LICENSE` and `NOTICE` | the plugin manifest at `capabilities` version 2, for OpenCode `2.6.7` |
| `conformance.json` | the report of `npx plugin-kit check --json` | the `plugin-kit` report at `v0.8.3` |
| `SHA256SUMS` | the SHA-256 sum of the tarball and `conformance.json` | `sha256sum` output |

Nothing is published to npm. A consumer installs the tag with
`opencode plugin add github:we-the-rebel-alliance/granola-plugin#v0.0.14`. The committed `dist/index.js` is what the
tag carries, so an install needs no build step. See [Release](../development/release.md).

## Consumes

| Taken | From | Pinned by |
|---|---|---|
| `@we-the-rebel-alliance/plugin-contract` | `we-the-rebel-alliance/plugin-contract` | tag `v0.8.3` in `package.json`, which `package-lock.json` resolves to commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`; bundled into `dist/index.js` |
| `@opencode/plugin` 2.6.7 | OpenCode | the version in `package.json` and the integrity in `package-lock.json`; the host supplies it at run time |
| `@opencode/sdk` 2.6.7 | OpenCode | the version in `package.json` and the integrity in `package-lock.json`; the host test only |
| `@opencode/client` 2.6.7 | OpenCode, through `@opencode/sdk` 2.6.7 | its integrity in `package-lock.json`; the host test's type only |
| Granola's official MCP server | Granola | the vendor's endpoint `https://mcp.granola.ai/mcp`; the vendor versions it, not this repository |
| `actions/checkout`, `actions/setup-node`, `actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages` | GitHub's action repositories | each by commit in the workflow that uses it |

Node.js 24 is the runtime version in `package.json`'s `engines`, and OpenCode runs the plugin on it.

## Run by

The OpenCode hosts that install it:

- the managed host;
- a person's own OpenCode, with `opencode plugin add`.

Not `deploy`. A plugin runs inside the host that installs it: the deployment pins the host and the plugin release, and
the host runs the plugin.

## The boundary

The plugin reaches the contract only through the package's published exports, never its internals. It reaches Granola
only through OpenCode's MCP tool executors, never with an HTTP client or a credential of its own. Nothing in this
repository runs a service, so nothing here has a deploy pin of its own. See [Security](security.md) for what leaves the
machine, and [Access](access.md) for how a class becomes a rule.

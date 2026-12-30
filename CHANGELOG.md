# Changelog

## [0.0.14] - 2026-12-30

- **Docs and skills:** align the README to the canonical ten-section layout with generated `## Capabilities` and `## Errors` sections, and remove stale pre-v0.8.3 permission prose across the README, docs and both skills so they state allow-by-default permissions under `options.access: "all"`, `ask-changes` prompting mutating calls, `read-only` denying them, and explicit user OpenCode rules always applying. `give_feedback` stays a direct `send` that no action reaches and is offered only when the user asks.
- **Skills coverage:** cover all three sources (`granola.meetings`, `granola.meetings.list`, `granola.folders`) and all eight actions in the `granola` skill, including the local export action.
- **Release:** bump the package and lockfile to `0.0.14`, update install pins to `#v0.0.14`, and rebuild the bundle and conformance fixture.

## [0.0.13] - 2026-12-30

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`) and rebuilds `dist/index.js`.
- **Permissions:** adopts allow-by-default permissions under `options.access: "all"`. `ask-changes` asks for mutating methods, `read-only` denies them, and manifest `effect: "deny"` and user OpenCode rules still apply. The `effect: "ask"` declarations stay on `give_feedback`, the transcript reads and the offered writes; `methodRequiresAsk` is no longer used.
- **Sources audit:** adds `granola.folders` (snapshot `list` via `events_list` with `list: "folders"`), backed by the declared `list_meeting_folders` tool and `readFolders`, beside `granola.meetings` and `granola.meetings.list`. The snapshot drops secret folder titles and stays within 64 KB.
- **Actions audit:** keeps the eight preview-then-commit actions (`granola.meetings.export` and the seven Granola write pairs). No new action is invented: Granola's declared MCP surface has no meeting-share tool, `create_meeting_note_from_transcript` already backs `granola.note-create`, and `update_folder` and `update_summary` carry no verified input schema in the plugin, so they stay raw `write` tools. `give_feedback` stays a direct `send` with `effect: "ask"` and no action.
- **Release:** plain `0.0.13` version and `v0.0.13` tag; documentation, skills, conformance fixture, bundle and licence notices updated for the release.

## 0.0.12 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.1` (commit `ac7885054679c116c4df5633dfd6a258063fd324`) and rebuilds `dist/index.js`.
- **Added accounts:** inherits `plugin-contract` `v0.8.1` enforcement for omitted `access`, `features`, and `scopes` on dynamically added accounts and stored account records.

## 0.0.0-beta.7 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.7` (commit `3a916c63e9f3696ad9be5793f2ce54d6eda71444`) and rebuilds `dist/index.js`.
- **Execution timeout:** sets a 120-second `timeout.execution` limit (`EXECUTION_TIMEOUT_MS = 120_000`) on every registered Granola MCP server.
- **Status owner after restart:** caches each account's verified owner in plugin storage alongside the host's active credential identifier, returning it in `status` immediately after restart only when the live credential matches and clearing it on sign-out or account change.
- **Paid-plan window:** reads `runtime.clock()` after probing the account so paid plans (`plus`, `business`, `enterprise`) apply immediately under a running clock.
- **Cursor generation:** advances the cursor binding to generation `2` so saved positions from earlier versions return `CURSOR_INVALID` once and callers restart their window cleanly.

## 0.0.0-beta.6 (2026-12-27)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5`, commit `3081bcae078bbaa07cdee097e6dc96427004bce5`, and rebuilds `dist/index.js`.
- **OAuth:** forwards the full validated `options.oauth` value (including `clientId` when configured) so the authorization page reads client metadata from the configured document. If you signed in previously with a dynamically registered client, sign in once more so token renewal uses the configured client document.

## 0.0.0-beta.5 (2026-12-27)

- **Contract:** pins `@we-the-rebel-alliance/plugin-contract` at `v0.0.0-beta.4`, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`.
- **OAuth redirect URI:** validates `options.oauth` against the contract schema and forwards only `redirectUri` (`redirect_uri`) to OpenCode, because Granola uses dynamic client registration. `clientId` stays accepted in the schema and is omitted from the MCP server configuration.
- **Quiet skills:** bundled skills stay unregistered until an account connects, update on status changes, and dispose on teardown.
- **Dynamic accounts:** adds `accounts_add` and `accounts_remove` (both `class: "admin"`, `effect: "ask"`, `accounts: "none"`) to add and remove runtime account aliases without editing `opencode.json` or restarting the plugin, returning unwrapped output objects without `undefined` properties.
- **Conformance:** records `accounts.ownerSwap` and `accounts.isolation` in `fixtures/conformance.json` alongside their handler tests.
- **MCP server status handling:** reports unexpected or missing MCP server statuses as `error` in `serverState()` and ignores missing status entries in event-stream disconnect checks without disturbing sibling accounts.

## 0.0.0-beta.4 (2026-12-27)

- **Rate-limit handling:** read calls that fail with HTTP 429, "too many requests" or a rate-limit error now return `RATE_LIMITED` and include `retryAfterSec` (clamped to 1 to 3600 seconds) when `Retry-After` is present. Write calls keep `PLAN_USED` with an uncertain outcome.
- **Folder action bindings:** `granola.folder-add` and `granola.folder-remove` now declare `appliesTo` for `granola.meetings` and `granola.meetings.list` on `meeting` events, passing `ids.meeting_id` as `meeting_id`.
- **Long meeting summaries:** summaries longer than 4,096 characters are split cleanly into `text` and up to 20 `sections[]` entries (`Summary (part 2)`, `Summary (part 3)`, and so on), preferring a newline or whitespace boundary at or after character 3,000. Summaries up to 4,096 characters omit `sections`. Continuation sections are screened for secrets, and `granola.meetings` raises `maxBytes` to 262,144 (`granola.meetings.list` stays at 65,536).

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Release workflow:** pins `reusable-plugin-release.yml` at `676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- **Tests:** adds host-question tests for declined `give_feedback` and folder commits, and multi-meeting transcript quote attribution.

## 0.0.0-beta.2 (2026-12-27)

- **Sign-in instructions:** server sign-ins name `/mcps` and `opencode mcp auth <server>`.
- **Connecting status:** `status` reports a server that is still connecting as `error` ("the server is still connecting") with next step "Ask again in a few seconds.", ignores transient `pending` states in disconnect checks, and names a `needs_auth` server as needing a sign-in.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.

Beta release for OpenCode `2.6.7`, pinned to `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta`, commit
`f69c3b5ae77c52546e5e6c0a2def611dfeb46ec0`.

- **Manifest v2 and OpenCode 2.6.7 target.** `capabilities.version` is 2; `plugin.host` targets `2.6.7` with `tested: []`
  pending real binary evidence. Other OpenCode releases start and `status` reports them as untested; only a missing
  required host API refuses startup. `@opencode/plugin` and `@opencode/sdk` are pinned to `2.6.7`.
- **Classified sources and verified signal.** Both meeting sources declare `category: "meeting"`, `private: true` and
  the bus signal, because observed write commits emit `changed`. Source note links are kept only from
  `notes.granola.ai`.
- **Folder membership, visibility, audience and workspace binding.** `plan_folder_add`, `commit_folder_add`,
  `plan_folder_remove`, `commit_folder_remove` and workspace `plan_folder_create` / `commit_folder_create` preview and
  commit, asking freshly every time with `metadata: { required: true, input }` and no saved answer. Folder membership
  previews read `list_meeting_folders` (paging past the first 100 folders up to 1,100) to show title, visibility,
  audience and role, refuse unlisted folders, and re-check those facts plus the active workspace (when `get_account_info`
  reports one) before committing. Private folder text points to the reported audience, and workspace folders state that
  everyone in the workspace can see them.
- **Confirmation and action-backed raw tools.** Every own export and non-local commit carries `effect: "ask"`, so it asks
  even under `access: "all"`. Action-backed raw mutating MCP tools carry `effect: "ask"` and ask every time on direct
  calls (off at `read-only`), while a commit runs its fresh inner `call_<uuid>` under its single confirmation.
  `update_folder` and `update_summary` follow their `write` class.
- **Preview details.** `plan_note_create` shows attendees and `allow_duplicate` without contradicting deduplication;
  `plan_notes_update` says `delete` when `new_text` is empty, includes bounded old/new text previews in `changes`, and
  omits optional `edits` from `output` above 24,000 bytes to stay under the 64 KB plan budget.
- **Observed write outcomes.** A write answer is classified as explicit proof of a change, explicit no change
  (`unchanged`, `already_in_folder`, `already_exists`, `already_imported`, `not_in_folder`), explicit failure or
  uncertainty. A malformed, missing or unknown provider answer or a thrown write call refuses as uncertain with
  non-retryable `PLAN_USED`; an explicit failure refuses as a failure with the same code. Neither is retried, both
  leave the plan spent and emit no `changed` nudge; only an observed change emits `changed`.
- **Owner-bound cursors and `accounts_list`.** Cursors bind the alias together with the provider-reported current owner
  and host grant revision. `accounts_list` (`accounts: "none"`) returns every configured alias with its server,
  non-secret owner label and `active` flag without mutating active credentials, and disconnect/revoke clears only the
  targeted alias's cached owner and plan state.
- **Tool metadata, skills and presentation copy.** Every tool description is one line of at most 300 characters and
  states its inputs and effect; the namespace line is at most 400 characters and states the routing boundary. Both
  skills state that boundary, and the `granola` skill lists the error next steps. The presentation sidecar explains the
  personal and public Granola note scopes.

## 0.0.11 (2026-12-21)

Wave 4 (`#79`) makes every Granola write a preview a person approves before the commit runs.

- **Seven typed preview-then-commit write actions.** `granola.notes-update`, `granola.note-create`,
  `granola.title-update`, `granola.summary-generate`, `granola.folder-create`, `granola.folder-add` and
  `granola.folder-remove` each pair one `plan_*` preview with one `commit_*` commit. A preview is class `read`: it
  checks the request, writes nothing and calls Granola not at all. A commit takes only the `planId`, runs the one
  Granola MCP tool the manifest names as the account the plan was made for, reads only the outcome word and IDs, and
  emits `changed`. `commit_folder_add` is class `share` and `commit_folder_remove` is class `delete`, matching the
  tools they call. `granola.folder-add` carries `effect: "notify"`, because a workspace folder shares the note with
  everyone. `folder-add` and `folder-remove` are reversible, and `notes-update` and `title-update` declare `appliesTo`
  for both meetings sources.
- **Text written by a person keeps its lines.** A transcript, and a Markdown note, keep their newlines and tabs;
  only the control characters beside them are removed, so a multi-line transcript is read as one utterance per line.
- **One bus event.** `capabilities.events.changed` is declared and every commit emits it, so an app re-reads instead of
  guessing.
- **`commit_note_create` bounds a transcript at 40,000 characters**, because one plan holds 64 KB; a longer transcript
  is sent in parts, and the answer to the first part names the `upload_id` the next one sends.
- **The recorded fixture holds the new surface.** It records the emission, the preview and the commit of every
  action, and the five grant cases the kit replays.

## 0.0.10 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.9 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.8 (2026-12-14)

Decision 0060 makes `give_feedback` ask the person first at every access level. The change is one narrowing in the
manifest, and the prose that names it; no other rule or method changes.

- **`give_feedback` carries `effect: "ask"`.** The contract's `effectFor` keeps an ask when the level would otherwise
  allow the method, so `access: "all"` generates `granola_give_feedback`, and `granola-<alias>_give_feedback` for another
  alias, with the effect `ask`. Under `ask-changes` the rule already asked, and under `read-only` it stays `deny`.
  OpenCode's native permission prompt therefore stands between the model and the send, even when Granola's own server
  instructions invite an agent to report a tool error with this tool. The namespace line used to hold that instruction
  as a hint; the rule now enforces it.
- **The prose says the same.** The namespace line, `README.md`, the Access, Capabilities, Configuration and Security
  pages and both skills name the enforced ask. `AGENTS.md` names the narrowing beside the class rule, without a line
  over its budget.
- **`test/access.test.ts` holds it.** It reads the real manifest through the contract's `rulesFor` and `evaluate`: ask
  under `all` and `ask-changes`, `deny` under `read-only`, one rule per alias, and the neighbouring rules unchanged.
  The recorded status answer is 0.0.8 on host 2.5.1.

## 0.0.7 (2026-12-14)

Moves the plugin to OpenCode 2.5.1 and plugin-contract v0.6.0, and adopts the organisation's repository standards
check. No rule is loosened and no manifest method changes.

- **OpenCode 2.5.1.** `@opencode/plugin` and `@opencode/sdk` move from 2.4.5 to 2.5.1, and
  `capabilities.plugin.host` becomes `>=2.4.5 <2.6.0` with `tested: ["2.5.1"]`. The host tests and the pack check run
  on 2.5.1. The recorded status answer is 0.0.7 on host 2.5.1.
- **`plugin-contract` 0.6.0.** The pin moves from the tag `v0.5.0` to the tag `v0.6.0`, which names the commit
  `b3af392c48abf670a85706b13230af0db119d63e`, and `NOTICE` names the new version. `register(...)` receives
  `{ telemetry: { version } }`. The account recorder continues the call's W3C trace, so `status` passes
  `call.traceparent` and `call.tracestate` into `accountTelemetry.record`. A commit of a plan that already completed
  is now idempotent: it answers the result the first commit recorded, and the handler does not run again.
- **The organisation's reusable workflows.** `ci.yml` calls `reusable-plugin-ci.yml` at `master` with
  `opencode-version: "2.5.1"` and adds the `repo-check` job, which calls `reusable-repository-check.yml` at `master`
  with `kind: plugin`; the required `ci` check needs it too. `release.yml` pins
  `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Decision 0058's house style.** `LICENSE` names `we-the-rebel-alliance` as the copyright holder, `AGENTS.md` stays
  inside its line budget with no stale release literal, and the README carries the managed header. The install pins
  are `#v0.0.7`.
- A dead-code sweep holds the tree to what it uses. `OBJECT` is gone, along with every other export no file imported:
  eighteen names in `src/` are private to their module, as are nine values and types in `test/support/`, and the
  seven names that `src/handlers/export-markdown.ts` re-exported as a block but nothing read (`COMMIT_ANSWER`,
  `COMMIT_INPUT`, `EXPORT_INPUT`, `EXPORT_OUTPUT`, `PLAN_ANSWER`, `ExportPlan` and `ExportRequest`) are gone. Three
  values were computed and never read, so they no longer cost anything: the provider no longer returns a `server` name
  on an account's connection state, `listEvents` takes the package name from `package.json` through its options instead
  of a hard-coded copy, and the commit no longer renders a byte count or a SHA-256 over up to 8 MB of Markdown that
  `writeMarkdownExport` computes for itself. The unread `maxBytes` field is gone from the transcript reader's limits.
  The committed bundle shrinks by the removals, and the page's plugin name now travels from `runtime.packageName`
  through `listEvents` rather than a second copy of the string.
- `test/dead-code.test.ts` keeps it that way: every `export` in `src/`, `test/` and `scripts/` must be named by another
  file, including names in an `export { … }` or `export type { … }` clause; every error code on the errors page must be
  one the manifest declares; and the two pages that name a contract code for a malformed skill file must name the one
  `src/skills.ts` raises. Each guard is one helper over strings, so its own test drives the real parser with a planted
  input that fails when the rule trips.
- `biome.json` skips `.venv` and `site`. The documented local workflow makes both for the docs build, and Biome walked
  them: the lint was OOM-killed before a single rule ran, so `npm run check` could not pass on a machine that had built
  the docs. `test/workflows.test.ts` holds the two exclusions.
- The errors page and `AGENTS.md` said a malformed skill file fails setup with `OPTIONS_INVALID`. Setup raises
  `SCHEMA_VIOLATION`, as `src/skills.ts` and the errors page's own row already said, so the two lines now agree.
- `CONTRIBUTING.md` links the contract's two pages where they live, under `docs/reference/`; the `docs/` paths it named
  are a 404. A test holds the paths to the ones `AGENTS.md` names.

## 0.0.6 (2026-12-08)

- The tested OpenCode release moves to 2.4.5: `@opencode/plugin` and `@opencode/sdk` are `2.4.5`, and the manifest's
  tested list is `["2.4.5"]`. The supported range stays `>=2.4.1 <2.5.0`, so a 2.4.5 host is tested and 2.4.2 to 2.4.4
  stay in range but untested. The host tests and the pack smoke test run on 2.4.5.
- Contract: the pin moves to `plugin-contract` `v0.4.3`, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`.
  `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs are rebuilt from it. `PERMISSION_DENIED`
  now also covers a change the person declined.
- CI and release call the organisation's reusable workflows at the reviewed `.github` commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, whose install smoke test runs OpenCode 2.4.5. `ci.yml` and `docs.yml` set
  `NODE_EXTRA_CA_CERTS` to the runner's CA bundle, so their own Node steps trust the `boxd-public` proxy.
- The install pins in the README and the docs move to `v0.0.6`.

## 0.0.5 (2026-12-07)

- The clean `v0.0.0` reset: `package.json` and `package-lock.json` said version `0.0.0`, and the release workflow calls
  the organisation's reviewed reusable plugin release with `contents: write`, so its `SHA256SUMS` names bare files and
  the download check passes.
- `export_markdown` is now a declared action, `granola.meetings.export`: `plan_export_markdown` checks the request
  and the path and answers the file it will write, without writing anything, and `export_markdown` commits that plan
  with only the `planId`, reads the meetings and reports the path, size and checksum. Every input property carries a
  `title`.
- The docs site sets code in self-hosted OpenMono 1.001 and text in self-hosted Inter 4.1, with each face, licence and
  SHA-256 pin kept in `docs/fonts/`, and the theme's own font loader is off.
- The tree carries no product brand word in its prose, source, tests, scripts or workflows.
- Contract: the pin moves to `plugin-contract` `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, the
  release that validates RPC output schemas on OpenCode 2.4.1 and writes `none` rather than an em dash in generated
  tables. `dist/index.js` is rebuilt from it.
- CI calls the organisation's reusable plugin workflow, so the required `ci` check covers lint, typecheck, the committed
  bundle, the tests, the contract, the generated docs, actionlint and an install in OpenCode 2.4.1; the pack smoke test
  stays its own `pack` job, and `ci` needs both.

## 0.0.0 (2026-12-06)

- The clean `v0.0.0` reset: `package.json` and `package-lock.json` say version `0.0.0`, and the release workflow calls
  the organisation's reviewed reusable plugin release with `contents: write`, so its `SHA256SUMS` names bare files and
  the download check passes.
- `export_markdown` is now a declared action, `granola.meetings.export`: `plan_export_markdown` checks the request
  and the path and answers the file it will write, without writing anything, and `export_markdown` commits that plan
  with only the `planId`, reads the meetings and reports the path, size and checksum. Every input property carries a
  `title`.
- The docs site sets code in self-hosted OpenMono 1.001 and text in self-hosted Inter 4.1, with each face, licence and
  SHA-256 pin kept in `docs/fonts/`, and the theme's own font loader is off.
- The tree carries no product brand word in its prose, source, tests, scripts or workflows.
- Contract: the pin moves to `plugin-contract` `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, the
  release that validates RPC output schemas on OpenCode 2.4.1 and writes `none` rather than an em dash in generated
  tables. `dist/index.js` is rebuilt from it.

## 0.0.5 (2026-12-02)

- CI calls the organisation's reusable plugin workflow, so the required `ci` check covers lint, typecheck, the committed
  bundle, the tests, the contract, the generated docs, actionlint and an install in OpenCode 2.4.1. The pack smoke test
  stays its own `pack` job, and `ci` needs both.
- The release workflow calls the reusable plugin release: a non-draft Release from the committed `dist/`, with
  `conformance.json` and bare-filename `SHA256SUMS`, so `sha256sum -c SHA256SUMS` passes in a download folder.
- The docs workflow calls the reusable Pages publish, and deploys only from a push to `master`.
- The contract resolves over `git+https://`, so the `insteadOf` workaround is gone from the workflows.
- The duplicated organisation issue and pull request templates and `SECURITY.md` are gone: they live once in
  `we-the-rebel-alliance/.github`.
- A house-style test keeps British English, no contractions, lowercase product names and no em dashes in the README,
  `AGENTS.md` and the docs.
- `package.json` is private: the plugin releases on GitHub and publishes nothing to npm.

## 0.0.2 (2026-12-01)

- The plugin runs on plugin-contract v0.1.1, and `status` records each account's sign-in state change as an event:
  `account.signed_in.v1` when an alias becomes ready, and `account.signed_out.v1` when it needs sign-in again.
- `SHA256SUMS` names each release file by its bare name, so `sha256sum -c SHA256SUMS` passes where the files were
  downloaded.
- `cross-spawn` is held at 7.1.2, past GHSA-ghv9-86vm-4v8m. The plugin ships no runtime dependency.

## 0.0.1 (2026-12-01)

- The README reads to the repository standard and states the contract: what the plugin is for, what it publishes, what
  it consumes and who runs it.

## 0.0.0 (2026-11-25)

- Rebuilt greenfield on plugin-contract v0: one `register` call, `status` through `statusAnswer`, `probe`,
  `events_list` and `export_markdown`, and every reachable Granola MCP tool (all but the hidden `sign_out`) declared as a pass-through method with its class.
- The bundled skills `granola` and `granola-meeting-brief` are registered at setup through `ctx.skill.transform`, so
  OpenCode loads them after install; the contract's `register` does not register skills.
- Accounts through the `accounts` module: one remote MCP server per alias, `granola` and `granola-<alias>`, each with
  its own OAuth session.
- Two sources, `granola.meetings` (events) and `granola.meetings.list` (a list snapshot), private and free.
- No bus events: the plugin's own write is a local Markdown file, and pass-through writes are executed by Granola's MCP
  server.

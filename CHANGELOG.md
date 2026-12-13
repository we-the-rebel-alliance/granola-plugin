# Changelog

## Unreleased

- The contract pin moves to `plugin-contract` `v0.5.0`, commit `998140ecede77730e394dbde4dbdbc5fdb253557`, passing `{ telemetry: { version } }` to `register(...)`.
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

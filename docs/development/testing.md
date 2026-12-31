# Testing and checks

CI calls the organisation's reusable plugin workflow. `plugin / check` runs the plugin's checks, `plugin / docs` builds
this site with `mkdocs build --strict`, `plugin / actionlint` lints the workflows, and `plugin / install` installs the
pushed commit in OpenCode 2.6.7. The `pack` job runs the pack smoke test, the `docs` job builds the site and proves its
faces, the `repo-check` job runs the organisation's repository standards check, and the top-level `ci` check passes only
when `plugin`, `pack`, `docs` and `repo-check` passed.

## Locally

```sh
npm ci --ignore-scripts
npm run bundle && git diff --exit-code dist/
npm run check
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

`npm run check` runs, in order:

1. `biome check .` for lint;
2. `tsc -p tsconfig.json` for the type check;
3. `npm test`, which bundles `dist/index.js` and runs the unit, fixture and real host tests;
4. `npm run test:pack`, which packs the tarball, installs it and starts it in OpenCode 2.6.7;
5. `plugin-kit check`, the conformance, doc file set and forbidden pattern checks;
6. `plugin-kit docs --check`, which fails when a generated section drifts.

A full check loads the real host; run one at a time on a shared machine.

## The manifest first

Change `capabilities` in `package.json` before the code: a method, source or action, with its class, operations,
accounts and cost. Then the handler in `src/handlers/`, the provider call in `src/provider/`, and the tests. The
register refuses a handler the manifest does not declare, and a declared method without one.

## Generated docs

Generated sections sit between `<!-- generated:<section> -->` and `<!-- /generated:<section> -->`. Edit the manifest,
then run:

```sh
npx plugin-kit docs
```

`npm run check` fails when a section drifts. The five files that carry generated sections are `README.md`,
`docs/capabilities.md`, `docs/configuration.md`, `docs/accounts.md` and `docs/automations.md`.

## Fixtures

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. It records two synthetic aliases (`work`,
`personal`) driven through the real handlers over a synthetic Granola server that answers in the documented shapes
only. Regenerate it after changing an answer:

```sh
npm run fixtures
```

Every person, meeting, id and link in it is invented. For a real-account recording, use
`npx plugin-kit record --account <alias>`; it redacts secrets and personal data before writing.

## Operational proof

The offline tests and the synthetic fixture prove only the plugin's own logic and the documented field names encoded in
the synthetic server. They are not operational proof of a real Granola account, a real provider answer or a real stock
host. No real provider, account, agent or host proof was collected for this release. Folder membership previews
read title, visibility, audience and role from `list_meeting_folders` (and re-check them at commit), and `get_account_info`
binds the active workspace when reported; workspace folder creation and folder membership commits ask freshly under
`ask-changes`.

The embedded-host tests also decline `give_feedback` and every folder operation through the real permission question
with zero provider calls, using a counted synthetic loopback MCP server for feedback, replay approved folder plans after
a host restart against independent folder and membership destinations, keep transcript quotes with their meeting,
speaker and time across verified overlapping transcript pages and cursor recovery after a host restart, and run packed
RPC cursor and export answers in the embedded host against a synthetic provider's own state.

## More

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/granola-plugin/blob/master/CONTRIBUTING.md) has the commit
and pull request conventions.

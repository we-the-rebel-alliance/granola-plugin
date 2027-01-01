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

## Programmatic synthetic provider fixture

`test/conformance/synthetic-fixture.ts` exports `createFixture(factory = syntheticProviderFixture, extras = {})` and
the compatible factory and spec types. Callers pass the same public `syntheticProviderFixture` export that the
conformance runner uses as the factory's sole argument; the factory is called once, its return value is not copied,
and the caller verifies trust with its matching public `isTrustedSyntheticFixture`. Before the call, `createFixture`
captures an immutable reference of the plugin identity, accounts, state, inputs, expected effects, MCP tools, and the
expected `options`/`mcpStatus` controls. It then checks the returned fixture's exact own data descriptors, recursively
frozen public contents, closed field set, frozen arrays, plugin identity and payloads, rejecting extra, accessor,
symbol, non-enumerable, `uncertain` or mutable fields; newer-kit `options` and `mcpStatus` must match the controlled
values (default `{}`), while the pinned factory may omit them. The fixture builds invented profiles and credentials for
`work` and `personal`, independent meetings, private notes, transcripts, folders, membership lists and feedback lists,
positive inputs for every preview and account lifecycle method, all twenty declared pass-through tools, and explicit
expected effects for the seven provider commits and ten MCP mutations. The optional `options` and `mcpStatus` extras
are passed to an injected factory only when supplied, so the pinned v0.8.3 factory keeps working and a newer factory
can receive its controlled plugin options and MCP status values.

The fixture's `mcp.call` adapter validates every call against its closed server, alias, tool and argument schema. It
rejects foreign servers, wrong aliases, unknown fields and malformed payloads, inherited prototype keys such as
`constructor` or `__proto__` for meetings and folders, and malformed or empty cursor offsets. It preserves caller
values, mutates only the named account's state, and records the measured operation, account and target from the actual
call and transition. It never reads the expected effects table. Reads derive their answers from the current fixture
state, so a plugin can read account information, search and read meetings, read transcripts, list folders, export notes
and transcribe a two-page event cursor.

`test/conformance/synthetic-fixture.test.ts` proves the fixture shape, factory identity, optional newer-kit extras, all
seventeen provider effects, sibling isolation, exact responses, rejected attempts without state changes, inherited-key
and malformed-cursor refusals, attempt versus application counts and negative controls for missing, doubled, misrouted
or unrelated effects. It also loads two disposable copies of the exact installed conformance distribution: one clean
copy and one instrumented only with a test-only export of its own `serializeSyntheticFixture`. It checks that each copy
keeps its own trust identity, that the public fixture equals the independent reference, that the instrumented copy
reports the exact retained `mcpCall` adapter identity and 20 tool declarations, and that the original callback works
and refuses unrelated calls without state changes. Control cases mutate plugin identity, state, inputs, expected
effects, accounts, uncertainty, callbacks, tool declarations, descriptors and ownership, and confirm that factory
controls reject public substitutions, the owning instrumented boundary fails the combined check for hidden callback or
tool substitutions, the caller rejects copied or foreign-module fixtures, and the original spec stays intact.

Check responsibilities are split explicitly: `createFixture` validates the public reference, closed own descriptors,
recursive freezing and received spec; the matching public `isTrustedSyntheticFixture` owns trust; and the disposable
instrumented copy in the test observes the retained adapters and tool declarations kept behind the owning module's
private WeakMap. The fixture does not claim to validate inaccessible retained state or interrogate the factory with
extra invalid calls.

`test/conformance/synthetic-fixture-host.test.ts` compares `dist/index.js` bytes with a freshly packed tarball and loads
that entry in the embedded OpenCode 2.6.7 host. Its registration harness uses the real SDK `ctx.mcp.transform` and
`ctx.mcp.list`: it records each raw remote config the plugin supplies, rewrites only the transport URL to a synthetic
loopback MCP route so no live service is contacted, and proves both the exact raw config ledger and the real host's
registered server identities, connection status and integration IDs. It drives every action pair through the real
permission question with fresh question identities, exact method resources, alias metadata, no dispatch before each
decision, explicit decline, approval and plan replay, complete preview and commit answers, and the full ordered provider
attempt trace including actual outputs and errors. It checks the exact local export bytes, paths, modes and complete
filesystem snapshot before refusal, after approval and after replay. It continues a nonempty event cursor with complete
event output, exact time windows and output-bearing attempt traces across host restarts, then proves the final cursor
returns an exact empty page after another restart while another alias or owner is refused with unchanged state. It
exercises all twenty registered raw MCP routes through the real host tool registry: all ten mutating tools with exact
evaluated dispatch, output and provider traces, and all ten read tools positive with exact evaluated outputs and
dispatch, plus refused payloads before and after an applied write. The fixture provider and raw route callback preserve
explicit `null` arguments at their own boundaries without `?? {}` coercion and record them in the provider trace. It
also simulates a provider write that applies its effect and then loses its response, proving the commit fails closed and
replaying the plan returns `PLAN_USED` with exact state, effect and attempt trace and no second dispatch. Dynamic
account additions and removals are checked against exact permission metadata (including the exact alias), fresh
required approval, and snapshots of persisted storage, complete registrations and alias lists before approval, after
refusal and after reopening the host following each refusal and removal. No model turn is queued, and every provider,
account and file destination is synthetic or disposable.

Checks that still need shared host support:

- `export_markdown` is a local file write, not a provider mutation. The fixture declares no expected provider effect for
  it. Generic conformance needs shared destination tree delta inspection before it can model this commit.
- `accounts_add` and `accounts_remove` change host storage, not provider state. The fixture supplies their positive
  inputs and declares no expected provider effect. Generic conformance still treats `admin` methods as direct provider
  mutations until a shared check validates host storage, complete alias lists and sibling identities for them.
- The pinned v0.8.3 synthetic host has no controlled bridge from the fixture's mock MCP backend into the plugin's
  `ctx.tool.list()` provider tools. The fixture supplies complete provider responses for a future bridge, while the
  embedded-host tests attach its `mcp.call` adapter directly as the fixture provider. A generic run of the pinned kit
  therefore cannot qualify Granola provider plans or commits until that shared host support exists.
- The pinned v0.8.3 generic mutation check expects an uncertain provider fault to answer `UNAVAILABLE`, while this
  plugin deliberately answers `PLAN_USED` for a spent uncertain plan so a person checks Granola before retrying. Shared
  kit support must accept that coded refusal before a generic run can pass the uncertain paths.
- The embedded OpenCode 2.6.7 host core normalises a top-level `null` raw tool argument to `{}` before its own MCP
  dispatch. The fixture's provider-tool and raw-route boundaries preserve explicit `null` inputs and nested `null`
  payload fields without coercion, and the tests assert those boundaries directly and through the host.

These tests are synthetic evidence only. They are not a real Granola account, provider, stock host or release proof, and
they do not populate `capabilities.plugin.host.tested`.

## More

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/granola-plugin/blob/master/CONTRIBUTING.md) has the commit
and pull request conventions.

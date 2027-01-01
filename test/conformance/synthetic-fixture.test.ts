/**
 * Focused proofs for the Granola programmatic synthetic fixture: trust through the injected public factory, closed
 * provider payload validation, effects derived from actual calls and state, all seven provider commit effects, all ten
 * MCP mutation effects, sibling isolation and negative controls for missing or doubled effects.
 */
import assert from "node:assert/strict"
import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import {
  createFixture,
  type SyntheticFixtureExtras,
  type SyntheticFixtureFactory,
  type SyntheticFixtureSpec,
} from "./synthetic-fixture.ts"

interface Attempt {
  readonly call: SyntheticMcpCall
  readonly outcome: "returned" | "rejected"
  readonly output?: string
  readonly error?: string
}

function capture(extras?: SyntheticFixtureExtras): {
  readonly fixture: SyntheticProviderFixture
  readonly spec: SyntheticFixtureSpec
} {
  let captured: SyntheticFixtureSpec | undefined
  const factory: SyntheticFixtureFactory = (spec) => {
    captured = spec
    return syntheticProviderFixture(spec)
  }
  const fixture = createFixture(factory, extras)
  assert.ok(captured, "the injected public factory received the spec")
  return { fixture, spec: captured }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "undefined"
}

function same(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}

function atPath(root: unknown, path: readonly string[]): { readonly present: boolean; readonly value: unknown } {
  let current: unknown = root
  for (const key of path) {
    if (typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, key)) {
      return { present: false, value: undefined }
    }
    current = (current as Record<string, unknown>)[key]
  }
  return { present: true, value: current }
}

function withoutPath(root: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return undefined
  if (typeof root !== "object" || root === null || Array.isArray(root)) return root
  const copy = structuredClone(root) as Record<string, unknown>
  let current: Record<string, unknown> = copy
  for (const key of path.slice(0, -1)) {
    const next = current[key]
    if (typeof next !== "object" || next === null || Array.isArray(next)) return copy
    current = next as Record<string, unknown>
  }
  const last = path.at(-1)
  if (last !== undefined) delete current[last]
  return copy
}

function matchesIdentity(entity: unknown, identity: Readonly<Record<string, unknown>>): boolean {
  if (typeof entity !== "object" || entity === null || Array.isArray(entity)) return false
  return Object.entries(identity).every(([key, value]) => Object.hasOwn(entity, key) && same((entity as Record<string, unknown>)[key], value))
}

function identityMatches(root: unknown, path: readonly string[], identity: Readonly<Record<string, unknown>>): unknown[] {
  const found = atPath(root, path)
  if (!found.present) return []
  if (Array.isArray(found.value)) return found.value.filter((entry) => matchesIdentity(entry, identity))
  if (typeof found.value === "object" && found.value !== null) {
    return Object.values(found.value as Record<string, unknown>).filter((entry) => matchesIdentity(entry, identity))
  }
  return []
}

function withoutIdentity(root: unknown, path: readonly string[], identity: Readonly<Record<string, unknown>>): unknown {
  const copy = structuredClone(root)
  let parent: unknown = copy
  for (const key of path.slice(0, -1)) {
    if (typeof parent !== "object" || parent === null || Array.isArray(parent)) return copy
    parent = (parent as Record<string, unknown>)[key]
  }
  const last = path.at(-1)
  if (last === undefined || typeof parent !== "object" || parent === null || Array.isArray(parent)) return copy
  const container = (parent as Record<string, unknown>)[last]
  if (Array.isArray(container)) {
    ;(parent as Record<string, unknown>)[last] = container.filter((entry) => !matchesIdentity(entry, identity))
  } else if (typeof container === "object" && container !== null) {
    for (const [key, entry] of Object.entries(container as Record<string, unknown>)) {
      if (matchesIdentity(entry, identity)) delete (container as Record<string, unknown>)[key]
    }
  }
  return copy
}

/** An independent stand-in for the kit's expected transition check. */
function transitionProblem(before: unknown, after: unknown, expected: SyntheticExpectedEffect): string | undefined {
  if (same(before, after)) return "state did not change"
  const transition = expected.state
  if (same(withoutPath(before, transition.path), withoutPath(after, transition.path)) === false) {
    return `state outside ${JSON.stringify(transition.path)} changed`
  }
  const hasBefore = Object.hasOwn(transition, "before")
  const hasAfter = Object.hasOwn(transition, "after")
  if (transition.identity === undefined) {
    const beforeAt = atPath(before, transition.path)
    const afterAt = atPath(after, transition.path)
    if (hasBefore ? !beforeAt.present || !same(beforeAt.value, transition.before) : beforeAt.present) return "before value differs"
    if (hasAfter ? !afterAt.present || !same(afterAt.value, transition.after) : afterAt.present) return "after value differs"
    return undefined
  }
  if (!same(withoutIdentity(before, transition.path, transition.identity), withoutIdentity(after, transition.path, transition.identity))) {
    return "unrelated collection entries changed"
  }
  const beforeMatches = identityMatches(before, transition.path, transition.identity)
  const afterMatches = identityMatches(after, transition.path, transition.identity)
  if (hasBefore ? beforeMatches.length !== 1 || !same(beforeMatches[0], transition.before) : beforeMatches.length !== 0) return "before identity differs"
  if (hasAfter ? afterMatches.length !== 1 || !same(afterMatches[0], transition.after) : afterMatches.length !== 0) return "after identity differs"
  return undefined
}

function effectProblem(
  actual: readonly SyntheticEffectInput[],
  expected: SyntheticExpectedEffect,
  before: unknown,
  after: unknown,
): string | undefined {
  const item = actual[0]
  if (actual.length !== 1 || item === undefined) return `recorded ${actual.length} effects, not 1`
  if (item.operation !== expected.operation) return `operation ${item.operation} != ${expected.operation}`
  if (item.account !== expected.account) return `account ${item.account ?? "(missing)"} != ${expected.account}`
  if (item.target !== expected.target) return `target ${item.target} != ${expected.target}`
  return transitionProblem(before, after, expected)
}

/** A direct runtime over the fixture's actual `mcp.call` adapter. */
class FixtureAdapter {
  readonly spec: SyntheticFixtureSpec
  state: Record<string, unknown>
  readonly effects: SyntheticEffectInput[] = []
  readonly attempts: Attempt[] = []

  constructor(spec: SyntheticFixtureSpec) {
    this.spec = spec
    this.state = structuredClone(spec.state) as Record<string, unknown>
  }

  async call(call: SyntheticMcpCall): Promise<string> {
    const before = canonical(call)
    const callFunction = this.spec.mcp?.call
    assert.ok(callFunction !== undefined, "the fixture registers its controlled mcp.call adapter")
    const nextState = structuredClone(this.state)
    const pending: SyntheticEffectInput[] = []
    const context: SyntheticProviderContext = {
      state: nextState,
      method: `mcp:${call.tool}`,
      ...(call.account === undefined ? {} : { account: call.account }),
      credentials: Object.fromEntries(
        (this.spec.accounts ?? []).flatMap((account) => (account.credential === undefined ? [] : [[account.alias, account.credential]])),
      ),
      recordEffect: (effect) => {
        pending.push(structuredClone(effect))
      },
    }
    this.attempts.push({ call: structuredClone(call), outcome: "returned" })
    try {
      const output = await callFunction(structuredClone(call), context)
      this.state = nextState
      this.effects.push(...pending)
      assert.equal(canonical(call), before, "the adapter preserves caller values")
      assert.equal(typeof output, "string", "the adapter answers Granola tool text")
      const text = output as string
      this.attempts[this.attempts.length - 1] = { call: structuredClone(call), outcome: "returned", output: text }
      return text
    } catch (error) {
      this.state = nextState
      this.effects.push(...pending)
      assert.equal(canonical(call), before, "a rejected call also preserves caller values")
      const message = error instanceof Error ? error.message : String(error)
      this.attempts[this.attempts.length - 1] = { call: structuredClone(call), outcome: "rejected", error: message }
      throw error
    }
  }

  toolArguments(tool: string): Record<string, unknown> {
    const entry = this.spec.mcp?.tools.find((item) => item.name === tool)
    assert.ok(entry?.arguments !== undefined, `${tool} carries positive fixture arguments`)
    return structuredClone(entry.arguments) as Record<string, unknown>
  }
}

const COMMIT_TOOL: Readonly<Record<string, string>> = {
  commit_notes_update: "update_private_notes",
  commit_note_create: "create_meeting_note_from_transcript",
  commit_title_update: "update_meeting_title",
  commit_summary_generate: "generate_summary",
  commit_folder_create: "create_folder",
  commit_folder_add: "add_note_to_folder",
  commit_folder_remove: "remove_note_from_folder",
}

const EXPECTED_TOOL_RESPONSE: Readonly<Record<string, string>> = {
  update_private_notes: '{"meeting_id":"m-01","outcome":"updated","purpose":"notes"}',
  create_meeting_note_from_transcript: '{"outcome":"created","meeting_id":"m-created-01","url":"https://notes.granola.ai/d/m-created-01"}',
  update_meeting_title: '{"meeting_id":"m-01","outcome":"updated","title":"Kickoff, renamed"}',
  generate_summary: '{"meeting_id":"m-01","outcome":"started"}',
  create_folder: '{"outcome":"created","id":"fol-created-01","folder_id":"fol-created-01"}',
  add_note_to_folder: '{"outcome":"added","note_id":"m-02","folder_id":"fol-synthetic-01"}',
  remove_note_from_folder: '{"outcome":"removed","note_id":"m-01","folder_id":"fol-synthetic-01"}',
  give_feedback: '{"outcome":"sent","id":"feedback-01"}',
  update_folder: '{"folder_id":"fol-workspace-01","outcome":"updated","title":"Shared renamed"}',
  update_summary: '{"meeting_id":"m-01","outcome":"updated"}',
}

test("the fixture exposes two synthetic aliases, all declared tools, explicit expectations and positive inputs", () => {
  const { fixture, spec } = capture()
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  assert.equal(fixture.kind, "synthetic-provider-fixture")
  assert.equal(fixture.plugin, manifest.plugin.name)
  assert.deepEqual(
    (fixture.accounts ?? []).map((account) => [account.alias, account.profile, account.credential]),
    [
      ["work", {}, "synthetic-granola-work-token"],
      ["personal", {}, "synthetic-granola-personal-token"],
    ],
  )
  const accounts = (fixture.state as { readonly accounts?: Record<string, unknown> }).accounts
  assert.deepEqual(Object.keys(accounts ?? {}).sort(), ["personal", "work"])
  assert.ok(spec.state !== undefined)
  assert.equal(spec.state["accounts"] !== undefined, true)
  const expectedKeys = [
    ...Object.keys(COMMIT_TOOL),
    ...["add_note_to_folder", "create_folder", "create_meeting_note_from_transcript", "generate_summary", "give_feedback", "remove_note_from_folder", "update_folder", "update_meeting_title", "update_private_notes", "update_summary"].map(
      (tool) => `mcp:${tool}`,
    ),
  ].sort()
  assert.deepEqual(Object.keys(fixture.expectedEffects ?? {}).sort(), expectedKeys)
  assert.equal(Object.hasOwn(fixture.expectedEffects ?? {}, "export_markdown"), false, "the local export declares no provider mutation")
  assert.equal(Object.hasOwn(fixture.expectedEffects ?? {}, "accounts_add"), false, "a dynamic account addition declares no provider mutation")
  assert.equal(Object.hasOwn(fixture.expectedEffects ?? {}, "accounts_remove"), false, "a dynamic account removal declares no provider mutation")

  const manifestMcp = Object.keys(manifest.methods)
    .filter((method) => method.startsWith("mcp:"))
    .map((method) => method.slice("mcp:".length))
    .sort()
  const fixtureMcp = (spec.mcp?.tools ?? []).map((tool) => tool.name).sort()
  assert.deepEqual(fixtureMcp, manifestMcp, "every declared pass-through tool is represented and no other")
  const mutating = (spec.mcp?.tools ?? [])
    .filter((tool) => tool.mutating === true)
    .map((tool) => tool.name)
    .sort()
  assert.deepEqual(mutating, [
    "add_note_to_folder",
    "create_folder",
    "create_meeting_note_from_transcript",
    "generate_summary",
    "give_feedback",
    "remove_note_from_folder",
    "update_folder",
    "update_meeting_title",
    "update_private_notes",
    "update_summary",
  ])
  for (const method of [
    "plan_export_markdown",
    "plan_notes_update",
    "plan_note_create",
    "plan_title_update",
    "plan_summary_generate",
    "plan_folder_create",
    "plan_folder_add",
    "plan_folder_remove",
    "accounts_add",
    "accounts_remove",
    "events_list",
  ]) {
    assert.equal(typeof fixture.inputs?.[method], "object", `positive input for ${method}`)
  }
})

test("the injected public factory result is compared with an immutable reference before return", async () => {
  let calls = 0
  let seen: SyntheticFixtureSpec | undefined
  const sentinel = { kind: "plain-sentinel" }
  const factory: SyntheticFixtureFactory = (spec) => {
    calls += 1
    seen = spec
    return syntheticProviderFixture(spec)
  }
  const fixture = createFixture(factory)
  assert.equal(calls, 1)
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  assert.ok(seen !== undefined)
  assert.deepEqual(fixture.accounts, seen.accounts)
  assert.deepEqual(fixture.state, seen.state)
  assert.deepEqual(fixture.inputs, seen.inputs)
  assert.deepEqual(fixture.expectedEffects, seen.expectedEffects)
  const callback = seen.mcp?.call
  assert.ok(callback !== undefined, "the captured spec carries the actual provider callback")
  const callbackState = structuredClone(seen.state) as Record<string, unknown>
  const callbackEffects: SyntheticEffectInput[] = []
  const readOutput = await callback(
    { server: "granola-work", account: "work", tool: "get_account_info", arguments: {} },
    {
      state: callbackState,
      method: "mcp:get_account_info",
      account: "work",
      credentials: { work: "synthetic-granola-work-token" },
      recordEffect: (effect) => callbackEffects.push(effect),
    },
  )
  assert.equal(typeof readOutput, "string")
  assert.deepEqual(JSON.parse(readOutput as string), {
    email: "ada@example.test",
    mcp_note_access: { scopes: ["personal", "public"] },
    mcp_plan: "business",
    workspace: { id: "ws-work", name: "Example Workspace" },
  })
  assert.deepEqual(callbackEffects, [])
  assert.equal(Object.hasOwn(seen, "options"), false)
  assert.equal(Object.hasOwn(seen, "mcpStatus"), false)

  const extras: SyntheticFixtureExtras = {
    options: { exportDirectory: "~/Granola" },
    mcpStatus: {
      "granola-work": { status: "connected" },
      "granola-personal": { status: "needs_auth", error: "Synthetic sign-in needed." },
    },
  }
  const extended = createFixture(factory, extras)
  assert.equal(calls, 2)
  assert.equal(isTrustedSyntheticFixture(extended), true)
  assert.deepEqual(seen?.options, extras.options)
  assert.deepEqual(seen?.mcpStatus, extras.mcpStatus)

  assert.throws(
    () => createFixture(() => syntheticProviderFixture({ plugin: "another-provider", accounts: [], state: {}, inputs: {}, expectedEffects: {} })),
    /fixture for plugin "another-provider" instead of "granola"/,
    "a factory result for another plugin is refused",
  )
  assert.throws(
    () => createFixture(() => sentinel as unknown as SyntheticProviderFixture),
    /SYNTHETIC_FIXTURE_MISMATCH/,
    "an arbitrary sentinel is refused rather than returned",
  )
  assert.throws(
    () =>
      createFixture((spec) => {
        ;(spec.state as { accounts: { work: { email: string } } }).accounts.work.email = "tampered@example.test"
        return syntheticProviderFixture(spec)
      }),
    /state differs|captured state/,
    "a factory that mutates the captured state reference is refused",
  )
  assert.throws(
    () =>
      createFixture((spec) => {
        ;(spec.state as { accounts: { work: { email: string } } }).accounts.work.email = "tampered@example.test"
        return syntheticProviderFixture({ ...spec, state: structuredClone({ ...spec.state, accounts: { ...(spec.state as { accounts: object }).accounts } }) })
      }),
    /state differs|captured state/,
  )
  assert.equal(isTrustedSyntheticFixture({ ...fixture }), false, "a copied fixture is not trusted")
})

test("a separately loaded public factory keeps its own trust identity and its callbacks work", async () => {
  const source = fileURLToPath(new URL("../../node_modules/@we-the-rebel-alliance/plugin-contract/dist", import.meta.url))
  const root = mkdtempSync(join(tmpdir(), "granola-separate-contract-"))
  try {
    cpSync(source, join(root, "dist"), { recursive: true })
    const loaded = (await import(pathToFileURL(join(root, "dist", "conformance.js")).href)) as {
      readonly syntheticProviderFixture: SyntheticFixtureFactory
      readonly isTrustedSyntheticFixture: (value: unknown) => boolean
    }
    let captured: SyntheticFixtureSpec | undefined
    const fixture = createFixture((spec) => {
      captured = spec
      return loaded.syntheticProviderFixture(spec)
    })
    assert.ok(captured !== undefined)
    assert.equal(loaded.isTrustedSyntheticFixture(fixture), true, "the separate module's factory owns trust")
    assert.equal(isTrustedSyntheticFixture(fixture), false, "the local module's brand does not trust it")
    assert.equal(fixture.plugin, "granola")
    assert.deepEqual(fixture.state, captured.state)
    const callback = captured.mcp?.call
    assert.ok(callback !== undefined, "the separate factory spec carries the provider callback")
    const state = structuredClone(captured.state) as Record<string, unknown>
    const effects: SyntheticEffectInput[] = []
    const output = await callback(
      {
        server: "granola-work",
        account: "work",
        tool: "update_meeting_title",
        arguments: { meeting_id: "m-01", title: "Kickoff, renamed" },
      },
      {
        state,
        method: "mcp:update_meeting_title",
        account: "work",
        credentials: { work: "synthetic-granola-work-token" },
        recordEffect: (effect) => effects.push(effect),
      },
    )
    assert.equal(output, '{"meeting_id":"m-01","outcome":"updated","title":"Kickoff, renamed"}')
    assert.deepEqual(effects, [{ operation: "update_meeting_title", target: "m-01", account: "work", detail: { title: "Kickoff, renamed" } }])
    assert.equal((state as { accounts: { work: { meetings: Record<string, { title: string }> } } }).accounts.work.meetings["m-01"]?.title, "Kickoff, renamed")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("every provider commit and MCP mutation records one exact effect and its independent state transition", async () => {
  const { spec } = capture()
  for (const [method, expected] of Object.entries(spec.expectedEffects ?? {})) {
    const tool = method.startsWith("mcp:") ? method.slice("mcp:".length) : COMMIT_TOOL[method]
    assert.ok(tool !== undefined, `${method} maps to a Granola tool`)
    const adapter = new FixtureAdapter(spec)
    const before = structuredClone(adapter.state)
    const call: SyntheticMcpCall = {
      server: "granola-work",
      account: "work",
      tool,
      arguments: adapter.toolArguments(tool),
    }
    const output = await adapter.call(call)
    assert.equal(output, EXPECTED_TOOL_RESPONSE[tool], `${method} exact response`)
    assert.equal(adapter.attempts.length, 1, `${method} attempted once`)
    assert.equal(adapter.attempts[0]?.outcome, "returned")
    assert.equal(adapter.effects.length, 1, `${method} recorded exactly one effect`)
    const problem = effectProblem(adapter.effects, expected, before, adapter.state)
    assert.equal(problem, undefined, `${method}: ${problem ?? ""}`)
    assert.deepEqual(
      (adapter.state as { readonly accounts: Record<string, unknown> }).accounts["personal"],
      (before as { readonly accounts: Record<string, unknown> }).accounts["personal"],
      `${method} leaves the sibling alias untouched`,
    )
  }
})

test("positive personal routing changes only the personal alias and rejects a work target", async () => {
  const { spec } = capture()
  const adapter = new FixtureAdapter(spec)
  const before = structuredClone(adapter.state)
  const output = await adapter.call({
    server: "granola-personal",
    account: "personal",
    tool: "update_meeting_title",
    arguments: { meeting_id: "p-01", title: "Weekend renamed" },
  })
  assert.equal(output, '{"meeting_id":"p-01","outcome":"updated","title":"Weekend renamed"}')
  const after = adapter.state as { readonly accounts: Record<string, { readonly meetings: Record<string, { readonly title: string }> }> }
  assert.equal(after.accounts["personal"]?.meetings["p-01"]?.title, "Weekend renamed")
  assert.deepEqual(after.accounts["work"], (before as typeof after).accounts["work"], "work is isolated from a personal write")
  assert.deepEqual(adapter.effects, [
    {
      operation: "update_meeting_title",
      target: "p-01",
      account: "personal",
      detail: { title: "Weekend renamed" },
    },
  ])

  const snapshot = canonical(adapter.state)
  const attempts = adapter.attempts.length
  await assert.rejects(
    () =>
      adapter.call({
        server: "granola-personal",
        account: "personal",
        tool: "update_meeting_title",
        arguments: { meeting_id: "m-01", title: "Crossed target" },
      }),
    /SYNTHETIC_PROVIDER_REJECTED: update_meeting_title names meeting "m-01"/,
  )
  assert.equal(canonical(adapter.state), snapshot, "a refused personal write leaves state untouched")
  assert.equal(adapter.attempts.length, attempts + 1, "the rejected attempt is counted")
  assert.equal(adapter.effects.length, 1, "the rejected attempt records no new effect")
})

test("unknown, malformed, foreign-server and wrong-alias calls are rejected without effects or state change", async () => {
  const { spec } = capture()
  const base: SyntheticMcpCall = { server: "granola-work", account: "work", tool: "get_account_info", arguments: {} }
  const cases: ReadonlyArray<readonly [string, SyntheticMcpCall]> = [
    ["foreign plugin server", { ...base, server: "granola", account: "default" }],
    ["foreign server", { ...base, server: "github", account: "work" }],
    ["array-valued server", { ...base, server: ["granola-work"] as unknown as string, tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Array server" } }],
    ["null transcript query", { ...base, tool: "search_transcripts", arguments: { query: null } }],
    ["unknown attachment ID", { ...base, tool: "get_meeting_attachment", arguments: { meeting_id: "m-01", attachment_id: "att-missing" } }],
    ["wrong account alias", { ...base, tool: "update_meeting_title", account: "personal", arguments: { meeting_id: "m-01", title: "Wrong alias" } }],
    ["crossed server and account", { ...base, server: "granola-personal", account: "work", tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Wrong" } }],
    ["unknown tool", { ...base, tool: "delete_everything", arguments: {} }],
    ["unknown extra argument", { ...base, tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "X", extra: true } }],
    ["missing required argument", { ...base, tool: "update_meeting_title", arguments: { meeting_id: "m-01" } }],
    ["wrong payload type", { ...base, tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: 7 } }],
    ["mixed edit fields", { ...base, tool: "update_private_notes", arguments: { meeting_id: "m-01", operations: [{ op: "append", text: "X", old_text: "Y" }] } }],
    ["bad visibility enum", { ...base, tool: "create_folder", arguments: { title: "X", visibility: "public" } }],
    ["empty update_folder", { ...base, tool: "update_folder", arguments: { folder_id: "fol-workspace-01" } }],
    ["missing target folder", { ...base, tool: "update_folder", arguments: { folder_id: "fol-missing-01", title: "X" } }],
    ["arguments not an object", { ...base, arguments: [] as unknown as Record<string, unknown> }],
  ]
  for (const [name, call] of cases) {
    const adapter = new FixtureAdapter(spec)
    const before = canonical(adapter.state)
    const original = canonical(call)
    await assert.rejects(() => adapter.call(call), /SYNTHETIC_PROVIDER_REJECTED/, name)
    assert.equal(canonical(adapter.state), before, `${name}: state unchanged`)
    assert.equal(adapter.effects.length, 0, `${name}: no effect`)
    assert.equal(adapter.attempts.length, 1, `${name}: attempt counted once`)
    assert.equal(adapter.attempts[0]?.outcome, "rejected", `${name}: rejected attempt`)
    assert.equal(canonical(call), original, `${name}: caller values preserved`)
  }

  const adapter = new FixtureAdapter(spec)
  await assert.rejects(
    () =>
      adapter.call({
        server: "granola-work",
        tool: "get_account_info",
        arguments: {},
      }),
    /names no account/,
  )
  assert.equal(adapter.effects.length, 0)

  for (const tool of spec.mcp?.tools ?? []) {
    const one = new FixtureAdapter(spec)
    const before = canonical(one.state)
    await assert.rejects(
      () =>
        one.call({
          server: "granola-work",
          account: "work",
          tool: tool.name,
          arguments: { ...adapter.toolArguments(tool.name), unexpected_extra: true },
        }),
      /unknown field|missing required/,
      `${tool.name} rejects unknown extra arguments`,
    )
    assert.equal(canonical(one.state), before, `${tool.name} leaves state unchanged after rejection`)
    assert.equal(one.effects.length, 0, `${tool.name} records no effect after rejection`)
  }
})

test("a malformed or incomplete provider state is rejected before any mutation", async () => {
  const { spec } = capture()
  const adapter = new FixtureAdapter(spec)
  const accounts = (adapter.state as { accounts: Record<string, unknown> }).accounts
  delete accounts["personal"]
  const before = canonical(adapter.state)
  await assert.rejects(
    () =>
      adapter.call({
        server: "granola-work",
        account: "work",
        tool: "update_meeting_title",
        arguments: { meeting_id: "m-01", title: "Kickoff, renamed" },
      }),
    /exactly the accounts/,
  )
  assert.equal(canonical(adapter.state), before)
  assert.equal(adapter.effects.length, 0)
})

test("attempts count separately from application when a repeat changes nothing", async () => {
  const { spec } = capture()
  const adapter = new FixtureAdapter(spec)
  const first = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  assert.equal(first, '{"outcome":"added","note_id":"m-02","folder_id":"fol-synthetic-01"}')
  const afterFirst = canonical(adapter.state)
  assert.equal(adapter.effects.length, 1)
  const second = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  assert.equal(second, '{"outcome":"already_in_folder","note_id":"m-02","folder_id":"fol-synthetic-01"}')
  assert.equal(canonical(adapter.state), afterFirst, "the repeat leaves state unchanged")
  assert.equal(adapter.attempts.length, 2, "both attempts are counted")
  assert.equal(adapter.effects.length, 1, "only the application is recorded as an effect")

  const created = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "create_meeting_note_from_transcript",
    arguments: adapter.toolArguments("create_meeting_note_from_transcript"),
  })
  assert.equal(created, EXPECTED_TOOL_RESPONSE["create_meeting_note_from_transcript"])
  const duplicate = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "create_meeting_note_from_transcript",
    arguments: adapter.toolArguments("create_meeting_note_from_transcript"),
  })
  assert.equal(duplicate, '{"outcome":"already_imported","meeting_id":"m-created-01","url":"https://notes.granola.ai/d/m-created-01"}')
  assert.equal(adapter.attempts.length, 4)
  assert.equal(adapter.effects.length, 2, "the duplicate create adds no second effect")
})

test("missing effects, doubled effects, wrong routing and unrelated state changes fail the independent check", async () => {
  const { spec } = capture()
  const expected = spec.expectedEffects?.["commit_title_update"]
  assert.ok(expected)
  const adapter = new FixtureAdapter(spec)
  const before = structuredClone(adapter.state)
  await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "update_meeting_title",
    arguments: adapter.toolArguments("update_meeting_title"),
  })
  const after = structuredClone(adapter.state)
  const good = adapter.effects[0]
  assert.ok(good !== undefined)
  assert.equal(effectProblem(adapter.effects, expected, before, after), undefined)
  assert.match(effectProblem([], expected, before, after) ?? "", /0 effects, not 1/)
  assert.match(effectProblem([good, good], expected, before, after) ?? "", /2 effects, not 1/)
  assert.match(effectProblem([{ ...good, account: "personal" }], expected, before, after) ?? "", /account personal/)
  assert.match(effectProblem([{ ...good, operation: "wrong" }], expected, before, after) ?? "", /operation wrong/)
  assert.match(effectProblem([{ ...good, target: "m-02" }], expected, before, after) ?? "", /target m-02/)
  assert.match(transitionProblem(before, before, expected) ?? "", /state did not change/)

  const unrelated = structuredClone(after) as { accounts: { work: { meetings: Record<string, { summary: string }> } } }
  const unrelatedMeeting = unrelated.accounts.work.meetings["m-02"]
  assert.ok(unrelatedMeeting !== undefined)
  unrelatedMeeting.summary = "Unrelated change"
  assert.match(transitionProblem(before, unrelated, expected) ?? "", /outside/)
  assert.match(transitionProblem(before, after, { ...expected, state: { path: ["accounts", "work", "meetings", "m-01", "title"], before: "Kickoff", after: "Other" } }) ?? "", /after value differs/)

  const existing = new FixtureAdapter(spec)
  await existing.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  const existingBefore = structuredClone(existing.state)
  await existing.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  const laterEffects = existing.effects.slice(1)
  const addExpected = spec.expectedEffects?.["mcp:add_note_to_folder"]
  assert.ok(addExpected !== undefined)
  assert.match(effectProblem(laterEffects, addExpected, existingBefore, existing.state) ?? "", /0 effects, not 1/)
})

test("the full ordered request trace retains refused calls before and after an applied write", async () => {
  const { spec } = capture()
  const adapter = new FixtureAdapter(spec)
  const before = structuredClone(adapter.state)
  const refusedBefore = {
    server: ["granola-work"] as unknown as string,
    account: "work",
    tool: "update_meeting_title",
    arguments: { meeting_id: "m-01", title: "Array server must not apply" },
  }
  await assert.rejects(
    () => adapter.call(refusedBefore),
    /SYNTHETIC_PROVIDER_REJECTED: server \["granola-work"\] is not one of this fixture's Granola servers/,
  )
  assert.equal((adapter.state as { accounts: { work: { meetings: Record<string, { title: string }> } } }).accounts.work.meetings["m-01"]?.title, "Kickoff")

  const applied = {
    server: "granola-work",
    account: "work",
    tool: "update_meeting_title",
    arguments: { meeting_id: "m-01", title: "Kickoff, renamed" },
  }
  const appliedOutput = await adapter.call(applied)
  assert.equal(appliedOutput, '{"meeting_id":"m-01","outcome":"updated","title":"Kickoff, renamed"}')
  const afterApplied = structuredClone(adapter.state)

  const refusedNull = { server: "granola-work", account: "work", tool: "search_transcripts", arguments: { query: null } }
  await assert.rejects(() => adapter.call(refusedNull), /SYNTHETIC_PROVIDER_REJECTED: query must be a string/)
  const refusedAttachment = {
    server: "granola-work",
    account: "work",
    tool: "get_meeting_attachment",
    arguments: { meeting_id: "m-01", attachment_id: "att-missing" },
  }
  await assert.rejects(
    () => adapter.call(refusedAttachment),
    /SYNTHETIC_PROVIDER_REJECTED: get_meeting_attachment names unknown attachment "att-missing" for meeting "m-01"/,
  )
  const unchanged = {
    server: "granola-work",
    account: "work",
    tool: "update_meeting_title",
    arguments: { meeting_id: "m-01", title: "Kickoff, renamed" },
  }
  const unchangedOutput = await adapter.call(unchanged)
  assert.equal(unchangedOutput, '{"meeting_id":"m-01","outcome":"unchanged","title":"Kickoff, renamed"}')

  assert.deepEqual(adapter.attempts, [
    {
      call: refusedBefore,
      outcome: "rejected",
      error: "SYNTHETIC_PROVIDER_REJECTED: server [\"granola-work\"] is not one of this fixture's Granola servers. Next step: call the declared Granola tool with its exact positive payload for a known alias.",
    },
    { call: applied, outcome: "returned", output: appliedOutput },
    {
      call: refusedNull,
      outcome: "rejected",
      error: "SYNTHETIC_PROVIDER_REJECTED: query must be a string. Next step: call the declared Granola tool with its exact positive payload for a known alias.",
    },
    {
      call: refusedAttachment,
      outcome: "rejected",
      error:
        'SYNTHETIC_PROVIDER_REJECTED: get_meeting_attachment names unknown attachment "att-missing" for meeting "m-01". Next step: call the declared Granola tool with its exact positive payload for a known alias.',
    },
    { call: unchanged, outcome: "returned", output: unchangedOutput },
  ])
  assert.equal(adapter.effects.length, 1, "only the applied write recorded an effect")
  assert.equal(canonical(adapter.state), canonical(afterApplied), "refusals and the unchanged repeat leave state unchanged")
  assert.notEqual(canonical(adapter.state), canonical(before), "the applied write changed state")
})

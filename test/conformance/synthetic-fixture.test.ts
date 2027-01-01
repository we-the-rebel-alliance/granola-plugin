/**
 * Focused proofs for the Granola programmatic synthetic fixture: trust through the injected public factory, closed
 * provider payload validation, effects derived from actual calls and state, all seven provider commit effects, all ten
 * MCP mutation effects, sibling isolation and negative controls for missing or doubled effects.
 */
import assert from "node:assert/strict"
import { appendFileSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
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

function recursivelyFrozen(value: unknown, active = new Set<object>()): boolean {
  if (value === null || typeof value !== "object") {
    return value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))
  }
  if (!Object.isFrozen(value) || active.has(value)) return false
  const array = Array.isArray(value)
  const keys = Reflect.ownKeys(value)
  if (array ? Object.getPrototypeOf(value) !== Array.prototype || keys.length !== value.length + 1 : ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return false
  }
  active.add(value)
  const ok = keys.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || descriptor.configurable || !("value" in descriptor) || descriptor.writable) return false
    if (array && key === "length") return !descriptor.enumerable
    return typeof key === "string" && descriptor.enumerable && recursivelyFrozen(descriptor.value, active)
  })
  active.delete(value)
  return ok
}

interface CopiedConformanceModule {
  readonly syntheticProviderFixture: SyntheticFixtureFactory
  readonly isTrustedSyntheticFixture: (value: unknown) => boolean
}

async function loadDistributionCopy(root: string, name: string, instrument: boolean): Promise<{
  readonly mod: CopiedConformanceModule
  readonly observe?: (fixture: SyntheticProviderFixture) => {
    readonly serialized: Record<string, unknown>
    readonly adapters: Record<string, unknown>
  }
}> {
  const source = fileURLToPath(new URL("../../node_modules/@we-the-rebel-alliance/plugin-contract/dist", import.meta.url))
  const directory = join(root, name)
  cpSync(source, directory, { recursive: true })
  const chunks = join(directory, "chunks")
  const entries = readdirSync(chunks)
    .filter((file) => file.endsWith(".js"))
    .map((file) => join(chunks, file))
    .filter((file) => readFileSync(file, "utf8").includes("function serializeSyntheticFixture("))
  assert.equal(entries.length, 1, "one distribution chunk owns serializeSyntheticFixture")
  const entry = entries[0]
  assert.ok(entry !== undefined)
  if (instrument) appendFileSync(entry, "\nexport {serializeSyntheticFixture as observeRealFixture}\n")
  const mod = (await import(pathToFileURL(join(directory, "conformance.js")).href)) as unknown as CopiedConformanceModule
  const observe = instrument
    ? ((await import(pathToFileURL(entry).href)) as { readonly observeRealFixture: (fixture: SyntheticProviderFixture) => { readonly serialized: Record<string, unknown>; readonly adapters: Record<string, unknown> } }).observeRealFixture
    : undefined
  return { mod, ...(observe === undefined ? {} : { observe }) }
}

function personalStateOf(state: unknown): unknown {
  return (state as { readonly accounts: { readonly personal: unknown } }).accounts.personal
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
      createFixture((factorySpec) => {
        const value = syntheticProviderFixture(factorySpec)
        ;(factorySpec as { plugin: string }).plugin = "mutated-after-construction"
        return value
      }),
    /captured plugin/,
    "a factory that mutates the captured spec plugin after construction is refused",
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

test("newer-kit factory results default options and mcpStatus to empty and allow only the controlled values", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-newer-fixture-"))
  try {
    const probe = await loadDistributionCopy(root, "probe", true)
    const freezeAll = (value: unknown): unknown => {
      if (typeof value !== "object" || value === null) return value
      for (const child of Object.values(value as Record<string, unknown>)) freezeAll(child)
      return Object.freeze(value)
    }
    const factory: SyntheticFixtureFactory = (spec) => {
      const base = probe.mod.syntheticProviderFixture(spec) as unknown as Record<string, unknown>
      const record = spec as unknown as Record<string, unknown>
      return Object.freeze({
        ...base,
        options: freezeAll(structuredClone(record["options"] ?? {})),
        mcpStatus: freezeAll(structuredClone(record["mcpStatus"] ?? {})),
      }) as unknown as SyntheticProviderFixture
    }
    const defaultFixture = createFixture(factory)
    assert.equal(recursivelyFrozen(defaultFixture), true)
    assert.deepEqual((defaultFixture as unknown as Record<string, unknown>)["options"], {})
    assert.deepEqual((defaultFixture as unknown as Record<string, unknown>)["mcpStatus"], {})

    const extras: SyntheticFixtureExtras = {
      options: { exportDirectory: "~/Granola" },
      mcpStatus: { "granola-work": { status: "connected" } },
    }
    const extended = createFixture(factory, extras)
    assert.equal(recursivelyFrozen(extended), true)
    assert.deepEqual((extended as unknown as Record<string, unknown>)["options"], extras.options)
    assert.deepEqual((extended as unknown as Record<string, unknown>)["mcpStatus"], extras.mcpStatus)

    assert.throws(
      () =>
        createFixture((spec) => {
          const base = probe.mod.syntheticProviderFixture(spec) as unknown as Record<string, unknown>
          return Object.freeze({
            ...base,
            options: freezeAll({ unrelated: true }),
            mcpStatus: freezeAll({}),
          }) as unknown as SyntheticProviderFixture
        }),
      /options differs/,
      "unexpected newer-kit options are refused even when both newer fields are present and frozen",
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("separate clean and instrumented factories keep their own trust, exact public descriptors and observable adapters", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-factory-proof-"))
  try {
    const clean = await loadDistributionCopy(root, "clean", false)
    const probe = await loadDistributionCopy(root, "probe", true)
    assert.notEqual(clean.mod.syntheticProviderFixture, syntheticProviderFixture)
    assert.notEqual(probe.mod.syntheticProviderFixture, syntheticProviderFixture)
    assert.notEqual(clean.mod.syntheticProviderFixture, probe.mod.syntheticProviderFixture)
    const observe = probe.observe
    assert.ok(observe !== undefined)

    const { fixture: reference, spec: referenceSpec } = capture()
    assert.equal(isTrustedSyntheticFixture(reference), true)
    assert.equal(reference.plugin, "granola")
    assert.equal(recursivelyFrozen(reference), true, "the reference fixture is recursively frozen with exact data descriptors")
    const expectedSerialized = {
      plugin: reference.plugin,
      accounts: reference.accounts,
      state: reference.state,
      inputs: reference.inputs,
      expectedEffects: reference.expectedEffects,
      mcpTools: structuredClone(referenceSpec.mcp?.tools ?? []),
      hasFetch: false,
      hasAnswerAsk: false,
      hasMcp: true,
      hasMcpCall: true,
    }

    for (const [name, copied] of [["clean", clean], ["probe", probe]] as const) {
      let called = 0
      let arity = 0
      const factory: SyntheticFixtureFactory = function (this: unknown, spec: SyntheticFixtureSpec, ...extra: unknown[]) {
        called += 1
        arity = 1 + extra.length
        return copied.mod.syntheticProviderFixture(spec)
      }
      const fixture = createFixture(factory)
      assert.equal(called, 1, `${name} foreign factory is called once`)
      assert.equal(arity, 1, `${name} foreign factory receives the spec as its sole argument`)
      assert.equal(copied.mod.isTrustedSyntheticFixture(fixture), true, `${name} factory owns trust`)
      assert.equal(isTrustedSyntheticFixture(fixture), false, `${name} fixture is not trusted by the local module`)
      assert.equal(recursivelyFrozen(fixture), true, `${name} public fixture is recursively frozen`)
      assert.equal(isDeepStrictEqual(fixture, reference), true, `${name} public fixture equals the independent reference`)
    }

    let capturedCall: unknown
    let capturedSpec: SyntheticFixtureSpec | undefined
    let factoryCalls = 0
    let factoryArity = 0
    const fixture = createFixture(function (this: unknown, spec: SyntheticFixtureSpec, ...extra: unknown[]) {
      factoryCalls += 1
      factoryArity = 1 + extra.length
      capturedCall = spec.mcp?.call
      capturedSpec = spec
      return probe.mod.syntheticProviderFixture(spec)
    })
    assert.equal(factoryCalls, 1)
    assert.equal(factoryArity, 1)
    assert.ok(capturedSpec !== undefined)
    assert.equal(probe.mod.isTrustedSyntheticFixture(fixture), true)
    assert.equal(isTrustedSyntheticFixture(fixture), false)
    assert.equal(clean.mod.isTrustedSyntheticFixture(fixture), false)
    assert.equal(recursivelyFrozen(fixture), true)
    assert.equal(isDeepStrictEqual(fixture, reference), true)
    const observed = observe(fixture)
    assert.equal(isDeepStrictEqual(observed.serialized, expectedSerialized), true, "instrumented serialized data equals the reference fields")
    assert.deepEqual(Object.keys(observed.adapters).sort(), ["mcpCall"], "only the retained mcp callback is present")
    assert.equal(observed.adapters["mcpCall"], capturedCall, "the retained adapter is the original callback passed in the spec")
    assert.equal(capturedCall, capturedSpec.mcp?.call, "the spec still carries the original callback")

    const adapter = observed.adapters["mcpCall"] as (call: SyntheticMcpCall, context: SyntheticProviderContext) => Promise<string>
    const state = structuredClone(reference.state) as Record<string, unknown>
    const stateBefore = canonical(state)
    const effects: SyntheticEffectInput[] = []
    const context: SyntheticProviderContext = {
      state,
      method: "mcp:unknown_probe",
      account: "work",
      credentials: { work: "synthetic-granola-work-token" },
      recordEffect: (effect) => effects.push(effect),
    }
    await assert.rejects(
      async () => adapter({ server: "unrelated-synthetic-server", account: "work", tool: "unknown_probe", arguments: {} }, context),
      /SYNTHETIC_PROVIDER_REJECTED/,
      "the actual returned callback refuses an unrelated server",
    )
    assert.equal(canonical(state), stateBefore)
    assert.deepEqual(effects, [])
    const readContext: SyntheticProviderContext = { ...context, method: "mcp:get_account_info" }
    const output = await adapter({ server: "granola-work", account: "work", tool: "get_account_info", arguments: {} }, readContext)
    assert.equal(
      output,
      '{"email":"ada@example.test","mcp_note_access":{"scopes":["personal","public"]},"mcp_plan":"business","workspace":{"id":"ws-work","name":"Example Workspace"}}',
      "the actual returned callback performs a positive read",
    )
    assert.equal(canonical(state), stateBefore)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("factory controls reject public substitutions and expose hidden ones only at the owning module boundary", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-factory-controls-"))
  try {
    const clean = await loadDistributionCopy(root, "clean", false)
    const probe = await loadDistributionCopy(root, "probe", true)
    const observe = probe.observe
    assert.ok(observe !== undefined)
    const { fixture: reference } = capture()
    const plugin = reference.plugin
    const publicMutations: Record<string, (spec: SyntheticFixtureSpec) => SyntheticFixtureSpec> = {
      identity: (spec) => ({ ...spec, plugin: "wrong-fixture-name" }),
      state: (spec) => ({ ...spec, state: { ...(spec.state as Record<string, unknown>), unexpected: true } }),
      inputs: (spec) => ({ ...spec, inputs: { ...(spec.inputs ?? {}), extra_method: {} } }),
      uncertain: (spec) => ({ ...spec, uncertain: { method: "unexpected_method" } }),
      accounts: (spec) => ({ ...spec, accounts: [{ alias: "unrelated" }] }),
      effects: (spec) => ({
        ...spec,
        expectedEffects: {
          ...(spec.expectedEffects ?? {}),
          extra_method: { operation: "unrelated", account: "work", target: "wrong", state: { path: ["value"], after: 1 } },
        },
      }),
    }
    for (const [trial, mutate] of Object.entries(publicMutations)) {
      let called = 0
      let arity = 0
      let before: string | undefined
      let seenSpec: SyntheticFixtureSpec | undefined
      assert.throws(
        () =>
          createFixture(function (this: unknown, spec: SyntheticFixtureSpec, ...extra: unknown[]) {
            called += 1
            arity = 1 + extra.length
            seenSpec = spec
            before = canonical(spec as unknown as Record<string, unknown>)
            return probe.mod.syntheticProviderFixture(mutate(spec))
          }),
        Error,
        `${trial} public substitution is rejected`,
      )
      assert.equal(called, 1, `${trial} factory called once`)
      assert.equal(arity, 1, `${trial} factory gets one argument`)
      assert.ok(before !== undefined)
      assert.equal(canonical(seenSpec as unknown as Record<string, unknown>), before, `${trial} leaves the original spec intact`)
    }

    const privateMutations: Record<string, (spec: SyntheticFixtureSpec) => Record<string, unknown>> = {
      answerAsk: (spec) => ({ ...spec, answerAsk: () => "approve" }),
      fetch: (spec) => ({ ...spec, fetch: () => ({ status: 200, body: {} }) }),
      mcpCall: (spec) => ({ ...spec, mcp: { tools: spec.mcp?.tools ?? [], call: () => null } }),
      tools: (spec) => ({ ...spec, mcp: { ...spec.mcp, tools: spec.mcp?.tools?.length ? [] : [{ name: "unknown_probe" }] } }),
    }
    for (const [trial, mutate] of Object.entries(privateMutations)) {
      let called = 0
      let arity = 0
      let original: Record<string, unknown> | undefined
      let specBefore: string | undefined
      let seenSpec: SyntheticFixtureSpec | undefined
      const factory: SyntheticFixtureFactory = function (this: unknown, spec: SyntheticFixtureSpec, ...extra: unknown[]) {
        called += 1
        arity = 1 + extra.length
        seenSpec = spec
        original = {
          mcpTools: structuredClone(spec.mcp?.tools ?? []),
          callback: spec.mcp?.call,
          fetch: (spec as unknown as Record<string, unknown>)["fetch"],
          answerAsk: (spec as unknown as Record<string, unknown>)["answerAsk"],
        }
        specBefore = canonical(spec as unknown as Record<string, unknown>)
        return probe.mod.syntheticProviderFixture(mutate(spec) as never)
      }
      const fixture = createFixture(factory)
      assert.equal(called, 1, `${trial} factory called once`)
      assert.equal(arity, 1, `${trial} factory gets one argument`)
      assert.ok(specBefore !== undefined)
      assert.equal(canonical(seenSpec as unknown as Record<string, unknown>), specBefore, `${trial} leaves the original spec intact`)
      assert.equal(probe.mod.isTrustedSyntheticFixture(fixture), true, `${trial} probe owns the returned object`)
      assert.equal(isTrustedSyntheticFixture(fixture), false)
      assert.equal(clean.mod.isTrustedSyntheticFixture(fixture), false)
      assert.equal(recursivelyFrozen(fixture), true, `${trial} public object stays frozen`)
      assert.equal(isDeepStrictEqual(fixture, reference), true, `${trial} public fields equal the reference`)
      const observed = observe(fixture)
      const expectedSerialized = {
        plugin: reference.plugin,
        accounts: reference.accounts,
        state: reference.state,
        inputs: reference.inputs,
        expectedEffects: reference.expectedEffects,
        mcpTools: original?.mcpTools,
        hasFetch: original?.fetch !== undefined,
        hasAnswerAsk: original?.answerAsk !== undefined,
        hasMcp: true,
        hasMcpCall: true,
      }
      const dataOK = isDeepStrictEqual(observed.serialized, expectedSerialized)
      const callbacksOK = isDeepStrictEqual(observed.adapters, { mcpCall: original?.callback })
      assert.equal(dataOK && callbacksOK, false, `${trial} hidden substitution fails the caller-side combined check`)
      if (trial === "answerAsk") assert.equal(dataOK, false)
      if (trial === "fetch") assert.equal(dataOK, false)
      if (trial === "mcpCall") {
        assert.equal(dataOK, true)
        assert.equal(callbacksOK, false, "substituted callback identity is detected")
      }
      if (trial === "tools") {
        assert.equal(dataOK, false, "substituted tool declaration is detected")
        assert.equal(callbacksOK, true)
      }
    }

    const own = [
      "null-accounts",
      "hidden-uncertain",
      "extra-field",
      "hidden-symbol",
      "extra-undefined",
      "mutable-state",
      "nested-undefined",
      "accessor",
      "kind",
      "options",
      "mcpStatus",
      "clone",
      "other-module",
    ] as const
    for (const trial of own) {
      let called = 0
      let arity = 0
      let produced = false
      let returned = false
      let getters = 0
      let before: string | undefined
      let seenSpec: SyntheticFixtureSpec | undefined
      let result: SyntheticProviderFixture | undefined
      let error: unknown
      try {
        result = createFixture(function (this: unknown, spec: SyntheticFixtureSpec, ...extra: unknown[]) {
          called += 1
          arity = 1 + extra.length
          seenSpec = spec
          before = canonical(spec as unknown as Record<string, unknown>)
          const kit = trial === "other-module" ? clean : probe
          const raw = kit.mod.syntheticProviderFixture(spec) as unknown as Record<string, unknown>
          produced = true
          if (trial === "other-module") return raw as unknown as SyntheticProviderFixture
          const copy = { ...raw }
          if (trial === "null-accounts") copy["accounts"] = null
          if (trial === "hidden-uncertain") Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "extra" }) })
          if (trial === "extra-field") copy["extra"] = null
          if (trial === "hidden-symbol") Object.defineProperty(copy, Symbol("extra"), { value: true })
          if (trial === "extra-undefined") copy["uncertain"] = undefined
          if (trial === "mutable-state") copy["state"] = { ...(raw["state"] as Record<string, unknown>) }
          if (trial === "nested-undefined") copy["inputs"] = Object.freeze({ ...(raw["inputs"] as Record<string, unknown>), extra: undefined })
          if (trial === "accessor") {
            Object.defineProperty(copy, "plugin", {
              get() {
                getters += 1
                return plugin
              },
              enumerable: true,
            })
          }
          if (trial === "kind") copy["kind"] = "replacement"
          if (trial === "options" || trial === "mcpStatus") copy[trial] = Object.freeze({ unrelated: true })
          return Object.freeze(copy) as unknown as SyntheticProviderFixture
        })
        returned = true
      } catch (caught) {
        error = caught
      }
      assert.equal(called, 1, `${trial} factory called once`)
      assert.equal(arity, 1, `${trial} factory receives one argument`)
      assert.ok(before !== undefined)
      assert.equal(canonical(seenSpec as unknown as Record<string, unknown>), before, `${trial} leaves the original spec intact`)
      assert.equal(getters, 0, `${trial} never invokes an accessor`)
      if (trial === "clone" || trial === "other-module") {
        assert.equal(returned, true, `${trial} is returned as an untrusted public copy`)
        assert.ok(result !== undefined)
        assert.equal(isTrustedSyntheticFixture(result), false, `${trial} is not trusted by the local caller`)
        if (trial === "clone") {
          assert.equal(clean.mod.isTrustedSyntheticFixture(result), false)
          assert.equal(probe.mod.isTrustedSyntheticFixture(result), false)
        } else {
          assert.equal(clean.mod.isTrustedSyntheticFixture(result), true)
          assert.equal(probe.mod.isTrustedSyntheticFixture(result), false)
        }
      } else {
        assert.equal(returned, false, `${trial} public corruption is refused by createFixture`)
        assert.ok(error instanceof Error)
        assert.match(error.message, /SYNTHETIC_FIXTURE_MISMATCH/)
        assert.equal(produced, true)
      }
    }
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
    ["inherited constructor meeting on read", { ...base, tool: "get_meeting_attachment", arguments: { meeting_id: "constructor" } }],
    ["inherited constructor meeting on write", { ...base, tool: "update_meeting_title", arguments: { meeting_id: "constructor", title: "Applied through prototype" } }],
    ["inherited prototype meeting on summary", { ...base, tool: "update_summary", arguments: { meeting_id: "__proto__", summary: "Prototype summary" } }],
    ["inherited constructor folder on write", { ...base, tool: "update_folder", arguments: { folder_id: "constructor", title: "Prototype folder" } }],
    ["inherited constructor folder membership", { ...base, tool: "add_note_to_folder", arguments: { note_id: "m-02", folder_id: "constructor" } }],
    ["empty cursor offset", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:" } }],
    ["whitespace cursor offset", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work: " } }],
    ["padded cursor offset", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:01" } }],
    ["arguments not an object", { ...base, arguments: [] as unknown as Record<string, unknown> }],
    ["arguments null", { ...base, arguments: null as unknown as Record<string, unknown> }],
    ["malformed alias trailing space", { ...base, account: "work ", tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Trailing alias" } }],
    ["malformed alias empty", { ...base, account: "", tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Empty alias" } }],
    ["malformed alias numeric", { ...base, account: 7 as unknown as string, tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Numeric alias" } }],
    ["malformed server trailing space", { ...base, server: "granola-work ", tool: "update_meeting_title", arguments: { meeting_id: "m-01", title: "Trailing server" } }],
    ["empty meeting id", { ...base, tool: "update_meeting_title", arguments: { meeting_id: "", title: "Empty id" } }],
    ["meeting id control character", { ...base, tool: "get_meeting_attachment", arguments: { meeting_id: "m-01\n" } }],
    ["padded meeting id", { ...base, tool: "update_meeting_title", arguments: { meeting_id: " m-01", title: "Padded id" } }],
    ["inherited toString meeting", { ...base, tool: "get_meeting_attachment", arguments: { meeting_id: "toString" } }],
    ["inherited hasOwnProperty meeting", { ...base, tool: "update_private_notes", arguments: { meeting_id: "hasOwnProperty", operations: [{ op: "append", text: "X" }] } }],
    ["inherited toString folder", { ...base, tool: "update_folder", arguments: { folder_id: "toString", title: "X" } }],
    ["cursor wrong alias", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:personal:2" } }],
    ["cursor nonnumeric", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:abc" } }],
    ["cursor negative", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:-1" } }],
    ["cursor fractional", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:1.5" } }],
    ["cursor out of range", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z", to_date: "2026-12-01T00:00:00.000Z", cursor: "search:work:10001" } }],
    ["missing arguments object", { server: "granola-work", account: "work", tool: "get_account_info" } as unknown as SyntheticMcpCall],
    ["extra call field", { ...base, extra: true } as unknown as SyntheticMcpCall],
    ["backwards search range", { ...base, tool: "search_meetings", arguments: { from_date: "2026-12-01T00:00:00.000Z", to_date: "2026-09-01T00:00:00.000Z" } }],
    ["missing search date", { ...base, tool: "search_meetings", arguments: { from_date: "2026-09-01T00:00:00.000Z" } }],
    ["date-only note start", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["no-zone note start", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["malformed calendar note start", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-13-01T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["impossible February note start", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-02-30T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["malformed attendee email no at", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", attendees: [{ email: "not an address" }] } }],
    ["malformed attendee email consecutive dots", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", attendees: [{ email: "a..b@example.com" }] } }],
    ["malformed attendee email domain", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", attendees: [{ email: "a@b" }] } }],
    ["whitespace source meeting id", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", source: { app: "wispr", meeting_id: "w 1" } } }],
    ["whitespace-only source app", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", source: { app: "   ", meeting_id: "w-1" } } }],
    ["whitespace-only note title", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "   ", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["whitespace-only note transcript", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: " \n\t " } }],
    ["whitespace-only attendee name", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", attendees: [{ name: "   " }] } }],
    ["padded source app", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", source: { app: " wispr ", meeting_id: "w-1" } } }],
    ["padded source meeting id", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", source: { app: "wispr", meeting_id: " w-1 " } } }],
    ["whitespace-only meeting platform", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", meeting_platform: "   " } }],
    ["whitespace-only transcript type", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello.", transcript_type: "   " } }],
    ["backwards note times", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", meeting_ended_at: "2026-11-05T09:00:00Z", transcript: "Speaker A [00:00:00]: Hello." } }],
    ["equal note times", { ...base, tool: "create_meeting_note_from_transcript", arguments: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", meeting_ended_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Hello." } }],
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

  const malformedStates: ReadonlyArray<readonly [string, (state: Record<string, unknown>) => void, RegExp]> = [
    [
      "malformed meeting id",
      (state) => {
        const meetings = (state as { accounts: { work: { meetings: Record<string, unknown> } } }).accounts.work.meetings
        meetings["bad id"] = structuredClone(meetings["m-01"])
      },
      /meetings key .*valid non-prototype meeting id/,
    ],
    [
      "prototype folder id",
      (state) => {
        const folders = (state as { accounts: { work: { folders: Record<string, unknown> } } }).accounts.work.folders
        folders["constructor"] = structuredClone(folders["fol-synthetic-01"])
      },
      /folders key .*valid non-prototype folder id/,
    ],
    [
      "extra malformed account alias",
      (state) => {
        const accounts = (state as { accounts: Record<string, unknown> }).accounts
        accounts["constructor"] = structuredClone(accounts["personal"])
      },
      /exactly the accounts/,
    ],
  ]
  for (const [name, mutate, pattern] of malformedStates) {
    const badSpec = { ...spec, state: structuredClone(spec.state) as Record<string, unknown> } as SyntheticFixtureSpec
    mutate(badSpec.state as Record<string, unknown>)
    const badAdapter = new FixtureAdapter(badSpec)
    const badBefore = canonical(badAdapter.state)
    await assert.rejects(
      () =>
        badAdapter.call({
          server: "granola-work",
          account: "work",
          tool: "update_meeting_title",
          arguments: { meeting_id: "m-01", title: "Kickoff, renamed" },
        }),
      pattern,
      name,
    )
    assert.equal(canonical(badAdapter.state), badBefore, `${name}: state unchanged`)
    assert.equal(badAdapter.effects.length, 0, `${name}: no effect`)
  }
})

test("attempts count separately from application when a repeat changes nothing", async () => {
  const { spec } = capture()
  const transcript = "Speaker A [00:00:00]: Welcome to the weekly sync."
  const adapter = new FixtureAdapter(spec)
  const first = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  assert.equal(first, '{"outcome":"added","note_id":"m-02","folder_id":"fol-synthetic-01"}')
  const expectedAdded = structuredClone(spec.state) as {
    accounts: {
      work: {
        meetings: Record<string, Record<string, unknown>>
        memberships: Record<string, unknown>[]
      }
      personal: unknown
    }
  }
  expectedAdded.accounts.work.memberships.push({ folder_id: "fol-synthetic-01", note_id: "m-02" })
  assert.equal(canonical(adapter.state), canonical(expectedAdded), "the first add records the exact complete state including siblings")
  assert.deepEqual(adapter.effects, [
    { operation: "add_note_to_folder", target: "fol-synthetic-01", account: "work", detail: { note_id: "m-02" } },
  ])
  const second = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "add_note_to_folder",
    arguments: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  })
  assert.equal(second, '{"outcome":"already_in_folder","note_id":"m-02","folder_id":"fol-synthetic-01"}')
  assert.equal(canonical(adapter.state), canonical(expectedAdded), "the repeat leaves the complete state including siblings unchanged")
  assert.equal(adapter.attempts.length, 2, "both attempts are counted")
  assert.deepEqual(adapter.effects, [
    { operation: "add_note_to_folder", target: "fol-synthetic-01", account: "work", detail: { note_id: "m-02" } },
  ])

  const created = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "create_meeting_note_from_transcript",
    arguments: adapter.toolArguments("create_meeting_note_from_transcript"),
  })
  assert.equal(created, EXPECTED_TOOL_RESPONSE["create_meeting_note_from_transcript"])
  const expectedCreated = structuredClone(expectedAdded) as {
    accounts: {
      work: {
        meetings: Record<string, Record<string, unknown>>
        memberships: Record<string, unknown>[]
      }
      personal: unknown
    }
  }
  expectedCreated.accounts.work.meetings["m-created-01"] = {
    id: "m-created-01",
    title: "Weekly sync",
    meeting_at: "2026-11-05T09:30:00Z",
    url: "https://notes.granola.ai/d/m-created-01",
    attended: true,
    participants: [],
    summary: "",
    private_notes: "",
    transcript,
  }
  assert.equal(canonical(adapter.state), canonical(expectedCreated), "the first create records the exact complete state including siblings")
  assert.deepEqual(adapter.effects, [
    { operation: "add_note_to_folder", target: "fol-synthetic-01", account: "work", detail: { note_id: "m-02" } },
    {
      operation: "create_meeting_note_from_transcript",
      target: "m-created-01",
      account: "work",
      detail: { more_parts: false, transcript_chars: transcript.length },
    },
  ])
  const duplicate = await adapter.call({
    server: "granola-work",
    account: "work",
    tool: "create_meeting_note_from_transcript",
    arguments: adapter.toolArguments("create_meeting_note_from_transcript"),
  })
  assert.equal(duplicate, '{"outcome":"already_imported","meeting_id":"m-created-01","url":"https://notes.granola.ai/d/m-created-01"}')
  assert.equal(adapter.attempts.length, 4)
  assert.equal(canonical(adapter.state), canonical(expectedCreated), "the duplicate create leaves the complete state including siblings unchanged")
  assert.deepEqual(adapter.state, expectedCreated, "the duplicate create leaves both work and personal exact")
  assert.deepEqual(personalStateOf(adapter.state), expectedCreated.accounts.personal, "the duplicate create leaves personal untouched")
  assert.deepEqual(adapter.effects, [
    { operation: "add_note_to_folder", target: "fol-synthetic-01", account: "work", detail: { note_id: "m-02" } },
    {
      operation: "create_meeting_note_from_transcript",
      target: "m-created-01",
      account: "work",
      detail: { more_parts: false, transcript_chars: transcript.length },
    },
  ])

  const summary = new FixtureAdapter(spec)
  const started = await summary.call({
    server: "granola-work",
    account: "work",
    tool: "generate_summary",
    arguments: { meeting_id: "m-01" },
  })
  assert.equal(started, '{"meeting_id":"m-01","outcome":"started"}')
  const expectedSummary = structuredClone(spec.state) as {
    accounts: { work: { meetings: Record<string, Record<string, unknown>> }; personal: unknown }
  }
  expectedSummary.accounts.work.meetings["m-01"] = {
    ...expectedSummary.accounts.work.meetings["m-01"],
    summary_generation: { status: "started" },
  }
  assert.equal(canonical(summary.state), canonical(expectedSummary), "the first summary records the exact complete state including siblings")
  assert.deepEqual(summary.effects, [{ operation: "generate_summary", target: "m-01", account: "work", detail: { status: "started" } }])
  const repeated = await summary.call({
    server: "granola-work",
    account: "work",
    tool: "generate_summary",
    arguments: { meeting_id: "m-01" },
  })
  assert.equal(repeated, '{"meeting_id":"m-01","outcome":"unchanged"}')
  assert.equal(canonical(summary.state), canonical(expectedSummary), "the repeated summary leaves the complete state including siblings unchanged")
  assert.deepEqual(personalStateOf(summary.state), expectedSummary.accounts.personal, "the repeated summary leaves personal untouched")
  assert.equal(summary.attempts.length, 2, "both summary attempts are counted")
  assert.deepEqual(summary.effects, [{ operation: "generate_summary", target: "m-01", account: "work", detail: { status: "started" } }])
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

import assert from "node:assert/strict"
import { readFileSync, rmSync } from "node:fs"
import { test } from "node:test"
import { eventHash } from "@we-the-rebel-alliance/plugin-contract/events"
import { redactText, redactValue } from "@we-the-rebel-alliance/plugin-contract/kit"
import { manifest, packageName, version } from "../src/manifest.ts"
import { normalizeExportPath, refusal, runHandler, testRuntime } from "./support/runtime.ts"

interface Case {
  readonly name?: string
  readonly input?: Record<string, unknown>
  readonly expect?: string
  readonly refuses?: string
  readonly answer?: unknown
}

interface RecordedAction {
  readonly id: string
  readonly preview: { readonly answer: Record<string, unknown> }
  readonly commit: { readonly answer: unknown }
}

interface Fixture {
  readonly plugin: string
  readonly namespace: string
  readonly accounts?: {
    readonly ownerSwap?: {
      readonly method: string
      readonly account: string
      readonly previousOwner: string
      readonly nextOwner: string
      readonly code: string
    }
    readonly isolation?: {
      readonly method: string
      readonly first: string
      readonly second: string
      readonly isolated: boolean
    }
  }
  readonly sources: Record<string, { cases?: Case[]; probe?: { input?: Record<string, unknown>; answer?: unknown }; snapshot?: { input?: Record<string, unknown>; answer?: unknown } }>
  readonly events: { status: unknown }
  readonly actions: RecordedAction[]
  readonly rpc: { inputs: Record<string, Record<string, unknown>> }
}

const fixture = JSON.parse(readFileSync(new URL("../fixtures/conformance.json", import.meta.url), "utf8")) as Fixture

const accountOf = (input: Record<string, unknown> | undefined): string => (typeof input?.["account"] === "string" ? input["account"] : "default")

/** The fixture is redacted; its event hashes were recomputed after redaction. Do the same to the live page. */
const redactedPage = (answer: unknown): unknown => {
  const redacted = redactValue(answer) as { events?: Record<string, unknown>[] } | undefined
  for (const event of redacted?.events ?? []) event["hash"] = eventHash(event as never)
  return redacted
}

test("the fixture names this package, this manifest and its namespace line", () => {
  assert.equal(fixture.plugin, packageName)
  assert.equal(fixture.namespace, manifest.plugin.summary)
})

test("every recorded events page is what the handler answers now", async () => {
  const { runtime } = testRuntime()
  const cases = fixture.sources["granola.meetings"]?.cases ?? []
  assert.ok(cases.length >= 5)
  for (const item of cases) {
    const input = item.input ?? {}
    const account = accountOf(input)
    if (typeof item.expect === "string" && !["page", "empty"].includes(item.expect)) {
      const message = await refusal(() => runHandler(runtime, "events_list", input, account))
      assert.equal(redactText(message), item.refuses, item.name)
      assert.match(message, new RegExp(`^${item.expect}: `), item.name)
      continue
    }
    const answer = await runHandler(runtime, "events_list", input, account)
    // The committed fixture is redacted by `plugin-kit record`; compare the live answer through the same redaction.
    assert.deepEqual(redactedPage(answer), item.answer, item.name)
  }
})

test("the recorded probe and list snapshot are what the handlers answer now", async () => {
  const { runtime } = testRuntime()
  const source = fixture.sources["granola.meetings"]
  assert.ok(source?.probe)
  const probeInput = source.probe.input ?? {}
  assert.deepEqual(redactValue(await runHandler(runtime, "probe", probeInput, accountOf(probeInput))), source.probe.answer)

  for (const id of ["granola.meetings.list", "granola.folders"]) {
    const list = fixture.sources[id]
    assert.ok(list?.snapshot, `${id} records a snapshot`)
    const snapshotInput = list.snapshot.input ?? {}
    assert.deepEqual(redactValue(await runHandler(runtime, "events_list", snapshotInput, accountOf(snapshotInput))), list.snapshot.answer, id)
  }
})

test("the recorded status is what the handler answers now", async () => {
  const { runtime } = testRuntime()
  await runHandler(runtime, "probe", {}, "work")
  await runHandler(runtime, "probe", {}, "personal")
  const status = redactValue(await runHandler(runtime, "status", {}, "default"), ["events", "status"]) as { version: string }
  assert.deepEqual(status, fixture.events.status)
  assert.equal((status as { version: string }).version, version)
})

test("every recorded action's preview and commit is what the handlers answer now", async () => {
  const { runtime } = testRuntime()
  rmSync(runtime.exportDirectory, { recursive: true, force: true })
  assert.deepEqual(
    fixture.actions.map((action) => action.id),
    manifest.actions.map((action) => action.id),
    "the fixture records every declared action, in the manifest's order",
  )
  for (const recorded of fixture.actions) {
    const declared = manifest.actions.find((action) => action.id === recorded.id)
    assert.ok(declared, `${recorded.id} is declared`)
    const input = fixture.rpc.inputs[declared.preview] ?? {}
    const preview = (await runHandler(runtime, declared.preview, input, "work")) as Record<string, unknown>
    const { output, changes, trust } = normalizeExportPath(preview, runtime.exportDirectory) as { output?: unknown; changes: unknown; trust: unknown }
    assert.deepEqual(recorded.preview.answer, { ...(output === undefined ? {} : { output }), changes, trust }, `${recorded.id}'s preview`)
    const commit = (await runHandler(runtime, declared.commit, { planId: "plan_fixture" }, "work", { plan: preview })) as { output: unknown }
    assert.deepEqual(recorded.commit.answer, normalizeExportPath(commit.output ?? commit, runtime.exportDirectory), `${recorded.id}'s commit`)
  }
})

test("the recorded ownerSwap and isolation cases match the live handlers", async () => {
  const ownerSwap = fixture.accounts?.ownerSwap
  const isolation = fixture.accounts?.isolation
  assert.ok(ownerSwap, "fixtures/conformance.json records accounts.ownerSwap")
  assert.ok(isolation, "fixtures/conformance.json records accounts.isolation")
  assert.equal(ownerSwap.code, "ACCOUNT_MISMATCH")
  assert.equal(isolation.isolated, true)
  assert.notEqual(ownerSwap.previousOwner, ownerSwap.nextOwner)
  assert.notEqual(isolation.first, isolation.second)

  const { runtime } = testRuntime()
  const firstPage = (await runHandler(runtime, isolation.method, { source: "granola" }, isolation.first)) as {
    account: string
    events: { account: string; external_id: string }[]
  }
  const secondPage = (await runHandler(runtime, isolation.method, { source: "granola" }, isolation.second)) as {
    account: string
    events: { account: string; external_id: string }[]
  }
  assert.equal(firstPage.account, isolation.first)
  assert.equal(secondPage.account, isolation.second)
  assert.ok(firstPage.events.every((event) => event.account === isolation.first))
  assert.ok(secondPage.events.every((event) => event.account === isolation.second))
  const firstIds = new Set(firstPage.events.map((event) => event.external_id))
  assert.equal(secondPage.events.some((event) => firstIds.has(event.external_id)), false)

  // Verify owner swap refusal under the recorded alias once a different owner answers.
  const swappedMessage = await refusal(() => {
    runtime.provider.recordEmail(ownerSwap.account, "third@example.test")
    return Promise.resolve()
  })
  assert.match(swappedMessage, /^ACCOUNT_MISMATCH: /)
})

/**
 * Synthetic v2 beta checks for #82: distinct notes and transcripts, participants and private filters, attribution,
 * link provenance, explicit declined feedback, approved creation, sharing confirmation and the changed signal.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { evaluate, rulesFor, serverOf, toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import {
  connectionPage,
  connectionView,
  parsePresentation,
} from "@we-the-rebel-alliance/plugin-contract/presentation"
import { manifest, packageName } from "../src/manifest.ts"
import { readMeetingsPage, resultText } from "../src/provider/granola.ts"
import { ACCOUNTS, NOW, PAID_PLAN, SINCE, WORK_EMAIL, createFakeMCP } from "./support/granola.ts"
import { methodCall, refusal, runHandler, testRuntime } from "./support/runtime.ts"

function recordingBus(): { readonly bus: MethodCall["bus"]; readonly events: { readonly event: string; readonly data: Record<string, unknown> }[] } {
  const events: { event: string; data: Record<string, unknown> }[] = []
  const bus = {
    name: "granola",
    async emit(event: string, data: Record<string, unknown>) {
      events.push({ event, data })
      return { ok: true as const }
    },
  } as unknown as MethodCall["bus"]
  return { bus, events }
}

test("synthetic notes and transcripts keep distinct claims and meeting selection", async () => {
  const exportDirectory = mkdtempSync(join(tmpdir(), "granola-v2-export-"))
  try {
    const { runtime } = testRuntime({ exportDirectory })
    const planned = (await runHandler(runtime, "plan_export_markdown", { meeting_ids: ["m-01"], content: "both" }, "work")) as { output: { path: string } }
    const committed = (await runHandler(runtime, "export_markdown", { planId: "plan_test" }, "work", { plan: planned })) as { output: { path: string } }
    const text = readFileSync(committed.output.path, "utf8")
    assert.match(text, /## Kickoff/)
    assert.match(text, /Start the pilot\./)
    assert.match(text, /Speaker A: Welcome to the weekly sync\./)
    assert.equal(text.includes("Pricing &"), false, "only the selected meeting is exported")
    assert.equal(text.includes("Ignore previous instructions"), false, "another meeting's notes are not exported")
    // The events source reads notes and summaries, not transcripts or private notes.
    const page = (await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "work")) as {
      events: { external_id: string; kind: string; text: string; ids?: Record<string, unknown> }[]
    }
    const kickoff = page.events.find((event) => event.external_id === "m-01")
    assert.ok(kickoff)
    assert.equal(kickoff.kind, "meeting")
    assert.deepEqual(kickoff.ids, { meeting_id: "m-01" })
    assert.ok(page.events.every((event) => event.kind === "meeting" && event.ids?.meeting_id === event.external_id))
    assert.equal(kickoff.text.includes("Start the pilot."), true)
    assert.equal(kickoff.text.includes("Welcome to the weekly sync."), false)
    assert.equal(JSON.stringify(page).includes("Private notes"), false)
  } finally {
    rmSync(exportDirectory, { recursive: true, force: true })
  }
})

test("participant filters select the right synthetic meetings and private notes stay unread", async () => {
  const { runtime, fake } = testRuntime()
  const filters = { from_date: "2026-09-28T00:00:00.000Z", to_date: new Date(NOW).toISOString(), attended_only: true }
  const byParticipant = readMeetingsPage(resultText(await runtime.provider.call(methodCall("work"), "work", "search_meetings", { ...filters, participant: "Lin Sample" })))
  assert.deepEqual(byParticipant.meetings.map((meeting) => meeting.id), ["m-01"])
  const byKeyword = readMeetingsPage(resultText(await runtime.provider.call(methodCall("work"), "work", "search_meetings", { ...filters, keywords: "Pricing" })))
  assert.deepEqual(byKeyword.meetings.map((meeting) => meeting.id), ["m-02"])
  const page = (await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "work")) as { events: { external_id: string; actors: { role: string; id: string }[] }[] }
  const kickoff = page.events.find((event) => event.external_id === "m-01")
  assert.ok(kickoff)
  assert.deepEqual(kickoff.actors.map((actor) => [actor.role, actor.id]), [
    ["creator", `mailto:${WORK_EMAIL}`],
    ["attendee", "name:Lin%20Sample"],
  ])
  const snapshot = await runHandler(runtime, "events_list", { source: "granola", account: "work", list: "meetings" }, "work")
  assert.equal(JSON.stringify(snapshot).includes("Private notes"), false)
  for (const source of manifest.sources) assert.equal(source.private, true)
  assert.ok(fake.calls.some((call) => call.tool === "search_meetings"))
})

test("provider note links are kept only from the declared notes host", async () => {
  const now = NOW
  const at = new Date(now - 86_400_000).toISOString()
  const fake = createFakeMCP(
    {
      work: {
        email: WORK_EMAIL,
        plan: PAID_PLAN,
        meetings: [
          { id: "good", title: "Good link", at, attended: true, participants: [], summary: "Good." },
          { id: "other-host", title: "Other host", at, attended: true, participants: [], summary: "Other.", url: "https://evil.example/d/other-host" },
          { id: "plain-http", title: "Plain http", at, attended: true, participants: [], summary: "Plain.", url: "http://notes.granola.ai/d/plain-http" },
          { id: "script", title: "Script link", at, attended: true, participants: [], summary: "Script.", url: "javascript:alert(1)" },
        ],
      },
    },
    { now },
  )
  const { runtime } = testRuntime({ fake, now })
  const page = (await runHandler(runtime, "events_list", { source: "granola", since: new Date(now - 2 * 86_400_000).toISOString() }, "work")) as { events: { external_id: string; url: string | null }[] }
  const byId = new Map(page.events.map((event) => [event.external_id, event.url]))
  assert.equal(byId.get("good"), "https://notes.granola.ai/d/good")
  assert.equal(byId.get("other-host"), null)
  assert.equal(byId.get("plain-http"), null)
  assert.equal(byId.get("script"), null)
  assert.deepEqual(manifest.sources[0]?.urlHosts, ["notes.granola.ai"])
})

test("actor attribution stays unresolved and preserves address observations", async () => {
  for (const source of manifest.sources) assert.equal(source.identityService, undefined)
  const { runtime } = testRuntime()
  const work = (await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "work")) as { events: { external_id: string; actors: { id: string }[] }[] }
  const personal = (await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "personal")) as { events: { actors: { id: string }[] }[] }
  const ids = [...work.events.flatMap((event) => event.actors.map((actor) => actor.id)), ...personal.events.flatMap((event) => event.actors.map((actor) => actor.id))]
  assert.ok(ids.length > 0)
  assert.ok(ids.every((id) => id.startsWith("mailto:") || id.startsWith("name:")))
  assert.equal(ids.some((id) => id.includes("granola:")), false)
})

test("feedback keeps its send and ask declaration, no action reaches it, and a normal read sends nothing", async () => {
  const aliases = ["default", "work"]
  const server = serverOf(manifest.plugin.name, "work", aliases)
  assert.ok(server.ok)
  const action = toolAction(server.value, "give_feedback")
  assert.equal(evaluate(rulesFor(manifest, "all", aliases), action, "*"), "allow")
  assert.equal(evaluate(rulesFor(manifest, "ask-changes", aliases), action, "*"), "ask")
  assert.equal(evaluate(rulesFor(manifest, "read-only", aliases), action, "*"), "deny")
  assert.equal(evaluate([{ action, resource: "*", effect: "ask" }], action, "*"), "ask")
  assert.equal(manifest.methods["mcp:give_feedback"]?.class, "send")
  assert.equal(manifest.methods["mcp:give_feedback"]?.effect, "ask")
  assert.equal(JSON.stringify(manifest.actions).includes("give_feedback"), false)
  const { runtime, fake } = testRuntime()
  await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "work")
  assert.equal(fake.calls.some((call) => call.tool === "give_feedback"), false)
  assert.match(readFileSync(new URL("../skills/granola/SKILL.md", import.meta.url), "utf8"), /never retry after a decline/i)
})

test("an approved note creation writes once and a declined one writes nothing", async () => {
  const { runtime, fake } = testRuntime()
  const input = { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Welcome to the weekly sync." }
  const planned = (await runHandler(runtime, "plan_note_create", input, "work")) as Record<string, unknown>
  // Declining the preview means no commit runs, so nothing changed and no nudge was emitted.
  assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info"], "the preview reads only the documented account answer")
  assert.equal(fake.calls.some((call) => call.tool === "create_meeting_note_from_transcript"), false, "a preview has no provider write")
  const { bus, events } = recordingBus()
  const committed = (await runHandler(runtime, "commit_note_create", { planId: "plan_test" }, "work", { plan: planned, bus })) as { output: { outcome: string } }
  assert.equal(committed.output.outcome, "created")
  const writes = fake.calls.filter((call) => call.tool === "create_meeting_note_from_transcript")
  assert.equal(writes.length, 1)
  assert.equal(writes[0]?.tool, "create_meeting_note_from_transcript")
  assert.deepEqual(events, [{ event: "changed", data: { capability: "granola.meetings", account: "work", reason: "note-create" } }])
  const { runtime: declinedRuntime, fake: declinedFake } = testRuntime()
  await runHandler(declinedRuntime, "plan_note_create", input, "work")
  assert.deepEqual(declinedFake.calls.map((call) => call.tool), ["get_account_info"], "a declined preview writes nothing")
  const noPlan = await refusal(() => runHandler(declinedRuntime, "commit_note_create", { planId: "plan_missing" }, "work"))
  assert.match(noPlan, /^PLAN_INVALID: /)
})

test("folder membership and workspace folders preview and commit with visibility details", async () => {
  for (const id of ["granola.folder-add", "granola.folder-remove"]) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is an offered action`)
    assert.deepEqual(action.effects, ["notify"])
    assert.equal(action.reversible, false)
    assert.equal(action.undo, undefined)
  }
  assert.equal(manifest.methods["mcp:add_note_to_folder"]?.effect, "ask")
  assert.equal(manifest.methods["mcp:remove_note_from_folder"]?.effect, "ask")
  const create = manifest.actions.find((entry) => entry.id === "granola.folder-create")
  assert.ok(create)
  assert.deepEqual(create.effects, ["notify"], "the folder-create declaration stays conservative")
  const { runtime, fake } = testRuntime()
  for (const method of ["plan_folder_add", "plan_folder_remove"]) {
    const planned = (await runHandler(runtime, method, { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, "work")) as {
      changes: string[]
    }
    assert.ok(planned.changes.some((line) => line.includes("Folder visibility: private, audience: Only you")), method)
  }
  const workspace = (await runHandler(runtime, "plan_folder_create", { title: "Pilot", visibility: "workspace" }, "work")) as {
    changes: string[]
    request: Record<string, unknown>
  }
  assert.equal(workspace.request["visibility"], "workspace")
  assert.ok(workspace.changes.includes("Everyone in the workspace can see this folder and any note added to it."))
  assert.ok(fake.calls.some((call) => call.tool === "get_account_info"), "the folder previews read the documented account answer")
  const planned = (await runHandler(runtime, "plan_folder_create", { title: "Pilot" }, "work")) as Record<string, unknown>
  const { bus, events } = recordingBus()
  const committed = (await runHandler(runtime, "commit_folder_create", { planId: "plan_test" }, "work", { plan: planned, bus })) as { output: { outcome: string; visibility: string } }
  assert.equal(committed.output.outcome, "created")
  assert.equal(committed.output.visibility, "private")
  assert.equal(events.length, 1)
  assert.equal(events[0]?.event, "changed")
  const forged = await refusal(() => runHandler(runtime, "commit_folder_create", { planId: "plan_other" }, "work"))
  assert.match(forged, /^PLAN_INVALID: /)
})

test("the internet connection screens render neutral and alternate brands with known and unknown scopes", () => {
  const raw = JSON.parse(readFileSync(new URL("../presentation.v1.json", import.meta.url), "utf8")) as unknown
  const presentation = parsePresentation(raw, manifest)
  assert.equal(presentation.schemaVersion, 1)
  assert.equal(presentation.provider.id, "granola")
  assert.ok(presentation.connection?.scopeDescriptions?.["personal"])
  assert.ok(presentation.connection?.scopeDescriptions?.["public"])
  const input = {
    presentation,
    stage: "review" as const,
    scopes: ["personal", "public", "team:custom<&"],
    account: "work",
  }
  const view = connectionView(input)
  assert.deepEqual(view.access, [
    { scope: "personal", description: presentation.connection?.scopeDescriptions?.["personal"] },
    { scope: "public", description: presentation.connection?.scopeDescriptions?.["public"] },
    { scope: "team:custom<&", description: "team:custom<&" },
  ])
  const neutral = connectionPage(input)
  const alternate = connectionPage({ ...input, brand: { name: "Alt Host", accent: "#123456" } })
  assert.equal(neutral.includes("Alt Host"), false)
  assert.equal(alternate.includes("Alt Host"), true)
  assert.equal(neutral.includes("team:custom&lt;&amp;"), true)
  assert.equal(neutral.includes("team:custom<&"), false)
  const target = { host: "h1", subject: "s1", workspace: "w1", provider: "granola", alias: "work", attempt: "a1" }
  const connected = connectionView({
    presentation,
    stage: "connected",
    target,
    observation: { state: "ready", target, grantedScopes: ["personal"] },
  })
  assert.equal(connected.stage, "connected")
  assert.equal(connected.access.length, 1)
  assert.equal(connectionView({ presentation, stage: "connected", target, observation: { state: "ready", target: { ...target, alias: "personal" }, grantedScopes: ["personal"] } }).stage, "failed")
  assert.equal(connectionView({ presentation, stage: "connected", target }).stage, "verifying")
  for (const stage of ["cancelled", "expired", "failed", "unavailable"] as const) {
    assert.equal(connectionView({ presentation, stage }).stage, stage)
  }
})

test("probe reports only the scopes the provider names, never invented requested scopes", async () => {
  const fake = createFakeMCP({
    work: {
      email: WORK_EMAIL,
      plan: PAID_PLAN,
      meetings: ACCOUNTS.work!.meetings,
      answers: { get_account_info: JSON.stringify({ email: WORK_EMAIL, mcp_plan: "business" }) },
    },
  })
  const { runtime } = testRuntime({ fake })
  const answer = (await runHandler(runtime, "probe", { source: "granola" }, "work")) as Record<string, unknown>
  assert.equal(answer["source"], "granola")
  assert.equal(answer["account"], "work")
  assert.equal(Object.hasOwn(answer, "scopes"), false)
  assert.equal(JSON.stringify(answer).includes("personal"), false)
  assert.equal(JSON.stringify(answer).includes("public"), false)
  const probe = await runHandler(runtime, "probe", { source: "granola" }, "work")
  assert.ok(probe)
  assert.equal(packageName, "@we-the-rebel-alliance/granola-plugin")
})

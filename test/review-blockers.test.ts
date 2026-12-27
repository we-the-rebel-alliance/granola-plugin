/**
 * Guarded offline checks for the v2 beta review blockers: provider-observation binding and reauth without invented
 * issuer or workspace claims, folder previews and commits that warn when Granola reports no folder audience, explicit
 * write failure versus uncertainty with no retries (including thrown write failures), and the truthful unavailability
 * of update_folder and update_summary. Every account, meeting, folder and provider answer is synthetic and local; no
 * network, real account, provider, stock host or agent is touched.
 */
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../src/manifest.ts"
import { ACCOUNTS, NOW, PAID_PLAN, WORK_EMAIL, createFakeMCP, type FakeMCP } from "./support/granola.ts"
import { methodCall, refusal, runHandler, testRuntime, type TestRuntime } from "./support/runtime.ts"

const roots: string[] = []
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "granola-blockers-"))
  roots.push(root)
  return root
}
after(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const NOTE = "m-01"
const FOLDER = "fol-synthetic-01"
const TRANSCRIPT = "Speaker A [00:00:00]: Welcome to the weekly sync."

const ACTION_INPUTS: Readonly<Record<string, Record<string, unknown>>> = {
  "granola.meetings.export": { meeting_ids: [NOTE], content: "notes" },
  "granola.notes-update": { meeting_id: NOTE, purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
  "granola.note-create": { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: TRANSCRIPT },
  "granola.title-update": { meeting_id: NOTE, title: "Kickoff, renamed" },
  "granola.summary-generate": { meeting_id: NOTE },
  "granola.folder-create": { title: "Pilot" },
  "granola.folder-add": { meeting_id: NOTE, folder_id: FOLDER },
  "granola.folder-remove": { meeting_id: NOTE, folder_id: FOLDER },
}

const WRITE_COMMITS: ReadonlyArray<readonly [string, string, string, Record<string, unknown>]> = [
  ["plan_notes_update", "commit_notes_update", "update_private_notes", ACTION_INPUTS["granola.notes-update"]!],
  ["plan_note_create", "commit_note_create", "create_meeting_note_from_transcript", ACTION_INPUTS["granola.note-create"]!],
  ["plan_title_update", "commit_title_update", "update_meeting_title", ACTION_INPUTS["granola.title-update"]!],
  ["plan_summary_generate", "commit_summary_generate", "generate_summary", ACTION_INPUTS["granola.summary-generate"]!],
  ["plan_folder_create", "commit_folder_create", "create_folder", ACTION_INPUTS["granola.folder-create"]!],
  ["plan_folder_add", "commit_folder_add", "add_note_to_folder", ACTION_INPUTS["granola.folder-add"]!],
  ["plan_folder_remove", "commit_folder_remove", "remove_note_from_folder", ACTION_INPUTS["granola.folder-remove"]!],
]

/** A fake whose exact provider answers and thrown errors can change between a preview and its commit. */
function mutableAccount(): {
  readonly fake: FakeMCP
  readonly answers: Record<string, string>
  readonly errors: Record<string, string>
  readonly runtime: TestRuntime["runtime"]
} {
  const answers: Record<string, string> = {}
  const errors: Record<string, string> = {}
  const fake = createFakeMCP(
    {
      work: { ...ACCOUNTS["work"]!, answers, errors },
      personal: ACCOUNTS["personal"]!,
    },
    { now: NOW },
  )
  const { runtime } = testRuntime({ fake, exportDirectory: join(tempRoot(), "Granola") })
  return { fake, answers, errors, runtime }
}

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

test("every declared action preview binds only the host account, server and provider-reported owner; its commit re-reads before dispatch", async () => {
  for (const action of manifest.actions) {
    const input = ACTION_INPUTS[action.id]
    assert.ok(input, `${action.id} has a focused input`)
    const { runtime, fake } = testRuntime({ exportDirectory: join(tempRoot(), "Granola") })
    const planned = (await runHandler(runtime, action.preview, input, "work")) as Record<string, unknown>
    const binding = planned["binding"] as Record<string, unknown>
    assert.deepEqual(
      binding,
      {
        account: "work",
        server: "granola-work",
        user: `mailto:${WORK_EMAIL}`,
      },
      `${action.preview} binds only real account and provider-observation fields`,
    )
    assert.equal(Object.hasOwn(binding, "issuer"), false, `${action.preview} claims no unproved issuer`)
    assert.equal(Object.hasOwn(binding, "workspace"), false, `${action.preview} claims no unproved workspace`)
    assert.equal(planned["account"], "work", `${action.preview} keeps the exact account`)
    const previewCalls = fake.calls.length
    await runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: planned })
    const commitCalls = fake.calls.slice(previewCalls)
    assert.equal(commitCalls[0]?.tool, "get_account_info", `${action.commit} re-reads the documented account answer before anything else`)
    if (action.id === "granola.meetings.export") {
      assert.equal(commitCalls.some((call) => call.tool === "get_meetings"), true)
    } else {
      const operation = manifest.methods[action.commit]?.operations?.at(-1)
      assert.ok(operation, `${action.commit} names its one write operation last`)
      assert.equal(commitCalls.at(-1)?.tool, operation, `${action.commit} dispatches its one write after the owner re-read`)
    }
  }
})

test("a forged or stale account or provider-owner binding is refused before any write", async () => {
  for (const action of manifest.actions) {
    const input = ACTION_INPUTS[action.id]!
    const { runtime, fake } = mutableAccount()
    const planned = (await runHandler(runtime, action.preview, input, "work")) as Record<string, unknown>
    const before = fake.calls.length
    for (const field of ["user", "server", "workspace"] as const) {
      const binding = planned["binding"] as Record<string, unknown>
      const tampered = {
        ...planned,
        binding: {
          ...binding,
          [field]: field === "user" ? "mailto:other@example.test" : field === "server" ? "granola-personal" : "other-workspace",
        },
      }
      const message = await refusal(() => runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: tampered }))
      assert.match(message, /^ACCOUNT_MISMATCH: /, `${action.id}: tampered ${field}`)
      assert.match(message, /preview the change again/, `${action.id}: tampered ${field}`)
    }
    // A forged issuer field is refused as a malformed binding, never silently accepted or omitted.
    const binding = planned["binding"] as Record<string, unknown>
    const forged = { ...planned, binding: { ...binding, issuer: "https://other.invalid" } }
    const message = await refusal(() => runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: forged }))
    assert.match(message, /^PLAN_INVALID: /, `${action.id}: forged issuer`)
    const wrongAccount = { ...planned, account: "personal", binding: { ...(planned["binding"] as Record<string, unknown>), account: "personal" } }
    const crossed = await refusal(() => runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: wrongAccount }))
    assert.match(crossed, /^PLAN_INVALID: /, `${action.id}: crossed account`)
    const missingBinding = { ...planned, binding: undefined }
    const unbound = await refusal(() => runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: missingBinding }))
    assert.match(unbound, /^PLAN_INVALID: /, `${action.id}: missing binding`)
    const commitCalls = fake.calls.slice(before)
    assert.equal(
      commitCalls.every((call) => call.tool === "get_account_info"),
      true,
      `${action.id}: refused bindings run only the fresh owner read, never a write`,
    )
    const writeOperation = manifest.methods[action.commit]?.operations?.at(-1)
    if (action.id !== "granola.meetings.export" && writeOperation !== undefined) {
      assert.equal(commitCalls.some((call) => call.tool === writeOperation), false, `${action.id}: no write runs`)
    }
  }
})

test("a re-signed alias is refused under reauth with no write, no file and no changed nudge", async () => {
  for (const action of manifest.actions) {
    const { runtime, fake, answers } = mutableAccount()
    const input = ACTION_INPUTS[action.id]!
    const planned = (await runHandler(runtime, action.preview, input, "work")) as Record<string, unknown>
    answers["get_account_info"] = JSON.stringify({
      email: "new.owner@example.test",
      mcp_note_access: { scopes: ["personal", "public"] },
      mcp_plan: PAID_PLAN,
    })
    runtime.provider.revoke("work")
    const before = fake.calls.length
    const { bus, events } = recordingBus()
    const message = await refusal(() => runHandler(runtime, action.commit, { planId: "plan_test" }, "work", { plan: planned, bus }))
    assert.match(message, /^ACCOUNT_MISMATCH: /, action.id)
    assert.match(message, /the plan was made for/, action.id)
    assert.match(message, /preview the change again/, action.id)
    assert.deepEqual(events, [], `${action.id} emits no changed nudge`)
    const commitCalls = fake.calls.slice(before)
    assert.deepEqual(commitCalls.map((call) => call.tool), ["get_account_info"], `${action.id} stops after the fresh owner read`)
    if (action.id === "granola.meetings.export") {
      assert.equal(existsSync((planned["output"] as { path: string }).path), false, "no export file is written")
    }
  }
})

test("undocumented issuer fields are ignored, while active workspace is read and bound on plans", async () => {
  const answers: Record<string, string> = {
    get_account_info: JSON.stringify({
      email: WORK_EMAIL,
      active_workspace: { id: "w-1", display_name: "Undocumented" },
      workspace: "w-1",
      issuer: "https://other.invalid",
      mcp_note_access: { scopes: ["personal"] },
      mcp_plan: PAID_PLAN,
    }),
  }
  const fake = createFakeMCP(
    {
      work: { ...ACCOUNTS["work"]!, answers },
      personal: ACCOUNTS["personal"]!,
    },
    { now: NOW },
  )
  const { runtime } = testRuntime({ fake, exportDirectory: join(tempRoot(), "Granola") })
  const read = await runtime.provider.probe(methodCall("work"), "work")
  assert.equal(Object.hasOwn(read, "issuer"), false)
  assert.deepEqual(read.workspace, { name: "w-1" })
  const probe = (await runHandler(runtime, "probe", { source: "granola" }, "work")) as Record<string, unknown>
  assert.equal(JSON.stringify(probe).includes("w-1"), false)
  const planned = (await runHandler(runtime, "plan_title_update", ACTION_INPUTS["granola.title-update"]!, "work")) as Record<string, unknown>
  assert.deepEqual(planned["binding"], { account: "work", server: "granola-work", user: `mailto:${WORK_EMAIL}`, workspace: "w-1", workspace_name: "w-1" })
})

test("workspace-visible folder creation previews and commits with workspace visibility details", async () => {
  const { runtime, fake, answers } = mutableAccount()
  answers["get_account_info"] = JSON.stringify({
    email: WORK_EMAIL,
    mcp_note_access: { scopes: ["personal", "public"] },
    mcp_plan: "business",
    workspace: { id: "ws-1", name: "Example Workspace" },
  })
  const preview = (await runHandler(runtime, "plan_folder_create", { title: "Pilot", visibility: "workspace" }, "work")) as Record<string, unknown> & {
    changes: string[]
    request: Record<string, unknown>
  }
  assert.equal(preview.request["visibility"], "workspace")
  assert.ok(preview.changes.includes("Everyone in the workspace can see this folder and any note added to it."))
  assert.ok(preview.changes.some((line) => line.includes("Example Workspace (ws-1)")))
  assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info"], "the preview reads the documented account answer only")
  const before = fake.calls.length
  const committed = (await runHandler(runtime, "commit_folder_create", { planId: "plan_test" }, "work", { plan: preview })) as {
    output: Record<string, unknown>
  }
  assert.equal(committed.output.visibility, "workspace")
  assert.equal(committed.output.workspace, "Example Workspace (ws-1)")
  assert.equal(committed.output.outcome, "created")
  const commitCalls = fake.calls.slice(before)
  assert.equal(commitCalls[0]?.tool, "get_account_info")
  assert.deepEqual(commitCalls.at(-1)?.input, { title: "Pilot", visibility: "workspace" })

  // Switching workspace between preview and commit must be refused with ACCOUNT_MISMATCH.
  answers["get_account_info"] = JSON.stringify({
    email: WORK_EMAIL,
    mcp_note_access: { scopes: ["personal", "public"] },
    mcp_plan: "business",
    workspace: { id: "ws-2", name: "Other Workspace" },
  })
  const switched = await refusal(() => runHandler(runtime, "commit_folder_create", { planId: "plan_test" }, "work", { plan: preview }))
  assert.match(switched, /^ACCOUNT_MISMATCH: /)
})

test("folder membership actions read list_meeting_folders, verify title/visibility/audience and refuse unlisted or changed folders", async () => {
  for (const [id, preview, commit, operation] of [
    ["granola.folder-add", "plan_folder_add", "commit_folder_add", "add_note_to_folder"],
    ["granola.folder-remove", "plan_folder_remove", "commit_folder_remove", "remove_note_from_folder"],
  ] as const) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is declared`)
    assert.deepEqual(action.effects, ["notify"])
    assert.equal(manifest.methods[commit]?.effect, "ask")
    assert.equal(manifest.methods[`mcp:${operation}`]?.effect, "ask")
    const { runtime, fake, answers } = mutableAccount()
    answers["list_meeting_folders"] = JSON.stringify({
      folders: [{ id: FOLDER, title: "Shared", visibility: "workspace", audience: "Everyone in Example Co", role: "editor" }],
    })
    const input = { meeting_id: NOTE, folder_id: FOLDER }
    const planned = (await runHandler(runtime, preview, input, "work")) as Record<string, unknown> & { changes: string[] }
    assert.deepEqual(planned["request"], input)
    assert.ok(planned.changes.some((line) => line.includes('folder "Shared"')), preview)
    assert.ok(planned.changes.some((line) => line.includes("visibility: workspace, audience: Everyone in Example Co, your role: editor")), preview)
    assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info", "list_meeting_folders"], `${preview} reads account and folders`)
    const before = fake.calls.length
    const committed = (await runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned })) as { output: Record<string, unknown> }
    assert.equal(committed.output.meeting_id, NOTE)
    assert.equal(committed.output.folder_id, FOLDER)
    assert.equal(committed.output.title, "Shared")
    assert.equal(committed.output.visibility, "workspace")
    assert.equal(committed.output.audience, "Everyone in Example Co")
    const commitCalls = fake.calls.slice(before)
    assert.deepEqual(commitCalls.map((call) => call.tool), ["get_account_info", "list_meeting_folders", operation])
    assert.deepEqual(commitCalls.at(-1)?.input, { note_id: NOTE, folder_id: FOLDER })

    // Changing folder visibility between preview and commit must refuse with PLAN_INVALID and make no write.
    answers["list_meeting_folders"] = JSON.stringify({
      folders: [{ id: FOLDER, title: "Shared", visibility: "workspace", audience: "Public link", role: "editor" }],
    })
    const changed = await refusal(() => runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned }))
    assert.match(changed, /^PLAN_INVALID: /)
    assert.equal(fake.calls.filter((call) => call.tool === operation).length, 1, "no second write after folder change")

    // Unlisted folder must refuse at preview.
    const missing = await refusal(() => runHandler(runtime, preview, { meeting_id: NOTE, folder_id: "fol-missing-99" }, "work"))
    assert.match(missing, /^INPUT_INVALID: /)
  }
  const invalid = await refusal(() => runHandler(testRuntime().runtime, "plan_folder_add", { meeting_id: "m 01", folder_id: FOLDER }, "work"))
  assert.match(invalid, /^INPUT_INVALID: /)
})

test("explicit write failure is refused as failure, not uncertainty, with one call and no retry or nudge", async () => {
  for (const [preview, commit, operation, input] of WRITE_COMMITS) {
    for (const answer of [{ outcome: "error" }, { status: "failed" }, { outcome: "denied" }]) {
      const { runtime, fake, answers } = mutableAccount()
      const planned = await runHandler(runtime, preview, input, "work")
      answers[operation] = JSON.stringify(answer)
      const before = fake.calls.length
      const { bus, events } = recordingBus()
      const message = await refusal(() => runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned, bus }))
      assert.match(message, /^PLAN_USED: /, `${commit}: ${JSON.stringify(answer)}`)
      assert.match(message, /reported the write failed/, `${commit}: ${JSON.stringify(answer)}`)
      assert.match(message, /the change was not made/, `${commit}: ${JSON.stringify(answer)}`)
      assert.match(message, /cannot be replayed or retried/, `${commit}: ${JSON.stringify(answer)}`)
      assert.doesNotMatch(message, /uncertain/, `${commit}: ${JSON.stringify(answer)}`)
      assert.doesNotMatch(message, /Try again/, `${commit}: ${JSON.stringify(answer)}`)
      assert.equal(fake.calls.slice(before).filter((call) => call.tool === operation).length, 1, `${commit}: one write call, no retry`)
      assert.deepEqual(events, [], `${commit}: no changed nudge`)
    }
  }
})

test("an unknown write outcome is uncertain at commit, emits no nudge, and makes one call", async () => {
  for (const [preview, commit, operation, input] of WRITE_COMMITS) {
    const { runtime, fake, answers } = mutableAccount()
    const planned = await runHandler(runtime, preview, input, "work")
    answers[operation] = JSON.stringify({ outcome: "queued" })
    const before = fake.calls.length
    const { bus, events } = recordingBus()
    const message = await refusal(() => runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned, bus }))
    assert.match(message, /^PLAN_USED: /, commit)
    assert.match(message, /outcome is uncertain and the change may or may not have happened/, commit)
    assert.match(message, /cannot be replayed or retried/, commit)
    assert.doesNotMatch(message, /Try again/, commit)
    assert.equal(fake.calls.slice(before).filter((call) => call.tool === operation).length, 1, `${commit}: one write call, no retry`)
    assert.deepEqual(events, [], `${commit}: no changed nudge`)
  }
})

test("a thrown write failure is uncertain, not a retryable error, with one call and no nudge", async () => {
  for (const [preview, commit, operation, input] of WRITE_COMMITS) {
    const { runtime, fake, errors } = mutableAccount()
    const planned = await runHandler(runtime, preview, input, "work")
    errors[operation] = "socket hang up after the request was sent"
    const before = fake.calls.length
    const { bus, events } = recordingBus()
    const message = await refusal(() => runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned, bus }))
    assert.match(message, /^PLAN_USED: /, commit)
    assert.match(message, /outcome is uncertain and the change may or may not have happened/, commit)
    assert.match(message, /cannot be replayed or retried/, commit)
    assert.doesNotMatch(message, /Try again/, `${commit}: a thrown write is not a retryable failure`)
    assert.equal(fake.calls.slice(before).filter((call) => call.tool === operation).length, 1, `${commit}: one write call, no retry`)
    assert.deepEqual(events, [], `${commit}: no changed nudge`)
  }
})

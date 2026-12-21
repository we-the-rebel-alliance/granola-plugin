/**
 * The seven Granola write actions, from their preview through their commit.
 *
 * Each test drives a handler directly, the way the register runs it after resolving the account, so it proves what the
 * preview answers, that the preview writes nothing and calls Granola not at all, that the commit runs the one tool the
 * manifest names with the request the plan held, that the change reaches the bus, and that a forged or crossed plan is
 * refused. The account the plan was made for is the commit's account, because the register resolves it from the plan.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../src/manifest.ts"
import { refusal, runHandler, testRuntime } from "./support/runtime.ts"

interface ActionCase {
  readonly id: string
  readonly preview: string
  readonly commit: string
  readonly operation: string
  readonly input: Record<string, unknown>
  /** The request the plan keeps for its commit, after the preview's own checks. */
  readonly holds: Record<string, unknown>
  /** A phrase each preview's `changes` sentence list carries. */
  readonly change: RegExp
  /** Fields every preview answer carries, apart from the account and the trust mark. */
  readonly previewOutput: Record<string, unknown>
  /** Fields every commit answer carries, apart from the account and the trust mark. */
  readonly commitOutput: Record<string, unknown>
}

const NOTE = "m-01"
const FOLDER = "fol-synthetic-01"
const TRANSCRIPT = "Speaker A [00:00:00]: Welcome to the weekly sync."

const CASES: readonly ActionCase[] = [
  {
    id: "granola.notes-update",
    preview: "plan_notes_update",
    commit: "commit_notes_update",
    operation: "update_private_notes",
    input: { meeting_id: NOTE, purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
    holds: { meeting_id: NOTE, purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
    change: /append 24 characters to the end of the private notes of m-01/,
    previewOutput: { meeting_id: NOTE, purpose: "notes", operations: 1 },
    commitOutput: { meeting_id: NOTE, purpose: "notes", operations: 1, outcome: "updated" },
  },
  {
    id: "granola.note-create",
    preview: "plan_note_create",
    commit: "commit_note_create",
    operation: "create_meeting_note_from_transcript",
    input: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: TRANSCRIPT },
    holds: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: TRANSCRIPT },
    change: /Create a private Granola note titled Weekly sync/,
    previewOutput: { title: "Weekly sync", transcript_chars: TRANSCRIPT.length },
    commitOutput: { meeting_id: "m-new-01", url: "https://notes.granola.ai/d/m-new-01", title: "Weekly sync", transcript_chars: TRANSCRIPT.length, outcome: "created" },
  },
  {
    id: "granola.title-update",
    preview: "plan_title_update",
    commit: "commit_title_update",
    operation: "update_meeting_title",
    input: { meeting_id: NOTE, title: "Kickoff, renamed" },
    holds: { meeting_id: NOTE, title: "Kickoff, renamed" },
    change: /Rename the meeting m-01 to Kickoff, renamed/,
    previewOutput: { meeting_id: NOTE, title: "Kickoff, renamed" },
    commitOutput: { meeting_id: NOTE, title: "Kickoff, renamed", outcome: "updated" },
  },
  {
    id: "granola.summary-generate",
    preview: "plan_summary_generate",
    commit: "commit_summary_generate",
    operation: "generate_summary",
    input: { meeting_id: NOTE },
    holds: { meeting_id: NOTE },
    change: /Start a new AI summary for the meeting m-01/,
    previewOutput: { meeting_id: NOTE, started: true },
    commitOutput: { meeting_id: NOTE, started: true, outcome: "started" },
  },
  {
    id: "granola.folder-create",
    preview: "plan_folder_create",
    commit: "commit_folder_create",
    operation: "create_folder",
    input: { title: "Pilot" },
    holds: { title: "Pilot", visibility: "private" },
    change: /Create the private folder Pilot/,
    previewOutput: { title: "Pilot", visibility: "private" },
    commitOutput: { folder_id: FOLDER, title: "Pilot", visibility: "private", outcome: "created" },
  },
  {
    id: "granola.folder-add",
    preview: "plan_folder_add",
    commit: "commit_folder_add",
    operation: "add_note_to_folder",
    input: { meeting_id: NOTE, folder_id: FOLDER },
    holds: { meeting_id: NOTE, folder_id: FOLDER },
    change: /Add the note m-01 to the folder fol-synthetic-01/,
    previewOutput: { meeting_id: NOTE, folder_id: FOLDER },
    commitOutput: { meeting_id: NOTE, folder_id: FOLDER, outcome: "added" },
  },
  {
    id: "granola.folder-remove",
    preview: "plan_folder_remove",
    commit: "commit_folder_remove",
    operation: "remove_note_from_folder",
    input: { meeting_id: NOTE, folder_id: FOLDER },
    holds: { meeting_id: NOTE, folder_id: FOLDER },
    change: /Remove the note m-01 from the folder fol-synthetic-01/,
    previewOutput: { meeting_id: NOTE, folder_id: FOLDER },
    commitOutput: { meeting_id: NOTE, folder_id: FOLDER, outcome: "removed" },
  },
]

/** The tool input a commit sends Granola, which names a note as `note_id` where the request names a meeting. */
function toolInputOf(testCase: ActionCase): Record<string, unknown> {
  const request = testCase.holds
  if (testCase.operation === "add_note_to_folder" || testCase.operation === "remove_note_from_folder") {
    return { note_id: request.meeting_id, folder_id: request.folder_id }
  }
  return request
}

/** A bus that records each event, so a commit's nudge is visible. */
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

/** The plan a preview answered, as the register keeps it for the commit. */
async function plan(runtime: ReturnType<typeof testRuntime>["runtime"], testCase: ActionCase): Promise<Record<string, unknown>> {
  return (await runHandler(runtime, testCase.preview, testCase.input, "work")) as Record<string, unknown>
}

/** A call the register would make for a commit: the plan it kept, and an abortable signal. */
function commitCall(account: string, kept: unknown, bus: MethodCall["bus"]): Partial<MethodCall> {
  return { account, bus, plan: kept }
}

/** The reason each commit sends with its nudge. */
function reasonOf(id: string): string {
  const reasons: Record<string, string> = {
    "granola.notes-update": "notes-update",
    "granola.note-create": "note-create",
    "granola.title-update": "title-update",
    "granola.summary-generate": "summary-generate",
    "granola.folder-create": "folder-create",
    "granola.folder-add": "folder-add",
    "granola.folder-remove": "folder-remove",
  }
  const reason = reasons[id]
  assert.ok(reason, `${id} names a reason`)
  return reason
}

for (const testCase of CASES) {
  test(`${testCase.id}'s preview answers the plan its commit runs`, async () => {
    const { runtime, fake } = testRuntime()
    const answer = await plan(runtime, testCase)
    const action = manifest.actions.find((entry) => entry.id === testCase.id)
    assert.ok(action, `${testCase.id} is declared`)
    assert.equal(answer.method, testCase.commit)
    assert.equal(answer.account, "work")
    assert.equal(answer.trust, "untrusted")
    assert.deepEqual(answer.request, testCase.holds, `${testCase.preview} keeps the tool request for its commit`)
    const output = answer.output as Record<string, unknown>
    for (const [key, value] of Object.entries(testCase.previewOutput)) {
      assert.deepEqual(output[key], value, `${testCase.id}'s preview output names ${key}`)
    }
    assert.equal(output.account, "work")
    const changes = answer.changes as string[]
    assert.ok(changes.some((change) => testCase.change.test(change)), `${testCase.id}'s changes say what it does`)
    // The preview calls Granola not at all: a plan is a check of the request, never a read.
    assert.deepEqual(fake.calls, [], `${testCase.preview} reads no Granola tool`)
  })

  test(`${testCase.id}'s preview refuses an unsupported field`, async () => {
    const { runtime } = testRuntime()
    const stray = await refusal(() => runHandler(runtime, testCase.preview, { ...testCase.input, extra: true }, "work"))
    assert.match(stray, /^INPUT_INVALID: /)
    assert.match(stray, /Next step: /)
  })

  test(`${testCase.id}'s commit runs the one declared tool with the plan's request and nudges the bus`, async () => {
    const { runtime, fake } = testRuntime()
    const kept = await plan(runtime, testCase)
    const { bus, events } = recordingBus()
    const answer = (await runHandler(runtime, testCase.commit, { planId: "plan_test" }, "work", commitCall("work", kept, bus))) as Record<string, unknown>
    assert.equal(answer.trust, "untrusted")
    assert.equal(answer.account, "work")
    const output = answer.output as Record<string, unknown>
    for (const [key, value] of Object.entries(testCase.commitOutput)) {
      assert.deepEqual(output[key], value, `${testCase.id}'s commit answer names ${key}`)
    }
    assert.equal(output.account, "work")
    // The commit ran exactly the tool the manifest names, as the account the plan was made for.
    assert.equal(fake.calls.length, 1)
    assert.equal(fake.calls[0]?.tool, testCase.operation)
    assert.equal(fake.calls[0]?.server, "granola-work")
    assert.deepEqual(fake.calls[0]?.input, toolInputOf(testCase))
    assert.deepEqual(events, [{ event: "changed", data: { capability: "granola.meetings", account: "work", reason: reasonOf(testCase.id) } }])
  })

  test(`${testCase.id}'s commit refuses a plan another preview answered, or none`, async () => {
    const { runtime, fake } = testRuntime()
    const kept = await plan(runtime, testCase)
    const wrongMethod = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", { ...kept, method: "export_markdown" }, recordingBus().bus)))
    assert.match(wrongMethod, /^PLAN_INVALID: /)
    assert.match(wrongMethod, /Next step: /)
    const noRequest = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", { method: testCase.commit }, recordingBus().bus)))
    assert.match(noRequest, /^PLAN_INVALID: /)
    const noPlan = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work"))
    assert.match(noPlan, /^PLAN_INVALID: /)
    assert.deepEqual(fake.calls, [], `${testCase.commit} calls Granola only with a valid plan`)
  })
}

test("the preview's changes are the confirmation a person sees, and every output is marked untrusted", async () => {
  const { runtime } = testRuntime()
  for (const testCase of CASES) {
    const answer = await plan(runtime, testCase)
    assert.equal(answer.trust, "untrusted")
    for (const change of answer.changes as string[]) {
      assert.ok(change.length > 0 && change.length <= 500, `${testCase.id}'s change is one line within 500 characters`)
      assert.equal(/[\r\n]/.test(change), false, `${testCase.id}'s change stays on one line`)
    }
    assert.equal((answer.output as Record<string, unknown>).trust, "untrusted")
  }
})

test("the folder writes say that adding shares and that removing may revoke access", async () => {
  const { runtime } = testRuntime()
  const find = (id: string): ActionCase => {
    const found = CASES.find((entry) => entry.id === id)
    assert.ok(found, `${id} is a case`)
    return found
  }
  const add = (await plan(runtime, find("granola.folder-add"))) as { changes: string[] }
  assert.ok(add.changes.some((change) => /Everyone who can see the folder then sees this note/.test(change)))
  const remove = (await plan(runtime, find("granola.folder-remove"))) as { changes: string[] }
  assert.ok(remove.changes.some((change) => /may revoke the folder-derived access other people had/.test(change)))
})

test("the note-create preview refuses a whole transcript with no title, no start, or a guessed start", async () => {
  const { runtime } = testRuntime()
  const noTitle = await refusal(() => runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, meeting_started_at: "2026-11-05T09:30:00Z" }, "work"))
  assert.match(noTitle, /^INPUT_INVALID: title is missing/)
  const noStart = await refusal(() => runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync" }, "work"))
  assert.match(noStart, /^INPUT_INVALID: meeting_started_at is missing/)
  const noZone = await refusal(() => runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00" }, "work"))
  assert.match(noZone, /^INPUT_INVALID: meeting_started_at is not an ISO date-time with a zone/)
  const backwards = await refusal(() =>
    runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", meeting_ended_at: "2026-11-05T09:00:00Z" }, "work"),
  )
  assert.match(backwards, /^INPUT_INVALID: meeting_ended_at is not after meeting_started_at/)
})

test("the note-create preview accepts a later part with only an upload_id, and a first part that says more follow", async () => {
  const { runtime } = testRuntime()
  const part = (await runHandler(runtime, "plan_note_create", { transcript: "Speaker A [00:05:00]: And the second half.", upload_id: "up-synthetic-01" }, "work")) as Record<string, unknown>
  assert.deepEqual(part.request, { transcript: "Speaker A [00:05:00]: And the second half.", upload_id: "up-synthetic-01" })
  const first = (await runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", more_parts: true }, "work")) as Record<string, unknown>
  assert.equal((first.request as Record<string, unknown>).more_parts, true)
  assert.equal((first.output as Record<string, unknown>).more_parts, true)
})

test("the note-create preview refuses an attendee with neither an address nor a name, and a guessed source", async () => {
  const { runtime } = testRuntime()
  const empty = await refusal(() =>
    runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", attendees: [{}] }, "work"),
  )
  assert.match(empty, /^INPUT_INVALID: attendees\[0\] has neither an email nor a name/)
  const badAddress = await refusal(() =>
    runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", attendees: [{ email: "not an address" }] }, "work"),
  )
  assert.match(badAddress, /^INPUT_INVALID: attendees\[0\]\.email is not an address/)
  const badSource = await refusal(() =>
    runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", source: { app: "Wispr" } }, "work"),
  )
  assert.match(badSource, /^INPUT_INVALID: source\.meeting_id is empty or too long/)
})

test("the note-create commit answers the upload_id the first part's tool answer named", async () => {
  const { runtime } = testRuntime()
  const first = (await runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", more_parts: true }, "work")) as Record<string, unknown>
  const answer = (await runHandler(runtime, "commit_note_create", { planId: "p" }, "work", commitCall("work", first, recordingBus().bus))) as { output: Record<string, unknown> }
  // The fake answers an upload_id only while more parts follow; a real answer names it, and the next part sends it back.
  assert.equal(answer.output.upload_id, "up-synthetic-01")
  assert.equal(answer.output.more_parts, true)
})

test("the notes-update preview refuses a replace with no old text, and an append with a replace field", async () => {
  const { runtime } = testRuntime()
  const noOld = await refusal(() => runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: [{ op: "replace", new_text: "x" }] }, "work"))
  assert.match(noOld, /^INPUT_INVALID: operations\[0\]\.old_text is empty/)
  const strayField = await refusal(() => runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: [{ op: "append", text: "x", old_text: "y" }] }, "work"))
  assert.match(strayField, /^INPUT_INVALID: operations\[0\] is append and carries a replace field/)
  const tooMany = await refusal(() => runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: Array.from({ length: 21 }, () => ({ op: "append", text: "x" })) }, "work"))
  assert.match(tooMany, /^INPUT_INVALID: operations is not 1 to 20 edits/)
})

test("the notes-update preview refuses a request whose plan would not fit, naming the size", async () => {
  const { runtime } = testRuntime()
  const huge = await refusal(() =>
    runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: Array.from({ length: 4 }, () => ({ op: "append", text: "x".repeat(20_000) })) }, "work"),
  )
  assert.match(huge, /^INPUT_INVALID: the request is [0-9]+ bytes, over the 60000 one plan holds/)
  assert.match(huge, /Next step: Send less text in one change/)
})

test("a folder write refuses a reference with whitespace or control characters", async () => {
  const { runtime } = testRuntime()
  const spaced = await refusal(() => runHandler(runtime, "plan_folder_add", { meeting_id: "m 01", folder_id: FOLDER }, "work"))
  assert.match(spaced, /^INPUT_INVALID: meeting_id is not a meeting ID/)
  const controlCharacters = await refusal(() => runHandler(runtime, "plan_folder_remove", { meeting_id: NOTE, folder_id: "fol\u0007" }, "work"))
  assert.match(controlCharacters, /^INPUT_INVALID: folder_id is not a folder ID/)
})

test("a title write refuses an empty or over-long title, and a visibility outside the two", async () => {
  const { runtime } = testRuntime()
  const empty = await refusal(() => runHandler(runtime, "plan_title_update", { meeting_id: NOTE, title: "   " }, "work"))
  assert.match(empty, /^INPUT_INVALID: title is empty/)
  const long = await refusal(() => runHandler(runtime, "plan_title_update", { meeting_id: NOTE, title: "x".repeat(201) }, "work"))
  assert.match(long, /^INPUT_INVALID: title is 201 characters, over 200/)
  const hidden = await refusal(() => runHandler(runtime, "plan_folder_create", { title: "Pilot", visibility: "secret" }, "work"))
  assert.match(hidden, /^INPUT_INVALID: visibility is not one of private, workspace/)
})

test("a workspace folder's preview says everyone in the workspace will see it", async () => {
  const { runtime } = testRuntime()
  const answer = (await runHandler(runtime, "plan_folder_create", { title: "Pilot", visibility: "workspace" }, "work")) as { changes: string[]; request: Record<string, unknown> }
  assert.equal(answer.request.visibility, "workspace")
  assert.ok(answer.changes.some((change) => /Everyone in the workspace sees the folder/.test(change)))
})

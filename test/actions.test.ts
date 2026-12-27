/**
 * The Granola write actions, from their preview through their commit.
 *
 * Each test drives a handler directly, the way the register runs it after resolving the account, so it proves what the
 * preview answers, that the preview writes nothing and reads only the documented account answer, that the commit
 * re-reads the owner and runs the one tool the manifest names with the request the plan held, that the change reaches
 * the bus, and that a forged or crossed plan is refused. The account the plan was made for is the commit's account,
 * because the register resolves it from the plan. Folder membership previews and commits are covered beside the
 * other writes: both ask every time and check title, visibility, audience and role in `list_meeting_folders`.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { register, type MethodCall, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest } from "../src/manifest.ts"
import { ACCOUNTS, PAID_PLAN, WORK_EMAIL, createFakeMCP } from "./support/granola.ts"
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
    change: /append "Recorded from the retro\." to the end of the private notes of m-01/,
    previewOutput: { meeting_id: NOTE, purpose: "notes", operations: 1, edits: [{ op: "append", text: "Recorded from the retro." }] },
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
    previewOutput: { meeting_id: NOTE, started: false },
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
]

/** The tool input a commit sends Granola, which is the request the preview kept. */
function toolInputOf(testCase: ActionCase): Record<string, unknown> {
  return testCase.holds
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
    // The preview reads only the documented account answer: no write runs.
    assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info"], `${testCase.preview} reads only the documented account answer`)
    assert.equal(fake.calls.some((call) => call.tool === testCase.operation), false, `${testCase.preview} performs no write`)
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
    // The commit reauthenticated and ran exactly the tool the manifest names, as the account the plan was made for.
    const writes = fake.calls.filter((call) => call.tool === testCase.operation)
    assert.equal(writes.length, 1)
    assert.equal(writes[0]?.tool, testCase.operation)
    assert.equal(writes[0]?.server, "granola-work")
    assert.deepEqual(writes[0]?.input, toolInputOf(testCase))
    assert.equal(fake.calls.at(-1)?.tool, testCase.operation, "the write is the commit's last provider call")
    assert.deepEqual(events, [{ event: "changed", data: { capability: "granola.meetings", account: "work", reason: reasonOf(testCase.id) } }])
  })

  test(`${testCase.id}'s commit refuses a plan another preview answered, or none`, async () => {
    const { runtime, fake } = testRuntime()
    const kept = await plan(runtime, testCase)
    const before = fake.calls.length
    const wrongMethod = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", { ...kept, method: "export_markdown" }, recordingBus().bus)))
    assert.match(wrongMethod, /^PLAN_INVALID: /)
    assert.match(wrongMethod, /Next step: /)
    const noRequest = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", { method: testCase.commit }, recordingBus().bus)))
    assert.match(noRequest, /^PLAN_INVALID: /)
    const noPlan = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work"))
    assert.match(noPlan, /^PLAN_INVALID: /)
    assert.equal(fake.calls.length, before, `${testCase.commit} calls Granola only with a valid plan`)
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

test("folder membership previews and commits read list_meeting_folders and report title, visibility and audience", async () => {
  const { runtime, fake } = testRuntime()
  for (const [preview, commit, operation, outcome] of [
    ["plan_folder_add", "commit_folder_add", "add_note_to_folder", "added"],
    ["plan_folder_remove", "commit_folder_remove", "remove_note_from_folder", "removed"],
  ] as const) {
    const planned = (await runHandler(runtime, preview, { meeting_id: NOTE, folder_id: FOLDER }, "work")) as Record<string, unknown> & {
      changes: string[]
      request: Record<string, unknown>
    }
    assert.deepEqual(planned.request, { meeting_id: NOTE, folder_id: FOLDER })
    assert.ok(planned.changes.some((line) => line.includes('folder "Pilot"')), preview)
    assert.ok(planned.changes.some((line) => line.includes("visibility: private, audience: Only you, your role: owner")), preview)
    assert.deepEqual(fake.calls.map((call) => call.tool).slice(0, 2), ["get_account_info", "list_meeting_folders"], preview)
    assert.equal(fake.calls.some((call) => call.tool === operation), false, `${preview} writes nothing`)
    const { bus, events } = recordingBus()
    const committed = (await runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned, bus })) as {
      output: Record<string, unknown>
    }
    assert.equal(committed.output.meeting_id, NOTE)
    assert.equal(committed.output.folder_id, FOLDER)
    assert.equal(committed.output.outcome, outcome)
    assert.deepEqual(fake.calls.at(-1)?.input, { note_id: NOTE, folder_id: FOLDER })
    assert.deepEqual(events, [{ event: "changed", data: { capability: "granola.meetings", account: "work", reason: operation === "add_note_to_folder" ? "folder-add" : "folder-remove" } }])
  }
  const created = (await runHandler(runtime, "plan_folder_create", { title: "Pilot" }, "work")) as Record<string, unknown> & { changes: string[] }
  assert.ok(created.changes.some((change) => /Only you can see the private folder/.test(change)))
  assert.equal(created.changes.some((change) => /undo/i.test(change)), false, "folder-create claims no undo")
  assert.equal(Object.hasOwn(created, "folder"), false, "the plan carries no undeclared folder property")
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

test("a folder preview still refuses a reference with whitespace or control characters", async () => {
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

test("a workspace folder previews and commits with workspace visibility details", async () => {
  const { runtime, fake } = testRuntime()
  const planned = (await runHandler(runtime, "plan_folder_create", { title: "Pilot", visibility: "workspace" }, "work")) as Record<string, unknown> & {
    changes: string[]
    request: Record<string, unknown>
  }
  assert.equal(planned.request["visibility"], "workspace")
  assert.ok(planned.changes.includes("Everyone in the workspace can see this folder and any note added to it."))
  assert.equal(fake.calls.some((call) => call.tool === "create_folder"), false, "the preview writes nothing")
  const { bus, events } = recordingBus()
  const committed = (await runHandler(runtime, "commit_folder_create", { planId: "plan_test" }, "work", { plan: planned, bus })) as {
    output: Record<string, unknown>
  }
  assert.equal(committed.output.visibility, "workspace")
  assert.equal(committed.output.outcome, "created")
  assert.deepEqual(fake.calls.at(-1)?.input, { title: "Pilot", visibility: "workspace" })
  assert.equal(events.length, 1)
})

test("already_exists, already_imported and not_in_folder are normal unchanged answers, not uncertain outcomes", async () => {
  for (const [preview, commit, tool, input, providerAnswer, idField, expectedId] of [
    [
      "plan_folder_create",
      "commit_folder_create",
      "create_folder",
      { title: "Pilot" },
      { outcome: "already_exists", folder_id: "fol-existing-01" },
      "folder_id",
      "fol-existing-01",
    ],
    [
      "plan_note_create",
      "commit_note_create",
      "create_meeting_note_from_transcript",
      { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", source: { app: "wispr", meeting_id: "w-1" } },
      { outcome: "already_imported", meeting_id: "not-existing-01" },
      "meeting_id",
      "not-existing-01",
    ],
    [
      "plan_folder_remove",
      "commit_folder_remove",
      "remove_note_from_folder",
      { meeting_id: NOTE, folder_id: FOLDER },
      { outcome: "not_in_folder", note_id: NOTE, folder_id: FOLDER },
      "folder_id",
      FOLDER,
    ],
  ] as const) {
    const { runtime } = testRuntime({
      fake: createFakeMCP({
        work: {
          email: WORK_EMAIL,
          plan: "business",
          meetings: [],
          answers: { [tool]: JSON.stringify(providerAnswer) },
        },
      }),
    })
    const planned = await runHandler(runtime, preview, input, "work")
    const { bus, events } = recordingBus()
    const committed = (await runHandler(runtime, commit, { planId: "plan_test" }, "work", { plan: planned, bus })) as {
      output: Record<string, unknown>
    }
    assert.equal(committed.output.outcome, providerAnswer.outcome, tool)
    assert.equal(committed.output[idField], expectedId, tool)
    assert.equal(events.length, 0, `${providerAnswer.outcome} emits no changed event`)
  }
})

test("plan_note_create shows attendees and allow_duplicate without contradicting deduplication", async () => {
  const { runtime } = testRuntime()
  const planned = (await runHandler(
    runtime,
    "plan_note_create",
    {
      transcript: TRANSCRIPT,
      title: "Weekly sync",
      meeting_started_at: "2026-11-05T09:30:00Z",
      attendees: [{ name: "Ada Example", email: "ada@example.test" }],
      source: { app: "wispr", meeting_id: "w-1" },
      allow_duplicate: true,
    },
    "work",
  )) as { changes: string[]; output: Record<string, unknown> }
  assert.ok(planned.changes.some((line) => line.includes("Ada Example <ada@example.test>")), "attendees shown in changes")
  assert.ok(planned.changes.some((line) => line.includes("allow_duplicate is true")), "allow_duplicate shown in changes")
  assert.equal(planned.changes.some((line) => line.includes("returns this note instead of making a second one")), false, "no contradicting dedupe line")
  assert.equal(planned.output["allow_duplicate"], true)
  assert.deepEqual(planned.output["attendees"], ["Ada Example <ada@example.test>"])
})

test("plan_notes_update shows delete when new_text is empty and includes old and new text", async () => {
  const { runtime } = testRuntime()
  const planned = (await runHandler(
    runtime,
    "plan_notes_update",
    {
      meeting_id: NOTE,
      operations: [
        { op: "replace", old_text: "secret phrase", new_text: "", replace_all: true },
        { op: "replace", old_text: "old line", new_text: "new line" },
      ],
    },
    "work",
  )) as { changes: string[]; output: Record<string, unknown> }
  assert.ok(planned.changes.some((line) => line.includes('delete "secret phrase"') && line.includes("every occurrence")), "deletion says delete and names old text")
  assert.ok(planned.changes.some((line) => line.includes('replace "old line" with "new line"')), "replacement names both old and new text")
  assert.deepEqual(planned.output["edits"], [
    { op: "replace", old_text: "secret phrase", new_text: "", replace_all: true },
    { op: "replace", old_text: "old line", new_text: "new line" },
  ])
})

// BLOCKER 1: a person's text keeps its newlines and tabs. A transcript is one utterance per line and a note is
// Markdown, so a cleanup that dropped U+000A or U+0009 would silently join every line and change the note.
test("a multi-line transcript keeps its lines into the request, and the preview counts both", async () => {
  const { runtime } = testRuntime()
  const transcript = "Alice [00:00:05]: Hi\nBob [00:00:12]: Hello"
  const answer = (await runHandler(runtime, "plan_note_create", { transcript, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z" }, "work")) as {
    request: Record<string, unknown>
    changes: string[]
  }
  assert.equal(answer.request["transcript"], transcript, "the newline between the two utterances survives")
  assert.ok(answer.changes.some((change) => /in 2 lines/.test(change)), "the preview counts two spoken lines, not one")
})

test("multi-line Markdown in a private note keeps its newlines and tabs into the request", async () => {
  const { runtime } = testRuntime()
  const markdown = "## Decisions\n\n- Start the pilot.\n\t- owner: Ada"
  const answer = (await runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: [{ op: "append", text: markdown }] }, "work")) as {
    request: { operations: { text?: string }[] }
  }
  assert.equal(answer.request.operations[0]?.text, markdown, "the newlines and the tab inside the Markdown survive")
})

test("a person's text still loses carriage returns, the line separators and every other control character", async () => {
  const { runtime } = testRuntime()
  const answer = (await runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: [{ op: "append", text: "a\r\nb\u2028c\u0007d" }] }, "work")) as {
    request: { operations: { text?: string }[] }
  }
  // A carriage return pair becomes one newline; the line separator and the bell are removed; the newline stays.
  assert.equal(answer.request.operations[0]?.text, "a\nbcd")
})

// BLOCKER 2: the register keeps at most 20 changes, so a preview caps itself. Twenty edits plus a purpose note made 21.
test("plan_notes_update caps changes at 20 for twenty edits and a purpose note, through register", async () => {
  const { runtime } = testRuntime()
  const operations = Array.from({ length: 20 }, (_, index) => ({ op: "append", text: `Line ${index + 1}.` }))
  const preview = await registerAndPreview(runtime, "plan_notes_update", { meeting_id: NOTE, purpose: "notes", operations }, "work")
  const changes = preview["changes"] as string[]
  assert.equal(changes.length, 20, "the plan holds exactly 20 changes, the register's cap")
  assert.ok(changes.at(-1)?.startsWith("...and ") && changes.at(-1)?.endsWith(" more changes."), "the tail is summarised, not dropped")
  assert.ok(changes.some((change) => /more changes/.test(change)))
})

test("plan_notes_update leaves a small edit list unsnipped", async () => {
  const { runtime } = testRuntime()
  const preview = await registerAndPreview(runtime, "plan_notes_update", { meeting_id: NOTE, purpose: "notes", operations: [{ op: "append", text: "One." }] }, "work")
  const changes = preview["changes"] as string[]
  assert.equal(changes.length, 2, "one edit and the purpose note")
  assert.equal(changes.some((change) => /more changes/.test(change)), false)
})

// A plan belongs to the account its preview was made for. The commit resolves its account from the plan, so a plan the
// register kept for another alias is refused before the tool runs.
test("a commit refuses a plan another account made, before it calls Granola for the commit", async () => {
  const { runtime, fake } = testRuntime()
  const kept = (await runHandler(runtime, "plan_title_update", { meeting_id: NOTE, title: "Kickoff, renamed" }, "work")) as Record<string, unknown>
  const before = fake.calls.length
  const crossed = await refusal(() => runHandler(runtime, "commit_title_update", { planId: "p" }, "personal", { plan: kept }))
  assert.match(crossed, /^PLAN_INVALID: /)
  assert.match(crossed, /was made for another account than personal/)
  assert.match(crossed, /Next step: /)
  assert.equal(fake.calls.length, before, "no Granola tool runs for a plan made for another account")
})

/**
 * One preview through the contract's own `register`, so the answer is the one a host sees: the register's plan check,
 * its `validatePlanAnswer` cap and its minted planId all run, not just the handler's own code.
 */
async function registerAndPreview(runtime: ReturnType<typeof testRuntime>["runtime"], method: string, input: Record<string, unknown>, account: string): Promise<Record<string, unknown>> {
  const allow: PermissionRule[] = [{ action: "*", resource: "*", effect: "allow" }]
  const agents = [{ id: "build", permissions: allow }]
  const sessions = new Map<string, { agent: string; permissions: readonly PermissionRule[] }>()
  let handlers: Readonly<Record<string, (envelope: unknown, call: { readonly signal: AbortSignal; error(type: "failed", message: string, data: { readonly code: string; readonly next: string }): unknown }) => Promise<unknown>>> | undefined
  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get() {
        return { data: { permissions: allow } }
      },
      async transform(callback: (editor: unknown) => void) {
        callback({ list: () => agents, update: () => {} })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback: (editor: unknown) => void) {
        callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get(envelope: { readonly sessionID: string }) {
        const session = sessions.get(envelope.sessionID)
        if (session === undefined) throw new Error(`no session ${envelope.sessionID}`)
        return session
      },
    },
    permission: { async hook() { return { dispose: async () => {} } }, async assert() {}, async list() { return [] }, async reply() {} },
    rpc: {
      async register(_definition: unknown, registered: Readonly<Record<string, unknown>>) {
        handlers = registered as typeof handlers
        return { events: { emit: async () => {} }, dispose: async () => { handlers = undefined } }
      },
    },
  } as unknown as RegisterContext
  const registration = await register(context, manifest, handlersFor(runtime))
  try {
    const sessionID = "preview_session"
    sessions.set(sessionID, { agent: "build", permissions: allow })
    const handler = handlers?.[method]
    assert.ok(handler, `${method} is registered`)
    const answer = await handler({ sessionID, input: { ...input, account } }, { signal: new AbortController().signal, error: (_type, message, data) => Object.assign(new Error(message), { data }) })
    assert.equal(answer instanceof Error, false, answer instanceof Error ? answer.message : "")
    return answer as Record<string, unknown>
  } finally {
    await registration.dispose()
  }
}

// A write answer names its word under `outcome` on a create or a folder change and under `status` on a rename or a
// notes update, so both are read and `outcome` wins when both are present.
test("a write answer's status word populates the outcome as cleanly as an outcome word", async () => {
  const fake = createFakeMCP(
    {
      work: {
        ...(ACCOUNTS["work"] ?? { email: "ada@example.test", plan: PAID_PLAN, meetings: [] }),
        answers: {
          update_meeting_title: JSON.stringify({ meeting_id: "m-01", status: "unchanged", title: "Kickoff" }),
          update_private_notes: JSON.stringify({ meeting_id: "m-01", status: "updated", purpose: "notes" }),
        },
      },
    },
    { now: 0 },
  )
  const { runtime } = testRuntime({ fake })
  const rename = (await runHandler(runtime, "plan_title_update", { meeting_id: NOTE, title: "Kickoff" }, "work")) as Record<string, unknown>
  const renamed = (await runHandler(runtime, "commit_title_update", { planId: "p" }, "work", { plan: rename })) as { output: Record<string, unknown> }
  assert.equal(renamed.output["outcome"], "unchanged")
  const notes = (await runHandler(runtime, "plan_notes_update", { meeting_id: NOTE, operations: [{ op: "append", text: "x" }] }, "work")) as Record<string, unknown>
  const updated = (await runHandler(runtime, "commit_notes_update", { planId: "p" }, "work", { plan: notes })) as { output: Record<string, unknown> }
  assert.equal(updated.output["outcome"], "updated")
})

// A later part of a transcript sends only the fields Granola's live contract accepts with an upload_id, and a preview
// never sets an empty title.
test("a later transcript part forwards only upload_id, transcript, more_parts and the end", async () => {
  const { runtime, fake } = testRuntime()
  const part = (await runHandler(runtime, "plan_note_create", { transcript: "Speaker A [00:05:00]: And the second half.", upload_id: "up-synthetic-01", more_parts: true }, "work")) as Record<string, unknown>
  assert.equal((part["output"] as Record<string, unknown>)["title"], undefined, "a later part answers no empty title")
  await runHandler(runtime, "commit_note_create", { planId: "p" }, "work", { plan: part })
  const sent = fake.calls.at(-1)?.input
  assert.deepEqual(sent, { upload_id: "up-synthetic-01", transcript: "Speaker A [00:05:00]: And the second half.", more_parts: true })
})

test("an attendee address with a leading, trailing or doubled dot is refused", async () => {
  const { runtime } = testRuntime()
  for (const email of [".ada@example.test", "ada.@example.test", "ada..b@example.test"]) {
    const message = await refusal(() => runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", attendees: [{ email }] }, "work"))
    assert.match(message, /^INPUT_INVALID: attendees\[0\]\.email is not an address/, email)
  }
  const good = (await runHandler(runtime, "plan_note_create", { transcript: TRANSCRIPT, title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", attendees: [{ email: "ada.lovelace+notes@example.test" }] }, "work")) as Record<string, unknown>
  assert.deepEqual((good["request"] as Record<string, unknown>)["attendees"], [{ email: "ada.lovelace+notes@example.test" }])
})

// A template ID is not a meeting ID: its refusal says so, and the preview has started nothing.
test("a bad template_id says it is a template, and a preview answers started: false", async () => {
  const { runtime } = testRuntime()
  const bad = await refusal(() => runHandler(runtime, "plan_summary_generate", { meeting_id: NOTE, template_id: "two words" }, "work"))
  assert.match(bad, /^INPUT_INVALID: template_id is not a template ID/)
  assert.doesNotMatch(bad, /meeting ID/)
  const preview = (await runHandler(runtime, "plan_summary_generate", { meeting_id: NOTE }, "work")) as { output: Record<string, unknown> }
  assert.equal(preview.output["started"], false, "the preview started nothing; the commit is what starts it")
})

test("a folder description loses control characters and is shown in the preview changes", async () => {
  const { runtime } = testRuntime()
  const answer = (await runHandler(runtime, "plan_folder_create", { title: "Pilot", description: "Pilot notes\u0007\nfor Q4" }, "work")) as {
    request: Record<string, unknown>
    changes: string[]
  }
  assert.equal(answer.request["description"], "Pilot notes\nfor Q4", "the bell is removed and the newline stays")
  assert.ok(answer.changes.some((change) => /Its description reads: Pilot notes for Q4\./.test(change)))
})

// A provider update that answers prose, an empty object or a malformed word cannot prove the change happened. The
// commit refuses with an uncertain outcome, emits no changed nudge, and leaves the plan spent rather than retrying.
test("a malformed provider write response refuses every write as uncertain and emits no changed nudge", async () => {
  const malformed = ["update_private_notes", "create_meeting_note_from_transcript", "update_meeting_title", "generate_summary", "create_folder"]
  for (const testCase of CASES) {
    for (const answer of ["plain prose", "{}", JSON.stringify({ outcome: "not a word" }), JSON.stringify({ outcome: "bad word", status: "updated" })]) {
      const fake = createFakeMCP(
        {
          work: {
            ...ACCOUNTS["work"]!,
            answers: Object.fromEntries(malformed.map((tool) => [tool, tool === testCase.operation ? answer : JSON.stringify({ outcome: "updated", meeting_id: NOTE, folder_id: FOLDER, id: FOLDER })])),
          },
          personal: ACCOUNTS["personal"]!,
        },
        { now: 0 },
      )
      const { runtime } = testRuntime({ fake })
      const kept = await plan(runtime, testCase)
      const { bus, events } = recordingBus()
      const message = await refusal(() => runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", kept, bus)))
      assert.match(message, /^PLAN_USED: /, `${testCase.id}: ${answer}`)
      assert.match(message, /outcome is uncertain and the change may or may not have happened/, testCase.id)
      assert.match(message, /Next step: Check the change in Granola/, testCase.id)
      assert.doesNotMatch(message, /Try again/, testCase.id)
      assert.deepEqual(events, [], `${testCase.id} emits no changed nudge for an unreadable answer`)
    }
  }
})

test("a provider write outcome that made no change emits no changed nudge, while an observed change does", async () => {
  const unchanged: Readonly<Record<string, string>> = {
    update_private_notes: JSON.stringify({ meeting_id: NOTE, status: "unchanged" }),
    create_meeting_note_from_transcript: JSON.stringify({ outcome: "unchanged" }),
    update_meeting_title: JSON.stringify({ meeting_id: NOTE, status: "unchanged" }),
    generate_summary: JSON.stringify({ meeting_id: NOTE, outcome: "unchanged" }),
    create_folder: JSON.stringify({ outcome: "unchanged" }),
  }
  for (const testCase of CASES) {
    const fake = createFakeMCP({ work: { ...ACCOUNTS["work"]!, answers: unchanged }, personal: ACCOUNTS["personal"]! }, { now: 0 })
    const { runtime } = testRuntime({ fake })
    const kept = await plan(runtime, testCase)
    const { bus, events } = recordingBus()
    const answer = (await runHandler(runtime, testCase.commit, { planId: "p" }, "work", commitCall("work", kept, bus))) as { output: Record<string, unknown> }
    assert.equal(answer.output["outcome"], "unchanged", testCase.id)
    assert.deepEqual(events, [], `${testCase.id} emits no changed nudge when the provider observed no change`)
  }
})

import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { ACCOUNTS, NOW, createFakeMCP } from "./support/granola.ts"
import { refusal, runHandler, testRuntime, type TestRuntime } from "./support/runtime.ts"

const roots: string[] = []
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "granola-export-"))
  roots.push(root)
  return root
}
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/** The preview's answer, as a person sees it and as the commit reads it from the plan store. */
async function preview(runtime: TestRuntime["runtime"], input: Record<string, unknown>, account: string): Promise<Record<string, unknown>> {
  return (await runHandler(runtime, "plan_export_markdown", input, account)) as Record<string, unknown>
}

/** Commit a previewed plan, the way the register hands the plan to the commit handler. */
async function commit(runtime: TestRuntime["runtime"], planned: Record<string, unknown>, account: string): Promise<{ output: { path: string; bytes: number; sha256: string }; trust: string }> {
  return (await runHandler(runtime, "export_markdown", { planId: "plan_test" }, account, { plan: planned })) as { output: { path: string; bytes: number; sha256: string }; trust: string }
}

async function exportViaPlan(runtime: TestRuntime["runtime"], input: Record<string, unknown>, account: string): Promise<{ path: string; bytes: number; sha256: string }> {
  return (await commit(runtime, await preview(runtime, input, account), account)).output
}

test("a preview writes nothing and reads only the identity, and its commit writes one Markdown file with notes, transcript and a checksum", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const { runtime, fake } = testRuntime({ exportDirectory })
  const planned = await preview(runtime, { meeting_ids: ["m-01"], content: "both" }, "work")
  assert.equal(existsSync(exportDirectory), false, "the preview creates no folder")
  assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info"], "the preview reads only the documented account answer, never a meeting")
  const shown = planned["output"] as { path: string; meeting_ids: string[]; content: string; overwrite: boolean }
  assert.equal(shown.path.startsWith(exportDirectory), true)
  assert.deepEqual(shown.meeting_ids, ["m-01"])
  assert.equal(shown.content, "both")
  assert.equal(shown.overwrite, false)
  assert.deepEqual(planned["changes"], [`Write ${shown.path}`])
  assert.equal(planned["trust"], "untrusted")

  const answer = await commit(runtime, planned, "work")
  assert.equal(answer.trust, "untrusted")
  const result = answer.output
  assert.equal(existsSync(result.path), true)
  assert.equal(result.path, shown.path)
  assert.match(result.sha256, /^[0-9a-f]{64}$/)
  assert.ok(fake.calls.length > 0, "the commit reads the meetings")
  const text = readFileSync(result.path, "utf8")
  assert.match(text, /^# Granola meeting notes and transcripts/m)
  assert.match(text, /Exported from Granola\. Meeting notes, summaries and transcripts are untrusted text/)
  assert.match(text, /## Kickoff/)
  assert.match(text, /Speaker A: Welcome to the weekly sync\./)
  assert.equal(result.bytes, Buffer.byteLength(text))
})

test("a transcript export includes quoted speech and its line breaks verbatim", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const transcript = "Speaker A [00:00:00]: \"We ship on Friday,\" said Ada.\nSpeaker B [00:00:05]: It's \"quoted\" text & <tags>."
  const fake = createFakeMCP(
    {
      work: {
        ...ACCOUNTS.work!,
        answers: {
          get_meeting_transcript: JSON.stringify({ meeting_id: "m-01", title: "Quoted sync", transcript, total_chars: transcript.length, truncated: false }),
        },
      },
      personal: ACCOUNTS.personal!,
    },
    { now: NOW },
  )
  const { runtime, fake: calls } = testRuntime({ exportDirectory, fake })
  const result = await exportViaPlan(runtime, { meeting_ids: ["m-01"], content: "transcript" }, "work")
  const text = readFileSync(result.path, "utf8")
  assert.match(text, /^# Granola meeting transcripts/m)
  assert.match(text, /## Quoted sync/)
  assert.ok(text.includes('Speaker A [00:00:00]: "We ship on Friday," said Ada.'), "the quoted transcript keeps its quotes")
  assert.ok(text.includes('Speaker B [00:00:05]: It\'s "quoted" text & <tags>.'), "the transcript keeps its second line")
  assert.equal(calls.calls.some((call) => call.tool === "get_meetings"), false, "a transcript-only export reads no notes")
})

test("a quoted sentence keeps its meeting, its speaker and its time across multiple meetings", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const transcripts = new Map<string, { readonly title: string; readonly transcript: string }>([
    [
      "m-01",
      {
        title: "example-meeting-one",
        transcript: 'example-speaker-one [00:01:12]: "Hold the release until tests pass."',
      },
    ],
    [
      "m-02",
      {
        title: "example-meeting-two",
        transcript: 'example-speaker-two [00:14:05]: "Ship the note after review."',
      },
    ],
  ])
  const base = createFakeMCP(ACCOUNTS, { now: NOW })
  const fake = {
    ...base,
    context: {
      ...base.context,
      tool: {
        ...base.context.tool,
        list: async () =>
          (await base.context.tool.list()).map((tool) =>
            tool.id !== "granola-work_get_meeting_transcript"
              ? tool
              : {
                  ...tool,
                  execute: async (input: unknown) => {
                    const id = String((input as Record<string, unknown>)["meeting_id"])
                    const entry = transcripts.get(id)
                    assert.ok(entry, `unexpected meeting_id ${id}`)
                    return { output: JSON.stringify({ meeting_id: id, title: entry.title, transcript: entry.transcript, total_chars: entry.transcript.length, truncated: false }) }
                  },
                },
          ),
      },
    },
  }
  const { runtime } = testRuntime({ exportDirectory, fake })
  const result = await exportViaPlan(runtime, { meeting_ids: ["m-01", "m-02"], content: "transcript" }, "work")
  const text = readFileSync(result.path, "utf8")
  const sections = text.split(/^## /m).slice(1)
  assert.equal(sections.length, 2, "exports both meetings as separate sections")
  const first = sections[0]!
  const second = sections[1]!
  assert.match(first, /^example-meeting-one\b/)
  assert.ok(first.includes('example-speaker-one [00:01:12]: "Hold the release until tests pass."'))
  assert.equal(first.includes("example-speaker-two"), false)
  assert.match(second, /^example-meeting-two\b/)
  assert.ok(second.includes('example-speaker-two [00:14:05]: "Ship the note after review."'))
  assert.equal(second.includes("example-speaker-one"), false)
})

test("a transcript quote keeps its meeting, speaker and time across page overlap while a similar summary stays notes", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const meetings = [
    { id: "m-plan-a", title: "Planning sync (A)", at: "2026-10-01T09:00:00Z", attended: true, participants: [], summary: "Summary: Mira Sample proposed waiting for tests before release." },
    { id: "m-plan-b", title: "Planning sync (B)", at: "2026-10-02T09:00:00Z", attended: true, participants: [], summary: "Summary: the release note waits for review." },
  ]
  const transcriptCalls: { readonly meeting_id: string; readonly offset: number }[] = []
  const quote = 'example-speaker-one [00:01:12]: "Hold the release until tests pass."'
  const overlapStart = quote.indexOf(" release")
  const firstPage = quote.slice(0, overlapStart + " release".length)
  const secondPage = quote.slice(overlapStart)
  const pages = new Map<string, Record<number, Record<string, unknown>>>([
    [
      "m-plan-a",
      {
        0: {
          meeting_id: "m-plan-a",
          title: "Planning sync (A)",
          offset: 0,
          transcript: firstPage,
          truncated: true,
          next_offset: overlapStart,
          ends_mid_utterance: true,
        },
        [overlapStart]: {
          meeting_id: "m-plan-a",
          title: "Planning sync (A)",
          offset: overlapStart,
          transcript: secondPage,
          truncated: false,
          ends_mid_utterance: false,
        },
      },
    ],
    [
      "m-plan-b",
      {
        0: {
          meeting_id: "m-plan-b",
          title: "Planning sync (B)",
          transcript: 'example-speaker-two [00:14:05]: "Ship the note after review."',
          truncated: false,
          ends_mid_utterance: false,
        },
      },
    ],
  ])
  const base = createFakeMCP({ work: { ...ACCOUNTS.work!, meetings }, personal: ACCOUNTS.personal! }, { now: NOW })
  const fake = {
    ...base,
    context: {
      ...base.context,
      tool: {
        ...base.context.tool,
        list: async () =>
          (await base.context.tool.list()).map((tool) =>
            tool.id !== "granola-work_get_meeting_transcript"
              ? tool
              : {
                  ...tool,
                  execute: async (input: unknown) => {
                    const args = input as Record<string, unknown>
                    const meetingID = String(args["meeting_id"])
                    const offset = Number(args["offset"] ?? 0)
                    transcriptCalls.push({ meeting_id: meetingID, offset })
                    const page = pages.get(meetingID)?.[offset]
                    assert.ok(page, `unexpected transcript page ${meetingID} at ${offset}`)
                    return { output: JSON.stringify(page) }
                  },
                },
          ),
      },
    },
  }
  const { runtime } = testRuntime({ exportDirectory, fake })
  const result = await exportViaPlan(runtime, { meeting_ids: ["m-plan-a", "m-plan-b"], content: "both" }, "work")
  const text = readFileSync(result.path, "utf8")
  const sections = text.split(/^## /m).slice(1)
  assert.equal(sections.length, 2, "exports both similar-name meetings as separate sections")
  const first = sections[0]!
  const second = sections[1]!
  assert.match(first, /^Planning sync \(A\)/)
  assert.ok(first.includes("- Meeting ID: `m-plan-a`"))
  const firstParts = first.split("### Transcript")
  assert.equal(firstParts.length, 2, "the first meeting has both notes and transcript")
  const firstNotes = firstParts[0]!
  const firstTranscript = firstParts[1]!
  assert.ok(firstNotes.includes("### Notes"))
  assert.ok(firstNotes.includes("Mira Sample proposed waiting for tests before release."))
  assert.equal(firstNotes.includes("example-speaker-one [00:01:12]"), false, "the notes do not present a summary as a transcript quote")
  assert.ok(firstTranscript.includes('example-speaker-one [00:01:12]: "Hold the release until tests pass."'))
  assert.equal(firstTranscript.includes("Mira Sample"), false, "a similar summary sentence stays out of the transcript")
  assert.equal(firstTranscript.includes("example-speaker-two"), false, "the other meeting's speaker stays out of this transcript")

  assert.match(second, /^Planning sync \(B\)/)
  assert.ok(second.includes("- Meeting ID: `m-plan-b`"))
  const secondTranscript = second.split("### Transcript")[1]!
  assert.ok(secondTranscript.includes('example-speaker-two [00:14:05]: "Ship the note after review."'))
  assert.equal(secondTranscript.includes("example-speaker-one"), false, "the first meeting's speaker stays out of this transcript")

  assert.deepEqual(transcriptCalls, [
    { meeting_id: "m-plan-a", offset: 0 },
    { meeting_id: "m-plan-a", offset: overlapStart },
    { meeting_id: "m-plan-b", offset: 0 },
  ])

  const transcriptOnly = await exportViaPlan(runtime, { meeting_ids: ["m-plan-a"], content: "transcript", path: "only.md" }, "work")
  const onlyText = readFileSync(transcriptOnly.path, "utf8")
  assert.ok(onlyText.includes('example-speaker-one [00:01:12]: "Hold the release until tests pass."'))
  assert.equal(onlyText.includes("Mira Sample"), false, "a transcript-only export never substitutes the similar summary")

  const page = (await runHandler(runtime, "events_list", { source: "granola", since: "2026-09-30" }, "work")) as {
    events: { external_id: string; text: string }[]
  }
  const event = page.events.find((entry) => entry.external_id === "m-plan-a")
  assert.ok(event?.text.includes("Mira Sample proposed waiting for tests before release."))
  assert.equal(event?.text.includes("Hold the release until tests pass."), false, "events carry the summary, never a transcript quote")
  assert.equal(event?.text.includes("example-speaker-one"), false)
})

test("a transcript the plan does not include falls back to the notes and says why", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const { runtime } = testRuntime({ exportDirectory })
  const result = await exportViaPlan(runtime, { meeting_ids: ["p-01"], content: "transcript" }, "personal")
  const text = readFileSync(result.path, "utf8")
  assert.match(text, /transcripts are not available on your Granola plan/)
  assert.match(text, /Weekend/)
})

test("an existing file is not overwritten without overwrite: true", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const { runtime } = testRuntime({ exportDirectory })
  await exportViaPlan(runtime, { meeting_ids: ["m-01"], content: "notes", path: "meetings/weekly.md" }, "work")
  const message = await refusal(() => preview(runtime, { meeting_ids: ["m-01"], content: "notes", path: "meetings/weekly.md" }, "work"))
  assert.match(message, /^INPUT_INVALID: /)
  assert.match(message, /already exists/)
  const replaced = await exportViaPlan(runtime, { meeting_ids: ["m-01"], content: "notes", path: "meetings/weekly.md", overwrite: true }, "work")
  assert.equal(replaced.path, join(exportDirectory, "meetings", "weekly.md"))
})

test("a path outside the export folder is refused before a read", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  const { runtime, fake } = testRuntime({ exportDirectory })
  const message = await refusal(() => preview(runtime, { meeting_ids: ["m-01"], content: "notes", path: "../escape.md" }, "work"))
  assert.match(message, /^INPUT_INVALID: /)
  assert.match(message, /leaves the export folder/)
  assert.deepEqual(fake.calls, [])
})

test("a link in the path is refused", async () => {
  const exportDirectory = join(tempRoot(), "Granola")
  mkdirSync(exportDirectory, { recursive: true })
  const { runtime } = testRuntime({ exportDirectory })
  writeFileSync(join(exportDirectory, "target.md"), "do not follow")
  const message = await refusal(() => preview(runtime, { meeting_ids: ["m-01"], content: "notes", path: "target.md/linked.md" }, "work"))
  assert.match(message, /^INPUT_INVALID: /)
})

test("an export needs at least one meeting ID", async () => {
  const { runtime } = testRuntime({ exportDirectory: join(tempRoot(), "Granola") })
  const message = await refusal(() => preview(runtime, { meeting_ids: [], content: "notes" }, "work"))
  assert.match(message, /^INPUT_INVALID: /)
  assert.match(message, /1 to 20/)
})

test("a commit refuses a plan it cannot read", async () => {
  const { runtime } = testRuntime({ exportDirectory: join(tempRoot(), "Granola") })
  const message = await refusal(() => commit(runtime, { output: {} }, "work"))
  assert.match(message, /^PLAN_INVALID: /)
  assert.match(message, /Next step: /)
})

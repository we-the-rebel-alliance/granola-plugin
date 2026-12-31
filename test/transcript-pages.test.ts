import assert from "node:assert/strict"
import { test } from "node:test"
import type { Read } from "../src/provider/client.ts"
import { connect } from "../src/provider/transcript.ts"

async function readTranscript(meetingID: string, pages: ReadonlyMap<number, Record<string, unknown>>): Promise<{ lines: readonly string[]; calls: number[]; end: string }> {
  const calls: number[] = []
  const read: Read = async (tool, input) => {
    assert.equal(tool, "get_meeting_transcript")
    const offset = Number(input["offset"])
    calls.push(offset)
    const page = pages.get(offset)
    assert.ok(page, `unexpected transcript offset ${offset}`)
    return { output: JSON.stringify(page) } as never
  }
  const reader = await connect(read, async () => true, ["get_meeting_transcript"], new AbortController().signal, { maxPages: 20, pageChars: 80_000 })
  const transcript = await reader.transcript(meetingID, 1_000_000)
  return { lines: transcript.lines, calls, end: transcript.end.kind }
}

function page(meetingID: string, transcript: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { meeting_id: meetingID, transcript, ...extra }
}

test("provider split characters and repeated units are not heuristically deduplicated", async () => {
  const contiguous = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "wil", { truncated: true, next_offset: 3, ends_mid_utterance: true })],
      [3, page("m-text", "l go.")],
    ]),
  )
  assert.deepEqual(contiguous.lines, ["will go."], "contiguous characters keep both letters across the page boundary")
  assert.deepEqual(contiguous.calls, [0, 3])

  const repeatedWord = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "Go", { truncated: true, next_offset: 2 })],
      [2, page("m-text", "Go")],
    ]),
  )
  assert.deepEqual(repeatedWord.lines, ["Go", "Go"], "two provider units with the same text stay two units")

  const repeatedYes = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "Yes", { truncated: true, next_offset: 3 })],
      [3, page("m-text", "Yes")],
    ]),
  )
  assert.deepEqual(repeatedYes.lines, ["Yes", "Yes"], "two valid Yes lines stay two lines")
})

test("overlapping transcript pages deduplicate only with verified provider offsets and identity", async () => {
  const quote = 'example-speaker-one [00:01:12]: "Hold the release until tests pass."'
  const overlapStart = quote.indexOf(" release")
  const firstPage = quote.slice(0, overlapStart + " release".length)
  const secondPage = quote.slice(overlapStart)
  const verified = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", firstPage, { truncated: true, next_offset: overlapStart, ends_mid_utterance: true })],
      [overlapStart, page("m-quote", secondPage)],
    ]),
  )
  assert.deepEqual(verified.lines, [quote], "verified offset overlap removes only the repeated suffix")
  assert.deepEqual(verified.calls, [0, overlapStart])

  const wrongIdentity = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-other", "abcde", { truncated: true, next_offset: 3 })],
      [3, page("m-quote", "def")],
    ]),
  )
  assert.deepEqual(wrongIdentity.lines, ["abcde", "def"], "a page for another meeting identity is not deduplicated")

  const wrongText = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", "abcde", { truncated: true, next_offset: 3 })],
      [3, page("m-quote", "xyz")],
    ]),
  )
  assert.deepEqual(wrongText.lines, ["abcde", "xyz"], "an unverified textual suffix is not deduplicated")
})

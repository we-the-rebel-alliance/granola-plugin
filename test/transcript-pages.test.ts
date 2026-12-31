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

type OffsetUnit = "utf16" | "codepoint"

function unitLength(value: string, unit: OffsetUnit): number {
  return unit === "utf16" ? value.length : [...value].length
}

function unitSlice(value: string, start: number, end: number, unit: OffsetUnit): string {
  return unit === "utf16" ? value.slice(start, end) : [...value].slice(start, end).join("")
}

test("provider split characters and repeated units are not heuristically deduplicated", async () => {
  const contiguous = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "wil", { offset: 0, truncated: true, next_offset: 3, ends_mid_utterance: true })],
      [3, page("m-text", "l go.", { offset: 3 })],
    ]),
  )
  assert.deepEqual(contiguous.lines, ["will go."], "contiguous characters keep both letters across the page boundary")
  assert.equal(contiguous.end, "complete")
  assert.deepEqual(contiguous.calls, [0, 3])

  const repeatedWord = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "Go", { offset: 0, truncated: true, next_offset: 2 })],
      [2, page("m-text", "Go", { offset: 2 })],
    ]),
  )
  assert.deepEqual(repeatedWord.lines, ["Go", "Go"], "two provider units with the same text stay two units")
  assert.equal(repeatedWord.end, "complete")

  const repeatedYes = await readTranscript(
    "m-text",
    new Map([
      [0, page("m-text", "Yes", { offset: 0, truncated: true, next_offset: 3 })],
      [3, page("m-text", "Yes", { offset: 3 })],
    ]),
  )
  assert.deepEqual(repeatedYes.lines, ["Yes", "Yes"], "two valid Yes lines stay two lines")
  assert.equal(repeatedYes.end, "complete")
})

test("overlapping transcript pages deduplicate only with verified provider offsets and identity", async () => {
  const quote = 'example-speaker-one [00:01:12]: "Hold the release until tests pass."'
  const overlapStart = quote.indexOf(" release")
  const firstPage = quote.slice(0, overlapStart + " release".length)
  const secondPage = quote.slice(overlapStart)
  const verified = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", firstPage, { offset: 0, truncated: true, next_offset: overlapStart, ends_mid_utterance: true })],
      [overlapStart, page("m-quote", secondPage, { offset: overlapStart })],
    ]),
  )
  assert.deepEqual(verified.lines, [quote], "verified offset overlap removes only the repeated suffix")
  assert.equal(verified.end, "complete")
  assert.deepEqual(verified.calls, [0, overlapStart])

  const wrongText = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", "abcde", { offset: 0, truncated: true, next_offset: 3 })],
      [3, page("m-quote", "xyz", { offset: 3 })],
    ]),
  )
  assert.deepEqual(wrongText.lines, ["abcde", "xyz"], "an unverified textual suffix is not deduplicated")
  assert.equal(wrongText.end, "complete")

  const wrongNextOffset = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", "abc", { offset: 0, truncated: true, next_offset: 1.5 })],
    ]),
  )
  assert.deepEqual(wrongNextOffset.lines, ["abc"], "a fractional next offset keeps the page text")
  assert.equal(wrongNextOffset.end, "incomplete", "a fractional next offset is not treated as complete")
  assert.deepEqual(wrongNextOffset.calls, [0])
})

test("mismatched meeting identities stop incomplete without adding another meeting's words", async () => {
  const mismatched = await readTranscript(
    "m-quote",
    new Map([
      [0, page("m-quote", "first meeting words", { offset: 0, truncated: true, next_offset: 19 })],
      [19, page("m-other", "other meeting words", { offset: 19 })],
    ]),
  )
  assert.deepEqual(mismatched.lines, ["first meeting words"], "another meeting's words are never appended")
  assert.equal(mismatched.end, "incomplete")
  assert.deepEqual(mismatched.calls, [0, 19])

  const firstMismatch = await readTranscript(
    "m-quote",
    new Map([[0, page("m-other", "other meeting words", { offset: 0 })]]),
  )
  assert.deepEqual(firstMismatch.lines, [], "a first page for another meeting contributes no words")
  assert.equal(firstMismatch.end, "incomplete")
})

test("fractional response offsets never verify overlap and prevent a complete claim", async () => {
  const fractional = await readTranscript(
    "m-offset",
    new Map([
      [0, page("m-offset", "abcde", { offset: 0, truncated: true, next_offset: 3 })],
      [3, page("m-offset", "def", { offset: 3.5 })],
    ]),
  )
  assert.deepEqual(fractional.lines, ["abcde", "def"], "a fractional offset does not remove overlapping letters")
  assert.equal(fractional.end, "incomplete")
  assert.deepEqual(fractional.calls, [0, 3])
})

test("verified overlap preserves a newline boundary between speakers", async () => {
  const boundary = await readTranscript(
    "m-dialogue",
    new Map([
      [0, page("m-dialogue", "A: hello", { offset: 0, truncated: true, next_offset: 6, ends_mid_utterance: true })],
      [6, page("m-dialogue", "lo\nB: bye", { offset: 6 })],
    ]),
  )
  assert.deepEqual(boundary.lines, ["A: hello", "B: bye"], "overlap at six retains the newline between the two speakers")
  assert.equal(boundary.end, "complete")
})

test("verified Unicode code-point offsets remove only the overlapping code points", async () => {
  const first = "😀 A: hello"
  const overlapStart = [...first].length - 2
  const second = [...`${first}\nB: bye`].slice(overlapStart).join("")
  assert.equal(second, "lo\nB: bye")
  const unicode = await readTranscript(
    "m-unicode",
    new Map([
      [0, page("m-unicode", first, { offset: 0, truncated: true, next_offset: overlapStart, ends_mid_utterance: true })],
      [overlapStart, page("m-unicode", second, { offset: overlapStart })],
    ]),
  )
  assert.deepEqual(unicode.lines, ["😀 A: hello", "B: bye"], "code-point offsets keep the emoji, speaker text and boundary")
  assert.equal(unicode.end, "complete")
  assert.deepEqual(unicode.calls, [0, overlapStart])
})

test("a plausible zero-overlap code-point reading keeps both letters even when UTF-16 overlaps", async () => {
  const contiguous = await readTranscript(
    "m-emoji",
    new Map([
      [0, page("m-emoji", "😀wil", { offset: 0, truncated: true, next_offset: 4, ends_mid_utterance: true })],
      [4, page("m-emoji", "l go.", { offset: 4 })],
    ]),
  )
  assert.deepEqual(contiguous.lines, ["😀will go."], "zero-overlap at code-point offset 4 keeps the l")
  assert.equal(contiguous.end, "complete")
  assert.deepEqual(contiguous.calls, [0, 4])

  const similar = await readTranscript(
    "m-emoji",
    new Map([
      [0, page("m-emoji", "😀al", { offset: 0, truncated: true, next_offset: 3, ends_mid_utterance: true })],
      [3, page("m-emoji", "l done", { offset: 3 })],
    ]),
  )
  assert.deepEqual(similar.lines, ["😀all done"], "another code-point zero-overlap boundary keeps both l characters")
  assert.equal(similar.end, "complete")
})

test("overlap preserves whitespace plus newline between speakers", async () => {
  const spaced = await readTranscript(
    "m-dialogue",
    new Map([
      [0, page("m-dialogue", "A: hello", { offset: 0, truncated: true, next_offset: 6, ends_mid_utterance: true })],
      [6, page("m-dialogue", "lo  \nB: bye", { offset: 6 })],
    ]),
  )
  assert.deepEqual(spaced.lines, ["A: hello", "B: bye"], "whitespace plus newline still separates speakers")
  assert.equal(spaced.end, "complete")

  const tabbed = await readTranscript(
    "m-dialogue",
    new Map([
      [0, page("m-dialogue", "C: yes", { offset: 0, truncated: true, next_offset: 4, ends_mid_utterance: true })],
      [4, page("m-dialogue", "es \t\nD: no", { offset: 4 })],
    ]),
  )
  assert.deepEqual(tabbed.lines, ["C: yes", "D: no"], "tabs and spaces before a newline still separate speakers")
  assert.equal(tabbed.end, "complete")
})

test("impossible UTF-16 overlap does not block a valid code-point overlap with multiple emoji", async () => {
  const full = "A [00:01]: 😀😀 hello!"
  const exact = await readTranscript(
    "m-emoji-overlap",
    new Map([
      [0, page("m-emoji-overlap", "A [00:01]: 😀😀 hello", { offset: 0, truncated: true, next_offset: 17, ends_mid_utterance: true })],
      [17, page("m-emoji-overlap", "lo!", { offset: 17 })],
    ]),
  )
  assert.deepEqual(exact.lines, [full], "the impossible UTF-16 interpretation is skipped for the valid code-point overlap")
  assert.equal(exact.end, "complete")
  assert.deepEqual(exact.calls, [0, 17])
})

test("leading and multiple emoji at short continuation lengths rebuild under both offset units", async () => {
  const cases = [
    { full: "😀hello!", overlap: 2, continuation: 1 },
    { full: "😀hello!", overlap: 3, continuation: 2 },
    { full: "😀😀hello!", overlap: 1, continuation: 1 },
    { full: "😀😀hello!", overlap: 1, continuation: 2 },
    { full: "😀😀hello!", overlap: 3, continuation: 1 },
    { full: "😀😀 ok!", overlap: 1, continuation: 2 },
    { full: "😀 A: hello!", overlap: 2, continuation: 1 },
  ]
  for (const item of cases) {
    for (const unit of ["utf16", "codepoint"] as const) {
      const total = unitLength(item.full, unit)
      const pageOneEnd = total - item.continuation
      const first = unitSlice(item.full, 0, pageOneEnd, unit)
      const offset = pageOneEnd - item.overlap
      const second = unitSlice(item.full, offset, total, unit)
      const actual = await readTranscript(
        "m-emoji-units",
        new Map([
          [0, page("m-emoji-units", first, { offset: 0, truncated: true, next_offset: offset, ends_mid_utterance: true })],
          [offset, page("m-emoji-units", second, { offset })],
        ]),
      )
      assert.deepEqual(actual.lines, [item.full], `${unit} rebuilds ${JSON.stringify(item.full)} with overlap ${item.overlap} and continuation ${item.continuation}`)
      assert.equal(actual.end, "complete")
      assert.deepEqual(actual.calls, [0, offset])
    }
  }
})

test("contradictory response offsets stop incomplete instead of claiming a complete gap", async () => {
  const gap = await readTranscript(
    "m-gap",
    new Map([
      [0, page("m-gap", "abc", { offset: 0, truncated: true, next_offset: 3 })],
      [3, page("m-gap", "hij", { offset: 8 })],
    ]),
  )
  assert.deepEqual(gap.lines, ["abc"], "the page at the unexplained offset is not appended")
  assert.equal(gap.end, "incomplete")
  assert.deepEqual(gap.calls, [0, 3])

  const firstGap = await readTranscript(
    "m-gap",
    new Map([[0, page("m-gap", "abc", { offset: 5 })]]),
  )
  assert.deepEqual(firstGap.lines, [], "a first page at an unexplained offset contributes no words")
  assert.equal(firstGap.end, "incomplete")
  assert.deepEqual(firstGap.calls, [0])
})

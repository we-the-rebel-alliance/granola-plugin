/**
 * The export's reader: notes and transcript pages for one meeting, through the same Granola tools as every other read.
 *
 * The provider names the alias's server, asserts nothing itself (the register does that once for the method), and maps
 * a vendor failure to the contract's form. This module only pages, bounds and labels what the export writes.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { oneLine, readNotes, type Notes, type Transcript, type TranscriptEnd } from "../export/render.ts"
import { readFailed } from "../export/errors.ts"
import type { Read } from "./client.ts"

interface Limits {
  /** Transcript pages read per meeting before giving up on the rest. */
  readonly maxPages: number
  /** Characters asked for per transcript page; Granola caps it at 80000. */
  readonly pageChars: number
}

const TRANSCRIPT_TOOL = "get_meeting_transcript"

/** Granola's answer when the user's plan does not include transcripts, such as "only available to paid tiers". */
const PLAN_REFUSAL = /\btranscripts?\b[^.]*\bpaid\b/i

/** The transcript end reason when the user's Granola plan does not include transcripts. */
export const NOT_ON_PLAN = "not_on_plan"

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function text(result: { readonly output?: unknown; readonly content?: unknown }): string {
  if (typeof result.output === "string") return result.output
  if (typeof result.content === "string") return result.content
  return (Array.isArray(result.content) ? result.content : []).flatMap((part) => (record(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n")
}

/** Structured output, or text that holds a JSON object. */
function structured(result: { readonly output?: unknown; readonly content?: unknown }): Record<string, unknown> | undefined {
  if (record(result.output)) return result.output
  const body = text(result).trim()
  if (!body.startsWith("{")) return undefined
  try {
    const value: unknown = JSON.parse(body)
    return record(value) ? value : undefined
  } catch {
    return undefined
  }
}

interface Page {
  readonly text: string | null
  readonly unavailable?: string
  readonly next?: number
  readonly nextInvalid: boolean
  readonly offset?: number
  readonly offsetInvalid: boolean
  readonly meetingId?: string
  readonly endsMidUtterance: boolean
  readonly title?: string
}

/** One get_meeting_transcript response. Text that is not a JSON object is taken as the whole transcript. */
function readPage(result: { readonly output?: unknown; readonly content?: unknown }): Page {
  const value = structured(result)
  if (!value || !("transcript" in value)) return { text: text(result), endsMidUtterance: false, nextInvalid: false, offsetInvalid: false }
  const transcript = typeof value.transcript === "string" ? value.transcript : null
  const unavailable = record(value.transcript_unavailable) ? value.transcript_unavailable.reason : value.transcript_unavailable
  const truncated = value.truncated === true
  const nextValue = value.next_offset
  const nextNumber = typeof nextValue === "number" && Number.isSafeInteger(nextValue) && nextValue >= 0 ? nextValue : undefined
  const next = truncated ? nextNumber : undefined
  const offsetValue = value.offset
  const offsetNumber = typeof offsetValue === "number" && Number.isSafeInteger(offsetValue) && offsetValue >= 0 ? offsetValue : undefined
  const meetingId = typeof value.meeting_id === "string" ? value.meeting_id : undefined
  return {
    text: transcript,
    ...(transcript === null ? { unavailable: typeof unavailable === "string" ? unavailable : "no reason given" } : {}),
    ...(next !== undefined ? { next } : {}),
    nextInvalid: truncated && nextNumber === undefined,
    ...(offsetNumber === undefined ? {} : { offset: offsetNumber }),
    offsetInvalid: offsetValue !== undefined && offsetNumber === undefined,
    ...(meetingId === undefined ? {} : { meetingId }),
    endsMidUtterance: value.ends_mid_utterance === true,
    ...(typeof value.title === "string" && value.title.trim() ? { title: oneLine(value.title) } : {}),
  }
}

type OffsetUnit = "utf16" | "codepoint"

function unitLength(value: string, unit: OffsetUnit): number {
  return unit === "utf16" ? value.length : [...value].length
}

function unitSlice(value: string, start: number, end: number, unit: OffsetUnit): string {
  if (unit === "utf16") return value.slice(start, end)
  return [...value].slice(start, end).join("")
}

/** Remove a repeated prefix only when provider offsets and identity agree under one established offset unit. */
function removeVerifiedOverlap(
  previous: { readonly start: number; readonly text: string },
  current: string,
  requestOffset: number,
): string {
  let result: string | undefined
  for (const units of ["utf16", "codepoint"] as const) {
    const previousLength = unitLength(previous.text, units)
    const currentLength = unitLength(current, units)
    const overlap = previous.start + previousLength - requestOffset
    if (overlap === 0) return current
    if (overlap < 0 || overlap > previousLength || overlap > currentLength) continue
    const suffix = unitSlice(previous.text, previousLength - overlap, previousLength, units)
    const prefix = unitSlice(current, 0, overlap, units)
    if (suffix !== prefix) continue
    const candidate = unitSlice(current, overlap, currentLength, units)
    if (result !== undefined && result !== candidate) return current
    result = candidate
  }
  return result ?? current
}

interface Reader {
  notes(meetingID: string): Promise<Notes>
  /**
   * Pages through the transcript until it ends, stops advancing, reaches the page limit or uses up `budget` bytes.
   * With `unknown`, a meeting whose notes Granola did not find records a Granola failure as no meeting instead of
   * stopping the export.
   */
  transcript(meetingID: string, budget: number, unknown?: boolean): Promise<Transcript & { readonly bytes: number }>
  /** Whether Granola said, or showed by leaving out the tool, that the user's plan does not include transcripts. */
  transcriptsBlocked(): boolean
}

/** Rendered bytes of one transcript paragraph, including the blank line that separates it from the next. */
const paragraphBytes = (line: string) => Buffer.byteLength(line) + 2

/**
 * Checks that every tool the export will need is available before anything is written or asked, then pages through
 * Granola's answers. A missing transcript tool means the plan does not include transcripts; a missing notes tool is
 * UNAVAILABLE.
 */
export async function connect(read: Read, has: (tool: string) => Promise<boolean>, names: readonly string[], signal: AbortSignal, limits: Limits): Promise<Reader> {
  let blocked = false
  for (const name of names) {
    if (await has(name)) continue
    if (name === TRANSCRIPT_TOOL) blocked = true
    else {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `Granola does not offer ${name} for this account`,
        next: "The Granola plan may not include it; check the plugin's status or the account's Granola plan.",
      })
    }
  }

  async function call(name: string, input: Record<string, unknown>): Promise<{ readonly output?: unknown; readonly content?: unknown }> {
    signal.throwIfAborted()
    return read(name, input)
  }

  async function pages(meetingID: string, budget: number): Promise<Transcript & { readonly bytes: number }> {
    const lines: string[] = []
    let bytes = 0
    let title: string | undefined
    let offset = 0
    let joinNext = false
    let previous: { readonly start: number; readonly text: string; readonly verified: boolean } | undefined
    const finish = (end: TranscriptEnd) => ({ lines, end, bytes, ...(title ? { title } : {}) })
    for (let page = 0; page < limits.maxPages; page++) {
      const requestOffset = offset
      const result = readPage(await call(TRANSCRIPT_TOOL, { meeting_id: meetingID, offset: requestOffset, max_chars: limits.pageChars }))
      if (result.meetingId !== undefined && result.meetingId !== meetingID) return finish({ kind: "incomplete" })
      if (!result.offsetInvalid && result.offset !== undefined && result.offset !== requestOffset) return finish({ kind: "incomplete" })
      title ??= result.title
      if (result.text === null) return finish(lines.length ? { kind: "incomplete" } : { kind: "unavailable", reason: result.unavailable! })
      const verified = result.meetingId === meetingID && !result.offsetInvalid && result.offset === requestOffset
      let pageText = result.text
      if (previous !== undefined && previous.verified && verified) {
        pageText = removeVerifiedOverlap(previous, pageText, requestOffset)
      }
      const startsWithBoundary = /^[^\S\r\n]*\r?\n/.test(pageText)
      const incoming = pageText.split(/\r?\n/).filter((line) => line.trim() !== "")
      if (joinNext && !startsWithBoundary && incoming.length > 0 && lines.length > 0) {
        const last = lines.pop()!
        bytes -= paragraphBytes(last)
        incoming[0] = last + incoming[0]
      }
      for (const line of incoming) {
        if (bytes + paragraphBytes(line) > budget) return finish({ kind: "size-limit" })
        lines.push(line)
        bytes += paragraphBytes(line)
      }
      previous = { start: requestOffset, text: result.text, verified }
      if (result.nextInvalid || result.offsetInvalid) return finish({ kind: "incomplete" })
      if (result.next === undefined) return finish({ kind: "complete" })
      if (result.next <= requestOffset) return finish({ kind: "incomplete" })
      offset = result.next
      joinNext = result.endsMidUtterance
    }
    return finish({ kind: "incomplete" })
  }

  const notOnPlan = { lines: [], end: { kind: "unavailable" as const, reason: NOT_ON_PLAN }, bytes: 0 }

  return {
    async notes(meetingID) {
      try {
        return readNotes((await call("get_meetings", { meeting_ids: [meetingID] })).output)
      } catch (error) {
        throw error instanceof SourceError ? readFailed("notes", meetingID, error.what) : error
      }
    },

    async transcript(meetingID, budget, unknown = false) {
      if (blocked) return notOnPlan
      try {
        return await pages(meetingID, budget)
      } catch (error) {
        if (!(error instanceof SourceError)) throw error
        if (PLAN_REFUSAL.test(error.what)) {
          blocked = true
          return notOnPlan
        }
        if (unknown) return { lines: [], end: { kind: "unavailable", reason: "meeting_not_found" }, bytes: 0 }
        throw readFailed("transcript", meetingID, error.what)
      }
    },

    transcriptsBlocked: () => blocked,
  }
}

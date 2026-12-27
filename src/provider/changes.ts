/**
 * What Granola's write tools answer.
 *
 * Each write answers a JSON object whose `outcome` word says what happened (`created`, `added`, `already_in_folder`,
 * `already_exists`, `already_imported`, `not_in_folder`, `removed`, `updated`, `unchanged`, `started`) and whose IDs
 * name the note or folder it made. This module reads those
 * facts and nothing else: no note text, title or summary from a write answer reaches a method's output. An explicit
 * failure word is a failure, an unknown or unreadable word is uncertain, and neither is ever retried.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { resultText } from "./granola.ts"

/** The facts a write answer carries: a word, the identifiers the change made, and a note's link. */
export interface WriteFacts {
  readonly outcome: string
  readonly meetingID?: string
  readonly folderID?: string
  readonly newID?: string
  readonly uploadID?: string
  readonly url?: string
}

/** A word or an identifier, as Granola writes one: no whitespace, no markup, no control characters. */
const WORD = /^[a-z][a-z0-9_]{0,63}$/
const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,200}$/

/** The observed outcome words that prove something changed. */
const CHANGED_OUTCOMES: ReadonlySet<string> = new Set([
  "created",
  "added",
  "removed",
  "updated",
  "started",
  "completed",
  "deleted",
  "moved",
  "renamed",
  "generated",
])

/** The outcome words that prove the provider made no change. */
const UNCHANGED_OUTCOMES: ReadonlySet<string> = new Set([
  "unchanged",
  "already_in_folder",
  "already_exists",
  "already_imported",
  "not_in_folder",
])

/** The outcome words that explicitly report a failed write. */
const FAILED_OUTCOMES: ReadonlySet<string> = new Set([
  "error",
  "failed",
  "failure",
  "denied",
  "rejected",
  "refused",
  "invalid",
  "not_found",
])

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** The answer as an object: its output when that is one, else the JSON text it sent. */
function objectOf(result: { readonly output?: unknown; readonly content?: unknown }): Record<string, unknown> | undefined {
  if (record(result.output)) return result.output
  const text = resultText(result).trim()
  if (!text.startsWith("{")) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return record(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const word = (value: unknown): string | undefined => (typeof value === "string" && WORD.test(value) ? value : undefined)
const identifier = (value: unknown): string | undefined => (typeof value === "string" && IDENTIFIER.test(value) ? value : undefined)

/** An https link without credentials and without whitespace, or nothing. */
function safeNoteURL(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || /\s/.test(value)) return undefined
  try {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

/**
 * A write answer that cannot be read is not a success: the provider may have acted before answering badly, so the
 * outcome is uncertain and the plan stays spent rather than replaying the write.
 */
function uncertainWrite(): SourceError {
  return new SourceError({
    code: "PLAN_USED",
    what: "Granola's write answered without a readable outcome, so the outcome is uncertain and the change may or may not have happened",
    next: "Check the change in Granola before any new attempt; this plan cannot be replayed or retried.",
  })
}

/** A provider answer that explicitly reported a failed write: a failure, never an uncertain outcome. */
function failedWrite(outcome: string): SourceError {
  return new SourceError({
    code: "PLAN_USED",
    what: `Granola reported the write failed with outcome ${outcome}, so the change was not made`,
    next: "Check the request and the account in Granola before planning a new change; this plan cannot be replayed or retried.",
  })
}

/** Tools that can change or send provider state; a thrown call to one is an uncertain write, never a safe retry. */
const WRITE_TOOLS: ReadonlySet<string> = new Set([
  "update_private_notes",
  "create_meeting_note_from_transcript",
  "update_meeting_title",
  "generate_summary",
  "create_folder",
  "update_folder",
  "update_summary",
  "add_note_to_folder",
  "remove_note_from_folder",
  "give_feedback",
])

/** Whether a provider tool may have changed or sent something before it threw. */
export function isWriteTool(tool: string): boolean {
  return WRITE_TOOLS.has(tool)
}

/**
 * The outcome word, identifiers and link a write answer names. Granola's tools write the word under `outcome` on a
 * create or a folder change and under `status` on a rename or a notes update, so both are read, `outcome` first. A
 * missing or malformed outcome refuses the commit as an uncertain write; every absent optional fact stays absent.
 */
export function writeFacts(result: { readonly output?: unknown; readonly content?: unknown }): WriteFacts {
  const answer = objectOf(result)
  if (answer === undefined) throw uncertainWrite()
  const rawOutcome = answer["outcome"] !== undefined ? answer["outcome"] : answer["status"]
  const outcome = word(rawOutcome)
  if (outcome === undefined) throw uncertainWrite()
  if (FAILED_OUTCOMES.has(outcome)) throw failedWrite(outcome)
  if (!CHANGED_OUTCOMES.has(outcome) && !UNCHANGED_OUTCOMES.has(outcome)) throw uncertainWrite()
  const meetingID = identifier(answer["meeting_id"])
  const folderID = identifier(answer["folder_id"])
  const newID = identifier(answer["id"])
  const uploadID = identifier(answer["upload_id"])
  const url = safeNoteURL(answer["url"])
  return {
    outcome,
    ...(meetingID === undefined ? {} : { meetingID }),
    ...(folderID === undefined ? {} : { folderID }),
    ...(newID === undefined ? {} : { newID }),
    ...(uploadID === undefined ? {} : { uploadID }),
    ...(url === undefined ? {} : { url }),
  }
}

/** Whether the outcome word the provider answered is one that says something actually changed. */
export function changedOutcome(outcome: string): boolean {
  return CHANGED_OUTCOMES.has(outcome)
}

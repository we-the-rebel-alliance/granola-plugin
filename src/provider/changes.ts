/**
 * What Granola's write tools answer.
 *
 * Each write answers a JSON object whose `outcome` word says what happened (`created`, `added`, `already_in_folder`,
 * `removed`, `updated`, `unchanged`) and whose IDs name the note or folder it made. This module reads those facts and
 * nothing else: no note text, title or summary from a write answer reaches a method's output, and an outcome that is
 * not a plain lowercase word is left out rather than repeated.
 */
import { resultText } from "./granola.ts"

/** The facts a write answer may carry: a word, the identifiers the change made, and a note's link. */
interface WriteFacts {
  readonly outcome?: string
  readonly meetingID?: string
  readonly folderID?: string
  readonly newID?: string
  readonly uploadID?: string
  readonly url?: string
}

/** A word or an identifier, as Granola writes one: no whitespace, no markup, no control characters. */
const WORD = /^[a-z][a-z0-9_]{0,63}$/
const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,200}$/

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
 * The outcome word, identifiers and link a write answer names; every absent field stays absent. Granola's tools write
 * the word under `outcome` on a create or a folder change and under `status` on a rename or a notes update, so both
 * are read, `outcome` first.
 */
export function writeFacts(result: { readonly output?: unknown; readonly content?: unknown }): WriteFacts {
  const answer = objectOf(result)
  if (answer === undefined) return {}
  const outcome = word(answer.outcome) ?? word(answer.status)
  const meetingID = identifier(answer.meeting_id)
  const folderID = identifier(answer.folder_id)
  const newID = identifier(answer.id)
  const uploadID = identifier(answer.upload_id)
  const url = safeNoteURL(answer.url)
  return {
    ...(outcome === undefined ? {} : { outcome }),
    ...(meetingID === undefined ? {} : { meetingID }),
    ...(folderID === undefined ? {} : { folderID }),
    ...(newID === undefined ? {} : { newID }),
    ...(uploadID === undefined ? {} : { uploadID }),
    ...(url === undefined ? {} : { url }),
  }
}

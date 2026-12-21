/**
 * The requests the seven Granola writes share: one note's reference, one folder's reference, a person's text, and the
 * refusals each earns.
 *
 * Every request is checked twice. The host's schema check runs first for an agent's tool call; this module checks
 * again, because a preview must refuse a request it cannot describe, and because the commit reads its request from
 * the plan rather than from the caller. Nothing here calls Granola: a preview writes nothing at all.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

/** The most characters Granola takes for a note ID or a public note ID. */
const NOTE_MAX = 200

/** A one-line value's control characters: every control character, and the two line separators. */
const CONTROL = /[\p{Cc}\u2028\u2029]/gu

/** The two characters a person's text keeps: a newline separates a transcript's utterances, a tab indents a list. */
const KEPT = new Set(["\n", "\t"])

/**
 * A person's text keeps its newlines and tabs. A transcript is one utterance per line and a note is Markdown, so a
 * cleanup that dropped a newline or a tab would silently join every line. Every other control character, and the two
 * line separators, are removed; a carriage return has become a newline before this runs.
 */
function stripControls(text: string): string {
  let kept = ""
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f)
    if (!control || KEPT.has(character)) kept += character
  }
  return kept.replace(/[\u2028\u2029]/gu, "")
}

/** A request the preview's own checks refuse, beyond the method's JSON Schema. */
export function invalidRequest(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

/** The fields one request may carry, checked against the method's own set. */
export function extraFields(input: Readonly<Record<string, unknown>>, allowed: readonly string[]): string[] {
  return Object.keys(input).filter((key) => !allowed.includes(key))
}

/** A meeting or note reference: a UUID, a public note ID (`not_…`), or a note link Granola wrote. */
export function noteReference(value: unknown, field = "meeting_id"): string {
  const ref = typeof value === "string" ? value.trim() : ""
  if (ref === "" || ref.length > NOTE_MAX || /\p{Cc}/u.test(ref) || /\s/.test(ref)) {
    throw invalidRequest(
      `${field} is not a meeting ID, a public note ID or a note link`,
      "Pass a meeting ID from Granola's meeting tools, such as a UUID, not_… or https://notes.granola.ai/d/… link.",
    )
  }
  return ref
}

/** A folder reference: a folder UUID or a public folder ID (`fol_…`). */
export function folderReference(value: unknown, field = "folder_id"): string {
  const ref = typeof value === "string" ? value.trim() : ""
  if (ref === "" || ref.length > NOTE_MAX || /\p{Cc}/u.test(ref) || /\s/.test(ref)) {
    throw invalidRequest(`${field} is not a folder ID`, "Pass a folder UUID or a public fol_… ID from list_meeting_folders.")
  }
  return ref
}

/** A title: 1 to a bounded length, one line, no control characters. */
export function titleText(value: unknown, max: number, field = "title"): string {
  const text = typeof value === "string" ? value.replace(CONTROL, " ").replace(/\s+/g, " ").trim() : ""
  if (text === "") throw invalidRequest(`${field} is empty`, `Pass a ${field} of 1 to ${max} characters.`)
  if (text.length > max) {
    throw invalidRequest(`${field} is ${text.length} characters, over ${max}`, `Shorten the ${field} to at most ${max} characters.`)
  }
  return text
}

/**
 * A person's text: its length is checked and its characters are kept as written except for the control characters that
 * would corrupt a line. Newlines and tabs survive, so a transcript keeps one utterance per line and a Markdown note
 * keeps its paragraphs and its bullets.
 */
export function prose(value: unknown, max: number, field: string): string {
  const text = typeof value === "string" ? stripControls(value.replace(/\r\n/g, "\n").replace(/\r/g, "\n")) : ""
  const trimmed = text.trim()
  if (trimmed === "") throw invalidRequest(`${field} is empty`, `Pass ${field} of 1 to ${max} characters.`)
  if (text.length > max) {
    throw invalidRequest(`${field} is ${text.length} characters, over ${max}`, `Send less text, at most ${max} characters in one ${field}.`)
  }
  return text
}

/** Whether a value is one of a closed list of words. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw invalidRequest(`${field} is not one of ${allowed.join(", ")}`, `Pass ${field} as one of ${allowed.join(", ")}.`)
  }
  return value as T
}

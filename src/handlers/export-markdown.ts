/**
 * `plan_export_markdown` and `export_markdown`: preview and commit one Markdown export of notes, transcripts or both
 * for 1 to 20 meetings in the export folder.
 *
 * The preview is a read: it reads the documented account answer for the account, checks the request and the path,
 * binds the observed owner in the plan, and answers the file the commit will write; it reads no meeting and writes
 * nothing. The commit re-reads the owner, then reads the meetings from the plan's own request and time and writes the
 * file. `overwrite` defaults to false, and the access rule is the confirmation for the commit.
 * The local file is the plugin's only own write.
 */
import { join } from "node:path"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { connect, NOT_ON_PLAN } from "../provider/transcript.ts"
import { BINDING_SCHEMA, bindingFor, plannedCall, recheckBinding, type PlanBinding } from "./actions.ts"
import { defaultName, exportPath, errorCode, preflight, prepare } from "../export/paths.ts"
import { exists, invalidInput, invalidPath, tooLarge, writeFailed } from "../export/errors.ts"
import { MarkdownExportRefusal, writeMarkdownExport } from "../export/write.ts"
import { oneLine, renderDocument, type Content, type Meeting, type Notes, type Transcript } from "../export/render.ts"
import type { HandlerRuntime } from "./index.ts"

const CONTENT = ["notes", "transcript", "both"] as const
const MAX_MEETINGS = 20
/** A generous cap for 20 long meetings; transcripts stop at it with a visible note. */
const LIMITS = { maxBytes: 8 * 1024 * 1024, maxPages: 200, pageChars: 80_000 }
const TRANSCRIPT_MARGIN = 4096
const CUT: Transcript = { lines: [], end: { kind: "size-limit" } }

const EXPORT_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_ids", "content"],
  properties: {
    meeting_ids: {
      title: "Meeting IDs",
      type: "array",
      minItems: 1,
      maxItems: MAX_MEETINGS,
      items: { type: "string", minLength: 1, maxLength: 200 },
      description: "Granola meeting IDs or public note IDs, from Granola's meeting tools or note links. The file keeps this order.",
    },
    content: {
      title: "Content",
      type: "string",
      enum: CONTENT,
      description: "notes: the user's notes, Granola's AI summary and attendees; transcript: the verbatim transcript; both: notes, then transcript.",
    },
    path: {
      title: "File path",
      type: "string",
      minLength: 1,
      maxLength: 512,
      description: "File path relative to the export folder, such as `meetings/weekly-sync.md`. Missing folders are created and `.md` is added when absent. Default: a new file name with the date and time.",
    },
    overwrite: {
      title: "Overwrite",
      type: "boolean",
      default: false,
      description: "Replace an existing file at path. Ask the user first.",
    },
  },
} as const

const EXPORT_OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: {
    path: { title: "File path", type: "string", description: "Absolute path of the file the preview will write, or the written file." },
    bytes: { title: "Size in bytes", type: "integer", minimum: 0 },
    sha256: { title: "SHA-256", type: "string", pattern: "^[0-9a-f]{64}$" },
    meeting_ids: { title: "Meeting IDs", type: "array", items: { type: "string", minLength: 1, maxLength: 200 } },
    content: { title: "Content", type: "string", enum: CONTENT },
    overwrite: { title: "Overwrite", type: "boolean" },
  },
} as const

/** A commit takes only the planId its preview answered; the register checks it. */
const COMMIT_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["planId"],
  properties: { planId: { type: "string", minLength: 1 } },
} as const

/** The preview's answer: the plan shape, its output, and the private request the commit reads from `call.plan`. */
const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request", "retrievedAt", "binding"],
  properties: {
    method: { type: "string", const: "export_markdown" },
    account: { type: "string" },
    output: EXPORT_OUTPUT,
    changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: "untrusted" },
    request: EXPORT_INPUT,
    retrievedAt: { type: "integer", minimum: 0 },
    binding: BINDING_SCHEMA,
  },
} as const

/** The commit's answer: the action's output and the contract's untrusted mark, as `act` checks it. */
const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["output", "trust"],
  properties: { output: EXPORT_OUTPUT, trust: { type: "string", const: "untrusted" } },
} as const

interface ExportRequest {
  readonly meetingIDs: readonly string[]
  readonly content: Content
  readonly path?: string
  readonly overwrite: boolean
}

/** What the preview keeps for its commit: the request, the preview time and the observed owner binding. */
interface ExportPlan {
  readonly request: ExportRequest
  readonly retrievedAt: number
  readonly binding: PlanBinding
}

/** The handler's own check, for a caller the host's schema validation did not run for. */
function parseRequest(raw: unknown): ExportRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalidInput("must be an object", "Pass meeting_ids and content.")
  const input = raw as Record<string, unknown>
  const unknown = Object.keys(input).find((key) => !Object.hasOwn(EXPORT_INPUT.properties, key))
  if (unknown !== undefined) throw invalidInput(`has the unsupported field ${unknown}`, "Pass only meeting_ids, content, path and overwrite.")
  const ids = input["meeting_ids"]
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_MEETINGS) throw invalidInput(`needs 1 to ${MAX_MEETINGS} meeting_ids`, "Pass meeting_ids, 1 to 20 IDs.")
  if (ids.some((id) => typeof id !== "string" || !id.trim() || id.length > 200 || /\p{Cc}/u.test(id))) {
    throw invalidInput("has a meeting ID that is empty, too long or not text", "Pass meeting IDs as text of at most 200 characters.")
  }
  if (!CONTENT.includes(input["content"] as Content)) throw invalidInput("needs content: notes, transcript or both", "Pass content as notes, transcript or both.")
  if (input["path"] !== undefined && (typeof input["path"] !== "string" || !input["path"] || input["path"].length > 512)) {
    throw invalidInput("has a path that is empty, too long or not text", "Pass path as a relative path of at most 512 characters, or leave it out.")
  }
  if (input["overwrite"] !== undefined && typeof input["overwrite"] !== "boolean") {
    throw invalidInput("needs overwrite to be true or false", "Pass overwrite as true or false, or leave it out.")
  }
  return {
    meetingIDs: [...new Set(ids as string[])],
    content: input["content"] as Content,
    ...(input["path"] !== undefined ? { path: input["path"] as string } : {}),
    overwrite: input["overwrite"] === true,
  }
}

/** The plan the register kept for a commit, checked again here so a direct call cannot forge or cross one. */
function parsePlan(call: MethodCall): ExportPlan {
  const invalid = (what: string): never => {
    throw new SourceError({
      code: "PLAN_INVALID",
      what,
      next: "Preview the export again with plan_export_markdown, then commit the planId it answers.",
    })
  }
  let planned: ReturnType<typeof plannedCall>
  try {
    planned = plannedCall(call, "export_markdown")
  } catch (error) {
    if (error instanceof SourceError) throw error
    return invalid("the commit carries no export plan")
  }
  const retrievedAt = planned.plan["retrievedAt"]
  if (typeof retrievedAt !== "number" || !Number.isSafeInteger(retrievedAt) || retrievedAt < 0) return invalid("the export plan has no valid preview time")
  try {
    return { request: parseRequest(planned.request), retrievedAt, binding: planned.binding }
  } catch {
    return invalid("the export plan carries no valid request")
  }
}

const FILESYSTEM: Record<string, string> = {
  EACCES: "permission denied",
  EPERM: "permission denied",
  ENOSPC: "the disk is full",
  EDQUOT: "the disk quota is used up",
  EROFS: "the disk is read-only",
  ENAMETOOLONG: "the path is too long",
  ENOTDIR: "a part of the path is a file, not a folder",
  EXDEV: "the folder does not support an atomic write",
  ENOTSUP: "the folder does not support an atomic write",
  ENOENT: "a folder disappeared during the write",
}

/** Writer and filesystem failures as export refusals; cancellation and unexpected errors pass through. */
function writeProblem(error: unknown, relative: string, maxBytes: number): unknown {
  if (error instanceof SourceError) return error
  if (error instanceof MarkdownExportRefusal) {
    switch (error.reason) {
      case "outside":
        return invalidPath(relative, "leaves the export folder")
      case "link":
        return invalidPath(relative, "goes through a link")
      case "not-a-file":
        return invalidPath(relative, "goes through or names something that is not a regular file or folder")
      case "changed":
        return writeFailed(relative, "the export folder changed during the write")
      case "too-large":
        return tooLarge(maxBytes)
    }
  }
  const code = errorCode(error)
  if (code === "EEXIST") return exists(relative)
  if (code && code !== "ABORT_ERR") return writeFailed(relative, FILESYSTEM[code] ?? `the system reported ${code}`)
  return error
}

/** Read the meetings and render the document the commit writes. */
async function renderExport(runtime: HandlerRuntime, request: ExportRequest, now: Date, call: MethodCall): Promise<string> {
  const names = [...(request.content === "transcript" ? [] : ["get_meetings"]), ...(request.content === "notes" ? [] : ["get_meeting_transcript"])]
  const reader = await connect(
    runtime.provider.reader(call, call.account),
    (tool) => runtime.provider.has(call.account, tool),
    names,
    call.signal,
    LIMITS,
  )

  const notes = new Map<string, Notes>()
  const readAllNotes = async () => {
    for (const id of request.meetingIDs) notes.set(id, await reader.notes(id))
  }
  if (request.content !== "transcript") await readAllNotes()
  const transcripts = request.content !== "notes"
  let content = request.content
  const document = (meetings: readonly Meeting[]) => renderDocument({ content, retrievedAt: now, meetings, maxBytes: LIMITS.maxBytes })
  const meeting = (id: string, transcript?: Transcript): Meeting => ({ id, ...(notes.has(id) ? { notes: notes.get(id)! } : {}), ...(transcript ? { transcript } : {}) })

  // Everything but the transcript lines, measured as rendered; the lines then share what is left.
  const scaffold = Buffer.byteLength(document(request.meetingIDs.map((id) => meeting(id, transcripts ? CUT : undefined))))
  let remaining = LIMITS.maxBytes - scaffold - (transcripts ? TRANSCRIPT_MARGIN * request.meetingIDs.length : 0)
  if (remaining < 0) throw tooLarge(LIMITS.maxBytes)
  const meetings: Meeting[] = []
  for (const id of request.meetingIDs) {
    if (!transcripts) {
      meetings.push(meeting(id))
      continue
    }
    const transcript = remaining > 0 ? await reader.transcript(id, remaining, notes.get(id)?.missing) : { ...CUT, bytes: 0 }
    // Once the limit cuts a transcript, later ones are left out whole rather than squeezed into what is left.
    remaining = transcript.end.kind === "size-limit" ? 0 : remaining - transcript.bytes
    meetings.push(meeting(id, transcript))
  }
  if (request.content === "transcript" && reader.transcriptsBlocked()) {
    // Without transcripts on the user's plan, a transcript export holds the notes, with each meeting saying why.
    await readAllNotes()
    content = "both"
    meetings.splice(0, meetings.length, ...request.meetingIDs.map((id) => meeting(id, { lines: [], end: { kind: "unavailable", reason: NOT_ON_PLAN } })))
  }
  return document(meetings)
}

/** The path relative to the export folder, or the refusal the request earns before anything is read. */
function partsOf(request: ExportRequest, now: Date): string[] {
  return exportPath(request.path ?? defaultName(request.content, now))
}

/** The path the preview shows, before the commit creates any missing folder. */
function previewPath(runtime: HandlerRuntime, parts: readonly string[]): string {
  return join(runtime.exportDirectory, ...parts)
}

/** `plan_export_markdown`: check the request and the path and answer the file the commit will write. It writes nothing. */
export function planExportMarkdownHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview exporting 1 to 20 Granola meetings as one Markdown file in the export folder. Inputs: meeting_ids, content (notes, transcript or both), optional relative path and overwrite. Reads only account info and writes nothing. Commit with export_markdown and its planId.",
    input: EXPORT_INPUT,
    output: PLAN_ANSWER,
    async run(input, call) {
      const now = new Date(runtime.clock())
      const request = parseRequest(input)
      const parts = partsOf(request, now)
      const relative = parts.join("/")
      try {
        await preflight(runtime.exportDirectory, parts, request.overwrite)
      } catch (error) {
        throw writeProblem(error, relative, LIMITS.maxBytes)
      }
      const path = previewPath(runtime, parts)
      const binding = await bindingFor(runtime, call)
      return {
        method: "export_markdown",
        account: binding.account,
        output: {
          path,
          meeting_ids: [...request.meetingIDs],
          content: request.content,
          overwrite: request.overwrite,
        },
        changes: [oneLine(`Write ${path}${request.overwrite ? ", replacing it if it exists" : ""}`, 500)],
        trust: "untrusted",
        request: {
          meeting_ids: [...request.meetingIDs],
          content: request.content,
          ...(request.path === undefined ? {} : { path: request.path }),
          overwrite: request.overwrite,
        },
        retrievedAt: now.getTime(),
        binding,
      }
    },
  }
}

/** `export_markdown`: commit one export plan, reading the meetings and writing the file its preview named. */
export function exportMarkdownHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_export_markdown preview exactly as reviewed. Input: planId only. Reads the meetings, writes the Markdown file in the export folder and returns its path, bytes and SHA-256 checksum.",
    input: COMMIT_INPUT,
    output: COMMIT_ANSWER,
    async run(_input, call) {
      const plan = parsePlan(call)
      await recheckBinding(runtime, call, plan.binding)
      const now = new Date(plan.retrievedAt)
      const request = plan.request
      const parts = partsOf(request, now)
      const relative = parts.join("/")
      try {
        await preflight(runtime.exportDirectory, parts, request.overwrite)
      } catch (error) {
        throw writeProblem(error, relative, LIMITS.maxBytes)
      }
      const markdown = await renderExport(runtime, request, now, call)
      try {
        call.signal.throwIfAborted()
        const target = await prepare(runtime.exportDirectory, parts)
        const written = await writeMarkdownExport({
          destination: target.destination,
          markdown,
          allowedRoots: [target.root],
          maxBytes: LIMITS.maxBytes,
          overwrite: request.overwrite,
          signal: call.signal,
        })
        return { output: { path: written.path, bytes: written.bytes, sha256: written.sha256 }, trust: "untrusted" }
      } catch (error) {
        throw writeProblem(error, relative, LIMITS.maxBytes)
      }
    },
  }
}

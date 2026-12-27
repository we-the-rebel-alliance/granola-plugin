/**
 * `plan_note_create` and `commit_note_create`: preview and commit a private meeting note made from transcript text.
 *
 * The preview writes nothing and reads only the documented account answer for the account. It checks the title, the
 * start, the transcript's shape and the attendees, binds the observed owner in the plan, and answers the note a person
 * will create. The commit takes only the `planId`, re-reads the owner, runs `create_meeting_note_from_transcript` for
 * the account its plan was made for, and tells every app the meetings source changed.
 *
 * The transcript is bounded at 40,000 characters rather than Granola's 200,000, because the plan the host keeps holds
 * 64 KB: a longer transcript is sent in parts, each part its own preview and commit.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, BINDING_SCHEMA, bindingFor, checkBudget, commitAnswer, planAnswer, UNTRUSTED, verifiedPlan } from "./actions.ts"
import { extraFields, invalidRequest, prose, titleText } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const TITLE_MAX = 1_000
const TRANSCRIPT_MAX = 40_000
const NAME_MAX = 1_000
const ATTENDEES_MAX = 500
const PLATFORM_MAX = 100
const TYPE_MAX = 100
const ALLOWED = ["title", "meeting_started_at", "transcript", "meeting_ended_at", "upload_id", "more_parts", "meeting_platform", "transcript_type", "attendees", "source", "allow_duplicate"] as const

/** ISO 8601 with a timezone offset or Z: Granola keeps the offset as the meeting's instant. */
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

/**
 * An address as Granola writes one: no leading, trailing or consecutive dots in the local part, and at most 320
 * characters. A name-only attendee is allowed, so this only refuses an address that would be wrong to send.
 */
const EMAIL = /^[A-Za-z0-9_'+-]+(?:\.[A-Za-z0-9_'+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/

/** One attendee the note names. */
interface Attendee {
  readonly email?: string
  readonly name?: string
}

/** The request the preview checks and the commit runs. */
interface NoteCreateRequest {
  readonly title?: string
  readonly startedAt?: string
  readonly endedAt?: string
  readonly transcript: string
  readonly uploadID?: string
  readonly moreParts?: boolean
  readonly platform?: string
  readonly transcriptType?: string
  readonly attendees: readonly Attendee[]
  readonly source?: { readonly app: string; readonly meetingID: string }
  readonly allowDuplicate?: boolean
}

const ATTENDEE_INPUT = {
  type: "object",
  additionalProperties: false,
  properties: {
    email: { title: "Email", type: "string", maxLength: 320, description: "The attendee's address; only attendees with one are added to the note. Never guess it from a name." },
    name: { title: "Name", type: "string", minLength: 1, maxLength: NAME_MAX, description: "The attendee's name, as the source writes it." },
  },
} as const

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["transcript"],
  properties: {
    title: { title: "Title", type: "string", minLength: 1, maxLength: TITLE_MAX, description: "The meeting's title. Required for a whole transcript and for the first part." },
    meeting_started_at: { title: "Started at", type: "string", maxLength: 64, description: "When the meeting started, ISO 8601 with an offset or Z. Required for a whole transcript and for the first part; never guess it." },
    transcript: { title: "Transcript", type: "string", minLength: 1, maxLength: TRANSCRIPT_MAX, description: "One utterance per line, as `Speaker name [mm:ss]: text`, copied word for word. Granola writes the summary in the background." },
    meeting_ended_at: { title: "Ended at", type: "string", maxLength: 64, description: "When the meeting ended, in the same format, if known. Must be after the start." },
    upload_id: { title: "Upload", type: "string", minLength: 1, maxLength: 200, description: "Only for the second and later parts: the upload_id the first part's commit answered." },
    more_parts: { title: "More parts follow", type: "boolean", default: false, description: "true while later parts of this transcript follow; Granola waits for the last part before writing the summary." },
    meeting_platform: { title: "Platform", type: "string", minLength: 1, maxLength: PLATFORM_MAX, description: "Where the meeting took place, when the source says, such as Google Meet, Zoom or in person." },
    transcript_type: { title: "Recording kind", type: "string", minLength: 1, maxLength: TYPE_MAX, description: "meeting, voice_memo or media, when clear from the source." },
    attendees: { title: "Attendees", type: "array", maxItems: ATTENDEES_MAX, items: ATTENDEE_INPUT, description: "Source attendees; only those with an address are added to the note." },
    source: {
      title: "Source",
      type: "object",
      additionalProperties: false,
      required: ["app", "meeting_id"],
      properties: {
        app: { title: "Source app", type: "string", minLength: 1, maxLength: 40, description: "The app the transcript came from, lowercase, such as `wispr`." },
        meeting_id: { title: "Source meeting", type: "string", minLength: 1, maxLength: 200, description: "That app's own ID for the meeting; a retry with the same source returns the same note." },
      },
      description: "The app and its own ID, only when both are known. Never invent them; an invented source makes a second note.",
    },
    allow_duplicate: { title: "Allow a duplicate", type: "boolean", default: false, description: "Set only after the user confirms a separate note is wanted when Granola already has a matching one." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "transcript_chars", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    url: { title: "Note link", type: "string" },
    title: { title: "Title", type: "string" },
    transcript_chars: { title: "Transcript characters", type: "integer", minimum: 1 },
    upload_id: { title: "Upload", type: "string" },
    more_parts: { title: "More parts follow", type: "boolean" },
    allow_duplicate: { title: "Allow a duplicate", type: "boolean" },
    attendees: { title: "Attendees", type: "array", items: { type: "string" } },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request", "binding"],
  properties: {
    method: { type: "string", const: "commit_note_create" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 8, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: UNTRUSTED },
    request: INPUT,
    binding: BINDING_SCHEMA,
  },
} as const

const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["account", "output", "trust"],
  properties: { account: { type: "string" }, output: OUTPUT, trust: { type: "string", const: UNTRUSTED } },
} as const

function instant(value: unknown, field: string): string {
  const text = typeof value === "string" ? value.trim() : ""
  if (!ISO.test(text) || !Number.isFinite(Date.parse(text))) {
    throw invalidRequest(`${field} is not an ISO date-time with a zone`, `Pass ${field} as ISO 8601 with an offset or Z, such as 2026-10-01T09:30:00Z.`)
  }
  return text
}

function attendeeOf(raw: unknown, where: string): Attendee {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw invalidRequest(`${where} is not an object`, "Pass each attendee as { email } or { name }.")
  }
  const input = raw as Record<string, unknown>
  const extra = extraFields(input, ["email", "name"])
  if (extra.length > 0) throw invalidRequest(`${where} carries ${extra.join(", ")}`, "Pass each attendee only an email and a name.")
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : undefined
  const name = typeof input.name === "string" ? titleText(input.name, NAME_MAX, `${where}.name`) : undefined
  if (email === undefined && name === undefined) {
    throw invalidRequest(`${where} has neither an email nor a name`, "Give each attendee an email, a name, or both.")
  }
  if (email !== undefined && (email.length > 320 || !EMAIL.test(email))) {
    throw invalidRequest(`${where}.email is not an address`, "Give the attendee's address as the source writes it, or leave the email out.")
  }
  return { ...(email === undefined ? {} : { email }), ...(name === undefined ? {} : { name }) }
}

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): NoteCreateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only title, meeting_started_at, transcript, meeting_ended_at, upload_id, more_parts, meeting_platform, transcript_type, attendees, source and allow_duplicate.")
  const transcript = prose(raw.transcript, TRANSCRIPT_MAX, "transcript")
  const uploadID = typeof raw.upload_id === "string" ? raw.upload_id.trim() : undefined
  if (uploadID !== undefined && (uploadID === "" || uploadID.length > 200 || /\s/.test(uploadID))) {
    throw invalidRequest("upload_id is empty or too long", "Pass the upload_id the first part's commit answered, or leave it out.")
  }
  const title = raw.title === undefined ? undefined : titleText(raw.title, TITLE_MAX)
  const startedAt = raw.meeting_started_at === undefined ? undefined : instant(raw.meeting_started_at, "meeting_started_at")
  // Granola needs a title and a start for a whole transcript and for a first part, and neither for a later part.
  if (uploadID === undefined) {
    if (title === undefined) throw invalidRequest("title is missing", "Give the meeting a title of 1 to 1000 characters, as the user or the source says it.")
    if (startedAt === undefined) throw invalidRequest("meeting_started_at is missing", "Give when the meeting started, from the source or the user; never guess it.")
  }
  const endedAt = raw.meeting_ended_at === undefined ? undefined : instant(raw.meeting_ended_at, "meeting_ended_at")
  if (endedAt !== undefined && startedAt !== undefined && Date.parse(endedAt) <= Date.parse(startedAt)) {
    throw invalidRequest("meeting_ended_at is not after meeting_started_at", "Give the end after the start, or leave it out.")
  }
  if (raw.more_parts !== undefined && typeof raw.more_parts !== "boolean") {
    throw invalidRequest("more_parts is not true or false", "Pass more_parts as true or false, or leave it out.")
  }
  if (raw.allow_duplicate !== undefined && typeof raw.allow_duplicate !== "boolean") {
    throw invalidRequest("allow_duplicate is not true or false", "Pass allow_duplicate as true or false, or leave it out.")
  }
  const platform = raw.meeting_platform === undefined ? undefined : titleText(raw.meeting_platform, PLATFORM_MAX, "meeting_platform")
  const transcriptType = raw.transcript_type === undefined ? undefined : titleText(raw.transcript_type, TYPE_MAX, "transcript_type")
  const list = raw.attendees
  if (list !== undefined && (!Array.isArray(list) || list.length > ATTENDEES_MAX)) {
    throw invalidRequest(`attendees is not a list of at most ${ATTENDEES_MAX}`, `Pass attendees as at most ${ATTENDEES_MAX} entries.`)
  }
  const attendees = list === undefined ? [] : (list as unknown[]).map((entry, index) => attendeeOf(entry, `attendees[${index}]`))
  const sourceRaw = raw.source
  let source: NoteCreateRequest["source"]
  if (sourceRaw !== undefined) {
    if (typeof sourceRaw !== "object" || sourceRaw === null || Array.isArray(sourceRaw)) {
      throw invalidRequest("source is not an object", "Pass source as { app, meeting_id }, or leave it out.")
    }
    const entry = sourceRaw as Record<string, unknown>
    const stray = extraFields(entry, ["app", "meeting_id"])
    if (stray.length > 0) throw invalidRequest(`source carries ${stray.join(", ")}`, "Pass source only an app and a meeting_id.")
    const app = typeof entry.app === "string" ? entry.app.trim().toLowerCase() : ""
    const meetingID = typeof entry.meeting_id === "string" ? entry.meeting_id.trim() : ""
    if (app === "" || app.length > 40) throw invalidRequest("source.app is empty or too long", "Pass the source app's lowercase name, at most 40 characters.")
    if (meetingID === "" || meetingID.length > 200 || /\s/.test(meetingID)) {
      throw invalidRequest("source.meeting_id is empty or too long", "Pass that app's own ID for the meeting, at most 200 characters.")
    }
    source = { app, meetingID }
  }
  return {
    ...(title === undefined ? {} : { title }),
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    transcript,
    ...(uploadID === undefined ? {} : { uploadID }),
    ...(raw.more_parts === true ? { moreParts: true } : {}),
    ...(platform === undefined ? {} : { platform }),
    ...(transcriptType === undefined ? {} : { transcriptType }),
    attendees,
    ...(source === undefined ? {} : { source }),
    ...(raw.allow_duplicate === true ? { allowDuplicate: true } : {}),
  }
}

/**
 * The request as the plan holds it, and as Granola's input takes it. A later part of a transcript sends only the
 * fields Granola's live contract accepts with an `upload_id`: the part's text, whether more follow, and the end.
 */
function requestBody(request: NoteCreateRequest): Record<string, unknown> {
  if (request.uploadID !== undefined) {
    return {
      upload_id: request.uploadID,
      transcript: request.transcript,
      ...(request.moreParts === undefined ? {} : { more_parts: request.moreParts }),
      ...(request.endedAt === undefined ? {} : { meeting_ended_at: request.endedAt }),
    }
  }
  return {
    ...(request.title === undefined ? {} : { title: request.title }),
    ...(request.startedAt === undefined ? {} : { meeting_started_at: request.startedAt }),
    transcript: request.transcript,
    ...(request.endedAt === undefined ? {} : { meeting_ended_at: request.endedAt }),
    ...(request.moreParts === undefined ? {} : { more_parts: request.moreParts }),
    ...(request.platform === undefined ? {} : { meeting_platform: request.platform }),
    ...(request.transcriptType === undefined ? {} : { transcript_type: request.transcriptType }),
    ...(request.attendees.length === 0
      ? {}
      : { attendees: request.attendees.map((attendee) => ({ ...(attendee.email === undefined ? {} : { email: attendee.email }), ...(attendee.name === undefined ? {} : { name: attendee.name }) })) }),
    ...(request.source === undefined ? {} : { source: { app: request.source.app, meeting_id: request.source.meetingID } }),
    ...(request.allowDuplicate === undefined ? {} : { allow_duplicate: request.allowDuplicate }),
  }
}

/** `plan_note_create`: preview a private note made from transcript text, without creating it. */
export function planNoteCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview creating a private Granola note from transcript text the user has. Input: transcript (max 40,000 chars), title and meeting_started_at, or upload_id for a later part; optional attendees, source, times, platform and flags. Writes nothing. Commit with commit_note_create and its planId.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      const body = requestBody(request)
      checkBudget(body)
      const binding = await bindingFor(runtime, call)
      const spoken = request.transcript.split("\n").filter((line) => line.trim() !== "").length
      const attendeeLabels = request.attendees.map((attendee) => {
        if (attendee.name !== undefined && attendee.email !== undefined) return `${oneLine(attendee.name, 80)} <${oneLine(attendee.email, 120)}>`
        if (attendee.email !== undefined) return oneLine(attendee.email, 120)
        return oneLine(attendee.name ?? "", 80)
      })
      const changes = [
        `Create a private Granola note${request.title === undefined ? "" : ` titled ${oneLine(request.title, 200)}`} from ${request.transcript.length} characters of transcript in ${spoken} lines.`,
        "Granola writes the summary in the background, and the note is readable as soon as it is created.",
      ]
      if (attendeeLabels.length > 0) {
        const shown: string[] = []
        let len = 0
        for (const label of attendeeLabels) {
          const nextLen = len + label.length + (shown.length > 0 ? 2 : 0)
          if (nextLen > 420 && shown.length > 0) break
          shown.push(label)
          len = nextLen
        }
        const rest = attendeeLabels.length - shown.length
        changes.push(`Attendees (${attendeeLabels.length}): ${shown.join(", ")}${rest > 0 ? `, and ${rest} more` : ""}.`)
      }
      if (request.moreParts === true) changes.push("More parts of this transcript follow, so the summary waits for the last part.")
      if (request.allowDuplicate === true) {
        changes.push("allow_duplicate is true: Granola will create a separate note even if a matching note or source already exists.")
      } else if (request.source !== undefined) {
        changes.push(`A retry with the same source (${oneLine(request.source.app, 40)}) returns this note instead of making a second one.`)
      }
      return planAnswer(
        binding,
        "commit_note_create",
        {
          account: binding.account,
          ...(request.title === undefined ? {} : { title: request.title }),
          transcript_chars: request.transcript.length,
          ...(request.uploadID === undefined ? {} : { upload_id: request.uploadID }),
          ...(request.moreParts === undefined ? {} : { more_parts: request.moreParts }),
          ...(request.allowDuplicate === undefined ? {} : { allow_duplicate: request.allowDuplicate }),
          ...(attendeeLabels.length === 0 ? {} : { attendees: attendeeLabels }),
          trust: UNTRUSTED,
        },
        body,
        changes,
      )
    },
  }
}

/** `commit_note_create`: create the planned note with `create_meeting_note_from_transcript`. */
export function commitNoteCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_note_create preview from the same transcript and source, as the plan's account. Input: planId only. Returns the new note's ID, link, upload_id and outcome; emits changed only on an observed change.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = (await verifiedPlan(runtime, call, "commit_note_create", parseRequest)).request
      const facts = writeFacts(await runtime.provider.call(call, call.account, "create_meeting_note_from_transcript", requestBody(request)))
      await announceChanged(call, facts, "note-create")
      // A first part answers the upload_id the caller sends with the next part; a later part names the same one.
      const uploadID = request.moreParts === true ? (facts.uploadID ?? request.uploadID) : request.uploadID
      return commitAnswer(call.account, {
        account: call.account,
        ...(facts.meetingID === undefined ? {} : { meeting_id: facts.meetingID }),
        ...(facts.url === undefined ? {} : { url: facts.url }),
        ...(request.title === undefined ? {} : { title: request.title }),
        transcript_chars: request.transcript.length,
        ...(uploadID === undefined ? {} : { upload_id: uploadID }),
        ...(request.moreParts === undefined ? {} : { more_parts: request.moreParts }),
        outcome: oneLine(facts.outcome, 64),
        trust: UNTRUSTED,
      })
    },
  }
}

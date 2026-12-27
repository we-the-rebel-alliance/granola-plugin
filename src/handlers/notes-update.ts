/**
 * `plan_notes_update` and `commit_notes_update`: preview and commit edits to one meeting's private notes.
 *
 * The preview writes nothing and reads only the documented account answer for the account. It checks the meeting, the
 * purpose and every operation, binds the observed owner in the plan, and answers the edits a person will make:
 * append, prepend or replace, in the order Granola applies them. The commit takes only the `planId`, re-reads the
 * owner, runs `update_private_notes` for the account its plan was made for, and tells every app the meetings source
 * changed.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, BINDING_SCHEMA, bindingFor, checkBudget, commitAnswer, planAnswer, UNTRUSTED, verifiedPlan } from "./actions.ts"
import { extraFields, invalidRequest, noteReference, oneOf, prose } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const PURPOSE = ["prep", "notes"] as const
const OPS = ["append", "prepend", "replace"] as const
const MAX_OPS = 20
const TEXT_MAX = 20_000
const ALLOWED = ["meeting_id", "purpose", "operations"] as const

/** One edit, as the plan holds it for the commit. */
interface NoteOperation {
  readonly op: (typeof OPS)[number]
  readonly text?: string
  readonly oldText?: string
  readonly newText?: string
  readonly replaceAll?: boolean
}

/** The request the preview checks and the commit runs. */
interface NotesUpdateRequest {
  readonly meetingID: string
  readonly purpose: (typeof PURPOSE)[number]
  readonly operations: readonly NoteOperation[]
}

const OPERATION_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["op"],
  properties: {
    op: { title: "Operation", type: "string", enum: OPS, description: "append and prepend add Markdown at the end or the start; replace swaps one block's exact visible text." },
    text: { title: "Text", type: "string", minLength: 1, maxLength: TEXT_MAX, description: "The Markdown to add, for append and prepend." },
    old_text: { title: "Old text", type: "string", minLength: 1, maxLength: TEXT_MAX, description: "The exact visible text to replace, without Markdown markers or line breaks, for replace." },
    new_text: { title: "New text", type: "string", maxLength: TEXT_MAX, description: "The plain replacement text, or an empty string to delete the range, for replace." },
    replace_all: { title: "Replace every match", type: "boolean", default: false, description: "Replace every literal occurrence instead of requiring a unique match, for replace." },
  },
} as const

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "operations"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A Granola meeting UUID, public note ID (not_…) or note link." },
    purpose: { title: "Purpose", type: "string", enum: PURPOSE, default: "prep", description: "prep: background the AI summary leaves out; notes: content the AI summary should reflect." },
    operations: { title: "Edits", type: "array", minItems: 1, maxItems: MAX_OPS, items: OPERATION_INPUT, description: "The edits, applied in order; if any fails, none is saved." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "purpose", "operations", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    purpose: { title: "Purpose", type: "string", enum: PURPOSE },
    operations: { title: "Edits applied", type: "integer", minimum: 1, maximum: MAX_OPS },
    edits: {
      title: "Planned edits",
      type: "array",
      maxItems: MAX_OPS,
      items: OPERATION_INPUT,
    },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request", "binding"],
  properties: {
    method: { type: "string", const: "commit_notes_update" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: MAX_OPS, items: { type: "string", minLength: 1, maxLength: 500 } },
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

function operationOf(raw: unknown, where: string): NoteOperation {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw invalidRequest(`${where} is not an object`, "Pass each edit as { op, text } for append or prepend, or { op, old_text, new_text } for replace.")
  }
  const input = raw as Record<string, unknown>
  const extra = extraFields(input, ["op", "text", "old_text", "new_text", "replace_all"])
  if (extra.length > 0) throw invalidRequest(`${where} carries ${extra.join(", ")}`, "Pass only op, text, old_text, new_text and replace_all.")
  const op = oneOf(input.op, OPS, `${where}.op`)
  if (op !== "replace") {
    if (input.old_text !== undefined || input.new_text !== undefined || input.replace_all === true) {
      throw invalidRequest(`${where} is ${op} and carries a replace field`, "Give append and prepend only text; old_text, new_text and replace_all belong to replace.")
    }
    return { op, text: prose(input.text, TEXT_MAX, `${where}.text`) }
  }
  if (input.text !== undefined) throw invalidRequest(`${where} is replace and carries text`, "Give replace old_text and new_text, not text.")
  const oldText = prose(input.old_text, TEXT_MAX, `${where}.old_text`)
  const newText = input.new_text
  if (typeof newText !== "string" || newText.length > TEXT_MAX) {
    throw invalidRequest(`${where}.new_text is missing or too long`, `Give replace new_text of 0 to ${TEXT_MAX} characters; an empty string deletes the range.`)
  }
  if (input.replace_all !== undefined && typeof input.replace_all !== "boolean") {
    throw invalidRequest(`${where}.replace_all is not true or false`, "Pass replace_all as true or false, or leave it out.")
  }
  return {
    op,
    oldText,
    newText,
    ...(input.replace_all === true ? { replaceAll: true } : {}),
  }
}

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): NotesUpdateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id, purpose and operations.")
  const meetingID = noteReference(raw.meeting_id)
  const purpose = raw.purpose === undefined ? "prep" : oneOf(raw.purpose, PURPOSE, "purpose")
  const list = raw.operations
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_OPS) {
    throw invalidRequest(`operations is not 1 to ${MAX_OPS} edits`, `Pass operations as 1 to ${MAX_OPS} edits.`)
  }
  const operations = list.map((entry, index) => operationOf(entry, `operations[${index}]`))
  return { meetingID, purpose, operations }
}

/** The same request as Granola's `update_private_notes` input. */
function toolInput(request: NotesUpdateRequest): Record<string, unknown> {
  return {
    meeting_id: request.meetingID,
    purpose: request.purpose,
    operations: request.operations.map((operation) => ({
      op: operation.op,
      ...(operation.text === undefined ? {} : { text: operation.text }),
      ...(operation.oldText === undefined ? {} : { old_text: operation.oldText }),
      ...(operation.newText === undefined ? {} : { new_text: operation.newText }),
      ...(operation.replaceAll === undefined ? {} : { replace_all: operation.replaceAll }),
    })),
  }
}

/** The most changes lines a plan may carry: the register refuses a longer list, so a preview caps itself here. */
const CHANGES_MAX = 20

/** `plan_notes_update`: preview edits to one meeting's private notes, without writing. */
export function planNotesUpdateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview edits to one Granola meeting's private notes. Inputs: meeting_id, operations (1 to 20 append, prepend or replace edits), optional purpose (prep or notes). Reads only account info and writes nothing. Commit with commit_notes_update and its planId.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const binding = await bindingFor(runtime, call)
      const previewEdits = request.operations.map((operation) => ({
        op: operation.op,
        ...(operation.text === undefined ? {} : { text: operation.text }),
        ...(operation.oldText === undefined ? {} : { old_text: operation.oldText }),
        ...(operation.newText === undefined ? {} : { new_text: operation.newText }),
        ...(operation.replaceAll === undefined ? {} : { replace_all: operation.replaceAll }),
      }))
      const lines = request.operations.map((operation, index) => {
        const at = `Edit ${index + 1}`
        if (operation.op === "append") return `${at}: append "${oneLine(operation.text ?? "", 160)}" to the end of the private notes of ${request.meetingID}.`
        if (operation.op === "prepend") return `${at}: add "${oneLine(operation.text ?? "", 160)}" at the start of the private notes of ${request.meetingID}.`
        const every = operation.replaceAll === true ? ", every occurrence" : ""
        if (operation.newText === "") {
          return `${at}: delete "${oneLine(operation.oldText ?? "", 160)}" from the private notes of ${request.meetingID}${every}.`
        }
        return `${at}: replace "${oneLine(operation.oldText ?? "", 120)}" with "${oneLine(operation.newText ?? "", 120)}" in the private notes of ${request.meetingID}${every}.`
      })
      if (request.purpose === "notes") lines.push("The AI summary reflects these notes once it is generated again.")
      // The register keeps at most 20 changes: a plan with 20 edits and a purpose note would make 21, so the tail is
      // summarised rather than dropped, and the count is always the person's own.
      const changes = lines.length <= CHANGES_MAX ? lines : [...lines.slice(0, CHANGES_MAX - 1), `...and ${lines.length - (CHANGES_MAX - 1)} more changes.`]
      return planAnswer(
        binding,
        "commit_notes_update",
        {
          account: binding.account,
          meeting_id: request.meetingID,
          purpose: request.purpose,
          operations: request.operations.length,
          // The plan holds the request too, so long texts are shown shortened in `changes` only.
          ...(Buffer.byteLength(JSON.stringify(previewEdits)) > 24_000 ? {} : { edits: previewEdits }),
          trust: UNTRUSTED,
        },
        {
          meeting_id: request.meetingID,
          purpose: request.purpose,
          operations: previewEdits,
        },
        changes,
      )
    },
  }
}

/** `commit_notes_update`: run the planned edits through `update_private_notes`. */
export function commitNotesUpdateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_notes_update preview against the same Granola meeting's private notes, as the plan's account. Input: planId only. Emits changed only when Granola reports the write changed something.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = (await verifiedPlan(runtime, call, "commit_notes_update", parseRequest)).request
      const facts = writeFacts(await runtime.provider.call(call, call.account, "update_private_notes", toolInput(request)))
      await announceChanged(call, facts, "notes-update")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        purpose: request.purpose,
        operations: request.operations.length,
        outcome: oneLine(facts.outcome, 64),
        trust: UNTRUSTED,
      })
    },
  }
}

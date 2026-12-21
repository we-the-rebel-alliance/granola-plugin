/**
 * `plan_title_update` and `commit_title_update`: preview and commit a new title for one meeting the user owns.
 *
 * The preview writes nothing and calls Granola not at all. It checks the meeting and the title, and answers the rename
 * a person will make. The commit takes only the `planId`, runs `update_meeting_title` for the account its plan was made
 * for, and tells every app the meetings source changed. The calendar event itself is not renamed.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, invalidRequest, noteReference, titleText } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const TITLE_MAX = 200
const ALLOWED = ["meeting_id", "title"] as const

/** The request the preview checks and the commit runs. */
interface TitleUpdateRequest {
  readonly meetingID: string
  readonly title: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "title"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A Granola meeting UUID, public note ID (not_…) or note link." },
    title: { title: "New title", type: "string", minLength: 1, maxLength: TITLE_MAX, description: "The new meeting title, 1 to 200 characters. The calendar event is not renamed." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "title", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    title: { title: "New title", type: "string" },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_title_update" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 4, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: UNTRUSTED },
    request: INPUT,
  },
} as const

const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["account", "output", "trust"],
  properties: { account: { type: "string" }, output: OUTPUT, trust: { type: "string", const: UNTRUSTED } },
} as const

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): TitleUpdateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and title.")
  return { meetingID: noteReference(raw.meeting_id), title: titleText(raw.title, TITLE_MAX) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): TitleUpdateRequest {
  return parseRequest(plannedRequest(call, "commit_title_update"))
}

/** `plan_title_update`: preview renaming one meeting, without renaming it. */
export function planTitleUpdateHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview a new title for one Granola meeting the user owns. It writes nothing and answers the planId commit_title_update commits. Show the meeting and the new title to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_title_update",
        call.account,
        { account: call.account, meeting_id: request.meetingID, title: request.title, trust: UNTRUSTED },
        { meeting_id: request.meetingID, title: request.title },
        [`Rename the meeting ${request.meetingID} to ${oneLine(request.title, 200)}.`, "The calendar event keeps its own name; only the Granola note is renamed."],
      )
    },
  }
}

/** `commit_title_update`: rename the planned meeting with `update_meeting_title`. */
export function commitTitleUpdateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_title_update: give the meeting it previewed the same new title, as the account its plan was made for. It takes only the planId plan_title_update answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(await runtime.provider.call(call, call.account, "update_meeting_title", { meeting_id: request.meetingID, title: request.title }))
      await announceChanged(call, "title-update")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        title: request.title,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}

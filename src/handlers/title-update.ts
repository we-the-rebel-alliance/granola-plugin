/**
 * `plan_title_update` and `commit_title_update`: preview and commit a new title for one meeting the user owns.
 *
 * The preview writes nothing and reads only the documented account answer for the account. It checks the meeting and
 * the title, binds the observed owner in the plan, and answers the rename a person will make. The commit takes only
 * the `planId`, re-reads the owner, runs `update_meeting_title` for the account its plan was made for, and tells every
 * app the meetings source changed. The calendar event itself is not renamed.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, BINDING_SCHEMA, bindingFor, checkBudget, commitAnswer, planAnswer, UNTRUSTED, verifiedPlan } from "./actions.ts"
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
  required: ["method", "account", "output", "changes", "trust", "request", "binding"],
  properties: {
    method: { type: "string", const: "commit_title_update" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 4, items: { type: "string", minLength: 1, maxLength: 500 } },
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

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): TitleUpdateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and title.")
  return { meetingID: noteReference(raw.meeting_id), title: titleText(raw.title, TITLE_MAX) }
}

/** `plan_title_update`: preview renaming one meeting, without renaming it. */
export function planTitleUpdateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview renaming one Granola meeting without changing its calendar event. Inputs: meeting_id (UUID, public note ID or note link) and title (1 to 200 characters). Reads account info and writes nothing. Commit with commit_title_update and its planId.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const binding = await bindingFor(runtime, call)
      return planAnswer(
        binding,
        "commit_title_update",
        { account: binding.account, meeting_id: request.meetingID, title: request.title, trust: UNTRUSTED },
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
      "Commit a plan_title_update preview, giving the same Granola meeting the reviewed title as the plan's account. Input: planId only. Emits changed only when Granola reports the rename changed something.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = (await verifiedPlan(runtime, call, "commit_title_update", parseRequest)).request
      const facts = writeFacts(await runtime.provider.call(call, call.account, "update_meeting_title", { meeting_id: request.meetingID, title: request.title }))
      await announceChanged(call, facts, "title-update")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        title: request.title,
        outcome: oneLine(facts.outcome, 64),
        trust: UNTRUSTED,
      })
    },
  }
}

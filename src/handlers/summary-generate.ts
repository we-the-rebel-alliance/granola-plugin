/**
 * `plan_summary_generate` and `commit_summary_generate`: preview and commit a fresh AI summary for one meeting.
 *
 * The preview writes nothing and calls Granola not at all. It checks the meeting and the optional template, and answers
 * the generation a person will start. The commit takes only the `planId`, runs `generate_summary` for the account its
 * plan was made for, and tells every app the meetings source changed. Granola keeps the existing summary until the new
 * one is ready, 30 to 90 seconds later, so reading straight after the commit still answers the old one.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, invalidRequest, noteReference } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const ALLOWED = ["meeting_id", "template_id"] as const

/** The request the preview checks and the commit runs. */
interface SummaryRequest {
  readonly meetingID: string
  readonly templateID?: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A Granola meeting UUID, public note ID (not_…) or note link." },
    template_id: { title: "Template", type: "string", minLength: 1, maxLength: 200, description: "A summary template ID from list_templates; omit it for Granola's standard summary." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "started", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    template_id: { title: "Template", type: "string" },
    started: { title: "Started", type: "boolean", description: "false in a preview: nothing has started until the commit runs, which answers true." },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_summary_generate" },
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

/** A template reference Granola took from list_templates: one ID, with no whitespace and no control characters. */
function templateReference(value: unknown): string {
  const ref = typeof value === "string" ? value.trim() : ""
  if (ref === "" || ref.length > 200 || /\p{Cc}/u.test(ref) || /\s/.test(ref)) {
    throw invalidRequest("template_id is not a template ID", "Pass an ID from list_templates, or leave template_id out for Granola's standard summary.")
  }
  return ref
}

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): SummaryRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and template_id.")
  const meetingID = noteReference(raw.meeting_id)
  const rawTemplate = raw.template_id
  const templateID = rawTemplate === undefined ? undefined : templateReference(rawTemplate)
  return { meetingID, ...(templateID === undefined ? {} : { templateID }) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): SummaryRequest {
  return parseRequest(plannedRequest(call, "commit_summary_generate"))
}

/** `plan_summary_generate`: preview a fresh summary, without generating it. */
export function planSummaryGenerateHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview a fresh AI summary for one Granola meeting the user owns, from its saved transcript, with an optional template. It writes nothing and answers the planId commit_summary_generate commits. Show the meeting to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_summary_generate",
        call.account,
        // The preview has started nothing: the commit is what starts the generation, and it answers true.
        { account: call.account, meeting_id: request.meetingID, ...(request.templateID === undefined ? {} : { template_id: request.templateID }), started: false, trust: UNTRUSTED },
        { meeting_id: request.meetingID, ...(request.templateID === undefined ? {} : { template_id: request.templateID }) },
        [
          `Start a new AI summary for the meeting ${request.meetingID}${request.templateID === undefined ? "" : `, from the template ${oneLine(request.templateID, 200)}`}.`,
          "The existing summary stays readable until the new one is ready, 30 to 90 seconds later.",
        ],
      )
    },
  }
}

/** `commit_summary_generate`: start the planned summary with `generate_summary`. */
export function commitSummaryGenerateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_summary_generate: start the summary it previewed for the same meeting and template, as the account its plan was made for. It takes only the planId plan_summary_generate answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(
        await runtime.provider.call(call, call.account, "generate_summary", {
          meeting_id: request.meetingID,
          ...(request.templateID === undefined ? {} : { template_id: request.templateID }),
        }),
      )
      await announceChanged(call, "summary-generate")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        ...(request.templateID === undefined ? {} : { template_id: request.templateID }),
        started: true,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}

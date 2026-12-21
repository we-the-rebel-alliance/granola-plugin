/**
 * The plumbing every preview-then-commit Granola write shares: the answer a preview gives, the request a commit reads
 * back from the plan, the refusal a forged or stale plan earns, and the bus nudge a commit sends.
 *
 * A preview writes nothing and calls Granola not at all: it checks the request and answers the exact call the commit
 * will make, so a person sees the meeting, the title or the note before anything changes. The commit takes only the
 * `planId` the register minted, and reads the tool input from the plan it kept. Only the account the plan was made for
 * can commit it, because the register resolves the commit's account from the plan.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"

/** What every answer is marked with: a write's answer is the provider's word, never a trusted fact. */
export const UNTRUSTED = "untrusted" as const

/** The source a write changes: one meeting note, one of its titles or summaries, or one folder of notes. */
export const CAPABILITY = "granola.meetings"

/** The preview's answer: the method that commits it, the confirm fields, and the tool input the commit reads. */
interface PlanAnswer {
  readonly method: string
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly changes: readonly string[]
  readonly trust: typeof UNTRUSTED
  readonly request: Readonly<Record<string, unknown>>
}

/** The commit's answer: the action's output, the account, and the contract's untrusted mark. */
interface CommitAnswer {
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly trust: typeof UNTRUSTED
}

/** The preview fields a person confirms: `changes` is the sentence list a host shows before the commit. */
export function planAnswer(
  method: string,
  account: string,
  output: Readonly<Record<string, unknown>>,
  request: Readonly<Record<string, unknown>>,
  changes: readonly string[],
): PlanAnswer {
  return { method, account, output, changes: changes.map((change) => oneLine(change, 500)), trust: UNTRUSTED, request }
}

/** The commit's answer for the output its own schema describes. */
export function commitAnswer(account: string, output: Readonly<Record<string, unknown>>): CommitAnswer {
  return { account, output, trust: UNTRUSTED }
}

/** A plan the commit did not get from its own preview: another method's, one without a request, or none at all. */
function invalidPlan(method: string): SourceError {
  return new SourceError({
    code: "PLAN_INVALID",
    what: `the plan is not the one ${method}'s preview answered`,
    next: `Preview the change again, then commit the planId it answers.`,
  })
}

/** A plan made for another account: the register resolves a commit's account from its plan, so this cannot pass. */
function wrongAccount(method: string, account: string): SourceError {
  return new SourceError({
    code: "PLAN_INVALID",
    what: `the plan ${method} kept was made for another account than ${account}`,
    next: `Preview the change again as ${account}, then commit the planId it answers.`,
  })
}

/**
 * The tool input the plan holds for this method. A direct call cannot forge one: the register keeps the preview's own
 * answer, and this function refuses anything that does not name this commit, carry an object request, and name the
 * account the commit runs as.
 */
export function plannedRequest(call: MethodCall, method: string): Readonly<Record<string, unknown>> {
  const plan = call.plan
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) throw invalidPlan(method)
  const answer = plan as Record<string, unknown>
  if (answer.method !== method) throw invalidPlan(method)
  const output = answer.output
  const plannedAccount = typeof output === "object" && output !== null && !Array.isArray(output) ? (output as Record<string, unknown>).account : undefined
  if (plannedAccount !== call.account) throw wrongAccount(method, call.account)
  const request = answer.request
  if (typeof request !== "object" || request === null || Array.isArray(request)) throw invalidPlan(method)
  return request as Readonly<Record<string, unknown>>
}

/**
 * Tell every app that the meetings source changed. The nudge carries no content, and it is best effort: the write has
 * already happened, so a refused nudge is not a failed change and an app's next read is the truth.
 */
export async function announceChanged(call: MethodCall, reason: string): Promise<void> {
  await call.bus.emit("changed", { capability: CAPABILITY, account: call.account, reason })
}

/**
 * The JSON size of one request, checked before a preview keeps it: the register stores at most 64 KB of plan, and a
 * request over this budget would fail the plan instead of saying what to do.
 */
const REQUEST_BUDGET = 60_000

/** Refuse a request whose plan would not fit, naming the size and the next step. */
export function checkBudget(request: Readonly<Record<string, unknown>>): void {
  const bytes = Buffer.byteLength(JSON.stringify(request), "utf8")
  if (bytes <= REQUEST_BUDGET) return
  throw new SourceError({
    code: "INPUT_INVALID",
    what: `the request is ${bytes} bytes, over the ${REQUEST_BUDGET} one plan holds`,
    next: "Send less text in one change, or split it into several smaller changes.",
  })
}

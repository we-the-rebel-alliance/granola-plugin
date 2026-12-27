/**
 * The plumbing every preview-then-commit Granola write shares: the answer a preview gives, the host account and
 * provider-observed owner binding it keeps, the request a commit reads back from the plan, the refusal a forged, stale
 * or re-signed-in plan earns, and the bus nudge a commit sends.
 *
 * A preview writes nothing and makes no provider write: it reads the documented `get_account_info` answer for the
 * account (and `list_meeting_folders` for folder membership changes), checks the request, and answers the exact call
 * the commit will make with that observed binding kept in the plan. The commit takes only the `planId` the register
 * minted, reads the tool input from the plan it kept, re-reads `get_account_info`, refuses a plan for another account,
 * server, provider-reported owner or workspace, and only then runs the planned tool.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { changedOutcome, type WriteFacts } from "../provider/changes.ts"
import { readFolders, type FolderInfo } from "../provider/granola.ts"
import type { HandlerRuntime } from "./index.ts"

/** What every answer is marked with: a write's answer is the provider's word, never a trusted fact. */
export const UNTRUSTED = "untrusted" as const

/** The source a write changes: one meeting note, one of its titles or summaries, or one folder of notes. */
export const CAPABILITY = "granola.meetings"

/**
 * The identity a plan keeps: the host account alias, the host MCP server name, the provider-reported owner id from
 * `get_account_info`, and the active workspace when Granola reports one.
 */
export interface PlanBinding {
  readonly account: string
  readonly server: string
  readonly user: string
  readonly workspace?: string
  readonly workspace_name?: string
}

/** The JSON Schema of a plan's private account and provider-observation binding. */
export const BINDING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["account", "server", "user"],
  properties: {
    account: { type: "string", minLength: 1, maxLength: 320 },
    server: { type: "string", minLength: 1, maxLength: 320 },
    user: { type: "string", minLength: 1, maxLength: 320 },
    workspace: { type: "string", minLength: 1, maxLength: 320 },
    workspace_name: { type: "string", minLength: 1, maxLength: 320 },
  },
} as const

/** The JSON Schema of the folder snapshot kept on a folder-add or folder-remove plan. */
export const FOLDER_SNAPSHOT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: {
    id: { type: "string", minLength: 1, maxLength: 200 },
    title: { type: "string", minLength: 1, maxLength: 200 },
    visibility: { type: "string", minLength: 1, maxLength: 64 },
    audience: { type: "string", minLength: 1, maxLength: 200 },
    role: { type: "string", minLength: 1, maxLength: 64 },
  },
} as const

/** The preview's answer: the method that commits it, the confirm fields, the private request and the identity binding. */
interface PlanAnswer {
  readonly method: string
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly changes: readonly string[]
  readonly trust: typeof UNTRUSTED
  readonly request: Readonly<Record<string, unknown>>
  readonly binding: PlanBinding
  readonly folder?: FolderInfo
}

/** The commit's answer: the action's output, the account, and the contract's untrusted mark. */
interface CommitAnswer {
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly trust: typeof UNTRUSTED
}

/** The preview fields a person confirms: `changes` is the sentence list a host shows before the commit. */
export function planAnswer(
  binding: PlanBinding,
  method: string,
  output: Readonly<Record<string, unknown>>,
  request: Readonly<Record<string, unknown>>,
  changes: readonly string[],
  folder?: FolderInfo,
): PlanAnswer {
  return {
    method,
    account: binding.account,
    output,
    changes: changes.map((change) => oneLine(change, 500)),
    trust: UNTRUSTED,
    request,
    binding,
    ...(folder === undefined ? {} : { folder }),
  }
}

/** The commit's answer for the output its own schema describes. */
export function commitAnswer(account: string, output: Readonly<Record<string, unknown>>): CommitAnswer {
  return { account, output, trust: UNTRUSTED }
}

/** A plan the commit did not get from its own preview: another method's, one without a request, or none at all. */
function invalidPlan(method: string): SourceError {
  return new SourceError({
    code: "PLAN_INVALID",
    what: `the plan is not the one ${method}'s preview answered, or it carries no valid request or identity binding`,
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

/** A readable workspace label for previews and mismatch errors, when Granola reported one. */
export function workspaceLabel(binding: PlanBinding): string | undefined {
  if (binding.workspace_name !== undefined && binding.workspace !== undefined && binding.workspace_name !== binding.workspace) {
    return `${binding.workspace_name} (${binding.workspace})`
  }
  return binding.workspace_name ?? binding.workspace
}

/** The provider-reported owner or workspace changed after the preview: the plan must be reviewed again for the current sign-in. */
function identityChanged(call: MethodCall, planned: PlanBinding, current: PlanBinding): SourceError {
  const describe = (binding: PlanBinding) => {
    const ws = workspaceLabel(binding)
    return `${binding.user} on ${binding.account} (${binding.server})${ws === undefined ? "" : ` in workspace ${ws}`}`
  }
  return new SourceError({
    code: "ACCOUNT_MISMATCH",
    what: `the plan was made for ${describe(planned)}, and the account now answers as ${describe(current)}`,
    next: `Check the sign-in and active workspace for ${call.account}, then preview the change again.`,
  })
}

const bindingText = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 && value.length <= 320 && !/\p{Cc}/u.test(value) ? value : undefined

/** The plan's private identity binding, checked again so a direct call cannot forge or cross one. */
function parseBinding(raw: unknown): PlanBinding | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (Object.keys(record).some((key) => !["account", "server", "user", "workspace", "workspace_name"].includes(key))) return undefined
  const account = bindingText(record["account"])
  const server = bindingText(record["server"])
  const user = bindingText(record["user"])
  if (account === undefined || server === undefined || user === undefined) return undefined
  const workspace = record["workspace"] === undefined ? undefined : bindingText(record["workspace"])
  const workspaceName = record["workspace_name"] === undefined ? undefined : bindingText(record["workspace_name"])
  if (record["workspace"] !== undefined && workspace === undefined) return undefined
  if (record["workspace_name"] !== undefined && workspaceName === undefined) return undefined
  return {
    account,
    server,
    user,
    ...(workspace === undefined ? {} : { workspace }),
    ...(workspaceName === undefined ? {} : { workspace_name: workspaceName }),
  }
}

/** The binding observed for an account right now: a fresh documented `get_account_info` read, never a cached owner. */
export async function bindingFor(runtime: HandlerRuntime, call: MethodCall): Promise<PlanBinding> {
  const read = await runtime.provider.probe(call, call.account)
  const workspace = read.workspace?.id ?? read.workspace?.name
  const workspaceName = read.workspace?.name
  return {
    account: call.account,
    server: read.server,
    user: read.owner.id,
    ...(workspace === undefined ? {} : { workspace }),
    ...(workspaceName === undefined ? {} : { workspace_name: workspaceName }),
  }
}

/** Whether two bindings name exactly the same account, server, provider-reported owner and workspace. */
function sameBinding(one: PlanBinding, two: PlanBinding): boolean {
  return (
    one.account === two.account &&
    one.server === two.server &&
    one.user === two.user &&
    one.workspace === two.workspace &&
    one.workspace_name === two.workspace_name
  )
}

/**
 * The tool input the plan holds for this method, with the exact account and provider identity binding a preview
 * answered. A direct call cannot forge one: the register keeps the preview's own answer, and this refuses anything
 * that does not name this commit, carry an object request, and bind the exact account the commit runs as.
 */
export function plannedCall(
  call: MethodCall,
  method: string,
): { readonly request: Readonly<Record<string, unknown>>; readonly binding: PlanBinding; readonly plan: Readonly<Record<string, unknown>> } {
  const plan = call.plan
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) throw invalidPlan(method)
  const answer = plan as Record<string, unknown>
  if (answer.method !== method) throw invalidPlan(method)
  const answerAccount = answer["account"]
  if (typeof answerAccount !== "string") throw invalidPlan(method)
  if (answerAccount !== call.account) throw wrongAccount(method, call.account)
  const output = answer.output
  const plannedAccount = typeof output === "object" && output !== null && !Array.isArray(output) ? (output as Record<string, unknown>).account : undefined
  if (plannedAccount !== undefined && plannedAccount !== call.account) throw wrongAccount(method, call.account)
  const binding = parseBinding(answer.binding)
  if (binding === undefined) throw invalidPlan(method)
  if (binding.account !== call.account) throw wrongAccount(method, call.account)
  const request = answer.request
  if (typeof request !== "object" || request === null || Array.isArray(request)) throw invalidPlan(method)
  return { request: request as Readonly<Record<string, unknown>>, binding, plan: answer }
}

/**
 * Reauthenticate for a commit and refuse a plan whose provider-reported owner changed since its preview. The fresh read
 * catches an alias re-signed in as another provider user even if no revoke event arrived.
 */
export async function recheckBinding(runtime: HandlerRuntime, call: MethodCall, planned: PlanBinding): Promise<void> {
  const current = await bindingFor(runtime, call)
  if (!sameBinding(planned, current)) throw identityChanged(call, planned, current)
}

/** Check a commit's plan, parse its request, then re-read the owner and require the same binding before dispatch. */
export async function verifiedPlan<T>(
  runtime: HandlerRuntime,
  call: MethodCall,
  method: string,
  parse: (raw: Readonly<Record<string, unknown>>) => T,
): Promise<{ readonly request: T; readonly binding: PlanBinding; readonly plan: Readonly<Record<string, unknown>> }> {
  const planned = plannedCall(call, method)
  const request = parse(planned.request)
  await recheckBinding(runtime, call, planned.binding)
  return { request, binding: planned.binding, plan: planned.plan }
}

/**
 * Tell every app that the meetings source changed, but only when the provider observed a change. The nudge carries no
 * content, and it is best effort: a refused nudge is not a failed change and an app's next read is the truth.
 */
export async function announceChanged(call: MethodCall, facts: WriteFacts, reason: string): Promise<void> {
  if (!changedOutcome(facts.outcome)) return
  await call.bus.emit("changed", { capability: CAPABILITY, account: call.account, reason })
}

/**
 * The JSON size of one request, checked before a preview keeps it: the register stores at most 64 KB of plan, and a
 * request over this budget would fail the plan instead of saying what to do.
 */
const REQUEST_BUDGET = 60_000

/** Read `list_meeting_folders` and return the matching folder, or refuse when the list is unreadable or lacks it. */
export async function findFolder(runtime: HandlerRuntime, call: MethodCall, folderID: string, atCommit = false): Promise<FolderInfo> {
  let folders = readFolders(await runtime.provider.call(call, call.account, "list_meeting_folders", {}))
  // Granola lists 100 folders a page: read on until the folder is found, a page is short, or 1,100 folders were read.
  for (let offset = 100, size = folders?.length ?? 0; folders !== undefined && size >= 100 && offset <= 1_000 && !folders.some((entry) => entry.id === folderID); offset += 100) {
    const page = readFolders(await runtime.provider.call(call, call.account, "list_meeting_folders", { offset })) ?? []
    size = page.length
    folders = [...folders, ...page]
  }
  if (folders === undefined) {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `Granola's list_meeting_folders answered without a readable folder list for ${call.account}`,
      next: "Try again; if it keeps failing, check Granola directly.",
    })
  }
  const found = folders.find((entry) => entry.id === folderID)
  if (found === undefined) {
    throw new SourceError({
      code: atCommit ? "PLAN_INVALID" : "INPUT_INVALID",
      what: `the folder ${oneLine(folderID, 200)} was not found in list_meeting_folders for ${call.account}`,
      next: atCommit
        ? "Preview the change again with an existing folder from list_meeting_folders."
        : "Call list_meeting_folders and pass an existing folder ID.",
    })
  }
  return found
}

/** Parse and validate the folder snapshot stored on a folder-membership plan. */
export function plannedFolder(plan: Readonly<Record<string, unknown>>, method: string): FolderInfo {
  const raw = plan["folder"]
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw invalidPlan(method)
  const record = raw as Record<string, unknown>
  if (Object.keys(record).some((key) => !["id", "title", "visibility", "audience", "role"].includes(key))) throw invalidPlan(method)
  const id = typeof record["id"] === "string" && record["id"].length > 0 && record["id"].length <= 200 ? record["id"] : undefined
  if (id === undefined) throw invalidPlan(method)
  const opt = (key: string, max: number): string | undefined => {
    const value = record[key]
    if (value === undefined) return undefined
    if (typeof value !== "string" || value.length === 0 || value.length > max) throw invalidPlan(method)
    return value
  }
  const title = opt("title", 200)
  const visibility = opt("visibility", 64)
  const audience = opt("audience", 200)
  const role = opt("role", 64)
  return {
    id,
    ...(title === undefined ? {} : { title }),
    ...(visibility === undefined ? {} : { visibility }),
    ...(audience === undefined ? {} : { audience }),
    ...(role === undefined ? {} : { role }),
  }
}

/** Whether two folder snapshots match on every reported fact (id, title, visibility, audience and role). */
function sameFolder(one: FolderInfo, two: FolderInfo): boolean {
  return one.id === two.id && one.title === two.title && one.visibility === two.visibility && one.audience === two.audience && one.role === two.role
}

/** Human-readable description of a folder's visibility and audience from `list_meeting_folders`. */
export function folderFactsLine(folder: FolderInfo): string {
  const parts = [
    `Folder visibility: ${folder.visibility ?? "unknown"}`,
    `audience: ${folder.audience ?? "unknown"}`,
    ...(folder.role === undefined ? [] : [`your role: ${folder.role}`]),
  ]
  return `${parts.join(", ")}.`
}

/** What adding a note to a folder means for who can see it. */
export function folderVisibilityImpact(folder: FolderInfo, verb: "add" | "remove"): string {
  if (verb === "add") {
    if (folder.visibility === "workspace") return "Everyone in the workspace can see this folder and will see the added note."
    if (folder.visibility === "private") return "Everyone in the audience above can see this folder and will see the added note."
    return "Everyone who can see the folder then sees this note; a workspace folder shares it with the whole workspace. granola.folder-remove undoes it."
  }
  if (folder.visibility === "private") return "Anyone else in the audience above may lose access to the note."
  return "Others who see this folder may lose access to the note unless another shared folder or link grants it."
}

/** Re-check a folder snapshot before a membership commit runs. */
export async function recheckFolder(runtime: HandlerRuntime, call: MethodCall, planned: FolderInfo): Promise<FolderInfo> {
  const fresh = await findFolder(runtime, call, planned.id, true)
  if (!sameFolder(planned, fresh)) {
    throw new SourceError({
      code: "PLAN_INVALID",
      what: `the folder ${oneLine(planned.id, 200)} changed after the preview (title, visibility, audience or role differs)`,
      next: "Preview the change again so the confirmation shows the folder's current title, visibility and audience.",
    })
  }
  return fresh
}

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

/**
 * `plan_folder_create` and `commit_folder_create`: preview and commit one new top-level Granola folder.
 *
 * The preview writes nothing and reads `get_account_info` for the account and active workspace. It checks the title,
 * description and visibility, binds the observed owner and workspace in the plan, and states clearly who can see the
 * new folder. Both private and workspace commits ask freshly before dispatch on stock OpenCode. The commit takes only
 * the `planId`, re-reads `get_account_info`, refuses when the owner or workspace changed, runs `create_folder` for the
 * account its plan was made for, and tells every app the meetings source changed only when the provider observed the
 * creation.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, BINDING_SCHEMA, bindingFor, checkBudget, commitAnswer, planAnswer, plannedCall, recheckBinding, UNTRUSTED, workspaceLabel } from "./actions.ts"
import { extraFields, invalidRequest, oneOf, prose, titleText } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const TITLE_MAX = 100
const DESCRIPTION_MAX = 500
const VISIBILITY = ["private", "workspace"] as const
const ALLOWED = ["title", "description", "visibility"] as const

/** The request the preview checks and the commit runs. */
interface FolderCreateRequest {
  readonly title: string
  readonly description?: string
  readonly visibility: (typeof VISIBILITY)[number]
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["title"],
  properties: {
    title: { title: "Folder name", type: "string", minLength: 1, maxLength: TITLE_MAX, description: "The new top-level folder's name, 1 to 100 characters." },
    description: { title: "Description", type: "string", maxLength: DESCRIPTION_MAX, description: "What the folder is for, at most 500 characters." },
    visibility: { title: "Visibility", type: "string", enum: VISIBILITY, default: "private", description: "private: only you can see the folder. workspace: everyone in the workspace can see the folder and notes added to it." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "title", "visibility", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    title: { title: "Folder name", type: "string" },
    visibility: { title: "Visibility", type: "string", enum: VISIBILITY },
    workspace: { title: "Workspace", type: "string" },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request", "binding"],
  properties: {
    method: { type: "string", const: "commit_folder_create" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 5, items: { type: "string", minLength: 1, maxLength: 500 } },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderCreateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only title, description and visibility.")
  const title = titleText(raw.title, TITLE_MAX)
  const representation = raw.description
  if (representation !== undefined && (typeof representation !== "string" || representation.length > DESCRIPTION_MAX)) {
    throw invalidRequest(`description is not text of at most ${DESCRIPTION_MAX} characters`, `Pass a description of at most ${DESCRIPTION_MAX} characters, or leave it out.`)
  }
  // A description is prose, so it keeps its newlines and tabs and loses the control characters beside them.
  const description = typeof representation === "string" ? prose(representation, DESCRIPTION_MAX, "description").trim() : undefined
  const visibility = raw.visibility === undefined ? "private" : oneOf(raw.visibility, VISIBILITY, "visibility")
  return { title, ...(description === undefined || description === "" ? {} : { description }), visibility }
}

/** `plan_folder_create`: preview a new top-level folder, without creating it. */
export function planFolderCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview creating a top-level Granola folder. Inputs: title (1 to 100 chars), optional description (max 500) and visibility (private or workspace). A workspace folder is visible to everyone in the workspace. Reads account info and writes nothing. Commit with commit_folder_create and its planId.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const binding = await bindingFor(runtime, call)
      const workspace = workspaceLabel(binding)
      const changes = [`Create the ${request.visibility} folder ${oneLine(request.title, 100)}.`]
      if (request.description !== undefined) changes.push(`Its description reads: ${oneLine(request.description, 300)}.`)
      changes.push(
        request.visibility === "workspace"
          ? "Everyone in the workspace can see this folder and any note added to it."
          : "Only you can see the private folder.",
      )
      if (workspace !== undefined) changes.push(`Workspace: ${oneLine(workspace, 200)}.`)
      return planAnswer(
        binding,
        "commit_folder_create",
        {
          account: binding.account,
          title: request.title,
          visibility: request.visibility,
          ...(workspace === undefined ? {} : { workspace }),
          trust: UNTRUSTED,
        },
        { title: request.title, ...(request.description === undefined ? {} : { description: request.description }), visibility: request.visibility },
        changes,
      )
    },
  }
}

/** `commit_folder_create`: create the planned folder with `create_folder`. */
export function commitFolderCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_create preview, creating the planned private or workspace folder with the same name, description and visibility as the plan's account and workspace. Input: planId only. Emits changed only on an observed change.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const planned = plannedCall(call, "commit_folder_create")
      const request = parseRequest(planned.request)
      await recheckBinding(runtime, call, planned.binding)
      const workspace = workspaceLabel(planned.binding)
      const facts = writeFacts(
        await runtime.provider.call(call, call.account, "create_folder", {
          title: request.title,
          ...(request.description === undefined ? {} : { description: request.description }),
          visibility: request.visibility,
        }),
      )
      await announceChanged(call, facts, "folder-create")
      return commitAnswer(call.account, {
        account: call.account,
        ...(facts.folderID === undefined && facts.newID === undefined ? {} : { folder_id: facts.folderID ?? facts.newID }),
        title: request.title,
        visibility: request.visibility,
        ...(workspace === undefined ? {} : { workspace }),
        outcome: oneLine(facts.outcome, 64),
        trust: UNTRUSTED,
      })
    },
  }
}

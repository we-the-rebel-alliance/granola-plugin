/**
 * `plan_folder_create` and `commit_folder_create`: preview and commit one new top-level Granola folder.
 *
 * The preview writes nothing and calls Granola not at all. It checks the title, the description and the visibility,
 * and answers the folder a person will create. The commit takes only the `planId`, runs `create_folder` for the account
 * its plan was made for, and tells every app the meetings source changed. A folder with `workspace` visibility is seen
 * by everyone in the workspace, and notes added to it are shared with them.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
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
    visibility: { title: "Visibility", type: "string", enum: VISIBILITY, default: "private", description: "private: only the user; workspace: everyone in the workspace sees the folder and the notes added to it." },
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
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_create" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 5, items: { type: "string", minLength: 1, maxLength: 500 } },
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

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderCreateRequest {
  return parseRequest(plannedRequest(call, "commit_folder_create"))
}

/** `plan_folder_create`: preview a new top-level folder, without creating it. */
export function planFolderCreateHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview a new top-level Granola folder, private or visible to the workspace, only when the user asks for one. It writes nothing and answers the planId commit_folder_create commits. Show the name and the visibility to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const changes = [`Create the ${request.visibility} folder ${oneLine(request.title, 100)}.`]
      if (request.description !== undefined) changes.push(`Its description reads: ${oneLine(request.description, 300)}.`)
      if (request.visibility === "workspace") changes.push("Everyone in the workspace sees the folder, and notes added to it are shared with them.")
      return planAnswer(
        "commit_folder_create",
        call.account,
        { account: call.account, title: request.title, visibility: request.visibility, trust: UNTRUSTED },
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
      "Commit a plan_folder_create: create the folder it previewed with the same name and visibility, as the account its plan was made for. It takes only the planId plan_folder_create answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(
        await runtime.provider.call(call, call.account, "create_folder", {
          title: request.title,
          ...(request.description === undefined ? {} : { description: request.description }),
          visibility: request.visibility,
        }),
      )
      await announceChanged(call, "folder-create")
      return commitAnswer(call.account, {
        account: call.account,
        ...(facts.folderID === undefined && facts.newID === undefined ? {} : { folder_id: facts.folderID ?? facts.newID }),
        title: request.title,
        visibility: request.visibility,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}

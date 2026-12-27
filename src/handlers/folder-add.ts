/**
 * `plan_folder_add` and `commit_folder_add`: preview and commit adding one Granola meeting note to a folder.
 *
 * The preview writes nothing: it reads `get_account_info` and `list_meeting_folders`, refuses a folder that is not in
 * the list, binds the observed owner, workspace and folder facts in the plan, and shows the folder's title,
 * visibility, audience and sharing impact. The commit takes only the `planId`, re-reads `get_account_info` and
 * `list_meeting_folders`, refuses when the owner, workspace or folder facts differ from the preview, runs
 * `add_note_to_folder` for the account its plan was made for, and tells every app the meetings source changed only
 * when the provider observed the addition.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import {
  announceChanged,
  BINDING_SCHEMA,
  bindingFor,
  checkBudget,
  commitAnswer,
  findFolder,
  FOLDER_SNAPSHOT_SCHEMA,
  folderFactsLine,
  folderVisibilityImpact,
  planAnswer,
  plannedFolder,
  recheckFolder,
  UNTRUSTED,
  verifiedPlan,
  workspaceLabel,
} from "./actions.ts"
import { extraFields, folderReference, invalidRequest, noteReference } from "./notes-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const ALLOWED = ["meeting_id", "folder_id"] as const

/** The request the preview checks and the commit runs. */
interface FolderAddRequest {
  readonly meetingID: string
  readonly folderID: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "folder_id"],
  properties: {
    meeting_id: { title: "Note", type: "string", minLength: 1, maxLength: 200, description: "A Granola meeting UUID, public note ID (not_…) or note link; only notes the user owns or collaborates on can be added." },
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder UUID or public fol_… ID from list_meeting_folders; the preview reads its title, visibility and audience." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "folder_id", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Note", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    title: { title: "Folder name", type: "string" },
    visibility: { title: "Visibility", type: "string" },
    audience: { title: "Audience", type: "string" },
    role: { title: "Your role", type: "string" },
    workspace: { title: "Workspace", type: "string" },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request", "binding", "folder"],
  properties: {
    method: { type: "string", const: "commit_folder_add" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 6, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: UNTRUSTED },
    request: INPUT,
    binding: BINDING_SCHEMA,
    folder: FOLDER_SNAPSHOT_SCHEMA,
  },
} as const

const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["account", "output", "trust"],
  properties: { account: { type: "string" }, output: OUTPUT, trust: { type: "string", const: UNTRUSTED } },
} as const

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderAddRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and folder_id.")
  return { meetingID: noteReference(raw.meeting_id), folderID: folderReference(raw.folder_id) }
}

/** `plan_folder_add`: preview adding one note to a folder, without changing it. */
export function planFolderAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview adding one Granola meeting note to a folder. Inputs: meeting_id (UUID, public note ID or note link) and folder_id from list_meeting_folders. Reads account info and list_meeting_folders, refuses a missing folder, shows title, visibility, audience and workspace, and writes nothing. Commit with commit_folder_add and its planId.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const binding = await bindingFor(runtime, call)
      const folder = await findFolder(runtime, call, request.folderID)
      const workspace = workspaceLabel(binding)
      const heading = folder.title === undefined ? `folder ${oneLine(folder.id, 200)}` : `folder "${oneLine(folder.title, 200)}" (${oneLine(folder.id, 200)})`
      const changes = [
        `Add note ${oneLine(request.meetingID, 200)} to ${heading}.`,
        folderFactsLine(folder),
        folderVisibilityImpact(folder, "add"),
        ...(workspace === undefined ? [] : [`Workspace: ${oneLine(workspace, 200)}.`]),
      ]
      return planAnswer(
        binding,
        "commit_folder_add",
        {
          account: binding.account,
          meeting_id: request.meetingID,
          folder_id: folder.id,
          ...(folder.title === undefined ? {} : { title: folder.title }),
          ...(folder.visibility === undefined ? {} : { visibility: folder.visibility }),
          ...(folder.audience === undefined ? {} : { audience: folder.audience }),
          ...(folder.role === undefined ? {} : { role: folder.role }),
          ...(workspace === undefined ? {} : { workspace }),
          trust: UNTRUSTED,
        },
        { meeting_id: request.meetingID, folder_id: request.folderID },
        changes,
        folder,
      )
    },
  }
}

/** `commit_folder_add`: add the planned note to the folder with `add_note_to_folder`. */
export function commitFolderAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_add preview after re-checking account, workspace and the folder's title, visibility, audience and role in list_meeting_folders. Input: planId only. Emits changed only when Granola reports the addition changed something.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const { request, binding, plan } = await verifiedPlan(runtime, call, "commit_folder_add", parseRequest)
      const expected = plannedFolder(plan, "commit_folder_add")
      if (expected.id !== request.folderID) await recheckFolder(runtime, call, { ...expected, id: request.folderID })
      const folder = await recheckFolder(runtime, call, expected)
      const workspace = workspaceLabel(binding)
      const facts = writeFacts(
        await runtime.provider.call(call, call.account, "add_note_to_folder", {
          note_id: request.meetingID,
          folder_id: request.folderID,
        }),
      )
      await announceChanged(call, facts, "folder-add")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        folder_id: facts.folderID ?? request.folderID,
        ...(folder.title === undefined ? {} : { title: folder.title }),
        ...(folder.visibility === undefined ? {} : { visibility: folder.visibility }),
        ...(folder.audience === undefined ? {} : { audience: folder.audience }),
        ...(folder.role === undefined ? {} : { role: folder.role }),
        ...(workspace === undefined ? {} : { workspace }),
        outcome: oneLine(facts.outcome, 64),
        trust: UNTRUSTED,
      })
    },
  }
}

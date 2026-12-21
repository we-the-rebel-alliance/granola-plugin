/**
 * `plan_folder_add` and `commit_folder_add`: preview and commit adding one note to one Granola folder.
 *
 * The preview writes nothing and calls Granola not at all. It checks both references and answers the note and the
 * folder a person will file together. The commit takes only the `planId`, runs `add_note_to_folder` for the account its
 * plan was made for, and tells every app the meetings source changed. Adding a note shares it with everyone who can see
 * the folder, so a workspace folder shares it with the whole workspace; the action is reversible, and
 * `granola.folder-remove` undoes it.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { oneLine } from "../export/render.ts"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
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
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder UUID or public fol_… ID from list_meeting_folders. Check its visibility first." },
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
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_add" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderAddRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and folder_id.")
  return { meetingID: noteReference(raw.meeting_id), folderID: folderReference(raw.folder_id) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderAddRequest {
  return parseRequest(plannedRequest(call, "commit_folder_add"))
}

/** `plan_folder_add`: preview filing one note into one folder, without filing it. */
export function planFolderAddHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview adding one Granola note to one folder, only when the user asks. It writes nothing and answers the planId commit_folder_add commits. Show the note, the folder and its visibility to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_folder_add",
        call.account,
        { account: call.account, meeting_id: request.meetingID, folder_id: request.folderID, trust: UNTRUSTED },
        { meeting_id: request.meetingID, folder_id: request.folderID },
        [
          `Add the note ${request.meetingID} to the folder ${request.folderID}.`,
          "Everyone who can see the folder then sees this note; a workspace folder shares it with the whole workspace. granola.folder-remove undoes it.",
        ],
      )
    },
  }
}

/** `commit_folder_add`: file the planned note with `add_note_to_folder`. */
export function commitFolderAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_add: add the same note to the same folder, as the account its plan was made for. It takes only the planId plan_folder_add answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(await runtime.provider.call(call, call.account, "add_note_to_folder", { note_id: request.meetingID, folder_id: request.folderID }))
      await announceChanged(call, "folder-add")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        folder_id: facts.folderID ?? request.folderID,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}

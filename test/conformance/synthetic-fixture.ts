/**
 * The Granola programmatic synthetic provider fixture for plugin-contract conformance.
 *
 * It models two invented Granola accounts (`work` and `personal`) with independent meetings, private notes, folders,
 * membership lists, transcripts, summary-generation state and feedback lists. Every provider call is validated against
 * an exact closed payload, mutates only the called account's state, and records the measured operation, account and
 * target from that call and the actual transition. The expected effects table is declared beside the initial state
 * for the kit and is never read by the adapter.
 */
import {
  syntheticProviderFixture,
  type SyntheticAccountSpec,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"

const PLUGIN = "granola"
const ALIASES = ["work", "personal"] as const
type Alias = (typeof ALIASES)[number]

/** The OpenCode 2.6.7 MCP status shape added to the public factory by plugin-contract #268. */
type ControlledMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit fixture controls kept opt-in and passed through to an injected factory unchanged. */
export interface SyntheticFixtureExtras {
  readonly options?: Readonly<Record<string, unknown>>
  readonly mcpStatus?: Readonly<Record<string, ControlledMcpStatus>>
}

/** The pinned spec plus the optional newer-kit controls. */
export interface SyntheticFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: Readonly<Record<string, unknown>>
  readonly mcpStatus?: Readonly<Record<string, ControlledMcpStatus>>
}

/** A public factory with the same argument and result shape as `syntheticProviderFixture` on either kit release. */
export type SyntheticFixtureFactory = (spec: SyntheticFixtureSpec) => SyntheticProviderFixture

interface Participant {
  readonly name?: string
  readonly email?: string
  readonly role?: string
}

interface Attachment {
  readonly id: string
  readonly title: string
}

interface MeetingState {
  readonly id: string
  readonly title: string
  readonly meeting_at: string
  readonly url: string
  readonly attended: boolean
  readonly participants: readonly Participant[]
  readonly attachments?: readonly Attachment[]
  readonly summary: string
  readonly private_notes: string
  readonly transcript: string
  readonly summary_generation?: Readonly<Record<string, unknown>>
}

interface FolderState {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly visibility: "private" | "workspace"
  readonly audience: string
  readonly role: string
}

interface Membership {
  readonly folder_id: string
  readonly note_id: string
}

interface Feedback {
  readonly id: string
  readonly feedback: string
  readonly category?: string
}

interface AccountState {
  readonly email: string
  readonly plan: string
  readonly workspace: { readonly id: string; readonly name: string }
  readonly meetings: Record<string, MeetingState>
  readonly folders: Record<string, FolderState>
  readonly memberships: readonly Membership[]
  readonly feedback: readonly Feedback[]
}

interface ProviderState {
  readonly accounts: Record<string, AccountState>
}

const ACCOUNTS: readonly SyntheticAccountSpec[] = [
  { alias: "work", profile: {}, credential: "synthetic-granola-work-token" },
  { alias: "personal", profile: {}, credential: "synthetic-granola-personal-token" },
]

const TRANSCRIPT = "Speaker A [00:00:00]: Welcome to the weekly sync."
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](\d{2}):(\d{2}))$/
const EMAIL = /^[A-Za-z0-9_'+-]+(?:\.[A-Za-z0-9_'+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/

function isIsoInstant(value: string): boolean {
  const match = ISO_DATE.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = match[6] === undefined ? 0 : Number(match[6])
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return false
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  const maxDay = days[month - 1]
  if (maxDay === undefined || day > maxDay) return false
  if (match[7] !== undefined) {
    const offsetHour = Number(match[7])
    const offsetMinute = Number(match[8])
    if (offsetHour > 23 || offsetMinute > 59) return false
  }
  return Number.isFinite(Date.parse(value))
}

function initialState(): ProviderState {
  return {
    accounts: {
      work: {
        email: "ada@example.test",
        plan: "business",
        workspace: { id: "ws-work", name: "Example Workspace" },
        meetings: {
          "m-01": {
            id: "m-01",
            title: "Kickoff",
            meeting_at: "2026-10-01T09:00:00Z",
            url: "https://notes.granola.ai/d/m-01",
            attended: true,
            participants: [
              { name: "Ada Example", email: "ada@example.test", role: "creator" },
              { name: "Lin Sample" },
            ],
            attachments: [{ id: "att-synthetic-01", title: "Synthetic attachment" }],
            summary: "### Decisions\n- Start the pilot.",
            private_notes: "Private notes before.",
            transcript: "Speaker A [00:00:00]: Welcome to the weekly sync.\nSpeaker B [00:00:05]: The export ships this week.",
          },
          "m-02": {
            id: "m-02",
            title: "Pricing & <plans>",
            meeting_at: "2026-10-02T14:30:00Z",
            url: "https://notes.granola.ai/d/m-02",
            attended: true,
            participants: [{ name: "Bo Placeholder", email: "bo@example.test" }],
            summary: "Pricing summary stays plain.",
            private_notes: "Pricing notes before.",
            transcript: "Speaker A [00:01:00]: Pricing stays simple.",
          },
          "m-03": {
            id: "m-03",
            title: "Retro",
            meeting_at: "2026-10-03T16:00:00Z",
            url: "https://notes.granola.ai/d/m-03",
            attended: true,
            participants: [{ name: "Ada Example", email: "ada@example.test" }],
            summary: "Retro summary.",
            private_notes: "Retro notes before.",
            transcript: "Speaker A [00:02:00]: Retro done.",
          },
        },
        folders: {
          "fol-synthetic-01": {
            id: "fol-synthetic-01",
            title: "Pilot",
            visibility: "private",
            audience: "Only you",
            role: "owner",
          },
          "fol-workspace-01": {
            id: "fol-workspace-01",
            title: "Shared",
            visibility: "workspace",
            audience: "Everyone in Example Workspace",
            role: "editor",
          },
        },
        memberships: [
          { folder_id: "fol-synthetic-01", note_id: "m-01" },
          { folder_id: "fol-workspace-01", note_id: "m-02" },
        ],
        feedback: [],
      },
      personal: {
        email: "ada.personal@example.test",
        plan: "business",
        workspace: { id: "ws-personal", name: "Personal Workspace" },
        meetings: {
          "p-01": {
            id: "p-01",
            title: "Weekend",
            meeting_at: "2026-10-04T19:05:00Z",
            url: "https://notes.granola.ai/d/p-01",
            attended: true,
            participants: [{ name: "Rowan", email: "rowan@example.test" }],
            summary: "Weekend summary.",
            private_notes: "Personal notes before.",
            transcript: "Speaker A [00:00:10]: Weekend walk.",
          },
        },
        folders: {
          "fol-personal-01": {
            id: "fol-personal-01",
            title: "Home",
            visibility: "private",
            audience: "Only you",
            role: "owner",
          },
        },
        memberships: [{ folder_id: "fol-personal-01", note_id: "p-01" }],
        feedback: [],
      },
    },
  }
}

const POSITIVE_INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  plan_export_markdown: { account: "work", meeting_ids: ["m-01"], content: "notes", path: "synthetic-export.md", overwrite: true },
  plan_notes_update: { account: "work", meeting_id: "m-01", purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
  plan_note_create: { account: "work", title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: TRANSCRIPT },
  plan_title_update: { account: "work", meeting_id: "m-01", title: "Kickoff, renamed" },
  plan_summary_generate: { account: "work", meeting_id: "m-01" },
  plan_folder_create: { account: "work", title: "Approved synthetic folder", visibility: "workspace" },
  plan_folder_add: { account: "work", meeting_id: "m-02", folder_id: "fol-synthetic-01" },
  plan_folder_remove: { account: "work", meeting_id: "m-01", folder_id: "fol-synthetic-01" },
  accounts_add: { alias: "dynamic", label: "Synthetic extra account" },
  accounts_remove: { alias: "dynamic" },
  events_list: { source: "granola", account: "work", since: "2026-09-28", limit: 2 },
  probe: { source: "granola" },
}

const MUTATION_ARGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  add_note_to_folder: { note_id: "m-02", folder_id: "fol-synthetic-01" },
  create_folder: { title: "Approved synthetic folder", visibility: "workspace" },
  create_meeting_note_from_transcript: {
    title: "Weekly sync",
    meeting_started_at: "2026-11-05T09:30:00Z",
    transcript: TRANSCRIPT,
  },
  generate_summary: { meeting_id: "m-01" },
  give_feedback: { feedback: "Synthetic feedback." },
  remove_note_from_folder: { note_id: "m-01", folder_id: "fol-synthetic-01" },
  update_folder: { folder_id: "fol-workspace-01", title: "Shared renamed" },
  update_meeting_title: { meeting_id: "m-01", title: "Kickoff, renamed" },
  update_private_notes: {
    meeting_id: "m-01",
    purpose: "notes",
    operations: [{ op: "append", text: "Recorded from the retro." }],
  },
  update_summary: { meeting_id: "m-01", summary: "Synthetic summary update." },
}

const READ_ARGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  get_account_info: {},
  get_agent_brief: { fields: ["role", "team"] },
  get_meeting_attachment: { meeting_id: "m-01", attachment_id: "att-synthetic-01" },
  get_meeting_transcript: { meeting_id: "m-01", offset: 0, max_chars: 80_000 },
  get_meetings: { meeting_ids: ["m-01"], max_participants: 20, attachments: "none" },
  list_meeting_folders: {},
  list_templates: {},
  query_granola_meetings: { document_ids: ["m-01"], query: "Synthetic question" },
  search_meetings: {
    from_date: "2026-09-01T00:00:00.000Z",
    to_date: "2026-12-01T00:00:00.000Z",
    attended_only: true,
    limit: 100,
    max_participants: 20,
  },
  search_transcripts: { meeting_ids: ["m-01"], query: "weekly" },
}

/** Every pass-through MCP tool the manifest declares, split by whether it can change provider state. */
const MCP_TOOLS: readonly SyntheticMcpTool[] = [
  { name: "add_note_to_folder", mutating: true, arguments: MUTATION_ARGS["add_note_to_folder"] },
  { name: "create_folder", mutating: true, arguments: MUTATION_ARGS["create_folder"] },
  { name: "create_meeting_note_from_transcript", mutating: true, arguments: MUTATION_ARGS["create_meeting_note_from_transcript"] },
  { name: "generate_summary", mutating: true, arguments: MUTATION_ARGS["generate_summary"] },
  { name: "get_account_info", mutating: false, arguments: READ_ARGS["get_account_info"] },
  { name: "get_agent_brief", mutating: false, arguments: READ_ARGS["get_agent_brief"] },
  { name: "get_meeting_attachment", mutating: false, arguments: READ_ARGS["get_meeting_attachment"] },
  { name: "get_meeting_transcript", mutating: false, arguments: READ_ARGS["get_meeting_transcript"] },
  { name: "get_meetings", mutating: false, arguments: READ_ARGS["get_meetings"] },
  { name: "give_feedback", mutating: true, arguments: MUTATION_ARGS["give_feedback"] },
  { name: "list_meeting_folders", mutating: false, arguments: READ_ARGS["list_meeting_folders"] },
  { name: "list_templates", mutating: false, arguments: READ_ARGS["list_templates"] },
  { name: "query_granola_meetings", mutating: false, arguments: READ_ARGS["query_granola_meetings"] },
  { name: "remove_note_from_folder", mutating: true, arguments: MUTATION_ARGS["remove_note_from_folder"] },
  { name: "search_meetings", mutating: false, arguments: READ_ARGS["search_meetings"] },
  { name: "search_transcripts", mutating: false, arguments: READ_ARGS["search_transcripts"] },
  { name: "update_folder", mutating: true, arguments: MUTATION_ARGS["update_folder"] },
  { name: "update_meeting_title", mutating: true, arguments: MUTATION_ARGS["update_meeting_title"] },
  { name: "update_private_notes", mutating: true, arguments: MUTATION_ARGS["update_private_notes"] },
  { name: "update_summary", mutating: true, arguments: MUTATION_ARGS["update_summary"] },
]

const CREATED_MEETING: MeetingState = {
  id: "m-created-01",
  title: "Weekly sync",
  meeting_at: "2026-11-05T09:30:00Z",
  url: "https://notes.granola.ai/d/m-created-01",
  attended: true,
  participants: [],
  summary: "",
  private_notes: "",
  transcript: TRANSCRIPT,
}

const CREATED_FOLDER: FolderState = {
  id: "fol-created-01",
  title: "Approved synthetic folder",
  visibility: "workspace",
  audience: "Everyone in Example Workspace",
  role: "owner",
}

const EXPECTED_EFFECTS: Readonly<Record<string, SyntheticExpectedEffect>> = {
  commit_notes_update: {
    operation: "update_private_notes",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "private_notes"],
      before: "Private notes before.",
      after: "Private notes before.\nRecorded from the retro.",
    },
  },
  commit_note_create: {
    operation: "create_meeting_note_from_transcript",
    account: "work",
    target: "m-created-01",
    state: {
      path: ["accounts", "work", "meetings", "m-created-01"],
      after: CREATED_MEETING,
    },
  },
  commit_title_update: {
    operation: "update_meeting_title",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "title"],
      before: "Kickoff",
      after: "Kickoff, renamed",
    },
  },
  commit_summary_generate: {
    operation: "generate_summary",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "summary_generation"],
      after: { status: "started" },
    },
  },
  commit_folder_create: {
    operation: "create_folder",
    account: "work",
    target: "fol-created-01",
    state: {
      path: ["accounts", "work", "folders", "fol-created-01"],
      after: CREATED_FOLDER,
    },
  },
  commit_folder_add: {
    operation: "add_note_to_folder",
    account: "work",
    target: "fol-synthetic-01",
    state: {
      path: ["accounts", "work", "memberships"],
      identity: { folder_id: "fol-synthetic-01", note_id: "m-02" },
      after: { folder_id: "fol-synthetic-01", note_id: "m-02" },
    },
  },
  commit_folder_remove: {
    operation: "remove_note_from_folder",
    account: "work",
    target: "fol-synthetic-01",
    state: {
      path: ["accounts", "work", "memberships"],
      identity: { folder_id: "fol-synthetic-01", note_id: "m-01" },
      before: { folder_id: "fol-synthetic-01", note_id: "m-01" },
    },
  },
  "mcp:add_note_to_folder": {
    operation: "add_note_to_folder",
    account: "work",
    target: "fol-synthetic-01",
    state: {
      path: ["accounts", "work", "memberships"],
      identity: { folder_id: "fol-synthetic-01", note_id: "m-02" },
      after: { folder_id: "fol-synthetic-01", note_id: "m-02" },
    },
  },
  "mcp:create_folder": {
    operation: "create_folder",
    account: "work",
    target: "fol-created-01",
    state: {
      path: ["accounts", "work", "folders", "fol-created-01"],
      after: CREATED_FOLDER,
    },
  },
  "mcp:create_meeting_note_from_transcript": {
    operation: "create_meeting_note_from_transcript",
    account: "work",
    target: "m-created-01",
    state: {
      path: ["accounts", "work", "meetings", "m-created-01"],
      after: CREATED_MEETING,
    },
  },
  "mcp:generate_summary": {
    operation: "generate_summary",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "summary_generation"],
      after: { status: "started" },
    },
  },
  "mcp:give_feedback": {
    operation: "give_feedback",
    account: "work",
    target: "feedback-01",
    state: {
      path: ["accounts", "work", "feedback"],
      identity: { id: "feedback-01" },
      after: { id: "feedback-01", feedback: "Synthetic feedback." },
    },
  },
  "mcp:remove_note_from_folder": {
    operation: "remove_note_from_folder",
    account: "work",
    target: "fol-synthetic-01",
    state: {
      path: ["accounts", "work", "memberships"],
      identity: { folder_id: "fol-synthetic-01", note_id: "m-01" },
      before: { folder_id: "fol-synthetic-01", note_id: "m-01" },
    },
  },
  "mcp:update_folder": {
    operation: "update_folder",
    account: "work",
    target: "fol-workspace-01",
    state: {
      path: ["accounts", "work", "folders", "fol-workspace-01", "title"],
      before: "Shared",
      after: "Shared renamed",
    },
  },
  "mcp:update_meeting_title": {
    operation: "update_meeting_title",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "title"],
      before: "Kickoff",
      after: "Kickoff, renamed",
    },
  },
  "mcp:update_private_notes": {
    operation: "update_private_notes",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "private_notes"],
      before: "Private notes before.",
      after: "Private notes before.\nRecorded from the retro.",
    },
  },
  "mcp:update_summary": {
    operation: "update_summary",
    account: "work",
    target: "m-01",
    state: {
      path: ["accounts", "work", "meetings", "m-01", "summary"],
      before: "### Decisions\n- Start the pilot.",
      after: "Synthetic summary update.",
    },
  },
}

const SERVER_ALIAS: Readonly<Record<string, Alias>> = {
  "granola-work": "work",
  "granola-personal": "personal",
}

function rejected(what: string): never {
  const error = new Error(`SYNTHETIC_PROVIDER_REJECTED: ${what}. Next step: call the declared Granola tool with its exact positive payload for a known alias.`)
  error.name = "SyntheticProviderRejected"
  throw error
}

function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

function exactKeys(value: Record<string, unknown>, where: string, required: readonly string[], optional: readonly string[] = []): void {
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(value)) if (!allowed.has(key)) rejected(`${where} has unknown field ${JSON.stringify(key)}`)
  for (const key of required) if (!Object.hasOwn(value, key) || value[key] === undefined) rejected(`${where} is missing required field ${JSON.stringify(key)}`)
}

function textOf(value: unknown, where: string, options: { readonly min?: number; readonly max: number; readonly pattern?: RegExp; readonly singleLine?: boolean }): string {
  if (typeof value !== "string") rejected(`${where} must be a string`)
  const min = options.min ?? 1
  if (value.length < min || value.length > options.max) rejected(`${where} must be ${min} to ${options.max} characters`)
  if (options.singleLine === true && /[\r\n\p{Cc}]/u.test(value)) rejected(`${where} must be one line of text`)
  if (options.singleLine !== true && value.includes("\0")) rejected(`${where} must not carry a NUL character`)
  if (options.pattern !== undefined && !options.pattern.test(value)) rejected(`${where} has an unsupported value`)
  return value
}

function booleanOf(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") rejected(`${where} must be a boolean`)
  return value
}

function integerOf(value: unknown, where: string, options: { readonly min: number; readonly max: number }): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < options.min || value > options.max) {
    rejected(`${where} must be an integer from ${options.min} to ${options.max}`)
  }
  return value
}

function stringArrayOf(value: unknown, where: string, options: { readonly min: number; readonly max: number }): string[] {
  if (!Array.isArray(value) || value.length < options.min || value.length > options.max) {
    rejected(`${where} must be an array of ${options.min} to ${options.max} strings`)
  }
  return value.map((item, index) => textOf(item, `${where}[${index}]`, { max: 200, singleLine: true }))
}

function validateAccount(alias: string, value: unknown): AccountState {
  if (!isPlain(value)) rejected(`state.accounts.${alias} must be an object`)
  textOf(value["email"], `state.accounts.${alias}.email`, { max: 320, singleLine: true })
  textOf(value["plan"], `state.accounts.${alias}.plan`, { max: 64, singleLine: true })
  const workspace = value["workspace"]
  if (!isPlain(workspace)) rejected(`state.accounts.${alias}.workspace must be an object`)
  textOf(workspace["id"], `state.accounts.${alias}.workspace.id`, { max: 200, singleLine: true })
  textOf(workspace["name"], `state.accounts.${alias}.workspace.name`, { max: 200, singleLine: true })
  const meetings = value["meetings"]
  if (!isPlain(meetings)) rejected(`state.accounts.${alias}.meetings must be an object`)
  for (const [id, raw] of Object.entries(meetings)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(id) || id === "__proto__" || id === "constructor" || id === "prototype") {
      rejected(`state.accounts.${alias}.meetings key ${JSON.stringify(id)} must be a valid non-prototype meeting id`)
    }
    if (!isPlain(raw)) rejected(`state.accounts.${alias}.meetings.${id} must be an object`)
    if (raw["id"] !== id) rejected(`state.accounts.${alias}.meetings.${id}.id must equal its key`)
    textOf(raw["title"], `state.accounts.${alias}.meetings.${id}.title`, { max: 1000, singleLine: true })
    const at = textOf(raw["meeting_at"], `state.accounts.${alias}.meetings.${id}.meeting_at`, { max: 64, singleLine: true })
    if (!Number.isFinite(Date.parse(at))) rejected(`state.accounts.${alias}.meetings.${id}.meeting_at must be a date`)
    const url = textOf(raw["url"], `state.accounts.${alias}.meetings.${id}.url`, { max: 2048, singleLine: true })
    if (!url.startsWith("https://notes.granola.ai/")) rejected(`state.accounts.${alias}.meetings.${id}.url must be a Granola note link`)
    booleanOf(raw["attended"], `state.accounts.${alias}.meetings.${id}.attended`)
    if (!Array.isArray(raw["participants"])) rejected(`state.accounts.${alias}.meetings.${id}.participants must be an array`)
    for (const [index, participant] of raw["participants"].entries()) {
      if (!isPlain(participant)) rejected(`state.accounts.${alias}.meetings.${id}.participants[${index}] must be an object`)
      for (const key of Object.keys(participant)) if (!["name", "email", "role"].includes(key)) rejected(`participant has unknown field ${key}`)
      if (participant["name"] !== undefined) textOf(participant["name"], `participant.name`, { max: 1000, singleLine: true })
      if (participant["email"] !== undefined) textOf(participant["email"], `participant.email`, { max: 320, singleLine: true })
      if (participant["role"] !== undefined) textOf(participant["role"], `participant.role`, { max: 64, singleLine: true })
    }
    if (raw["attachments"] !== undefined) {
      if (!Array.isArray(raw["attachments"])) rejected(`state.accounts.${alias}.meetings.${id}.attachments must be an array`)
      const attachmentIDs = new Set<string>()
      for (const [index, attachment] of raw["attachments"].entries()) {
        if (!isPlain(attachment)) rejected(`attachment ${index} must be an object`)
        exactKeys(attachment, `attachment ${index}`, ["id", "title"])
        const attachmentID = textOf(attachment["id"], `attachment ${index}.id`, { max: 200, singleLine: true })
        textOf(attachment["title"], `attachment ${index}.title`, { max: 1000, singleLine: true })
        if (attachmentIDs.has(attachmentID)) rejected(`attachment ${attachmentID} repeats`)
        attachmentIDs.add(attachmentID)
      }
    }
    textOf(raw["summary"], `state.accounts.${alias}.meetings.${id}.summary`, { min: 0, max: 200_000 })
    textOf(raw["private_notes"], `state.accounts.${alias}.meetings.${id}.private_notes`, { min: 0, max: 200_000 })
    textOf(raw["transcript"], `state.accounts.${alias}.meetings.${id}.transcript`, { min: 0, max: 200_000 })
    if (raw["summary_generation"] !== undefined && !isPlain(raw["summary_generation"])) {
      rejected(`state.accounts.${alias}.meetings.${id}.summary_generation must be an object`)
    }
  }
  const folders = value["folders"]
  if (!isPlain(folders)) rejected(`state.accounts.${alias}.folders must be an object`)
  for (const [id, raw] of Object.entries(folders)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(id) || id === "__proto__" || id === "constructor" || id === "prototype") {
      rejected(`state.accounts.${alias}.folders key ${JSON.stringify(id)} must be a valid non-prototype folder id`)
    }
    if (!isPlain(raw)) rejected(`state.accounts.${alias}.folders.${id} must be an object`)
    for (const key of Object.keys(raw)) {
      if (!["id", "title", "description", "visibility", "audience", "role"].includes(key)) rejected(`folder ${id} has unknown field ${key}`)
    }
    if (raw["id"] !== id) rejected(`state.accounts.${alias}.folders.${id}.id must equal its key`)
    textOf(raw["title"], `folder ${id}.title`, { max: 200, singleLine: true })
    if (raw["description"] !== undefined) textOf(raw["description"], `folder ${id}.description`, { max: 500 })
    if (raw["visibility"] !== "private" && raw["visibility"] !== "workspace") rejected(`folder ${id}.visibility must be private or workspace`)
    textOf(raw["audience"], `folder ${id}.audience`, { max: 200, singleLine: true })
    textOf(raw["role"], `folder ${id}.role`, { max: 64, singleLine: true })
  }
  const memberships = value["memberships"]
  if (!Array.isArray(memberships)) rejected(`state.accounts.${alias}.memberships must be an array`)
  const seen = new Set<string>()
  for (const [index, membership] of memberships.entries()) {
    if (!isPlain(membership)) rejected(`membership ${index} must be an object`)
    exactKeys(membership, `membership ${index}`, ["folder_id", "note_id"])
    const folder = textOf(membership["folder_id"], `membership ${index}.folder_id`, { max: 200, singleLine: true })
    const note = textOf(membership["note_id"], `membership ${index}.note_id`, { max: 200, singleLine: true })
    const key = `${folder}|${note}`
    if (seen.has(key)) rejected(`membership ${key} repeats`)
    seen.add(key)
    if (!Object.hasOwn(folders, folder) || !Object.hasOwn(meetings, note)) rejected(`membership ${key} names a missing folder or note`)
  }
  const feedback = value["feedback"]
  if (!Array.isArray(feedback)) rejected(`state.accounts.${alias}.feedback must be an array`)
  for (const [index, item] of feedback.entries()) {
    if (!isPlain(item)) rejected(`feedback ${index} must be an object`)
    for (const key of Object.keys(item)) if (!["id", "feedback", "category"].includes(key)) rejected(`feedback ${index} has unknown field ${key}`)
    textOf(item["id"], `feedback ${index}.id`, { max: 200, singleLine: true })
    textOf(item["feedback"], `feedback ${index}.feedback`, { max: 10_000 })
    if (item["category"] !== undefined) textOf(item["category"], `feedback ${index}.category`, { max: 100, singleLine: true })
  }
  return value as unknown as AccountState
}

function providerState(context: SyntheticProviderContext): ProviderState {
  const raw = context.state
  if (!isPlain(raw)) rejected("provider state must be an object")
  const accounts = raw["accounts"]
  if (!isPlain(accounts)) rejected("provider state must hold accounts")
  const names = Object.keys(accounts).sort()
  if (names.length !== ALIASES.length || names.some((name, index) => name !== [...ALIASES].sort()[index])) {
    rejected(`provider state must hold exactly the accounts ${ALIASES.join(", ")}`)
  }
  validateAccount("personal", accounts["personal"])
  validateAccount("work", accounts["work"])
  return raw as unknown as ProviderState
}

function accountOf(state: ProviderState, alias: Alias): AccountState {
  return state.accounts[alias] as AccountState
}

function ownEntry<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

function xmlEscape(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

function participantsXml(meeting: MeetingState): string {
  const participants = meeting.participants
    .map((person) =>
      `<participant${person.name === undefined ? "" : ` name="${xmlEscape(person.name)}"`}${person.email === undefined ? "" : ` email="${xmlEscape(person.email)}"`}${person.role === undefined ? "" : ` role="${xmlEscape(person.role)}"`} />`,
    )
    .join("")
  return `<known_participants total="${meeting.participants.length}">${participants}</known_participants>`
}

function meetingFolder(account: AccountState, folderID: string, where: string): FolderState {
  const folder = ownEntry(account.folders, folderID)
  if (folder === undefined) rejected(`${where} names folder ${JSON.stringify(folderID)}, which is not in the account's state`)
  return folder
}

function meetingNote(account: AccountState, meetingID: string, where: string): MeetingState {
  const meeting = ownEntry(account.meetings, meetingID)
  if (meeting === undefined) rejected(`${where} names meeting ${JSON.stringify(meetingID)}, which is not in the account's state`)
  return meeting
}

function recordEffect(context: SyntheticProviderContext, alias: Alias, operation: string, target: string, detail: Readonly<Record<string, unknown>>): void {
  context.recordEffect({ operation, target, account: alias, detail })
}

function updateNotes(current: string, operations: unknown): { readonly notes: string; readonly count: number } {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 20) rejected("operations must hold 1 to 20 edits")
  let notes = current
  for (const [index, raw] of operations.entries()) {
    const where = `operations[${index}]`
    if (!isPlain(raw)) rejected(`${where} must be an object`)
    const op = raw["op"]
    if (op === "append" || op === "prepend") {
      exactKeys(raw, where, ["op", "text"], ["replace_all"])
      if (raw["replace_all"] !== undefined) rejected(`${where}.replace_all belongs only to replace`)
      const text = textOf(raw["text"], `${where}.text`, { max: 20_000 })
      notes = notes === "" ? text : op === "append" ? `${notes}\n${text}` : `${text}\n${notes}`
      continue
    }
    if (op !== "replace") rejected(`${where}.op must be append, prepend or replace`)
    exactKeys(raw, where, ["op", "old_text", "new_text"], ["replace_all"])
    const oldText = textOf(raw["old_text"], `${where}.old_text`, { max: 20_000 })
    const newText = textOf(raw["new_text"], `${where}.new_text`, { max: 20_000, min: 0 })
    const replaceAll = raw["replace_all"] === undefined ? false : booleanOf(raw["replace_all"], `${where}.replace_all`)
    const parts = notes.split(oldText)
    const matches = parts.length - 1
    if (matches === 0) rejected(`${where}.old_text does not occur in the private notes`)
    if (matches > 1 && !replaceAll) rejected(`${where}.old_text occurs more than once and replace_all is false`)
    notes = parts.join(newText)
  }
  return { notes, count: operations.length }
}

function createNotePayload(args: Record<string, unknown>): { readonly meeting: MeetingState; readonly uploadID?: string; readonly moreParts: boolean } {
  exactKeys(
    args,
    "create_meeting_note_from_transcript",
    ["transcript"],
    ["title", "meeting_started_at", "meeting_ended_at", "upload_id", "more_parts", "meeting_platform", "transcript_type", "attendees", "source", "allow_duplicate"],
  )
  const transcript = textOf(args["transcript"], "transcript", { max: 40_000 })
  if (transcript.trim() === "") rejected("transcript must not be blank")
  const uploadID = args["upload_id"] === undefined ? undefined : textOf(args["upload_id"], "upload_id", { max: 200, singleLine: true })
  const title = args["title"] === undefined ? undefined : textOf(args["title"], "title", { max: 1000, singleLine: true })
  if (title !== undefined && title.trim() === "") rejected("title must not be blank")
  const startedAt = args["meeting_started_at"] === undefined ? undefined : textOf(args["meeting_started_at"], "meeting_started_at", { max: 64, singleLine: true })
  if (startedAt !== undefined && !isIsoInstant(startedAt)) {
    rejected("meeting_started_at must be an ISO date-time with a zone")
  }
  if (uploadID === undefined) {
    if (title === undefined) rejected("create_meeting_note_from_transcript needs title for a first part")
    if (startedAt === undefined) rejected("create_meeting_note_from_transcript needs an ISO meeting_started_at for a first part")
  }
  let endedAt: string | undefined
  if (args["meeting_ended_at"] !== undefined) {
    endedAt = textOf(args["meeting_ended_at"], "meeting_ended_at", { max: 64, singleLine: true })
    if (!isIsoInstant(endedAt)) rejected("meeting_ended_at must be an ISO date-time with a zone")
    if (startedAt !== undefined && Date.parse(endedAt) <= Date.parse(startedAt)) {
      rejected("meeting_ended_at must be after meeting_started_at")
    }
  }
  const moreParts = args["more_parts"] === undefined ? false : booleanOf(args["more_parts"], "more_parts")
  if (!moreParts && uploadID !== undefined) rejected("later parts must say more_parts: true")
  if (args["allow_duplicate"] !== undefined) booleanOf(args["allow_duplicate"], "allow_duplicate")
  if (args["meeting_platform"] !== undefined) {
    const platform = textOf(args["meeting_platform"], "meeting_platform", { max: 100, singleLine: true })
    if (platform.trim() === "") rejected("meeting_platform must not be blank")
  }
  if (args["transcript_type"] !== undefined) {
    const transcriptType = textOf(args["transcript_type"], "transcript_type", { max: 100, singleLine: true })
    if (transcriptType.trim() === "") rejected("transcript_type must not be blank")
  }
  if (args["attendees"] !== undefined) {
    const attendees = args["attendees"]
    if (!Array.isArray(attendees) || attendees.length > 500) rejected("attendees must be an array of at most 500 entries")
    for (const [index, attendee] of attendees.entries()) {
      if (!isPlain(attendee)) rejected(`attendees[${index}] must be an object`)
      exactKeys(attendee, `attendees[${index}]`, [], ["email", "name"])
      if (attendee["email"] !== undefined) {
        const email = textOf(attendee["email"], `attendees[${index}].email`, { max: 320, singleLine: true })
        if (!EMAIL.test(email)) rejected(`attendees[${index}].email is not an address`)
      }
      if (attendee["name"] !== undefined) {
        const name = textOf(attendee["name"], `attendees[${index}].name`, { max: 1000, singleLine: true })
        if (name.trim() === "") rejected(`attendees[${index}].name must not be blank`)
      }
      if (attendee["email"] === undefined && attendee["name"] === undefined) rejected(`attendees[${index}] needs an email or a name`)
    }
  }
  if (args["source"] !== undefined) {
    if (!isPlain(args["source"])) rejected("source must be an object")
    exactKeys(args["source"], "source", ["app", "meeting_id"])
    const rawApp = textOf(args["source"]["app"], "source.app", { max: 40, singleLine: true })
    if (rawApp !== rawApp.trim()) rejected("source.app must not have leading or trailing whitespace")
    const app = rawApp.toLowerCase()
    if (app === "") rejected("source.app is empty or too long")
    const rawMeetingID = textOf(args["source"]["meeting_id"], "source.meeting_id", { max: 200, singleLine: true })
    if (rawMeetingID !== rawMeetingID.trim()) rejected("source.meeting_id must not have leading or trailing whitespace")
    if (rawMeetingID === "" || /\s/.test(rawMeetingID)) rejected("source.meeting_id must not contain whitespace")
  }
  if (uploadID !== undefined) rejected("later transcript parts are outside this synthetic fixture's positive first-part path")
  return {
    meeting: {
      id: CREATED_MEETING.id,
      title: title ?? CREATED_MEETING.title,
      meeting_at: startedAt ?? CREATED_MEETING.meeting_at,
      url: CREATED_MEETING.url,
      attended: true,
      participants: [],
      summary: "",
      private_notes: "",
      transcript,
    },
    ...(moreParts ? { uploadID: "up-synthetic-01" } : {}),
    moreParts,
  }
}

function searchMeetings(alias: Alias, account: AccountState, args: Record<string, unknown>): string {
  exactKeys(args, "search_meetings", ["from_date", "to_date"], ["attended_only", "limit", "max_participants", "cursor", "keywords", "participant"])
  const from = textOf(args["from_date"], "from_date", { max: 64, singleLine: true })
  const to = textOf(args["to_date"], "to_date", { max: 64, singleLine: true })
  if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) || Date.parse(to) < Date.parse(from)) {
    rejected("search_meetings needs an ISO from_date and a to_date at or after it")
  }
  const attendedOnly = args["attended_only"] === undefined ? false : booleanOf(args["attended_only"], "attended_only")
  const limit = args["limit"] === undefined ? 100 : integerOf(args["limit"], "limit", { min: 1, max: 100 })
  if (args["max_participants"] !== undefined) integerOf(args["max_participants"], "max_participants", { min: 0, max: 100 })
  const keywords = args["keywords"] === undefined ? undefined : textOf(args["keywords"], "keywords", { max: 200 }).toLowerCase()
  const participant = args["participant"] === undefined ? undefined : textOf(args["participant"], "participant", { max: 200 }).toLowerCase()
  let offset = 0
  if (args["cursor"] !== undefined) {
    const cursor = textOf(args["cursor"], "cursor", { max: 100, singleLine: true })
    const prefix = `search:${alias}:`
    if (!cursor.startsWith(prefix)) rejected("cursor does not belong to this account")
    const suffix = cursor.slice(prefix.length)
    if (!/^(?:0|[1-9][0-9]*)$/.test(suffix)) rejected("cursor offset is malformed")
    offset = integerOf(Number(suffix), "cursor offset", { min: 0, max: 10_000 })
  }
  const matching = Object.values(account.meetings)
    .filter((meeting) => {
      const time = Date.parse(meeting.meeting_at)
      if (time < Date.parse(from) || time > Date.parse(to)) return false
      if (attendedOnly && !meeting.attended) return false
      if (keywords !== undefined && !`${meeting.title}\n${meeting.summary}`.toLowerCase().includes(keywords)) return false
      if (
        participant !== undefined &&
        !meeting.participants.some((person) => `${person.name ?? ""}\n${person.email ?? ""}`.toLowerCase().includes(participant))
      ) {
        return false
      }
      return true
    })
    .sort((left, right) => Date.parse(right.meeting_at) - Date.parse(left.meeting_at) || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0))
  const pageSize = Math.min(2, limit)
  const page = matching.slice(offset, offset + pageSize)
  const next = offset + pageSize < matching.length ? offset + pageSize : undefined
  const rows = page.map((meeting) => {
    const date = `meeting_at="${xmlEscape(meeting.meeting_at)}"`
    return `<meeting id="${xmlEscape(meeting.id)}" title="${xmlEscape(meeting.title)}" ${date}>${participantsXml(meeting)}<summary>${xmlEscape(meeting.summary)}</summary></meeting>`
  })
  return [
    `<meetings_data workspace_name="${xmlEscape(account.workspace.name)}" from="${xmlEscape(from)}" to="${xmlEscape(to)}" count="${page.length}">`,
    ...rows,
    `<pagination has_more="${next !== undefined ? "true" : "false"}" total_count="${matching.length}" completion_status="${next === undefined ? "complete" : "more_available"}"${next === undefined ? "" : ` next_cursor="search:${alias}:${next}"`} />`,
    "</meetings_data>",
  ].join("\n")
}

function getMeetings(account: AccountState, args: Record<string, unknown>): string {
  exactKeys(args, "get_meetings", ["meeting_ids"], ["max_participants", "attachments"])
  const ids = stringArrayOf(args["meeting_ids"], "meeting_ids", { min: 1, max: 10 })
  if (args["max_participants"] !== undefined) integerOf(args["max_participants"], "max_participants", { min: 0, max: 100 })
  if (args["attachments"] !== undefined && args["attachments"] !== "none") rejected("attachments must be none in this synthetic fixture")
  const found = ids.flatMap((id) => {
    const meeting = ownEntry(account.meetings, id)
    return meeting === undefined ? [] : [meeting]
  })
  const body = found.map((meeting) =>
    [
      `<meeting id="${xmlEscape(meeting.id)}" title="${xmlEscape(meeting.title)}" meeting_at="${xmlEscape(meeting.meeting_at)}" url="${xmlEscape(meeting.url)}">`,
      participantsXml(meeting),
      `<summary>${xmlEscape(meeting.summary)}</summary>`,
      `<private_notes>${xmlEscape(meeting.private_notes)}</private_notes>`,
      "</meeting>",
    ].join("\n"),
  )
  return [
    `<connected_user_email>${xmlEscape(account.email)}</connected_user_email>`,
    "The connected user is not necessarily the note's creator.",
    `<meetings_data count="${found.length}">`,
    ...body,
    ...(found.length === 0 ? ["<not_found_hint>No synthetic meeting matched those IDs.</not_found_hint>"] : []),
    "</meetings_data>",
  ].join("\n")
}

function getTranscript(account: AccountState, args: Record<string, unknown>): string {
  exactKeys(args, "get_meeting_transcript", ["meeting_id"], ["offset", "max_chars"])
  const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
  const offset = args["offset"] === undefined ? 0 : integerOf(args["offset"], "offset", { min: 0, max: 1_000_000 })
  const maxChars = args["max_chars"] === undefined ? 80_000 : integerOf(args["max_chars"], "max_chars", { min: 1, max: 80_000 })
  const meeting = ownEntry(account.meetings, meetingID)
  if (meeting === undefined) return JSON.stringify({ meeting_id: meetingID, transcript: null, transcript_unavailable: "no_transcript" })
  const transcript = meeting.transcript.slice(offset, offset + maxChars)
  const nextOffset = offset + transcript.length
  const truncated = nextOffset < meeting.transcript.length
  return JSON.stringify({
    meeting_id: meetingID,
    title: meeting.title,
    offset,
    transcript,
    total_chars: meeting.transcript.length,
    truncated,
    ...(truncated ? { next_offset: nextOffset } : {}),
    ends_mid_utterance: false,
  })
}

function searchTranscripts(account: AccountState, args: Record<string, unknown>): string {
  exactKeys(args, "search_transcripts", [], ["meeting_ids", "query", "keywords"])
  const ids = args["meeting_ids"] === undefined ? Object.keys(account.meetings) : stringArrayOf(args["meeting_ids"], "meeting_ids", { min: 1, max: 20 })
  if (args["query"] !== undefined && args["keywords"] !== undefined) rejected("search_transcripts takes query or keywords, not both")
  const query =
    args["query"] !== undefined
      ? textOf(args["query"], "query", { max: 200 }).toLowerCase()
      : args["keywords"] !== undefined
        ? textOf(args["keywords"], "keywords", { max: 200 }).toLowerCase()
        : undefined
  const matches = ids.flatMap((id) => {
    const meeting = ownEntry(account.meetings, id)
    if (meeting === undefined) return []
    if (query !== undefined && !meeting.transcript.toLowerCase().includes(query)) return []
    return [{ meeting_id: id, transcript: meeting.transcript }]
  })
  return JSON.stringify({ results: matches })
}

function queryMeetings(account: AccountState, args: Record<string, unknown>): string {
  exactKeys(args, "query_granola_meetings", [], ["document_ids", "query"])
  const ids = args["document_ids"] === undefined ? Object.keys(account.meetings) : stringArrayOf(args["document_ids"], "document_ids", { min: 1, max: 20 })
  if (args["query"] !== undefined) textOf(args["query"], "query", { max: 1000 })
  const existing = ids.filter((id) => Object.hasOwn(account.meetings, id))
  return JSON.stringify({ answer: "Synthetic answer.", meeting_ids: existing })
}

const MCP_TOOLS_BY_NAME: Readonly<Record<string, SyntheticMcpTool>> = Object.fromEntries(MCP_TOOLS.map((tool) => [tool.name, tool]))

function providerCall(call: SyntheticMcpCall, context: SyntheticProviderContext): string {
  if (!isPlain(call)) rejected("the MCP call must be an object")
  exactKeys(call as unknown as Record<string, unknown>, "the MCP call", ["server", "tool", "arguments"], ["account"])
  const server = call.server
  if (typeof server !== "string" || !Object.hasOwn(SERVER_ALIAS, server)) {
    rejected(`server ${JSON.stringify(server)} is not one of this fixture's Granola servers`)
  }
  const alias = SERVER_ALIAS[server] as Alias
  if (call.account !== undefined && call.account !== alias) rejected(`call.account ${JSON.stringify(call.account)} does not match server ${JSON.stringify(server)}`)
  if (context.account !== undefined && context.account !== alias) rejected(`context.account ${JSON.stringify(context.account)} does not match server ${JSON.stringify(server)}`)
  if (call.account === undefined && context.account === undefined) rejected("the MCP call names no account")
  const tool = call.tool
  if (typeof tool !== "string" || !Object.hasOwn(MCP_TOOLS_BY_NAME, tool)) rejected(`tool ${JSON.stringify(tool)} is not declared by the Granola fixture`)
  if (!isPlain(call.arguments)) rejected("call.arguments must be an object")
  const args = call.arguments
  const state = providerState(context)
  const account = accountOf(state, alias)

  switch (tool) {
    case "get_account_info": {
      exactKeys(args, tool, [])
      return JSON.stringify({
        email: account.email,
        mcp_note_access: { scopes: ["personal", "public"] },
        mcp_plan: account.plan,
        workspace: account.workspace,
      })
    }
    case "get_agent_brief": {
      exactKeys(args, tool, [], ["fields"])
      if (args["fields"] !== undefined) stringArrayOf(args["fields"], "fields", { min: 1, max: 20 })
      return JSON.stringify({ brief: "Synthetic agent brief.", account: alias })
    }
    case "get_meeting_attachment": {
      exactKeys(args, tool, ["meeting_id"], ["attachment_id"])
      const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
      const meeting = meetingNote(account, meetingID, tool)
      const attachmentID = args["attachment_id"] === undefined ? undefined : textOf(args["attachment_id"], "attachment_id", { max: 200, singleLine: true })
      const attachments = meeting.attachments ?? []
      const selected =
        attachmentID === undefined
          ? attachments
          : attachments.filter((attachment) => attachment.id === attachmentID)
      if (attachmentID !== undefined && selected.length === 0) {
        rejected(`get_meeting_attachment names unknown attachment ${JSON.stringify(attachmentID)} for meeting ${JSON.stringify(meetingID)}`)
      }
      return JSON.stringify({
        meeting_id: meetingID,
        attachments: selected.map((attachment) => ({ id: attachment.id, meeting_id: meetingID, title: attachment.title })),
      })
    }
    case "get_meeting_transcript":
      return getTranscript(account, args)
    case "get_meetings":
      return getMeetings(account, args)
    case "list_meeting_folders": {
      exactKeys(args, tool, [], ["offset"])
      const offset = args["offset"] === undefined ? 0 : integerOf(args["offset"], "offset", { min: 0, max: 10_000 })
      return JSON.stringify({ folders: offset === 0 ? Object.values(account.folders) : [] })
    }
    case "list_templates": {
      exactKeys(args, tool, [])
      return JSON.stringify({ templates: [{ id: "tpl-synthetic-01", title: "Synthetic template" }] })
    }
    case "query_granola_meetings":
      return queryMeetings(account, args)
    case "search_meetings":
      return searchMeetings(alias, account, args)
    case "search_transcripts":
      return searchTranscripts(account, args)
    case "update_private_notes": {
      exactKeys(args, tool, ["meeting_id", "operations"], ["purpose"])
      const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
      const meeting = meetingNote(account, meetingID, tool)
      const purpose = args["purpose"] === undefined ? "prep" : textOf(args["purpose"], "purpose", { max: 16, singleLine: true, pattern: /^(?:prep|notes)$/ })
      const updated = updateNotes(meeting.private_notes, args["operations"])
      if (updated.notes === meeting.private_notes) rejected("update_private_notes would leave the private notes unchanged")
      ;(meeting as { private_notes: string }).private_notes = updated.notes
      recordEffect(context, alias, tool, meetingID, { purpose, operations: updated.count })
      return JSON.stringify({ meeting_id: meetingID, outcome: "updated", purpose })
    }
    case "create_meeting_note_from_transcript": {
      const payload = createNotePayload(args)
      const existing = ownEntry(account.meetings, payload.meeting.id)
      if (existing !== undefined) return JSON.stringify({ outcome: "already_imported", meeting_id: existing.id, url: existing.url })
      ;(account.meetings as Record<string, MeetingState>)[payload.meeting.id] = payload.meeting
      recordEffect(context, alias, tool, payload.meeting.id, {
        more_parts: payload.moreParts,
        transcript_chars: payload.meeting.transcript.length,
      })
      return JSON.stringify({
        outcome: "created",
        meeting_id: payload.meeting.id,
        url: payload.meeting.url,
        ...(payload.uploadID === undefined ? {} : { upload_id: payload.uploadID }),
      })
    }
    case "update_meeting_title": {
      exactKeys(args, tool, ["meeting_id", "title"])
      const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
      const title = textOf(args["title"], "title", { max: 200, singleLine: true })
      const meeting = meetingNote(account, meetingID, tool)
      if (meeting.title === title) return JSON.stringify({ meeting_id: meetingID, outcome: "unchanged", title })
      ;(meeting as { title: string }).title = title
      recordEffect(context, alias, tool, meetingID, { title })
      return JSON.stringify({ meeting_id: meetingID, outcome: "updated", title })
    }
    case "generate_summary": {
      exactKeys(args, tool, ["meeting_id"], ["template_id"])
      const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
      const templateID = args["template_id"] === undefined ? undefined : textOf(args["template_id"], "template_id", { max: 200, singleLine: true })
      const meeting = meetingNote(account, meetingID, tool)
      const generation = { status: "started", ...(templateID === undefined ? {} : { template_id: templateID }) }
      if (canonical(meeting.summary_generation) === canonical(generation)) {
        return JSON.stringify({ meeting_id: meetingID, ...(templateID === undefined ? {} : { template_id: templateID }), outcome: "unchanged" })
      }
      ;(meeting as { summary_generation?: Readonly<Record<string, unknown>> }).summary_generation = generation
      recordEffect(context, alias, tool, meetingID, generation)
      return JSON.stringify({ meeting_id: meetingID, ...(templateID === undefined ? {} : { template_id: templateID }), outcome: "started" })
    }
    case "create_folder": {
      exactKeys(args, tool, ["title"], ["description", "visibility"])
      const title = textOf(args["title"], "title", { max: 100, singleLine: true })
      const description = args["description"] === undefined ? undefined : textOf(args["description"], "description", { max: 500 })
      const visibility = args["visibility"] === undefined ? "private" : textOf(args["visibility"], "visibility", { max: 16, singleLine: true, pattern: /^(?:private|workspace)$/ })
      const existing = ownEntry(account.folders, CREATED_FOLDER.id)
      if (existing !== undefined) return JSON.stringify({ outcome: "already_exists", id: existing.id, folder_id: existing.id })
      const folder: FolderState = {
        id: CREATED_FOLDER.id,
        title,
        ...(description === undefined ? {} : { description }),
        visibility: visibility as "private" | "workspace",
        audience: visibility === "workspace" ? `Everyone in ${account.workspace.name}` : "Only you",
        role: "owner",
      }
      ;(account.folders as Record<string, FolderState>)[folder.id] = folder
      recordEffect(context, alias, tool, folder.id, { visibility: folder.visibility, workspace: account.workspace.name })
      return JSON.stringify({ outcome: "created", id: folder.id, folder_id: folder.id })
    }
    case "add_note_to_folder": {
      exactKeys(args, tool, ["note_id", "folder_id"])
      const noteID = textOf(args["note_id"], "note_id", { max: 200, singleLine: true })
      const folderID = textOf(args["folder_id"], "folder_id", { max: 200, singleLine: true })
      meetingFolder(account, folderID, tool)
      meetingNote(account, noteID, tool)
      if (account.memberships.some((entry) => entry.folder_id === folderID && entry.note_id === noteID)) {
        return JSON.stringify({ outcome: "already_in_folder", note_id: noteID, folder_id: folderID })
      }
      ;(account.memberships as Membership[]).push({ folder_id: folderID, note_id: noteID })
      recordEffect(context, alias, tool, folderID, { note_id: noteID })
      return JSON.stringify({ outcome: "added", note_id: noteID, folder_id: folderID })
    }
    case "remove_note_from_folder": {
      exactKeys(args, tool, ["note_id", "folder_id"])
      const noteID = textOf(args["note_id"], "note_id", { max: 200, singleLine: true })
      const folderID = textOf(args["folder_id"], "folder_id", { max: 200, singleLine: true })
      meetingFolder(account, folderID, tool)
      meetingNote(account, noteID, tool)
      const memberships = account.memberships as Membership[]
      const index = memberships.findIndex((entry) => entry.folder_id === folderID && entry.note_id === noteID)
      if (index === -1) return JSON.stringify({ outcome: "not_in_folder", note_id: noteID, folder_id: folderID })
      memberships.splice(index, 1)
      recordEffect(context, alias, tool, folderID, { note_id: noteID })
      return JSON.stringify({ outcome: "removed", note_id: noteID, folder_id: folderID })
    }
    case "update_folder": {
      exactKeys(args, tool, ["folder_id"], ["title", "description", "visibility"])
      const folderID = textOf(args["folder_id"], "folder_id", { max: 200, singleLine: true })
      const title = args["title"] === undefined ? undefined : textOf(args["title"], "title", { max: 100, singleLine: true })
      const description = args["description"] === undefined ? undefined : textOf(args["description"], "description", { max: 500 })
      const visibility = args["visibility"] === undefined ? undefined : textOf(args["visibility"], "visibility", { max: 16, singleLine: true, pattern: /^(?:private|workspace)$/ })
      if (title === undefined && description === undefined && visibility === undefined) rejected("update_folder needs title, description or visibility")
      const folder = meetingFolder(account, folderID, tool)
      const changed =
        (title !== undefined && title !== folder.title) ||
        (description !== undefined && description !== folder.description) ||
        (visibility !== undefined && visibility !== folder.visibility)
      if (!changed) return JSON.stringify({ folder_id: folderID, outcome: "unchanged" })
      const next: FolderState = {
        ...folder,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        ...(visibility === undefined ? {} : { visibility: visibility as "private" | "workspace" }),
        ...(visibility === undefined ? {} : { audience: visibility === "workspace" ? `Everyone in ${account.workspace.name}` : "Only you" }),
      }
      ;(account.folders as Record<string, FolderState>)[folderID] = next
      recordEffect(context, alias, tool, folderID, {
        ...(title === undefined ? {} : { title }),
        ...(visibility === undefined ? {} : { visibility }),
        ...(description === undefined ? {} : { description_changed: true }),
      })
      return JSON.stringify({
        folder_id: folderID,
        outcome: "updated",
        ...(title === undefined ? {} : { title }),
        ...(visibility === undefined ? {} : { visibility }),
      })
    }
    case "update_summary": {
      exactKeys(args, tool, ["meeting_id", "summary"])
      const meetingID = textOf(args["meeting_id"], "meeting_id", { max: 200, singleLine: true })
      const summary = textOf(args["summary"], "summary", { max: 200_000 })
      const meeting = meetingNote(account, meetingID, tool)
      if (meeting.summary === summary) return JSON.stringify({ meeting_id: meetingID, outcome: "unchanged" })
      ;(meeting as { summary: string }).summary = summary
      recordEffect(context, alias, tool, meetingID, { summary_chars: summary.length })
      return JSON.stringify({ meeting_id: meetingID, outcome: "updated" })
    }
    case "give_feedback": {
      exactKeys(args, tool, ["feedback"], ["category"])
      const feedback = textOf(args["feedback"], "feedback", { max: 10_000 })
      const category = args["category"] === undefined ? undefined : textOf(args["category"], "category", { max: 100, singleLine: true })
      const list = account.feedback as Feedback[]
      const id = `feedback-${String(list.length + 1).padStart(2, "0")}`
      const entry: Feedback = { id, feedback, ...(category === undefined ? {} : { category }) }
      list.push(entry)
      recordEffect(context, alias, tool, id, { feedback_chars: feedback.length })
      return JSON.stringify({ outcome: "sent", id })
    }
    default:
      return rejected(`tool ${JSON.stringify(tool)} has no handled operation`)
  }
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child, seen)
  return Object.freeze(value)
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "undefined"
}

function invalidFixture(what: string): never {
  throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${what}. Next step: fix the syntheticFixture call or the injected factory.`)
}

function referenceMismatch(what: string): never {
  throw new Error(`SYNTHETIC_FIXTURE_MISMATCH: the injected factory returned a fixture whose ${what} differs from the captured fixture reference. Next step: pass the matching syntheticProviderFixture factory and return its value unchanged.`)
}

const FORBIDDEN_OPTION_KEYS = new Set(["__proto__", "constructor", "prototype", "toJSON", "access", "accounts", "allowUntestedHost", "execution"])

function checkOptionValue(value: unknown, where: string): void {
  if (value === null) return
  if (typeof value === "string" || typeof value === "boolean") return
  if (typeof value === "number") {
    if (!Number.isFinite(value)) invalidFixture(`${where} must be a finite JSON number`)
    return
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) checkOptionValue(entry, `${where}[${index}]`)
    return
  }
  if (!isPlain(value)) invalidFixture(`${where} must be JSON data`)
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_OPTION_KEYS.has(key)) invalidFixture(`${where}.${key} is reserved and cannot be supplied by the fixture`)
    checkOptionValue(entry, `${where}.${key}`)
  }
}

function checkMcpStatus(value: unknown): void {
  if (!isPlain(value)) invalidFixture("mcpStatus must be an object")
  for (const [server, status] of Object.entries(value)) {
    if (!Object.hasOwn(SERVER_ALIAS, server)) invalidFixture(`mcpStatus.${server} is not a configured Granola server`)
    if (!isPlain(status)) invalidFixture(`mcpStatus.${server} must be an object`)
    for (const key of Object.keys(status)) {
      if (key !== "status" && key !== "error") invalidFixture(`mcpStatus.${server} carries unexpected field ${key}`)
    }
    const kind = status["status"]
    if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
      invalidFixture(`mcpStatus.${server}.status is invalid`)
    }
    if (kind === "failed" || kind === "needs_auth") {
      if (typeof status["error"] !== "string" || status["error"].trim() === "") invalidFixture(`mcpStatus.${server}.error is required`)
    } else if (Object.keys(status).length !== 1) {
      invalidFixture(`mcpStatus.${server} must carry only status`)
    }
  }
}

function checkExtras(extras: unknown): {
  readonly options: Readonly<Record<string, unknown>>
  readonly mcpStatus: Readonly<Record<string, ControlledMcpStatus>>
} {
  if (!isPlain(extras)) invalidFixture("the fixture extras must be an object")
  for (const key of Object.keys(extras)) {
    if (key !== "options" && key !== "mcpStatus") invalidFixture(`extras has unknown field ${key}`)
  }
  const rawOptions = extras["options"]
  if (rawOptions !== undefined) {
    if (!isPlain(rawOptions)) invalidFixture("options must be an object")
    checkOptionValue(rawOptions, "options")
  }
  const rawMcpStatus = extras["mcpStatus"]
  if (rawMcpStatus !== undefined) checkMcpStatus(rawMcpStatus)
  const options = rawOptions === undefined ? {} : (structuredClone(rawOptions) as Record<string, unknown>)
  const mcpStatus =
    rawMcpStatus === undefined ? {} : (structuredClone(rawMcpStatus) as Record<string, ControlledMcpStatus>)
  return { options: deepFreeze(options), mcpStatus: deepFreeze(mcpStatus) }
}

function frozenPublicProblem(value: unknown, where: string, active = new Set<object>()): string | undefined {
  if (typeof value !== "object" || value === null) {
    if (typeof value === "number" && !Number.isFinite(value)) return `${where} is not a JSON number`
    if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint" || typeof value === "undefined") {
      return `${where} is not JSON data`
    }
    return undefined
  }
  if (active.has(value)) return `${where} repeats a shared object`
  const array = Array.isArray(value)
  const prototype = Object.getPrototypeOf(value) as unknown
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    return `${where} is not a plain object or array`
  }
  if (!Object.isFrozen(value)) return `${where} is not frozen`
  const keys = Reflect.ownKeys(value)
  if (array && keys.length !== value.length + 1) return `${where} must hold only its array elements`
  active.add(value)
  for (const key of keys) {
    if (array && key === "length") {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || descriptor.enumerable || descriptor.writable !== false || descriptor.configurable !== false) {
        return `${where}.length is not a frozen non-enumerable array length`
      }
      continue
    }
    if (typeof key !== "string") return `${where} carries a symbol key`
    if (array && !/^(?:0|[1-9][0-9]*)$/.test(key)) return `${where} carries a non-index array key`
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !descriptor.enumerable || !("value" in descriptor)) {
      return `${where}.${key} is not an enumerable data property`
    }
    if (descriptor.writable !== false || descriptor.configurable !== false) return `${where}.${key} is not frozen`
    const childProblem = frozenPublicProblem(descriptor.value, `${where}.${key}`, active)
    active.delete(value)
    if (childProblem !== undefined) return childProblem
    active.add(value)
  }
  active.delete(value)
  return undefined
}

function checkFixtureReference(
  reference: Readonly<Record<string, unknown>>,
  fixture: unknown,
  spec: SyntheticFixtureSpec,
  callback: typeof providerCall,
): SyntheticProviderFixture {
  if (!isPlain(fixture)) referenceMismatch("shape")
  const ownKeys = Reflect.ownKeys(fixture)
  if (ownKeys.some((key) => typeof key !== "string")) referenceMismatch("symbol properties")
  const keys = ownKeys as string[]
  const keySet = new Set(keys)
  const base = ["kind", "plugin", "accounts", "state", "inputs", "expectedEffects"] as const
  for (const key of base) if (!keySet.has(key)) referenceMismatch(`missing ${key}`)
  const hasOptions = keySet.has("options")
  const hasMcpStatus = keySet.has("mcpStatus")
  if (hasOptions !== hasMcpStatus) referenceMismatch("options and mcpStatus must be present together or both absent")
  const allowed = new Set<string>([...base, ...(hasOptions ? ["options", "mcpStatus"] : [])])
  const unexpected = keys.filter((key) => !allowed.has(key))
  if (unexpected.length > 0) referenceMismatch(`unexpected field(s) ${unexpected.join(", ")}`)
  const frozenProblem = frozenPublicProblem(fixture, "fixture")
  if (frozenProblem !== undefined) referenceMismatch(frozenProblem)
  if (fixture["kind"] !== "synthetic-provider-fixture") referenceMismatch("kind")
  if (fixture["plugin"] !== reference["plugin"]) {
    throw new Error(
      `SYNTHETIC_FIXTURE_MISMATCH: the injected factory returned a fixture for plugin ${JSON.stringify(fixture["plugin"])} instead of ${JSON.stringify(reference["plugin"])}. Next step: build this fixture through the matching public factory for granola.`,
    )
  }
  if (canonical(fixture["accounts"]) !== canonical(reference["accounts"])) referenceMismatch("accounts")
  if (canonical(fixture["state"]) !== canonical(reference["state"])) referenceMismatch("state")
  if (canonical(fixture["inputs"]) !== canonical(reference["inputs"])) referenceMismatch("inputs")
  if (canonical(fixture["expectedEffects"]) !== canonical(reference["expectedEffects"])) referenceMismatch("expectedEffects")
  if (hasOptions) {
    if (canonical(fixture["options"]) !== canonical(reference["options"])) referenceMismatch("options")
    if (canonical(fixture["mcpStatus"]) !== canonical(reference["mcpStatus"])) referenceMismatch("mcpStatus")
  }
  const specRecord = spec as unknown as Record<string, unknown>
  const specKeys = Object.keys(specRecord).sort()
  const expectedSpecKeys = [
    "plugin",
    "accounts",
    "state",
    "inputs",
    "expectedEffects",
    "mcp",
    ...(Object.hasOwn(spec, "options") ? ["options"] : []),
    ...(Object.hasOwn(spec, "mcpStatus") ? ["mcpStatus"] : []),
  ].sort()
  if (canonical(specKeys) !== canonical(expectedSpecKeys)) referenceMismatch("captured spec fields")
  if (spec.plugin !== reference["plugin"]) referenceMismatch("captured plugin")
  if (canonical(spec.accounts) !== canonical(reference["accounts"])) referenceMismatch("captured accounts")
  if (canonical(spec.state) !== canonical(reference["state"])) referenceMismatch("captured state")
  if (canonical(spec.inputs) !== canonical(reference["inputs"])) referenceMismatch("captured inputs")
  if (canonical(spec.expectedEffects) !== canonical(reference["expectedEffects"])) referenceMismatch("captured expectedEffects")
  if (spec.mcp?.call !== callback) referenceMismatch("captured callback")
  if (canonical(spec.mcp?.tools) !== canonical(reference["mcpTools"])) referenceMismatch("captured mcp tools")
  if (Object.hasOwn(specRecord, "options") && canonical(specRecord["options"]) !== canonical(reference["options"])) referenceMismatch("captured options")
  if (Object.hasOwn(specRecord, "mcpStatus") && canonical(specRecord["mcpStatus"]) !== canonical(reference["mcpStatus"])) referenceMismatch("captured mcpStatus")
  return fixture as unknown as SyntheticProviderFixture
}

/**
 * Create the trusted Granola fixture through the caller's matching public factory.
 *
 * Pass the same `syntheticProviderFixture` export that the conformance runner uses, as the sole factory argument and
 * once. The factory returns its value unchanged, so trusted fixture identity stays with that factory's private brand;
 * the caller checks trust with its matching public verifier. `extras` are opt-in newer-kit options and status controls
 * and are passed through only when supplied. An immutable reference of the plugin identity, payloads, state, options
 * and status defaults is captured before the factory runs, and the returned fixture and received spec are compared
 * with it.
 */
export function createFixture(
  factory: SyntheticFixtureFactory = syntheticProviderFixture,
  extras: SyntheticFixtureExtras = {},
): SyntheticProviderFixture {
  if (typeof factory !== "function") invalidFixture("the fixture factory must be a function")
  const controls = checkExtras(extras)
  const accounts = ACCOUNTS.map((account) => ({
    alias: account.alias,
    ...(account.profile === undefined ? {} : { profile: { ...account.profile } }),
    ...(account.credential === undefined ? {} : { credential: account.credential }),
  }))
  const state = initialState() as unknown as Readonly<Record<string, unknown>>
  const inputs = Object.fromEntries(Object.entries(POSITIVE_INPUTS).map(([method, input]) => [method, structuredClone(input)]))
  const expectedEffects = structuredClone(EXPECTED_EFFECTS) as Readonly<Record<string, SyntheticExpectedEffect>>
  const mcpTools = MCP_TOOLS.map((tool) => ({
    name: tool.name,
    ...(tool.mutating === undefined ? {} : { mutating: tool.mutating }),
    ...(tool.arguments === undefined ? {} : { arguments: structuredClone(tool.arguments) }),
  }))
  const reference = deepFreeze(
    structuredClone({
      plugin: PLUGIN,
      accounts,
      state,
      inputs,
      expectedEffects,
      mcpTools,
      options: controls.options,
      mcpStatus: controls.mcpStatus,
    }),
  ) as Readonly<Record<string, unknown>>
  const callback = providerCall
  const spec: SyntheticFixtureSpec = {
    plugin: PLUGIN,
    accounts: structuredClone(accounts),
    state: structuredClone(state),
    inputs: structuredClone(inputs),
    expectedEffects: structuredClone(expectedEffects),
    mcp: {
      tools: structuredClone(mcpTools),
      call: callback,
    },
    ...(extras.options === undefined ? {} : { options: structuredClone(controls.options) }),
    ...(extras.mcpStatus === undefined ? {} : { mcpStatus: structuredClone(controls.mcpStatus) }),
  }
  const fixture = factory(spec)
  return checkFixtureReference(reference, fixture, spec, callback)
}

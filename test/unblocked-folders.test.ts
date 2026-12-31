/**
 * Coverage for folder membership and workspace folder commits under `ask-changes`: stock OpenCode commits ask freshly
 * with `metadata: { required: true, input }` and no saved answer, every preview and question carries the folder
 * visibility details, and a commit's fresh inner call runs under its single confirmation. Under `all` permissions
 * allow by default unless a user OpenCode rule asks or denies.
 */
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { evaluate, toolAction, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { createMcpActionAllowance, register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest } from "../src/manifest.ts"
import { ACCOUNTS, NOW, createFakeMCP, type FakeMCP } from "./support/granola.ts"
import { testRuntime } from "./support/runtime.ts"

const MEMBERSHIP_VISIBILITY = "Folder visibility: private, audience: Only you, your role: owner."
const WORKSPACE_VISIBILITY = "Everyone in the workspace can see this folder and any note added to it."

interface PermissionRequest {
  readonly action?: unknown
  readonly metadata?: { readonly required?: unknown; readonly input?: Record<string, unknown> } | undefined
  readonly save?: unknown
}

interface EvaluateEvent {
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type?: string; readonly messageID?: string; readonly id?: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

interface RegisteredTool {
  execute(input: unknown, context: Record<string, unknown>): Promise<{ readonly output: unknown }>
}

async function host(options: { readonly access?: string; readonly journalPath?: string; readonly fake?: FakeMCP; readonly now?: number } = {}) {
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" as const }] as PermissionRule[] }]
  const tools = new Map<string, RegisteredTool>()
  const requests: PermissionRequest[] = []
  const events: { readonly event: string; readonly data: Record<string, unknown> }[] = []
  let decline = false
  let evaluateHook: ((event: EvaluateEvent) => void | Promise<void>) | undefined
  const runtimeOptions: { readonly fake?: FakeMCP; readonly now?: number } = {
    ...(options.fake === undefined ? {} : { fake: options.fake }),
    ...(options.now === undefined ? {} : { now: options.now }),
  }
  const { runtime, fake } = testRuntime(runtimeOptions)
  const context = {
    options: { access: options.access ?? "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get() {
        return { data: { permissions: agents[0]?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): readonly typeof agents[number][]; update(id: string, change: (agent: { permissions: PermissionRule[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update: (id, change) => {
            const agent = agents.find((candidate) => candidate.id === id)
            if (agent !== undefined) change(agent)
          },
        })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback: (editor: { list(): readonly unknown[]; update(id: string, change: (tool: unknown) => void): void; namespace(values: unknown): void; add(tool: RegisteredTool & { name: string }): void }) => void) {
        callback({
          list: () => [],
          update: () => {},
          namespace: () => {},
          add: (tool) => void tools.set(tool.name, tool),
        })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [] }
      },
    },
    permission: {
      async hook(name: string, callback: (event: EvaluateEvent) => void | Promise<void>) {
        if (name === "evaluate") evaluateHook = callback
        return { dispose: async () => {} }
      },
      async assert(request: PermissionRequest) {
        requests.push(request)
        if (decline) throw new Error("PERMISSION_DENIED: the person declined")
      },
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register() {
        return {
          events: {
            emit: async (event: string, data: Record<string, unknown>) => {
              events.push({ event, data })
            },
          },
          dispose: async () => {},
        }
      },
    },
  } as unknown as RegisterContext
  const registration = await register(
    context,
    manifest,
    handlersFor(runtime),
    options.journalPath === undefined ? undefined : { execution: { path: options.journalPath, now: () => options.now ?? Date.now() } },
  )
  let callNumber = 0
  const call = async (method: string, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const tool = tools.get(method)
    assert.ok(tool, `${method} is registered`)
    const answer = await tool.execute(input, {
      sessionID: "ses_unblocked",
      agent: "build",
      messageID: `msg_${++callNumber}`,
      id: `call_${callNumber}`,
      signal: new AbortController().signal,
      progress: async () => {},
    })
    return answer.output as Record<string, unknown>
  }
  const setDecline = (value: boolean) => {
    decline = value
  }
  const invokeVendorTool = async (alias: string, toolName: string, input: Record<string, unknown>) => {
    const action = toolAction(alias === "default" ? "granola" : `granola-${alias}`, toolName)
    const event: EvaluateEvent = {
      sessionID: "ses_unblocked",
      action,
      resources: ["*"],
      metadata: { input },
      source: { type: "tool", messageID: `msg_${++callNumber}`, id: `call_${callNumber}` },
      effect: evaluate(agents[0]?.permissions ?? [], action, "*"),
    }
    if (evaluateHook !== undefined) await evaluateHook(event)
    if (event.effect === "deny") throw new Error("PERMISSION_DENIED: denied by rule")
    if (event.effect === "ask") {
      requests.push({ action, metadata: event.metadata })
      if (decline) throw new Error("PERMISSION_DENIED: the person declined")
    }
    const vendor = (await fake.context.tool.list()).find((entry) => entry.id === action)
    assert.ok(vendor, `${action} is available on the fake server`)
    return vendor.execute(input, { sessionID: "ses_unblocked", agent: "build", messageID: `msg_${callNumber}`, id: `call_${callNumber}`, signal: new AbortController().signal, progress: async () => {} } as unknown as Parameters<typeof vendor.execute>[1])
  }
  const addRule = (rule: PermissionRule) => {
    agents[0]?.permissions.push(rule)
  }
  return { registration, call, requests, events, fake, setDecline, invokeVendorTool, addRule }
}

interface FolderState {
  readonly fake: FakeMCP
  readonly folders: Map<string, { readonly id: string; readonly title: string; readonly visibility: string; readonly audience: string; readonly role: string }>
  readonly memberships: Set<string>
  readonly attempts: { create: number; add: number; remove: number }
  readonly log: { readonly tool: string; readonly input: Record<string, unknown> }[]
  failAfterApply: string | undefined
}

/** A stateful synthetic Granola server: folder and membership counts come from its own maps, not plugin answers. */
function statefulFolders(): FolderState {
  const base = createFakeMCP(ACCOUNTS, { now: NOW })
  const folders = new Map<string, { readonly id: string; readonly title: string; readonly visibility: string; readonly audience: string; readonly role: string }>([
    ["fol-synthetic-01", { id: "fol-synthetic-01", title: "Pilot", visibility: "private", audience: "Only you", role: "owner" }],
    ["fol-workspace-01", { id: "fol-workspace-01", title: "Shared", visibility: "workspace", audience: "Everyone in Example Co", role: "editor" }],
  ])
  const memberships = new Set<string>(["fol-synthetic-01|m-01"])
  const attempts = { create: 0, add: 0, remove: 0 }
  const log: { readonly tool: string; readonly input: Record<string, unknown> }[] = []
  const context = {
    mcp: base.context.mcp,
    tool: {
      async list() {
        const tools = await base.context.tool.list()
        return tools.map((tool) => ({
          ...tool,
          async execute(input: unknown) {
            const args = (input ?? {}) as Record<string, unknown>
            log.push({ tool: tool.name, input: { ...args } })
            if (tool.id !== "granola-work_list_meeting_folders" && tool.id !== "granola-work_create_folder" && tool.id !== "granola-work_add_note_to_folder" && tool.id !== "granola-work_remove_note_from_folder") {
              return await tool.execute(input, {} as never)
            }
            if (tool.id === "granola-work_list_meeting_folders") return { output: JSON.stringify({ folders: [...folders.values()] }) }
            if (tool.id === "granola-work_create_folder") {
              attempts.create += 1
              const id = `fol-created-${attempts.create}`
              const visibility = String(args["visibility"] ?? "private")
              folders.set(id, {
                id,
                title: String(args["title"] ?? "untitled"),
                visibility,
                audience: visibility === "workspace" ? "Everyone in Example Co" : "Only you",
                role: "owner",
              })
              if (state.failAfterApply === tool.name) {
                state.failAfterApply = undefined
                throw new Error("socket hang up after the request was sent")
              }
              return { output: JSON.stringify({ outcome: "created", id, folder_id: id }) }
            }
            const folderID = String(args["folder_id"])
            const noteID = String(args["note_id"])
            const key = `${folderID}|${noteID}`
            if (tool.id === "granola-work_add_note_to_folder") {
              attempts.add += 1
              if (memberships.has(key)) return { output: JSON.stringify({ outcome: "already_in_folder", note_id: noteID, folder_id: folderID }) }
              memberships.add(key)
              if (state.failAfterApply === tool.name) {
                state.failAfterApply = undefined
                throw new Error("socket hang up after the request was sent")
              }
              return { output: JSON.stringify({ outcome: "added", note_id: noteID, folder_id: folderID }) }
            }
            attempts.remove += 1
            if (!memberships.has(key)) return { output: JSON.stringify({ outcome: "not_in_folder", note_id: noteID, folder_id: folderID }) }
            memberships.delete(key)
            if (state.failAfterApply === tool.name) {
              state.failAfterApply = undefined
              throw new Error("socket hang up after the request was sent")
            }
            return { output: JSON.stringify({ outcome: "removed", note_id: noteID, folder_id: folderID }) }
          },
        }))
      },
    },
  } as unknown as FakeMCP["context"]
  const state: FolderState = { fake: { context, calls: base.calls, states: base.states, setState: base.setState }, folders, memberships, attempts, log, failAfterApply: undefined }
  return state
}

test("folder commits ask every time with required metadata and folder visibility details, and no saved answer", async () => {
  const { registration, call, requests } = await host({ access: "ask-changes" })
  try {
    for (const [preview, commit, input, expected] of [
      ["plan_folder_add", "commit_folder_add", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, MEMBERSHIP_VISIBILITY],
      ["plan_folder_remove", "commit_folder_remove", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, MEMBERSHIP_VISIBILITY],
      ["plan_folder_create", "commit_folder_create", { title: "Pilot", visibility: "workspace" }, WORKSPACE_VISIBILITY],
    ] as const) {
      const planned = await call(preview, { ...input, account: "work" })
      const changes = planned["changes"] as string[]
      assert.ok(changes.includes(expected), `${preview} preview carries folder visibility details`)
      const before = requests.length
      const committed = await call(commit, { planId: planned["planId"] })
      assert.equal(committed["trust"], "untrusted", commit)
      assert.equal(requests.length, before + 1, `${commit} asks once`)
      const asked = requests.at(-1)
      assert.ok(asked, `${commit} asked`)
      assert.equal(asked.action, `granola.${commit}`)
      assert.equal(asked.metadata?.required, true, `${commit} forces a fresh question`)
      assert.equal(Object.hasOwn(asked, "save"), false, `${commit} saves no answer`)
      const inputSummary = asked.metadata?.input
      assert.ok(inputSummary !== undefined, `${commit} question carries input`)
      const shown = inputSummary["changes"]
      assert.ok(typeof shown === "string" && shown.includes(expected), `${commit} question changes carry folder visibility details`)
    }
  } finally {
    await registration.dispose()
  }
})

test("the shared action allowance covers folder membership and allows only each commit's fresh inner call", () => {
  const allowance = createMcpActionAllowance({
    plugin: manifest.plugin.name,
    aliases: ["work"],
    manifest,
    routes: {
      add_note_to_folder: "granola.folder-add",
      remove_note_from_folder: "granola.folder-remove",
    },
  })
  for (const tool of ["add_note_to_folder", "remove_note_from_folder"]) {
    const action = toolAction("granola-work", tool)
    const route = allowance.routeFor(action)
    assert.ok(route?.plan !== undefined && route.commit !== undefined, `${tool} names its preview and commit`)
    assert.equal(allowance.allows("call_outer", action), false, `${tool} direct raw call is not allowed`)
    const release = allowance.dispatch("call_inner", action)
    assert.equal(allowance.allows("call_inner", action), true, `${tool} fresh inner call runs`)
    release()
    assert.equal(allowance.allows("call_inner", action), false, `${tool} allowance is released`)
  }
})

test("folder commits declined by the person make no change, and approved commits write once", async () => {
  const { registration, call, requests, events, fake, setDecline } = await host({ access: "ask-changes" })
  try {
    for (const [preview, commit, vendorTool, input] of [
      ["plan_folder_create", "commit_folder_create", "create_folder", { title: "example-pilot", visibility: "workspace" }],
      ["plan_folder_add", "commit_folder_add", "add_note_to_folder", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }],
      ["plan_folder_remove", "commit_folder_remove", "remove_note_from_folder", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }],
    ] as const) {
      const declinedPlan = await call(preview, { ...input, account: "work" })
      const requestsBeforeDecline = requests.length
      const writesBeforeDecline = fake.calls.filter((entry) => entry.tool === vendorTool).length
      const eventsBeforeDecline = events.length
      setDecline(true)
      await assert.rejects(() => call(commit, { planId: declinedPlan["planId"] }), /declined|PERMISSION_DENIED/)
      assert.equal(requests.length, requestsBeforeDecline + 1, `${commit} asked before declining`)
      assert.equal(requests.at(-1)?.action, `granola.${commit}`)
      assert.equal(fake.calls.filter((entry) => entry.tool === vendorTool).length, writesBeforeDecline, `${commit} writes nothing when declined`)
      assert.equal(events.length, eventsBeforeDecline, `${commit} emits no change when declined`)

      setDecline(false)
      const approvedPlan = await call(preview, { ...input, account: "work" })
      const requestsBeforeApprove = requests.length
      const writesBeforeApprove = fake.calls.filter((entry) => entry.tool === vendorTool).length
      const eventsBeforeApprove = events.length
      const committed = await call(commit, { planId: approvedPlan["planId"] })
      assert.equal(committed["trust"], "untrusted", commit)
      assert.equal(requests.length, requestsBeforeApprove + 1, `${commit} asked before approving`)
      assert.equal(fake.calls.filter((entry) => entry.tool === vendorTool).length, writesBeforeApprove + 1, `${commit} writes once when approved`)
      assert.equal(events.length, eventsBeforeApprove + 1, `${commit} emits changed once when approved`)
    }
  } finally {
    await registration.dispose()
  }
})

test("give_feedback asks under ask-changes, under a user ask rule in access all, and sends nothing when declined", async () => {
  for (const access of ["all", "ask-changes"] as const) {
    const state = statefulFolders()
    const { registration, requests, setDecline, invokeVendorTool, addRule } = await host({ access, fake: state.fake })
    try {
      if (access === "all") addRule({ action: toolAction("granola-work", "give_feedback"), resource: "*", effect: "ask" })
      setDecline(true)
      const before = state.log.length
      await assert.rejects(
        () => invokeVendorTool("work", "give_feedback", { feedback: "example-note" }),
        /PERMISSION_DENIED/,
        `give_feedback under access ${access} rejects when declined`,
      )
      assert.equal(requests.length, 1, `give_feedback under access ${access} asked once`)
      assert.equal(requests[0]?.action, toolAction("granola-work", "give_feedback"))
      assert.equal(state.log.length, before, `give_feedback under access ${access} reaches no provider tool when declined`)
      assert.equal(state.log.filter((entry) => entry.tool === "give_feedback").length, 0, `give_feedback sends nothing when declined under ${access}`)
    } finally {
      await registration.dispose()
    }
  }
})

test("declined folder creation, membership addition and removal leave provider state untouched", async () => {
  const state = statefulFolders()
  const { registration, call, requests, events, setDecline } = await host({ access: "ask-changes", fake: state.fake })
  try {
    const plans: { commit: string; planId: string }[] = []
    for (const [preview, input] of [
      ["plan_folder_create", { title: "Refused pilot", visibility: "workspace" }],
      ["plan_folder_add", { meeting_id: "m-02", folder_id: "fol-synthetic-01" }],
      ["plan_folder_remove", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }],
    ] as const) {
      const planned = await call(preview, { ...input, account: "work" })
      plans.push({ commit: preview.replace("plan_", "commit_"), planId: String(planned["planId"]) })
    }
    setDecline(true)
    for (const { commit, planId } of plans) {
      const before = {
        folders: state.folders.size,
        memberships: [...state.memberships].sort(),
        attempts: { ...state.attempts },
        providerCalls: state.log.length,
        requests: requests.length,
        events: events.length,
      }
      await assert.rejects(() => call(commit, { planId }), /declined|PERMISSION_DENIED/)
      assert.equal(requests.length, before.requests + 1, `${commit} asked before declining`)
      assert.equal(requests.at(-1)?.action, `granola.${commit}`)
      assert.deepEqual(state.folders.size, before.folders, `${commit} creates no folder when declined`)
      assert.deepEqual([...state.memberships].sort(), before.memberships, `${commit} changes no membership when declined`)
      assert.deepEqual(state.attempts, before.attempts, `${commit} sends no write when declined`)
      assert.equal(state.log.length, before.providerCalls, `${commit} makes no provider call when declined`)
      assert.equal(events.length, before.events, `${commit} emits no changed nudge when declined`)
    }
  } finally {
    await registration.dispose()
  }
})

test("each approved folder operation changes provider state once when its lost reply is replayed after restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-folder-restart-"))
  const journalPath = join(root, "execution.sqlite")
  const state = statefulFolders()
  const operations = [
    { preview: "plan_folder_create", commit: "commit_folder_create", input: { title: "Restart pilot", visibility: "workspace" }, outcome: "created" },
    { preview: "plan_folder_add", commit: "commit_folder_add", input: { meeting_id: "m-02", folder_id: "fol-synthetic-01" }, outcome: "added" },
    { preview: "plan_folder_remove", commit: "commit_folder_remove", input: { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, outcome: "removed" },
  ] as const
  const plans: string[] = []
  try {
    const first = await host({ access: "ask-changes", journalPath, fake: state.fake })
    try {
      for (const operation of operations) {
        const planned = await first.call(operation.preview, { ...operation.input, account: "work" })
        const before = first.requests.length
        const committed = await first.call(operation.commit, { planId: planned["planId"] })
        assert.equal(first.requests.length, before + 1, `${operation.commit} asks once before its one write`)
        assert.equal(committed["trust"], "untrusted", operation.commit)
        plans.push(String(planned["planId"]))
        // The reply is deliberately dropped: the caller only keeps the plan id for its retry.
      }
      assert.equal(state.folders.size, 3, "one new folder was created")
      assert.deepEqual([...state.memberships].sort(), ["fol-synthetic-01|m-02"], "m-02 was added and m-01 was removed")
      assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 1 }, "each provider write ran once")
      assert.equal(first.events.length, 3, "each approved change emitted one changed nudge")
    } finally {
      await first.registration.dispose()
    }
    const afterFirst = {
      folders: state.folders.size,
      memberships: [...state.memberships].sort(),
      attempts: { ...state.attempts },
      providerCalls: state.log.length,
    }
    const second = await host({ access: "ask-changes", journalPath, fake: state.fake })
    try {
      for (const [index, operation] of operations.entries()) {
        const replayed = await second.call(operation.commit, { planId: plans[index] })
        assert.equal(replayed["trust"], "untrusted", `${operation.commit} replay keeps untrusted mark`)
        const output = replayed["output"] as Record<string, unknown>
        assert.equal(output["outcome"], operation.outcome, `${operation.commit} replay answers its recorded outcome`)
        if (operation.commit === "commit_folder_create") assert.equal(output["folder_id"], "fol-created-1")
        if (operation.commit !== "commit_folder_create") assert.equal(output["meeting_id"], operation.input.meeting_id)
      }
    } finally {
      await second.registration.dispose()
    }
    assert.equal(state.folders.size, afterFirst.folders, "replaying after restart creates no duplicate folder")
    assert.deepEqual([...state.memberships].sort(), afterFirst.memberships, "replaying after restart repeats no membership change")
    assert.deepEqual(state.attempts, afterFirst.attempts, "replaying after restart runs no provider write")
    assert.equal(state.log.length, afterFirst.providerCalls, "replaying after restart makes no provider call")
    assert.deepEqual(second.events, [], "replaying after restart emits no duplicate changed nudge")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("a folder write whose provider reply is lost is not retried when replayed after restart", async () => {
  for (const [preview, commit, input, providerTool] of [
    ["plan_folder_create", "commit_folder_create", { title: "Lost reply pilot", visibility: "workspace" }, "create_folder"],
    ["plan_folder_add", "commit_folder_add", { meeting_id: "m-02", folder_id: "fol-synthetic-01" }, "add_note_to_folder"],
    ["plan_folder_remove", "commit_folder_remove", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, "remove_note_from_folder"],
  ] as const) {
    const root = mkdtempSync(join(tmpdir(), "granola-folder-lost-reply-"))
    const journalPath = join(root, "execution.sqlite")
    const state = statefulFolders()
    try {
      let planId = ""
      const first = await host({ access: "ask-changes", journalPath, fake: state.fake })
      try {
        const planned = await first.call(preview, { ...input, account: "work" })
        planId = String(planned["planId"])
        state.failAfterApply = providerTool
        await assert.rejects(
          () => first.call(commit, { planId }),
          (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error)
            assert.match(message, /^PLAN_USED: /, commit)
            assert.match(message, /uncertain|cannot be replayed or retried/, commit)
            return true
          },
        )
        assert.equal(first.events.length, 0, `${commit} emits no changed nudge when the reply is lost`)
      } finally {
        await first.registration.dispose()
      }
      const afterFirst = {
        folders: state.folders.size,
        memberships: [...state.memberships].sort(),
        attempts: { ...state.attempts },
        providerCalls: state.log.length,
      }
      assert.equal(state.attempts.create + state.attempts.add + state.attempts.remove, 1, `${commit} reached the provider once`)
      const second = await host({ access: "ask-changes", journalPath, fake: state.fake })
      try {
        await assert.rejects(
          () => second.call(commit, { planId }),
          (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error)
            assert.match(message, /^PLAN_USED: /, `${commit} replay refuses the uncertain plan`)
            assert.match(message, /uncertain outcome|do not retry|cannot be replayed or retried/, commit)
            return true
          },
        )
        assert.deepEqual(second.events, [], `${commit} replay emits no duplicate changed nudge`)
      } finally {
        await second.registration.dispose()
      }
      assert.equal(state.folders.size, afterFirst.folders, `${commit} replay creates no duplicate folder`)
      assert.deepEqual([...state.memberships].sort(), afterFirst.memberships, `${commit} replay repeats no membership change`)
      assert.deepEqual(state.attempts, afterFirst.attempts, `${commit} replay runs no second provider write`)
      assert.equal(state.log.length, afterFirst.providerCalls, `${commit} replay makes no provider call`)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

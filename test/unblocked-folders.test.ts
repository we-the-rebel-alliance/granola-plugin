/**
 * Coverage for folder membership and workspace folder commits under `ask-changes`: stock OpenCode commits ask freshly
 * with `metadata: { required: true, input }` and no saved answer, every preview and question carries the folder
 * visibility details, and a commit's fresh inner call runs under its single confirmation. Under `all` permissions
 * allow by default unless a user OpenCode rule asks or denies.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import { evaluate, toolAction, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { createMcpActionAllowance, register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest } from "../src/manifest.ts"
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

async function host(options: { readonly access?: string } = {}) {
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" as const }] as PermissionRule[] }]
  const tools = new Map<string, RegisteredTool>()
  const requests: PermissionRequest[] = []
  const events: { readonly event: string; readonly data: Record<string, unknown> }[] = []
  let decline = false
  let evaluateHook: ((event: EvaluateEvent) => void | Promise<void>) | undefined
  const { runtime, fake } = testRuntime()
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
  const registration = await register(context, manifest, handlersFor(runtime))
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
    const { registration, requests, fake, setDecline, invokeVendorTool, addRule } = await host({ access })
    try {
      if (access === "all") addRule({ action: toolAction("granola-work", "give_feedback"), resource: "*", effect: "ask" })
      setDecline(true)
      await assert.rejects(
        () => invokeVendorTool("work", "give_feedback", { feedback: "example-note" }),
        /PERMISSION_DENIED/,
        `give_feedback under access ${access} rejects when declined`,
      )
      assert.equal(requests.length, 1, `give_feedback under access ${access} asked once`)
      assert.equal(requests[0]?.action, toolAction("granola-work", "give_feedback"))
      assert.equal(fake.calls.filter((entry) => entry.tool === "give_feedback").length, 0, `give_feedback sends nothing when declined under ${access}`)
    } finally {
      await registration.dispose()
    }
  }
})

// The shared MCP action allowance: action-backed pass-through writes are narrowed to ask in the manifest so the
// kit's shared guard refuses every direct raw call while allowing only a commit's own fresh inner call id.
import assert from "node:assert/strict"
import { test } from "node:test"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createMcpActionAllowance, register, type McpActionAllowance, type McpActionRoute, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest } from "../src/manifest.ts"
import { createProvider, type ProviderContext } from "../src/provider/client.ts"
import { NOW } from "./support/granola.ts"
import { methodCall, testRuntime } from "./support/runtime.ts"

const actionFor = (alias: string, tool: string): string => toolAction(alias === "default" ? "granola" : `granola-${alias}`, tool)

const ROUTES: Readonly<Record<string, string>> = {
  update_private_notes: "granola.notes-update",
  create_meeting_note_from_transcript: "granola.note-create",
  update_meeting_title: "granola.title-update",
  generate_summary: "granola.summary-generate",
  create_folder: "granola.folder-create",
  add_note_to_folder: "granola.folder-add",
  remove_note_from_folder: "granola.folder-remove",
}

const GUARDED_RAW_WRITES: readonly string[] = Object.keys(ROUTES)

const allowanceFor = (aliases: readonly string[]): McpActionAllowance =>
  createMcpActionAllowance({ plugin: manifest.plugin.name, aliases, manifest, routes: ROUTES })

interface EvaluateEvent {
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type?: string; readonly messageID?: string; readonly id?: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

async function hookHost(options: { readonly access?: string } = {}): Promise<{ evaluate: (event: EvaluateEvent) => void | Promise<void>; dispose: () => Promise<void> }> {
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
  const evaluators: ((event: EvaluateEvent) => void | Promise<void>)[] = []
  const { runtime } = testRuntime()
  const context = {
    options: { access: options.access ?? "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get() {
        return { data: { permissions: agents[0]?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): readonly (typeof agents)[number][]; update(id: string, change: (agent: { permissions: unknown[] }) => void): void }) => void) {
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
      async transform(callback: (editor: { list(): readonly unknown[]; update(id: string, change: (tool: unknown) => void): void; namespace(values: unknown): void; add(tool: unknown): void }) => void) {
        callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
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
        if (name === "evaluate") evaluators.push(callback)
        return {
          dispose: async () => {
            const index = evaluators.indexOf(callback)
            if (index !== -1) evaluators.splice(index, 1)
          },
        }
      },
      async assert() {},
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register() {
        return { events: { emit: async () => {} }, dispose: async () => {} }
      },
    },
  } as unknown as RegisterContext
  const allowance = allowanceFor(["work", "personal"])
  const registration = await register(context, manifest, handlersFor(runtime), { mcpGuard: allowance })
  assert.ok(evaluators.length >= 1, "the shared guard installs at least one evaluate hook")
  const evaluate = async (event: EvaluateEvent): Promise<void> => {
    for (const callback of evaluators) await callback(event)
  }
  return { evaluate, dispose: registration.dispose }
}

const eventFor = (alias: string, tool: string, id: string, effect: "allow" | "deny" | "ask" = "ask"): EvaluateEvent => ({
  sessionID: "ses_test",
  action: actionFor(alias, tool),
  resources: ["*"],
  metadata: { input: {} },
  source: { type: "tool", messageID: "msg_test", id },
  effect,
})

const expectAsked = (event: EvaluateEvent, route: McpActionRoute | undefined): void => {
  assert.equal(event.effect, "ask")
  assert.equal(event.metadata?.["required"], true)
  assert.ok(route?.plan !== undefined && route.commit !== undefined)
}

test("a direct raw Granola action write asks every time under ask-changes, even when a rule allows it", async () => {
  assert.deepEqual([...GUARDED_RAW_WRITES].sort(), [
    "add_note_to_folder",
    "create_folder",
    "create_meeting_note_from_transcript",
    "generate_summary",
    "remove_note_from_folder",
    "update_meeting_title",
    "update_private_notes",
  ])
  const allowance = allowanceFor(["default", "work", "personal"])
  for (const alias of ["default", "work", "personal"]) {
    for (const tool of GUARDED_RAW_WRITES) {
      const route = allowance.routeFor(actionFor(alias, tool))
      assert.ok(route !== undefined)
      assert.ok(allowance.actions.includes(actionFor(alias, tool)))
    }
  }
  const { evaluate, dispose } = await hookHost({ access: "ask-changes" })
  try {
    for (const alias of ["work", "personal"]) {
      for (const tool of GUARDED_RAW_WRITES) {
        const route = allowance.routeFor(actionFor(alias, tool))
        const event = eventFor(alias, tool, "call_direct", "allow")
        await evaluate(event)
        expectAsked(event, route)
      }
    }
  } finally {
    await dispose()
  }
})

test("under access all the guard leaves direct raw writes to the person's OpenCode rules", async () => {
  const { evaluate, dispose } = await hookHost({ access: "all" })
  try {
    for (const effect of ["allow", "ask"] as const) {
      const event = eventFor("work", "create_folder", "call_direct", effect)
      await evaluate(event)
      assert.equal(event.effect, effect)
    }
  } finally {
    await dispose()
  }
})

test("the guard ignores reads, non-action raw writes, plugin methods and unrelated tools", async () => {
  const { evaluate, dispose } = await hookHost()
  try {
    const untouched: EvaluateEvent[] = [
      eventFor("work", "get_meetings", "call_read", "allow"),
      eventFor("work", "update_folder", "call_raw_other", "allow"),
      eventFor("work", "update_summary", "call_raw_summary", "allow"),
      { ...eventFor("work", "get_meetings", "call_commit"), action: "granola.commit_folder_create", effect: "ask" },
      { ...eventFor("work", "get_meetings", "call_plan"), action: "granola.plan_folder_create", effect: "allow" },
      { ...eventFor("work", "get_meetings", "call_other"), action: "github_create_issue", effect: "ask" },
    ]
    for (const event of untouched) {
      const effect = event.effect
      await evaluate(event)
      assert.equal(event.effect, effect)
    }
  } finally {
    await dispose()
  }
})

test("a matched inner call is allowed only for the dispatched tool id, and the allowance does not leak", async () => {
  const allowance = allowanceFor(["default", "work", "personal"])
  const expected = actionFor("work", "create_folder")
  const release = allowance.dispatch("call_inner", expected)
  assert.equal(allowance.allows("call_inner", expected), true)
  assert.equal(allowance.allows("call_inner", actionFor("work", "generate_summary")), false)
  assert.equal(allowance.allows("call_inner", actionFor("default", "create_folder")), false)
  release()
  assert.equal(allowance.allows("call_inner", expected), false)

  const { evaluate, dispose } = await hookHost({ access: "ask-changes" })
  try {
    const allowed = eventFor("work", "create_folder", "call_inner")
    const wrongTool = eventFor("work", "generate_summary", "call_inner")
    const wrongAlias = eventFor("personal", "create_folder", "call_inner")
    const releaseHook = allowance.dispatch("call_inner", expected)
    await evaluate(allowed)
    await evaluate(wrongTool)
    await evaluate(wrongAlias)
    assert.equal(allowed.effect, "allow")
    expectAsked(wrongTool, allowance.routeFor(actionFor("work", "generate_summary")))
    expectAsked(wrongAlias, allowance.routeFor(actionFor("personal", "create_folder")))
    releaseHook()
    const after = eventFor("work", "create_folder", "call_inner")
    await evaluate(after)
    expectAsked(after, allowance.routeFor(expected))
  } finally {
    await dispose()
  }
})

test("a commit runs its vendor tool under a fresh call_<uuid> id while the outer id stays refused", async () => {
  const allowance = allowanceFor(["work"])
  const action = actionFor("work", "create_folder")
  let seen = ""
  let allowedDuring = false
  const context = {
    tool: {
      list: async () => [
        {
          id: action,
          execute: async (_input: unknown, callContext: { id?: string | undefined }) => {
            seen = callContext.id ?? ""
            allowedDuring = allowance.allows(seen, action)
            return { output: JSON.stringify({ outcome: "created", folder_id: "fol-1" }) }
          },
        },
      ],
    },
    mcp: { list: async () => ({ data: [{ name: "granola-work", status: { status: "connected" } }] }) },
  } as unknown as ProviderContext
  const provider = createProvider(context, "granola", () => NOW, allowance)
  const result = await provider.call(methodCall("work"), "work", "create_folder", { title: "Pilot" })
  assert.equal(result.output, JSON.stringify({ outcome: "created", folder_id: "fol-1" }))
  assert.match(seen, /^call_[0-9a-f-]{36}$/)
  assert.notEqual(seen, "call_outer")
  assert.equal(allowedDuring, true)
  assert.equal(allowance.allows(seen, action), false)
  assert.equal(allowance.allows("call_outer", action), false)
})

test("the manifest keeps action-backed rows asking, other raw writes by class, and no ask gap on own methods", () => {
  const checked = checkManifest(manifest)
  assert.equal(checked.ok, true, checked.ok ? "" : checked.problems.join("; "))
  for (const action of manifest.actions) {
    assert.equal(manifest.methods[action.commit]?.effect, "ask", `${action.commit} asks`)
    if (action.effects.includes("local") && action.id === "granola.meetings.export") continue
    const tool = GUARDED_RAW_WRITES.find((name) => (manifest.methods[action.commit]?.operations ?? []).includes(name))
    assert.ok(tool !== undefined, `${action.id} names a guarded raw write`)
    assert.equal(manifest.methods[`mcp:${tool}`]?.effect, "ask", `${tool} raw tool asks so the guard can refuse direct calls`)
  }
  const byClass = ["mcp:update_folder", "mcp:update_summary"]
  for (const [name, method] of Object.entries(manifest.methods)) {
    if (name.startsWith("mcp:")) {
      if (method.class === "read") continue
      if (GUARDED_RAW_WRITES.includes(name.slice("mcp:".length))) assert.equal(method.effect, "ask", `${name} is action-backed`)
      else if (byClass.includes(name)) assert.equal(method.effect, undefined, `${name} follows its write class`)
      else assert.equal(method.effect, "ask", `${name} keeps its existing send ask`)
      continue
    }
    if (method.commits !== undefined) assert.equal(method.effect, "ask", `${name} asks`)
    else if (method.class === "read") assert.equal(method.effect, undefined, `${name} read has no unexpected effect`)
    else assert.equal(method.effect, "ask", `${name} change asks`)
  }
})

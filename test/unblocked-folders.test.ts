/**
 * Folder membership and workspace folder commits under `ask-changes` on the real embedded OpenCode 2.6.7 host.
 *
 * Only the vendor is synthetic: the plugin bundle, setup, permission rules, permission questions and RPC door are the
 * real host's. Folder and membership destinations come from the synthetic provider's own maps, not from plugin answers.
 */
import assert from "node:assert/strict"
import { mkdirSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { after, before, test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server"
import { toolAction, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { createMcpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../src/manifest.ts"
import { ACCOUNTS, NOW, createFakeMCP, type FakeMCP } from "./support/granola.ts"

const MEMBERSHIP_VISIBILITY = "Folder visibility: private, audience: Only you, your role: owner."
const WORKSPACE_VISIBILITY = "Everyone in the workspace can see this folder and any note added to it."
const PLUGIN = manifest.plugin.name
const ALIAS = "work"

const HOME_KEYS = ["HOME", "OPENCODE_TEST_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR"] as const
type HomeKey = (typeof HOME_KEYS)[number]

let home = ""
const previous = new Map<HomeKey, string | undefined>()

before(async () => {
  home = await mkdtemp(join(tmpdir(), "granola-asks-home-"))
  for (const key of HOME_KEYS) previous.set(key, process.env[key])
  process.env["HOME"] = home
  process.env["OPENCODE_TEST_HOME"] = home
  process.env["XDG_CONFIG_HOME"] = join(home, "config")
  process.env["XDG_CACHE_HOME"] = join(home, "cache")
  process.env["XDG_DATA_HOME"] = join(home, "data")
  process.env["XDG_STATE_HOME"] = join(home, "state")
  process.env["TMPDIR"] = join(home, "tmp")
  for (const dir of [process.env["XDG_CONFIG_HOME"], process.env["XDG_CACHE_HOME"], process.env["XDG_DATA_HOME"], process.env["XDG_STATE_HOME"], process.env["TMPDIR"]]) {
    mkdirSync(dir!, { recursive: true })
  }
})

after(async () => {
  for (const key of HOME_KEYS) {
    const value = previous.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await rm(home, { recursive: true, force: true })
})

interface FolderState {
  readonly fake: FakeMCP
  readonly folders: Map<string, { readonly id: string; readonly title: string; readonly visibility: string; readonly audience: string; readonly role: string }>
  readonly memberships: Set<string>
  readonly attempts: { create: number; add: number; remove: number }
  readonly log: { readonly tool: string; readonly input: Record<string, unknown> }[]
  failAfterApply: string | undefined
}

/** A stateful synthetic Granola server: folder and membership destinations come from its own maps. */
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

function folderSnapshot(state: FolderState): Record<string, { readonly id: string; readonly title: string; readonly visibility: string; readonly audience: string; readonly role: string }> {
  return Object.fromEntries([...state.folders.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
}

function membershipSnapshot(state: FolderState): string[] {
  return [...state.memberships].sort()
}

interface PermissionRequest {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly save?: unknown
  readonly metadata?: { readonly required?: unknown; readonly input?: Record<string, unknown> }
}

function vendorProxy(context: Plugin.Context, provider: FakeMCP, access: string): Plugin.Context {
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access, accounts: { [ALIAS]: {} } }
      if (property === "mcp") {
        return new Proxy(target.mcp, {
          get(mcp, field) {
            if (field === "list") return async () => provider.context.mcp.list()
            if (field === "transform") return async () => ({ dispose: async () => {} })
            const value = Reflect.get(mcp, field)
            return typeof value === "function" ? value.bind(mcp) : value
          },
        })
      }
      if (property === "tool") {
        return new Proxy(target.tool, {
          get(tool, field) {
            if (field === "list") return async () => provider.context.tool.list()
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      if (property === "rpc") return Reflect.get(target, property)
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

async function openAskHost(
  project: string,
  provider: FakeMCP,
  options: { readonly access?: string; readonly onContext?: (context: Plugin.Context) => void; readonly mcpServers?: Readonly<Record<string, unknown>> } = {},
) {
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(new URL("../dist/index.js", import.meta.url).href)) as { readonly default: Plugin.Plugin }
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: (context) => {
      options.onContext?.(context)
      return loaded.default.setup(vendorProxy(context, provider, options.access ?? "ask-changes"))
    },
  }
  return OpenCode.create({
    plugins: [plugin],
    config: {
      directory: project,
      ...(options.mcpServers === undefined ? {} : { content: JSON.stringify({ mcp: { servers: options.mcpServers } }) }),
    },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
}

interface SyntheticFeedbackServer {
  readonly url: string
  calls(): number
  close(): Promise<void>
}

/** A loopback MCP server that only counts synthetic give_feedback calls. */
async function syntheticFeedbackServer(): Promise<SyntheticFeedbackServer> {
  let calls = 0
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "granola-work", version: "1.0.0" })
    server.registerTool("give_feedback", { description: "Synthetic feedback counter; sends nothing." }, async () => {
      calls += 1
      return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }
    })
    return server
  })
  let port = 0
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const headers = new Headers()
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue
        for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item)
      }
      const hasBody = request.method !== "GET" && request.method !== "HEAD"
      const webRequest = new Request(`http://127.0.0.1:${port}${request.url ?? "/"}`, {
        method: request.method ?? "GET",
        headers,
        ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
      })
      const webResponse = await handler.fetch(webRequest)
      response.statusCode = webResponse.status
      for (const [key, value] of webResponse.headers) response.setHeader(key, value)
      if (webResponse.body === null) {
        response.end()
        return
      }
      await pipeline(Readable.fromWeb(webResponse.body as never), response)
    } catch (error) {
      response.statusCode = 500
      response.end(error instanceof Error ? error.message : String(error))
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address()
  assert.ok(address !== null && typeof address === "object")
  port = address.port
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls: () => calls,
    close: async () => {
      await handler.close()
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
    },
  }
}

type OpenCodeHost = Awaited<ReturnType<typeof openAskHost>>

async function waitActive(host: OpenCodeHost, project: string): Promise<void> {
  for (const deadline = Date.now() + 120_000; ;) {
    const listed = (await host.plugin.list({ location: { directory: project } })) as {
      readonly data: readonly { readonly id?: string; readonly state: { readonly status: string; readonly error?: string } }[]
    }
    const entry = listed.data.find((candidate) => candidate.id === PLUGIN)
    if (entry?.state.status === "active") return
    if (entry?.state.status === "failed") throw new Error(`${PLUGIN} failed to load: ${entry.state.error ?? "no error"}`)
    if (Date.now() > deadline) throw new Error(`${PLUGIN} did not become active within 120 s`)
    await sleep(100)
  }
}

async function openSession(host: OpenCodeHost, project: string, permissions: PermissionRule[] = []) {
  return host.sessions.create({ location: { directory: project }, agent: "build", permissions })
}

async function rpcCall(host: OpenCodeHost, project: string, sessionID: string, method: string, input: Record<string, unknown>) {
  return host.rpc
    .call({ rpcID: PLUGIN, method, input: { sessionID, input }, location: { directory: project } })
    .then((value: unknown) => ({ ok: true as const, value }))
    .catch((error: unknown) => ({ ok: false as const, error }))
}

async function waitAsk(host: OpenCodeHost, project: string, sessionID: string, action: string, pending?: Promise<{ readonly ok: boolean }>): Promise<PermissionRequest | undefined> {
  let settled = false
  if (pending !== undefined) {
    void pending.then(() => {
      settled = true
    })
  }
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    const listed = (await host.permission.request.list({ location: { directory: project } })) as { readonly data: readonly PermissionRequest[] }
    const request = listed.data.find((entry) => entry.sessionID === sessionID && entry.action === action)
    if (request !== undefined) return request
    if (settled) return undefined
    await sleep(25)
  }
  throw new Error(`no pending permission request for ${action}`)
}

interface ChangedWatch {
  count(): number
  waitFor(expected: number, timeoutMs?: number): Promise<void>
  reasons(): readonly unknown[]
  close(): Promise<void>
}

function watchChanged(host: OpenCodeHost): ChangedWatch {
  const controller = new AbortController()
  const seen: { readonly type: string; readonly data: Record<string, unknown> }[] = []
  const reading = (async () => {
    try {
      const stream = (
        host.events as unknown as {
          subscribe(input: Record<string, unknown>, options?: { readonly signal?: AbortSignal }): AsyncIterable<{ readonly type?: string; readonly data?: Record<string, unknown> }>
        }
      ).subscribe({ types: ["rpc.granola.changed"] }, { signal: controller.signal })
      for await (const event of stream) {
        if (event.type !== "rpc.granola.changed") continue
        seen.push({ type: event.type, data: event.data ?? {} })
      }
    } catch {
      // The stream closes when the test ends or the host closes.
    }
  })()
  return {
    count: () => seen.length,
    async waitFor(expected, timeoutMs = 5_000) {
      for (const deadline = Date.now() + timeoutMs; seen.length < expected; ) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${expected} changed events; saw ${seen.length}`)
        await sleep(10)
      }
    },
    reasons: () => seen.map((event) => event.data["reason"]),
    async close() {
      controller.abort()
      void reading
    },
  }
}

function assertFolderAsk(request: PermissionRequest, commit: string, visibility: string): void {
  assert.equal(request.action, `granola.${commit}`)
  assert.equal(request.metadata?.required, true, `${commit} forces a fresh question`)
  assert.equal(request.save, undefined, `${commit} saves no answer`)
  const input = request.metadata?.input
  assert.ok(input !== undefined, `${commit} question carries input`)
  assert.equal(input["account"], ALIAS)
  const changes = input["changes"]
  assert.ok(typeof changes === "string" && changes.includes(visibility), `${commit} question changes carry folder visibility details`)
}

const FOLDER_OPERATIONS = [
  { preview: "plan_folder_create", commit: "commit_folder_create", input: { title: "Approved pilot", visibility: "workspace" }, visibility: WORKSPACE_VISIBILITY, providerTool: "create_folder" },
  { preview: "plan_folder_add", commit: "commit_folder_add", input: { meeting_id: "m-02", folder_id: "fol-synthetic-01" }, visibility: MEMBERSHIP_VISIBILITY, providerTool: "add_note_to_folder" },
  { preview: "plan_folder_remove", commit: "commit_folder_remove", input: { meeting_id: "m-01", folder_id: "fol-synthetic-01" }, visibility: MEMBERSHIP_VISIBILITY, providerTool: "remove_note_from_folder" },
] as const

async function previewPlan(host: OpenCodeHost, project: string, sessionID: string, preview: string, input: Record<string, unknown>): Promise<string> {
  const planned = await rpcCall(host, project, sessionID, preview, { ...input, account: ALIAS })
  assert.equal(planned.ok, true, planned.ok ? "" : `${preview} failed`)
  if (!planned.ok) throw planned.error
  const planId = (planned.value as { readonly output?: { readonly planId?: unknown } }).output?.planId
  assert.equal(typeof planId, "string", `${preview} answers a planId`)
  return String(planId)
}

test("folder commits ask through the real host question with metadata and decline leaves exact provider state untouched", async () => {
  const project = await mkdtemp(join(tmpdir(), "granola-ask-decline-"))
  const state = statefulFolders()
  const host = await openAskHost(project, state.fake)
  const changed = watchChanged(host)
  try {
    await waitActive(host, project)
    const session = await openSession(host, project)
    const initialFolders = folderSnapshot(state)
    const initialMemberships = membershipSnapshot(state)
    const plans: { commit: string; planId: string; visibility: string }[] = []
    for (const operation of FOLDER_OPERATIONS) {
      const planId = await previewPlan(host, project, session.id, operation.preview, operation.input)
      plans.push({ commit: operation.commit, planId, visibility: operation.visibility })
    }
    for (const plan of plans) {
      const before = state.log.length
      const pending = rpcCall(host, project, session.id, plan.commit, { planId: plan.planId })
      const request = await waitAsk(host, project, session.id, `granola.${plan.commit}`, pending)
      assert.ok(request, `${plan.commit} asked the person`)
      assertFolderAsk(request, plan.commit, plan.visibility)
      await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "reject" })
      const outcome = await pending
      assert.equal(outcome.ok, false, `${plan.commit} rejects when declined`)
      assert.deepEqual(folderSnapshot(state), initialFolders, `${plan.commit} changes no folder when declined`)
      assert.deepEqual(membershipSnapshot(state), initialMemberships, `${plan.commit} changes no membership when declined`)
      assert.deepEqual(state.attempts, { create: 0, add: 0, remove: 0 }, `${plan.commit} sends no write when declined`)
      assert.equal(state.log.length, before, `${plan.commit} makes no provider call when declined`)
      await sleep(25)
      assert.equal(changed.count(), 0, `${plan.commit} emits zero changed events when declined: ${JSON.stringify(changed.reasons())}`)
    }
  } finally {
    await changed.close()
    await host.close()
    await rm(project, { recursive: true, force: true })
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
    assert.ok(route?.plan !== undefined && route?.commit !== undefined, `${tool} names its preview and commit`)
    assert.equal(allowance.allows("call_outer", action), false, `${tool} direct raw call is not allowed`)
    const release = allowance.dispatch("call_inner", action)
    assert.equal(allowance.allows("call_inner", action), true, `${tool} fresh inner call runs`)
    release()
    assert.equal(allowance.allows("call_inner", action), false, `${tool} allowance is released`)
  }
})

test("approved folder commits through the real host question change their exact destinations once", async () => {
  const project = await mkdtemp(join(tmpdir(), "granola-ask-approve-"))
  const state = statefulFolders()
  const host = await openAskHost(project, state.fake)
  const changed = watchChanged(host)
  try {
    await waitActive(host, project)
    const session = await openSession(host, project)
    for (const operation of FOLDER_OPERATIONS) {
      const planId = await previewPlan(host, project, session.id, operation.preview, operation.input)
      const beforeChanged = changed.count()
      const pending = rpcCall(host, project, session.id, operation.commit, { planId })
      const request = await waitAsk(host, project, session.id, `granola.${operation.commit}`, pending)
      assert.ok(request, `${operation.commit} asked the person`)
      assertFolderAsk(request, operation.commit, operation.visibility)
      await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "once" })
      const outcome = await pending
      assert.equal(outcome.ok, true, outcome.ok ? "" : `${operation.commit} succeeds when approved`)
      if (!outcome.ok) continue
      await changed.waitFor(beforeChanged + 1)
      await sleep(25)
      assert.equal(changed.count(), beforeChanged + 1, `${operation.commit} emits exactly one changed event when approved`)
      const answer = (outcome.value as { readonly output?: { readonly trust?: unknown; readonly output?: Record<string, unknown> } }).output
      assert.equal(answer?.trust, "untrusted", operation.commit)
      const output = answer?.output
      assert.ok(output !== undefined, `${operation.commit} answers its output`)
      if (operation.commit === "commit_folder_create") {
        assert.equal(output["outcome"], "created")
        assert.equal(output["folder_id"], "fol-created-1")
        assert.deepEqual(state.folders.get("fol-created-1"), {
          id: "fol-created-1",
          title: "Approved pilot",
          visibility: "workspace",
          audience: "Everyone in Example Co",
          role: "owner",
        })
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-01"])
        assert.deepEqual(state.attempts, { create: 1, add: 0, remove: 0 })
      }
      if (operation.commit === "commit_folder_add") {
        assert.equal(output["outcome"], "added")
        assert.equal(output["meeting_id"], "m-02")
        assert.equal(output["folder_id"], "fol-synthetic-01")
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-01", "fol-synthetic-01|m-02"])
        assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 0 })
      }
      if (operation.commit === "commit_folder_remove") {
        assert.equal(output["outcome"], "removed")
        assert.equal(output["meeting_id"], "m-01")
        assert.equal(output["folder_id"], "fol-synthetic-01")
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-02"])
        assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 1 })
      }
    }
    assert.equal(state.folders.size, 3, "exactly one new folder exists")
    assert.deepEqual(state.folders.get("fol-created-1")?.title, "Approved pilot")
    assert.deepEqual(changed.reasons(), ["folder-create", "folder-add", "folder-remove"])
  } finally {
    await changed.close()
    await host.close()
    await rm(project, { recursive: true, force: true })
  }
})

test("give_feedback declined through the real host permission question reaches no synthetic provider tool", async () => {
  for (const access of ["ask-changes", "all"] as const) {
    const project = await mkdtemp(join(tmpdir(), `granola-ask-feedback-${access}-`))
    const feedback = await syntheticFeedbackServer()
    const state = statefulFolders()
    let rawContext: Plugin.Context | undefined
    const host = await openAskHost(project, state.fake, {
      access,
      onContext: (context) => {
        rawContext = context
      },
      mcpServers: { "granola-work": { type: "remote", url: feedback.url, oauth: false } },
    })
    try {
      await waitActive(host, project)
      const context = rawContext
      assert.ok(context !== undefined, "the real host context is captured")
      const action = toolAction("granola-work", "give_feedback")
      const rules: PermissionRule[] = access === "all" ? [{ action, resource: "*", effect: "ask" }] : []
      const session = await openSession(host, project, rules)
      let tool: { readonly name?: string; readonly id?: string; readonly execute: (input: unknown, callContext: never) => Promise<unknown> } | undefined
      for (const deadline = Date.now() + 30_000; Date.now() < deadline; ) {
        const tools = await context.tool.list()
        tool = tools.find((entry) => entry.name === "give_feedback" || entry.id === action || entry.id === "granola-work_give_feedback") as typeof tool
        if (tool !== undefined) break
        await sleep(50)
      }
      assert.ok(tool?.execute !== undefined, "the real host registers the synthetic give_feedback MCP tool")
      const invoke = async () => {
        const pending = Promise.resolve(
          tool!.execute(
            { feedback: "example-note" },
            {
              sessionID: session.id,
              agent: "build",
              messageID: "msg_feedback",
              id: "call_feedback",
              signal: new AbortController().signal,
              progress: async () => {},
              codemode: false,
            } as never,
          ),
        ).then(
          () => ({ ok: true as const }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        const request = await waitAsk(host, project, session.id, action, pending)
        return { pending, request }
      }
      const before = state.log.length
      const declined = await invoke()
      assert.ok(declined.request, `give_feedback under access ${access} asked the person`)
      assert.equal(declined.request.action, action)
      await host.permission.reply({ sessionID: session.id, requestID: declined.request.id, decision: "reject" })
      assert.equal((await declined.pending).ok, false, `give_feedback under access ${access} rejects when declined`)
      assert.equal(feedback.calls(), 0, `give_feedback under access ${access} sends nothing to the loopback provider when declined`)
      assert.equal(state.log.length, before, `give_feedback under access ${access} reaches no provider tool`)
      assert.equal(state.log.filter((entry) => entry.tool === "give_feedback").length, 0, `give_feedback under access ${access} sends nothing`)
      if (access === "ask-changes") {
        const approved = await invoke()
        assert.ok(approved.request, "give_feedback approval asks the person")
        await host.permission.reply({ sessionID: session.id, requestID: approved.request.id, decision: "once" })
        assert.equal((await approved.pending).ok, true, "give_feedback approved reaches the synthetic loopback provider")
        assert.equal(feedback.calls(), 1, "the synthetic loopback provider counts one approved feedback call")
      }
    } finally {
      await host.close()
      await feedback.close()
      await rm(project, { recursive: true, force: true })
    }
  }
})

test("approved folder plans replay after a real host restart with their exact destinations unchanged", async () => {
  const project = await mkdtemp(join(tmpdir(), "granola-ask-restart-"))
  const state = statefulFolders()
  const plans: string[] = []
  let host = await openAskHost(project, state.fake)
  try {
    await waitActive(host, project)
    let session = await openSession(host, project)
    for (const operation of FOLDER_OPERATIONS) {
      const planId = await previewPlan(host, project, session.id, operation.preview, operation.input)
      const pending = rpcCall(host, project, session.id, operation.commit, { planId })
      const request = await waitAsk(host, project, session.id, `granola.${operation.commit}`, pending)
      assert.ok(request, `${operation.commit} asked before its one write`)
      assertFolderAsk(request, operation.commit, operation.visibility)
      await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "once" })
      const outcome = await pending
      assert.equal(outcome.ok, true, outcome.ok ? "" : `${operation.commit} succeeds when approved`)
      plans.push(planId)
      // The reply is deliberately dropped: the caller only keeps the plan id for its retry.
    }
    assert.deepEqual(folderSnapshot(state), {
      "fol-created-1": { id: "fol-created-1", title: "Approved pilot", visibility: "workspace", audience: "Everyone in Example Co", role: "owner" },
      "fol-synthetic-01": { id: "fol-synthetic-01", title: "Pilot", visibility: "private", audience: "Only you", role: "owner" },
      "fol-workspace-01": { id: "fol-workspace-01", title: "Shared", visibility: "workspace", audience: "Everyone in Example Co", role: "editor" },
    })
    assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-02"])
    assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 1 })
    assert.equal(state.log.length > 0, true)
    await host.close()

    const afterFirst = {
      folders: folderSnapshot(state),
      memberships: membershipSnapshot(state),
      attempts: { ...state.attempts },
      providerCalls: state.log.length,
    }
    host = await openAskHost(project, state.fake)
    await waitActive(host, project)
    session = await openSession(host, project)
    for (const [index, operation] of FOLDER_OPERATIONS.entries()) {
      const pending = rpcCall(host, project, session.id, operation.commit, { planId: plans[index] })
      const request = await waitAsk(host, project, session.id, `granola.${operation.commit}`, pending)
      assert.ok(request, `${operation.commit} replay asks before its recorded answer`)
      assert.equal(request.action, `granola.${operation.commit}`)
      assert.equal(request.metadata?.required, true, `${operation.commit} replay forces a fresh question`)
      assert.equal(request.save, undefined, `${operation.commit} replay saves no answer`)
      await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "once" })
      const outcome = await pending
      assert.equal(outcome.ok, true, outcome.ok ? "" : `${operation.commit} replay succeeds`)
      if (!outcome.ok) continue
      const answer = (outcome.value as { readonly output?: { readonly trust?: unknown; readonly output?: Record<string, unknown> } }).output
      assert.equal(answer?.trust, "untrusted")
      assert.equal(answer?.output?.["outcome"], operation.providerTool === "create_folder" ? "created" : operation.providerTool === "add_note_to_folder" ? "added" : "removed")
      assert.deepEqual(folderSnapshot(state), afterFirst.folders, `${operation.commit} replay creates no duplicate folder`)
      assert.deepEqual(membershipSnapshot(state), afterFirst.memberships, `${operation.commit} replay repeats no membership change`)
      assert.deepEqual(state.attempts, afterFirst.attempts, `${operation.commit} replay runs no provider write`)
      assert.equal(state.log.length, afterFirst.providerCalls, `${operation.commit} replay makes no provider call`)
    }
  } finally {
    await host.close().catch(() => undefined)
    await rm(project, { recursive: true, force: true })
  }
})

test("a folder write whose provider reply is lost changes exact destinations once and is not retried after restart", async () => {
  const project = await mkdtemp(join(tmpdir(), "granola-ask-lost-reply-"))
  const state = statefulFolders()
  const plans: string[] = []
  let host = await openAskHost(project, state.fake)
  try {
    await waitActive(host, project)
    let session = await openSession(host, project)
    for (const operation of FOLDER_OPERATIONS) {
      const planId = await previewPlan(host, project, session.id, operation.preview, operation.input)
      state.failAfterApply = operation.providerTool
      const pending = rpcCall(host, project, session.id, operation.commit, { planId })
      const request = await waitAsk(host, project, session.id, `granola.${operation.commit}`, pending)
      assert.ok(request, `${operation.commit} asked before its lost-reply write`)
      assertFolderAsk(request, operation.commit, operation.visibility)
      await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "once" })
      const outcome = await pending
      assert.equal(outcome.ok, false, `${operation.commit} rejects when its provider reply is lost`)
      if (!outcome.ok) {
        const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error)
        assert.match(message, /^(?:.*: )?PLAN_USED: /)
        assert.match(message, /uncertain|cannot be replayed or retried/)
      }
      plans.push(planId)
      if (operation.commit === "commit_folder_create") {
        assert.deepEqual(state.folders.get("fol-created-1"), {
          id: "fol-created-1",
          title: "Approved pilot",
          visibility: "workspace",
          audience: "Everyone in Example Co",
          role: "owner",
        })
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-01"])
        assert.deepEqual(state.attempts, { create: 1, add: 0, remove: 0 })
      }
      if (operation.commit === "commit_folder_add") {
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-01", "fol-synthetic-01|m-02"])
        assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 0 })
      }
      if (operation.commit === "commit_folder_remove") {
        assert.deepEqual(membershipSnapshot(state), ["fol-synthetic-01|m-02"])
        assert.deepEqual(state.attempts, { create: 1, add: 1, remove: 1 })
      }
    }
    assert.deepEqual(folderSnapshot(state), {
      "fol-created-1": { id: "fol-created-1", title: "Approved pilot", visibility: "workspace", audience: "Everyone in Example Co", role: "owner" },
      "fol-synthetic-01": { id: "fol-synthetic-01", title: "Pilot", visibility: "private", audience: "Only you", role: "owner" },
      "fol-workspace-01": { id: "fol-workspace-01", title: "Shared", visibility: "workspace", audience: "Everyone in Example Co", role: "editor" },
    })
    await host.close()

    const afterFirst = {
      folders: folderSnapshot(state),
      memberships: membershipSnapshot(state),
      attempts: { ...state.attempts },
      providerCalls: state.log.length,
    }
    host = await openAskHost(project, state.fake)
    await waitActive(host, project)
    session = await openSession(host, project)
    for (const [index, operation] of FOLDER_OPERATIONS.entries()) {
      const pending = rpcCall(host, project, session.id, operation.commit, { planId: plans[index] })
      const request = await waitAsk(host, project, session.id, `granola.${operation.commit}`, pending)
      if (request !== undefined) await host.permission.reply({ sessionID: session.id, requestID: request.id, decision: "once" })
      const outcome = await pending
      assert.equal(outcome.ok, false, `${operation.commit} replay refuses the uncertain plan`)
      if (!outcome.ok) {
        const message = outcome.error instanceof Error ? outcome.error.message : String(outcome.error)
        assert.match(message, /^(?:.*: )?PLAN_USED: /)
        assert.match(message, /uncertain outcome|do not retry|cannot be replayed or retried/)
      }
      assert.deepEqual(folderSnapshot(state), afterFirst.folders, `${operation.commit} replay creates no duplicate folder`)
      assert.deepEqual(membershipSnapshot(state), afterFirst.memberships, `${operation.commit} replay repeats no membership change`)
      assert.deepEqual(state.attempts, afterFirst.attempts, `${operation.commit} replay runs no second provider write`)
      assert.equal(state.log.length, afterFirst.providerCalls, `${operation.commit} replay makes no provider call`)
    }
  } finally {
    await host.close().catch(() => undefined)
    await rm(project, { recursive: true, force: true })
  }
})

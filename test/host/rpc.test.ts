/**
 * `events_list` on the real OpenCode 2.6.7 RPC door.
 *
 * The other host tests call `status` (whose schema carries no `pattern` keyword) and refusal paths that throw before
 * the answer is encoded. Neither proves that a populated page validates when the host encodes it. This run calls
 * `events_list` through `host.rpc.call` and requires a page with events, which is the check that failed on
 * `plugin-contract` v0.4.0 with `rpc.invalid_output` at the page schema's `pattern` keyword.
 *
 * Only the vendor is faked: `ctx.mcp` lists one connected server and `ctx.tool.list` answers Granola's tools. The
 * plugin's own `setup`, `register`, the RPC door and the host's output encoding are real.
 */
import assert from "node:assert/strict"
import { mkdirSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { after, before, test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { PAID_PLAN, createFakeMCP } from "../support/granola.ts"

const PLUGIN = "granola"
const ALIAS = "work"
const PROJECT_PREFIX = "granola-rpc-"
const ACTIVATION_TIMEOUT_MS = 120_000

const HOME_KEYS = ["HOME", "OPENCODE_TEST_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR"] as const
type HomeKey = (typeof HOME_KEYS)[number]

let home = ""
const previous = new Map<HomeKey, string | undefined>()

before(async () => {
  home = await mkdtemp(join(tmpdir(), "granola-rpc-home-"))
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

const NOW = Date.now()
const SINCE = new Date(NOW - 86_400_000).toISOString()

/** Two meetings inside the last day, so the page is populated whatever the account's plan answers. */
const fake = createFakeMCP(
  {
    work: {
      email: "ada@example.test",
      plan: PAID_PLAN,
      meetings: [
        { id: "rpc-1", title: "RPC one", at: new Date(NOW - 3_600_000).toISOString(), attended: true, participants: [], summary: "The first recent meeting." },
        { id: "rpc-2", title: "RPC two", at: new Date(NOW - 7_200_000).toISOString(), attended: true, participants: [], summary: "The second recent meeting." },
      ],
    },
  },
  { now: NOW },
)

/** The vendor is a fake: one connected server and its tools, and nothing else differs from the host. */
function vendorProxy(context: Plugin.Context): Plugin.Context {
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access: "all", accounts: { [ALIAS]: {} } }
      if (property === "mcp") {
        return new Proxy(target.mcp, {
          get(mcp, field) {
            if (field === "list") return async () => fake.context.mcp.list()
            const value = Reflect.get(mcp, field)
            return typeof value === "function" ? value.bind(mcp) : value
          },
        })
      }
      if (property === "tool") {
        return new Proxy(target.tool, {
          get(tool, field) {
            if (field === "list") return async () => fake.context.tool.list()
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      // `ctx.rpc` is itself a callable that carries `register`; binding it would drop that property, so it passes as is.
      if (property === "rpc") return Reflect.get(target, property)
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

test("events_list answers a populated page over the RPC door without rpc.invalid_output", { timeout: ACTIVATION_TIMEOUT_MS + 30_000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), PROJECT_PREFIX))
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(new URL("../../dist/plugin.js", import.meta.url).href)) as { readonly default: Plugin.Plugin }
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: (context) => loaded.default.setup(vendorProxy(context)),
  }
  const host = await OpenCode.create({
    plugins: [plugin],
    config: { directory: project },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
  try {
    const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
    for (const deadline = Date.now() + ACTIVATION_TIMEOUT_MS; ;) {
      const listed = (await host.plugin.list({ location: { directory: project } })) as {
        readonly data: readonly { readonly id?: string; readonly state: { readonly status: string; readonly error?: string } }[]
      }
      const entry = listed.data.find((candidate) => candidate.id === PLUGIN)
      if (entry?.state.status === "active") break
      if (entry?.state.status === "failed") throw new Error(`${PLUGIN} failed to load: ${entry.state.error ?? "no error"}`)
      if (Date.now() > deadline) throw new Error(`${PLUGIN} did not become active within ${ACTIVATION_TIMEOUT_MS} ms`)
      await sleep(250)
    }

    const answer = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "events_list",
      input: { sessionID: session.id, input: { source: "granola", account: ALIAS, since: SINCE } },
      location: { directory: project },
    })) as { readonly output?: unknown }
    const page = answer.output as {
      readonly source?: unknown
      readonly account?: unknown
      readonly events?: readonly { readonly external_id?: string }[]
      readonly cursor?: unknown
      readonly trust?: unknown
    }
    assert.equal(page.source, "granola")
    assert.equal(page.account, ALIAS)
    assert.equal(Array.isArray(page.events), true)
    assert.ok((page.events?.length ?? 0) > 0, "the page carries at least one event")
    assert.equal(typeof page.cursor, "string")
    assert.equal(page.trust, "untrusted")
  } finally {
    await host.close()
    await rm(project, { recursive: true, force: true })
  }
})

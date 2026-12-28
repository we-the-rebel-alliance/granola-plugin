/**
 * Lazy startup stub checks for `dist/index.js` (generated with `buildLazyStubSource`, `mcpOAuth: "client"`)
 * and parity with the full `dist/plugin.js` bundle.
 */
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { manifest, version } from "../src/manifest.ts"
import { MCP_URL } from "../src/provider/client.ts"

interface PluginModule {
  readonly id: string
  setup(ctx: Record<string, unknown>): Promise<() => Promise<void>>
}

type RpcHandler = (input: unknown, rpcContext?: unknown) => Promise<unknown>

interface McpConfig {
  readonly type?: string
  readonly url?: string
  readonly headers?: Record<string, string>
  readonly oauth?: Record<string, unknown>
  readonly disabled?: boolean
}

const DIST_INDEX = new URL("../dist/index.js", import.meta.url)
const DIST_PLUGIN = new URL("../dist/plugin.js", import.meta.url)

function loadModule(url: URL | string): Promise<{ readonly default: PluginModule }> {
  const href = typeof url === "string" ? url : url.href
  return import(href) as Promise<{ readonly default: PluginModule }>
}

interface MockHostOptions {
  readonly options: Readonly<Record<string, unknown>>
  readonly connectedAliases?: readonly string[]
  readonly subscribe?: (options: {
    readonly types?: readonly string[]
    readonly signal?: AbortSignal
  }) => AsyncIterable<{ readonly type: string }>
}

function createMockHost(init: MockHostOptions) {
  const storage = new Map<string, unknown>()
  const servers = new Map<string, McpConfig>()
  const serverHistory: Map<string, McpConfig>[] = []
  const mcpTransforms = new Set<(editor: { set(name: string, config: McpConfig): void; remove(name: string): void }) => void>()
  const runMcpTransforms = () => {
    servers.clear()
    const snapshot = new Map<string, McpConfig>()
    const editor = {
      set: (name: string, config: McpConfig) => {
        servers.set(name, config)
        snapshot.set(name, config)
      },
      remove: (name: string) => {
        servers.delete(name)
        snapshot.delete(name)
      },
    }
    for (const callback of mcpTransforms) callback(editor)
    serverHistory.push(snapshot)
  }
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
  const rpcCalls: { readonly id: string; readonly handlers: Readonly<Record<string, RpcHandler>> }[] = []
  const activeHandles = new Set<string>()
  const connected = new Set(init.connectedAliases ?? [])
  const transformCounts = { agent: 0, tool: 0, skill: 0, permission: 0, mcp: 0, mcpReload: 0, mcpList: 0 }

  const serverNameFor = (alias: string) => (alias === "default" ? manifest.plugin.name : `${manifest.plugin.name}-${alias}`)
  const makeHandle = (label: string) => {
    activeHandles.add(label)
    return {
      dispose: async () => {
        activeHandles.delete(label)
      },
    }
  }

  const ctx: Record<string, unknown> = {
    app: { version: "2.6.7" },
    options: init.options,
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
    },
    mcp: {
      list: async () => {
        transformCounts.mcpList += 1
        return {
          data: [...servers.keys()].map((name) => {
            const alias = name === manifest.plugin.name ? "default" : name.slice(manifest.plugin.name.length + 1)
            return {
              name,
              status: { status: connected.has(alias) ? "connected" : "needs_auth" },
              integrationID: `mcp_${name}`,
            }
          }),
        }
      },
      reload: async () => {
        transformCounts.mcpReload += 1
        runMcpTransforms()
      },
      transform: async (callback: (editor: { set(name: string, config: McpConfig): void; remove(name: string): void }) => void) => {
        transformCounts.mcp += 1
        const label = `mcp:${transformCounts.mcp}`
        mcpTransforms.add(callback)
        runMcpTransforms()
        activeHandles.add(label)
        return {
          dispose: async () => {
            mcpTransforms.delete(callback)
            activeHandles.delete(label)
            runMcpTransforms()
          },
        }
      },
    },
    integration: {
      list: async () => ({
        data: [...servers.keys()].map((name) => ({ id: `mcp_${name}`, name })),
      }),
      reload: async () => undefined,
      transform: async () => makeHandle("integration"),
      connection: {
        active: async (id: string) => {
          for (const alias of connected) {
            if (id === `mcp_${serverNameFor(alias)}`) return { type: "credential", id: `cred_${alias}`, label: alias }
          }
          return undefined
        },
      },
    },
    agent: {
      list: async () => ({ data: agents }),
      get: async () => ({ data: { permissions: agents[0]!.permissions } }),
      transform: async (
        callback: (editor: {
          list(): typeof agents
          update(id: string, change: (agent: (typeof agents)[number]) => void): void
        }) => void,
      ) => {
        transformCounts.agent += 1
        callback({
          list: () => agents,
          update: (id, change) => {
            const target = agents.find((entry) => entry.id === id)
            if (target !== undefined) change(target)
          },
        })
        return makeHandle(`agent:${transformCounts.agent}`)
      },
    },
    tool: {
      list: async () => [],
      transform: async (callback: (editor: { list(): readonly unknown[]; update(): void; namespace(): void; add(): void }) => void) => {
        transformCounts.tool += 1
        callback({ list: () => [], update: () => undefined, namespace: () => undefined, add: () => undefined })
        return makeHandle(`tool:${transformCounts.tool}`)
      },
    },
    skill: {
      transform: async () => {
        transformCounts.skill += 1
        return makeHandle(`skill:${transformCounts.skill}`)
      },
    },
    session: {
      get: async () => ({ agent: "build", permissions: [] }),
    },
    permission: {
      hook: async () => {
        transformCounts.permission += 1
        return makeHandle(`permission:${transformCounts.permission}`)
      },
      assert: async () => undefined,
      list: async () => [],
      reply: async () => undefined,
    },
    rpc: {
      register: async (definition: { readonly id: string }, handlers: Readonly<Record<string, RpcHandler>>) => {
        rpcCalls.push({ id: definition.id, handlers })
        return {
          events: { emit: async () => undefined },
          dispose: async () => {
            activeHandles.delete(`rpc:${rpcCalls.length}`)
          },
        }
      },
    },
    ...(init.subscribe === undefined ? {} : { event: { subscribe: init.subscribe } }),
  }

  return {
    ctx,
    servers,
    serverHistory,
    agents,
    rpcCalls,
    connected,
    transformCounts,
    activeHandles,
    latestHandlers: () => rpcCalls.at(-1)?.handlers,
  }
}

function makeTempLazy(pluginSource: string): { readonly dir: string; readonly entryUrl: string; readonly cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "granola-lazy-"))
  const indexSource = readFileSync(DIST_INDEX, "utf8")
  writeFileSync(join(dir, "index.js"), indexSource)
  writeFileSync(join(dir, "plugin.js"), pluginSource)
  return {
    dir,
    entryUrl: pathToFileURL(join(dir, "index.js")).href,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

function fakeRpcContext() {
  return {
    error: (kind: string, message: string, data: { readonly code: string; readonly next: string }) => {
      throw Object.assign(new Error(`${data.code}: ${message} Next step: ${data.next}`), { kind, data })
    },
  }
}

test("dist/index.js has zero imports and stays small beside dist/plugin.js", () => {
  assert.equal(existsSync(DIST_INDEX), true)
  assert.equal(existsSync(DIST_PLUGIN), true)
  const source = readFileSync(DIST_INDEX, "utf8")
  const bytes = Buffer.byteLength(source)
  assert.doesNotMatch(source, /^\s*import\s/m, "dist/index.js must have zero static import statements")
  assert.ok(bytes < 32 * 1024, `dist/index.js must stay small (got ${bytes} bytes)`)
  assert.ok(bytes > 0)
})

test("asleep dist/index.js and awake dist/plugin.js register identical sign-in details across all oauth shapes", async () => {
  const lazyMod = (await loadModule(DIST_INDEX)).default
  const realMod = (await loadModule(DIST_PLUGIN)).default

  const cases = [
    {
      label: "clientId and redirectUri",
      options: {
        accounts: { work: {} },
        oauth: { clientId: "https://app.example.test/oauth/client.json", redirectUri: "https://app.example.test/connected" },
      },
      expectedOAuth: {
        client_id: "https://app.example.test/oauth/client.json",
        redirect_uri: "https://app.example.test/connected",
      },
    },
    {
      label: "redirectUri only",
      options: {
        accounts: { work: {} },
        oauth: { redirectUri: "https://app.example.test/connected" },
      },
      expectedOAuth: {
        redirect_uri: "https://app.example.test/connected",
      },
    },
    {
      label: "no options.oauth",
      options: {
        accounts: { work: {} },
      },
      expectedOAuth: {},
    },
  ]

  for (const item of cases) {
    const asleepHost = createMockHost({ options: item.options })
    const awakeHost = createMockHost({ options: item.options })
    const stopAsleep = await lazyMod.setup(asleepHost.ctx)
    const stopAwake = await realMod.setup(awakeHost.ctx)
    try {
      assert.deepEqual([...asleepHost.servers.keys()].sort(), [...awakeHost.servers.keys()].sort(), item.label)
      for (const [name, awake] of awakeHost.servers) {
        const asleep = asleepHost.servers.get(name)
        assert.ok(asleep !== undefined, `${item.label}: ${name} registered while asleep`)
        assert.equal(asleep.disabled, true, `${item.label}: ${name} is disabled while asleep`)
        assert.equal(asleep.type, awake.type, item.label)
        assert.equal(asleep.url, awake.url, item.label)
        assert.equal(asleep.url, MCP_URL, item.label)
        assert.deepStrictEqual(asleep.headers, awake.headers, item.label)
        assert.deepStrictEqual(asleep.oauth, awake.oauth, item.label)
        assert.deepStrictEqual(asleep.oauth, item.expectedOAuth, item.label)
      }
    } finally {
      await stopAsleep()
      await stopAwake()
    }
  }
})

test("sleeping status RPC returns needs_sign_in without importing plugin.js", async () => {
  const fixture = makeTempLazy('throw new Error("SHOULD_NOT_WAKE");\n')
  try {
    const stub = (await loadModule(fixture.entryUrl)).default
    const host = createMockHost({ options: { accounts: { work: {} } } })
    const stop = await stub.setup(host.ctx)
    try {
      assert.equal(host.transformCounts.agent, 0)
      assert.equal(host.transformCounts.tool, 0)
      assert.equal(host.transformCounts.skill, 0)
      assert.equal(host.transformCounts.permission, 0)
      const status = (await host.latestHandlers()!["status"]!({ sessionID: "ses_test", input: {} }, fakeRpcContext())) as {
        readonly name: string
        readonly version: string
        readonly state: string
        readonly host: { readonly version: string; readonly range: string }
        readonly accounts: readonly { readonly alias: string; readonly state: string; readonly server?: string }[]
        readonly unguardedAgents: readonly string[]
      }
      assert.equal(status.name, manifest.plugin.name)
      assert.equal(status.version, version)
      assert.equal(status.state, "needs_sign_in")
      assert.equal(status.host.version, "2.6.7")
      assert.equal(status.host.range, manifest.plugin.host.opencode)
      assert.equal(status.accounts[0]?.alias, "work")
      assert.equal(status.accounts[0]?.state, "needs_sign_in")
      assert.equal(status.accounts[0]?.server, "granola-work")
      assert.deepEqual(status.unguardedAgents, [])

      // Invalid RPC envelopes on accounts_add / accounts_remove fail at the stub boundary without waking plugin.js.
      await assert.rejects(
        () => host.latestHandlers()!["accounts_add"]!({ sessionID: "", input: {} }, fakeRpcContext()),
        (error: unknown) => (error as { data?: { code?: string } }).data?.code === "INPUT_INVALID",
      )
      await assert.rejects(
        () => host.latestHandlers()!["accounts_remove"]!({ input: {} }, fakeRpcContext()),
        (error: unknown) => (error as { data?: { code?: string } }).data?.code === "INPUT_INVALID",
      )
    } finally {
      await stop()
    }
  } finally {
    fixture.cleanup()
  }
})

test("first connected account on startup wakes dist/plugin.js directly with no sleeping stub left", async () => {
  const lazyMod = (await loadModule(DIST_INDEX)).default
  const host = createMockHost({ options: { accounts: { work: {} } }, connectedAliases: ["work"] })
  const stop = await lazyMod.setup(host.ctx)
  try {
    assert.ok(host.transformCounts.agent >= 1)
    assert.ok(host.transformCounts.tool >= 1)
    assert.ok(host.transformCounts.permission >= 1)
    assert.ok(host.transformCounts.mcpReload >= 1)
    assert.equal(host.latestHandlers()?.["events_list"] !== undefined, true)
    assert.equal(host.latestHandlers()?.["probe"] !== undefined, true)
    assert.equal(host.servers.get("granola-work")?.disabled, undefined)
  } finally {
    await stop()
  }
})

test("sign-in event stream wakes dist/plugin.js and dispose aborts the stream", async () => {
  const lazyMod = (await loadModule(DIST_INDEX)).default
  const subscriptions: { readonly types: readonly string[] | undefined; readonly signal: AbortSignal | undefined }[] = []
  let emit: ((event: { readonly type: string }) => void) | undefined

  const host = createMockHost({
    options: { accounts: { work: {} } },
    subscribe: ({ types, signal }) => {
      subscriptions.push({ types, signal })
      return {
        async *[Symbol.asyncIterator]() {
          while (signal?.aborted !== true) {
            const event = await new Promise<{ readonly type: string } | undefined>((resolve) => {
              emit = resolve
              signal?.addEventListener("abort", () => resolve(undefined), { once: true })
            })
            if (event === undefined) break
            yield event
          }
        },
      }
    },
  })

  const stop = await lazyMod.setup(host.ctx)
  const stubSub = subscriptions[0]
  try {
    assert.ok(stubSub?.signal instanceof AbortSignal)
    assert.equal(stubSub.signal.aborted, false)
    assert.ok(stubSub.types?.includes("credential.updated"))
    assert.equal(host.transformCounts.agent, 0, "still asleep before sign-in")

    host.connected.add("work")
    emit?.({ type: "credential.updated" })
    for (let i = 0; i < 40 && host.latestHandlers()?.["events_list"] === undefined; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.ok(host.latestHandlers()?.["events_list"] !== undefined, "sign-in event woke dist/plugin.js")
    assert.equal(stubSub.signal.aborted, true, "waking aborts the stub event subscription")
  } finally {
    await stop()
  }
  assert.equal(stubSub?.signal?.aborted, true)
  for (const sub of subscriptions) assert.equal(sub.signal?.aborted, true)

  // Verify dispose() aborts the stream even if the plugin never wakes.
  let sleepingSignal: AbortSignal | undefined
  const sleepingHost = createMockHost({
    options: { accounts: { work: {} } },
    subscribe: ({ signal }) => {
      sleepingSignal = signal
      return {
        async *[Symbol.asyncIterator]() {
          await new Promise<void>((resolve) => {
            signal?.addEventListener("abort", () => resolve(), { once: true })
          })
        },
      }
    },
  })
  const stopSleeping = await lazyMod.setup(sleepingHost.ctx)
  assert.equal(sleepingSignal?.aborted, false)
  await stopSleeping()
  assert.equal(sleepingSignal?.aborted, true)
})

test("accounts_add and accounts_remove wake dist/plugin.js once and forward RPC arguments", async () => {
  const lazyMod = (await loadModule(DIST_INDEX)).default
  const host = createMockHost({ options: { accounts: { work: {} } } })
  const stop = await lazyMod.setup(host.ctx)
  try {
    const stubAdd = host.latestHandlers()!["accounts_add"]!
    const stubRemove = host.latestHandlers()!["accounts_remove"]!
    assert.equal(host.transformCounts.agent, 0)

    const added = (await stubAdd({ sessionID: "ses_test", input: { alias: "second", label: "Second" } }, fakeRpcContext())) as {
      readonly alias: string
      readonly name: string
    }
    assert.equal(added.alias, "second")
    assert.equal(added.name, "granola-second")
    assert.ok(host.transformCounts.agent >= 1, "accounts_add woke dist/plugin.js")

    const removed = (await stubRemove({ sessionID: "ses_test", input: { alias: "second" } }, fakeRpcContext())) as {
      readonly alias: string
      readonly removed: boolean
    }
    assert.equal(removed.alias, "second")
    assert.equal(removed.removed, true)
  } finally {
    await stop()
  }
})

test("failed real.setup() rolls back partial handles in reverse order and restores sleeping stubs", async () => {
  const fixture = makeTempLazy(`
const order = (globalThis.__granolaRollbackOrder = []);
export default {
  id: "granola",
  async setup(ctx) {
    await ctx.agent.transform(() => {});
    await ctx.tool.transform(() => {});
    order.push("setup-entered");
    throw new Error("BOOM_HALFWAY");
  },
};
`)
  try {
    const stub = (await loadModule(fixture.entryUrl)).default
    const disposed: string[] = []
    const host = createMockHost({ options: { accounts: { work: {} } } })
    const origAgentTransform = (host.ctx["agent"] as { transform: (cb: unknown) => Promise<unknown> }).transform
    const origToolTransform = (host.ctx["tool"] as { transform: (cb: unknown) => Promise<unknown> }).transform
    ;(host.ctx["agent"] as { transform: (cb: unknown) => Promise<unknown> }).transform = async (cb) => {
      await origAgentTransform(cb)
      return { dispose: async () => void disposed.push("agent") }
    }
    ;(host.ctx["tool"] as { transform: (cb: unknown) => Promise<unknown> }).transform = async (cb) => {
      await origToolTransform(cb)
      return { dispose: async () => void disposed.push("tool") }
    }

    const stop = await stub.setup(host.ctx)
    try {
      const mcpCallsBefore = host.transformCounts.mcp
      await assert.rejects(
        () => host.latestHandlers()!["accounts_add"]!({ sessionID: "ses_test", input: { alias: "extra" } }, fakeRpcContext()),
        /BOOM_HALFWAY/,
      )
      assert.deepEqual(disposed, ["tool", "agent"], "partial handles dispose in reverse order")
      assert.ok(host.transformCounts.mcp > mcpCallsBefore, "sleeping MCP stub is restored after rollback")
      assert.equal(host.servers.get("granola-work")?.disabled, true)
      const status = (await host.latestHandlers()!["status"]!({ sessionID: "ses_test", input: {} }, fakeRpcContext())) as {
        readonly state: string
      }
      assert.equal(status.state, "needs_sign_in")
    } finally {
      await stop()
    }
  } finally {
    fixture.cleanup()
  }
})

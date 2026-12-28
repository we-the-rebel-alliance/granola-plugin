import assert from "node:assert/strict"
import { test } from "node:test"
import {
  accountsOf,
  createQuietSurface,
  hasConnectedAccount,
  registerAccounts,
  resolveAccount,
  type AccountStorage,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { registerMcpAccounts, type AccountsContext, type GranolaAccountsRegistration } from "../src/accounts.ts"
import { ACCOUNTS_ADD_OUTPUT_SCHEMA, ACCOUNTS_REMOVE_OUTPUT_SCHEMA } from "../src/handlers/accounts.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest } from "../src/manifest.ts"
import { MCP_URL, type AccountListEntry } from "../src/provider/client.ts"
import { methodCall, refusal, testRuntime } from "./support/runtime.ts"

/** An in-memory `AccountStorage` matching `ctx.storage`. */
function memoryStorage(): AccountStorage & { readonly data: Map<string, unknown> } {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (key) => data.get(key),
    set: async (key, value) => void data.set(key, value),
  }
}

/** The transforms registration needs, recording the MCP servers it sets and removes. */
function fakeContext(): {
  context: AccountsContext
  servers: Map<string, unknown>
  removed: string[]
  reloads: () => number
  storage: ReturnType<typeof memoryStorage>
} {
  const servers = new Map<string, unknown>()
  const removed: string[] = []
  let reloadCount = 0
  const storage = memoryStorage()
  return {
    servers,
    removed,
    reloads: () => reloadCount,
    storage,
    context: {
      storage,
      integration: { transform: async () => undefined },
      mcp: {
        transform: async (callback) =>
          callback({
            set: (name: string, config: unknown) => void servers.set(name, config),
            remove: (name: string) => {
              removed.push(name)
              servers.delete(name)
            },
          }),
        reload: async () => {
          reloadCount += 1
        },
      },
    },
  }
}

test("one MCP server per alias, named granola and granola-<alias>", async () => {
  const { context, servers } = fakeContext()
  const registration = await registerAccounts(context, {
    manifest,
    options: { accounts: { work: {}, personal: {} } },
    server: (_account, _name) => ({ type: "remote", url: MCP_URL, oauth: {} }),
  })
  assert.deepEqual(registration.problems, [])
  assert.deepEqual([...servers.keys()].sort(), ["granola-personal", "granola-work"])
  for (const config of servers.values()) assert.deepEqual(config, { type: "remote", url: MCP_URL, oauth: {} })
  assert.deepEqual(registration.accounts.map((account) => account.name).sort(), ["granola-personal", "granola-work"])
})

test("options.oauth forwards client_id and redirect_uri when both are passed, redirect_uri alone otherwise, and {} when absent", async () => {
  const both = fakeContext()
  const bothReg = await registerMcpAccounts(both.context, manifest, {
    accounts: { work: {} },
    oauth: { clientId: "https://app.example.test/oauth/client.json", redirectUri: "https://app.example.test/connected" },
  })
  const bothServer = both.servers.get("granola-work") as { type: string; url: string; oauth: Record<string, unknown> }
  assert.deepEqual(bothServer, {
    type: "remote",
    url: MCP_URL,
    oauth: {
      client_id: "https://app.example.test/oauth/client.json",
      redirect_uri: "https://app.example.test/connected",
    },
    timeout: { execution: 120_000 },
  })
  await bothReg.dispose()

  const dcr = fakeContext()
  const dcrReg = await registerMcpAccounts(dcr.context, manifest, {
    accounts: { work: {} },
    oauth: { redirectUri: "https://app.example.test/connected" },
  })
  assert.deepEqual(dcr.servers.get("granola-work"), {
    type: "remote",
    url: MCP_URL,
    oauth: { redirect_uri: "https://app.example.test/connected" },
    timeout: { execution: 120_000 },
  })
  await dcrReg.dispose()

  const absent = fakeContext()
  const absentReg = await registerMcpAccounts(absent.context, manifest, {
    accounts: { work: {} },
  })
  assert.deepEqual(absent.servers.get("granola-work"), {
    type: "remote",
    url: MCP_URL,
    oauth: {},
    timeout: { execution: 120_000 },
  })
  await absentReg.dispose()

  for (const bad of [
    { redirectUri: "https://app.example.test/connected", clientSecret: "secret" },
    { redirectUri: "https://app.example.test/connected", client_secret: "" },
    { redirectUri: "https://app.example.test/connected", callbackPort: 4123 },
    { redirectUri: "https://app.example.test:8443/connected" },
    { redirectUri: "http://app.example.test/connected" },
  ]) {
    const invalid = fakeContext()
    await assert.rejects(
      () => registerMcpAccounts(invalid.context, manifest, { accounts: { work: {} }, oauth: bad }),
      (error: unknown) => error instanceof Error && error.message.startsWith("OPTIONS_INVALID: "),
    )
  }
})

test("dynamic Way B accounts add, sync, list and remove without disturbing siblings", async () => {
  const { context, servers, removed, reloads } = fakeContext()
  const revoked: string[] = []
  let statusChanges = 0
  const registration = await registerMcpAccounts(
    context,
    manifest,
    { accounts: { work: {} } },
    {
      onRevoke: (alias) => void revoked.push(alias),
      onStatusChange: () => {
        statusChanges += 1
      },
    },
  )
  assert.deepEqual(registration.profiles().map((p) => p.alias), ["work"])
  const added = await registration.add({ alias: "second", label: "Second account", ownerId: "mailto:second@example.test" })
  assert.equal(added.ok, true)
  if (!added.ok) return
  assert.equal(added.value.alias, "second")
  assert.equal(added.value.name, "granola-second")
  assert.deepEqual(registration.profiles().map((p) => p.alias), ["work", "second"])
  assert.deepEqual([...servers.keys()].sort(), ["granola-second", "granola-work"])
  assert.ok(reloads() >= 2)
  assert.equal(statusChanges, 1)

  const list = await registration.list()
  assert.deepEqual(
    list.map((entry) => [entry.source, entry.alias]),
    [
      ["static", "work"],
      ["dynamic", "second"],
    ],
  )

  const dup = await registration.add({ alias: "second" })
  assert.equal(dup.ok, false)
  if (!dup.ok) assert.equal(dup.code, "ACCOUNT_DUPLICATE")

  const staticRemove = await registration.remove({ alias: "work" })
  assert.equal(staticRemove.ok, false)
  if (!staticRemove.ok) assert.equal(staticRemove.code, "ACCOUNT_STATIC")

  const dropped = await registration.remove({ alias: "second" })
  assert.equal(dropped.ok, true)
  assert.deepEqual(registration.profiles().map((p) => p.alias), ["work"])
  assert.deepEqual([...servers.keys()], ["granola-work"])
  assert.deepEqual(removed, ["granola-second"])
  assert.deepEqual(revoked, ["second"])
  assert.equal(statusChanges, 2)
  await registration.dispose()

  const { runtime } = testRuntime()
  const handlers = handlersFor({
    ...runtime,
    getAccounts: () => registration.profiles(),
    dynamicAccounts: registration,
  })
  assert.equal(ACCOUNTS_ADD_OUTPUT_SCHEMA["additionalProperties"], false)
  assert.equal(ACCOUNTS_REMOVE_OUTPUT_SCHEMA["additionalProperties"], false)
  const addResult = (await handlers["accounts_add"]?.run({ label: "Opaque" }, methodCall("default"))) as Record<string, unknown>
  assert.match(String(addResult["alias"]), /^a[0-9a-f]{12}$/)
  assert.equal(addResult["name"], `granola-${String(addResult["alias"])}`)
  assert.deepEqual(addResult["problems"], [])
  assert.equal("ownerId" in addResult, false, "absent optional ownerId must be omitted")
  assert.ok(Object.values(addResult).every((value) => value !== undefined), "accounts_add output has no undefined properties")
  const removeResult = (await handlers["accounts_remove"]?.run({ alias: addResult["alias"] }, methodCall("default"))) as Record<string, unknown>
  assert.equal(removeResult["alias"], addResult["alias"])
  assert.equal(removeResult["name"], `granola-${String(addResult["alias"])}`)
  assert.equal(removeResult["removed"], true)
  assert.deepEqual(removeResult["problems"], [])
  assert.ok(Object.values(removeResult).every((value) => value !== undefined), "accounts_remove output has no undefined properties")
  const missingErr = await refusal(() => handlers["accounts_remove"]!.run({ alias: "missing" }, methodCall("default")))
  assert.match(missingErr, /^ACCOUNT_UNKNOWN: /)
})

test("missing entry.status in mcp.list() is ignored in event-stream checks without throwing", async () => {
  const servers = new Map<string, unknown>()
  const context: AccountsContext = {
    storage: memoryStorage(),
    integration: { transform: async () => undefined },
    mcp: {
      transform: async (callback) => callback({ set: (name: string, config: unknown) => void servers.set(name, config) }),
      list: async () => ({
        data: [{ name: "granola" }],
      }),
    },
    event: {
      subscribe: () => ({
        async *[Symbol.asyncIterator]() {
          yield { type: "mcp.status.changed", data: { server: "granola" } }
        },
      }),
    },
  }
  const revoked: string[] = []
  const registration = await registerMcpAccounts(context, manifest, { accounts: { default: {} } }, { onRevoke: (alias) => void revoked.push(alias) })
  await new Promise((resolve) => setTimeout(resolve, 10))
  await registration.dispose()
  assert.deepEqual(revoked, [])
})

test("quiet skills stay unregistered until an account connects and dispose on disconnect", async () => {
  let registrations = 0
  let disposals = 0
  assert.equal(hasConnectedAccount([{ state: "needs_sign_in" }]), false)
  assert.equal(hasConnectedAccount([{ state: "ready" }]), true)
  const surface = await createQuietSurface({
    connected: hasConnectedAccount([{ state: "needs_sign_in" }]),
    register: async () => {
      registrations += 1
      return () => {
        disposals += 1
      }
    },
  })
  assert.equal(surface.active, false)
  assert.equal(registrations, 0)
  await surface.setConnected(true)
  assert.equal(surface.active, true)
  assert.equal(registrations, 1)
  await surface.setConnected(false)
  assert.equal(surface.active, false)
  assert.equal(disposals, 1)
  await surface.dispose()
})

test("default, work and personal aliases register, resolve and revoke independently", async () => {
  const { context, servers } = fakeContext()
  const revoked: string[] = []
  const registration: GranolaAccountsRegistration = await registerMcpAccounts(
    context,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  assert.deepEqual(registration.problems, [])
  assert.deepEqual([...servers.keys()].sort(), ["granola", "granola-personal", "granola-work"])
  assert.deepEqual(
    registration.accounts.map((account) => account.name),
    ["granola", "granola-work", "granola-personal"],
  )

  const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "default" }), { ok: true, alias: "default" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "work" }), { ok: true, alias: "work" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "personal" }), { ok: true, alias: "personal" })

  await registration.revoke("work")
  await registration.revoke("unknown")
  assert.deepEqual(revoked, ["work"])
  await registration.dispose()
})

test("disconnecting one alias via event stream revokes only that alias", async () => {
  const servers = new Map<string, unknown>()
  const states: Record<"default" | "work" | "personal", "connected" | "needs_auth" | "pending"> = {
    default: "connected",
    work: "connected",
    personal: "connected",
  }
  const activeCreds: Record<string, { type: "credential"; id: string; label: string } | undefined> = {
    mcp_default: { type: "credential", id: "cred_default", label: "Default User" },
    mcp_work: { type: "credential", id: "cred_work", label: "Work User" },
    mcp_personal: { type: "credential", id: "cred_personal", label: "Personal User" },
  }
  let emitEvent: ((event: unknown) => void) | undefined
  let closeEvents: (() => void) | undefined
  const context: AccountsContext = {
    storage: memoryStorage(),
    integration: {
      transform: async () => undefined,
      connection: {
        active: async (integrationID) => activeCreds[integrationID],
      },
    },
    mcp: {
      transform: async (callback) =>
        callback({
          set: (name: string, config: unknown) => void servers.set(name, config),
        }),
      list: async () => ({
        data: [
          { name: "granola", status: { status: states.default }, integrationID: "mcp_default" },
          { name: "granola-work", status: { status: states.work }, integrationID: "mcp_work" },
          { name: "granola-personal", status: { status: states.personal }, integrationID: "mcp_personal" },
        ],
      }),
    },
    event: {
      subscribe: ({ signal }) => ({
        async *[Symbol.asyncIterator]() {
          while (signal?.aborted !== true) {
            const next = await new Promise<unknown | undefined>((resolve) => {
              emitEvent = resolve
              closeEvents = () => resolve(undefined)
              signal?.addEventListener("abort", () => resolve(undefined), { once: true })
            })
            if (next === undefined) break
            yield next
          }
        },
      }),
    },
  }

  const revoked: string[] = []
  const registration = await registerMcpAccounts(
    context,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  // A reconnect is no sign-out: the personal alias keeps what the plugin knows about it.
  for (const next of ["pending", "connected"] as const) {
    states.personal = next
    emitEvent?.({ type: "mcp.status.changed", data: { server: "granola-personal" } })
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  states.work = "needs_auth"
  activeCreds.mcp_work = undefined
  emitEvent?.({ type: "mcp.status.changed", data: { server: "granola-work" } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  closeEvents?.()
  await registration.dispose()

  assert.deepEqual(revoked, ["work"])
  const sampleEntry: AccountListEntry = { account: "default", server: "granola", active: true }
  assert.equal(sampleEntry.active, true)
})

test("with no accounts option there is one default alias and one granola server", async () => {
  const { context, servers } = fakeContext()
  const registration = await registerAccounts(context, {
    manifest,
    options: {},
    server: (_account, _name) => ({ type: "remote", url: MCP_URL, oauth: {} }),
  })
  assert.deepEqual(registration.accounts, [{ alias: "default", name: "granola" }])
  assert.deepEqual([...servers.keys()], ["granola"])
})

test("an alias outside the contract's rule is refused before anything is registered", () => {
  const plan = accountsOf(manifest, { accounts: { Work: {} } })
  assert.equal(plan.ok, false)
  if (!plan.ok) assert.match(plan.problems.join("; "), /Work/)
})

test("the profile schema is closed: a field a profile does not declare is refused", () => {
  const plan = accountsOf(manifest, { accounts: { work: { region: "eu" } } })
  assert.equal(plan.ok, false)
  if (!plan.ok) assert.match(plan.problems.join("; "), /region/)
})

test("missing and unknown aliases answer the contract's codes", () => {
  const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  const missing = resolveAccount(plan.value.accounts, {})
  assert.equal(missing.ok, false)
  if (!missing.ok) {
    assert.equal(missing.code, "ACCOUNT_REQUIRED")
    assert.match(missing.next, /work, personal/)
  }
  const unknown = resolveAccount(plan.value.accounts, { account: "nobodyhere" })
  assert.equal(unknown.ok, false)
  if (!unknown.ok) {
    assert.equal(unknown.code, "ACCOUNT_UNKNOWN")
    assert.match(unknown.next, /work, personal/)
  }
  const work = resolveAccount(plan.value.accounts, { account: "work" })
  assert.deepEqual(work, { ok: true, alias: "work" })
})

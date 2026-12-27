import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf, registerAccounts, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { registerMcpAccounts, type AccountsContext, type GranolaAccountsRegistration } from "../src/accounts.ts"
import { manifest } from "../src/manifest.ts"
import { MCP_URL, type AccountListEntry } from "../src/provider/client.ts"

/** The transforms registration needs, recording the MCP servers it sets. */
function fakeContext(): { context: AccountsContext; servers: Map<string, unknown> } {
  const servers = new Map<string, unknown>()
  return {
    servers,
    context: {
      integration: { transform: async () => undefined },
      mcp: {
        transform: async (callback) =>
          callback({
            set: (name: string, config: unknown) => void servers.set(name, config),
          }),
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

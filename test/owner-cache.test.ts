import assert from "node:assert/strict"
import test from "node:test"
import { createPersistedOwners } from "../src/owner-cache.ts"

function memoryStorage() {
  const map = new Map<string, unknown>()
  let failGet = false
  return {
    setFailGet(value: boolean) {
      failGet = value
    },
    get: async (key: string) => {
      if (failGet) throw new Error("transient read failure")
      return map.get(key)
    },
    set: async (key: string, value: unknown) => {
      map.set(key, structuredClone(value))
    },
  }
}

function hostWith(credByAlias: Record<string, string | undefined>) {
  return {
    mcp: {
      list: async () => ({
        data: Object.keys(credByAlias).map((alias) => ({
          name: alias === "default" ? "granola" : `granola-${alias}`,
          integrationID: `int_${alias}`,
        })),
      }),
    },
    integration: {
      connection: {
        active: async (id: string) => {
          const alias = id.replace(/^int_/, "")
          const cred = credByAlias[alias]
          return cred === undefined ? undefined : { type: "credential", id: cred }
        },
      },
    },
  }
}

test("persisted owners survive restart only for the matching credentialID and clear on revoke", async () => {
  const storage = memoryStorage()
  const owner = { id: "mailto:alice@example.test", label: "alice@example.test" }

  const before = createPersistedOwners(storage, hostWith({ default: "cred_1" }), "granola")
  await before.remember("default", owner, await before.capture("default"))

  const sameCred = createPersistedOwners(storage, hostWith({ default: "cred_1" }), "granola")
  assert.deepEqual(await sameCred.get("default"), owner)

  const swappedCred = createPersistedOwners(storage, hostWith({ default: "cred_2" }), "granola")
  assert.equal(await swappedCred.get("default"), undefined)

  const noCred = createPersistedOwners(storage, hostWith({ default: undefined }), "granola")
  assert.equal(await noCred.get("default"), undefined)

  await sameCred.remember("default", { id: "other:alice", label: "alice" }, await sameCred.capture("default"))
  assert.deepEqual(await sameCred.get("default"), owner)

  await sameCred.clear("default")
  assert.equal(await sameCred.get("default"), undefined)
})

test("refuses to persist an in-flight owner after a credential switch or revoke", async () => {
  const storage = memoryStorage()
  const creds: Record<string, string | undefined> = { work: "cred_alice" }
  const owners = createPersistedOwners(storage, hostWith(creds), "granola")

  const capturedAlice = await owners.capture("work")
  creds.work = "cred_bob"
  await owners.clear("work")
  await owners.remember("work", { id: "mailto:alice@example.test", label: "alice@example.test" }, capturedAlice)
  assert.equal(await owners.get("work"), undefined)

  const capturedBob = await owners.capture("work")
  creds.work = "cred_carol"
  await owners.remember("work", { id: "mailto:bob@example.test", label: "bob@example.test" }, capturedBob)
  assert.equal(await owners.get("work"), undefined)
})

test("preserves sibling aliases when storage.get fails transiently and ignores reserved keys", async () => {
  const storage = memoryStorage()
  const creds: Record<string, string | undefined> = { work: "cred_work", personal: "cred_personal" }
  const owners = createPersistedOwners(storage, hostWith(creds), "granola")

  await owners.remember("work", { id: "mailto:work@example.test", label: "work@example.test" }, await owners.capture("work"))
  await owners.remember("personal", { id: "mailto:personal@example.test", label: "personal@example.test" }, await owners.capture("personal"))

  storage.setFailGet(true)
  await owners.remember("work", { id: "mailto:other@example.test", label: "other@example.test" }, await owners.capture("work"))
  await owners.clear("work")
  storage.setFailGet(false)

  assert.deepEqual(await owners.get("work"), { id: "mailto:work@example.test", label: "work@example.test" })
  assert.deepEqual(await owners.get("personal"), { id: "mailto:personal@example.test", label: "personal@example.test" })

  await owners.remember("__proto__", { id: "mailto:bad@example.test", label: "bad" }, { credentialID: "cred_x", epoch: 0 })
  assert.equal(await owners.get("__proto__"), undefined)
})

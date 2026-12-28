import assert from "node:assert/strict"
import test from "node:test"
import { createPersistedOwners } from "../src/owner-cache.ts"

function memoryStorage() {
  const map = new Map<string, unknown>()
  return {
    get: async (key: string) => map.get(key),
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
  await before.remember("default", owner)

  // Fresh instance simulates OpenCode restart with same credentialID.
  const sameCred = createPersistedOwners(storage, hostWith({ default: "cred_1" }), "granola")
  assert.deepEqual(await sameCred.get("default"), owner)

  // Swapped credentialID never surfaces the previous owner.
  const swappedCred = createPersistedOwners(storage, hostWith({ default: "cred_2" }), "granola")
  assert.equal(await swappedCred.get("default"), undefined)

  // Missing credential never surfaces a persisted owner.
  const noCred = createPersistedOwners(storage, hostWith({ default: undefined }), "granola")
  assert.equal(await noCred.get("default"), undefined)

  // Invalid prefix is never stored or returned.
  await sameCred.remember("default", { id: "other:alice", label: "alice" })
  assert.deepEqual(await sameCred.get("default"), owner)

  // Clear removes the alias entry.
  await sameCred.clear("default")
  assert.equal(await sameCred.get("default"), undefined)
})

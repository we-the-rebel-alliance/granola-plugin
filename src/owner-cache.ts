/**
 * Credential-bound persisted owner cache for `status` right after a restart.
 *
 * Each entry is stored under the alias alongside the host's active OAuth `credentialID`. On read, an entry is returned
 * only when the alias's current live `credentialID` matches byte for byte, so signing out or swapping accounts never
 * surfaces a stale owner. Reads and probes still verify the live owner with Granola on every call.
 */
import { accountName, type AccountStorage } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"

const STORAGE_KEY = "granola:owners:v1"
const OWNER_PREFIX = "mailto:"

interface StoredOwner {
  readonly credentialID: string
  readonly owner: Owner
}

interface HostLookup {
  readonly mcp: { list(): Promise<{ readonly data: readonly { readonly name: string; readonly integrationID?: string }[] }> }
  readonly integration?:
    | { readonly connection: { active(id: string): Promise<{ readonly type?: string; readonly id?: unknown } | undefined> } }
    | undefined
}

export interface OwnerCapture {
  readonly credentialID: string
  readonly epoch: number
}

interface PersistedOwners {
  get(alias: string): Promise<Owner | undefined>
  capture(alias: string): Promise<OwnerCapture | undefined>
  remember(alias: string, owner: Owner, expected: OwnerCapture | undefined): Promise<void>
  clear(alias: string): Promise<void>
}

function validOwner(value: unknown): Owner | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as { readonly id?: unknown; readonly label?: unknown }
  if (typeof record.id !== "string" || !record.id.startsWith(OWNER_PREFIX) || record.id.length <= OWNER_PREFIX.length || record.id.length > 320) return undefined
  if (typeof record.label !== "string") return undefined
  const label = record.label.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim()
  if (label === "" || label.length > 200) return undefined
  return { id: record.id, label }
}

const isSafeAlias = (alias: string): boolean =>
  alias !== "__proto__" && alias !== "constructor" && alias !== "prototype"

function readMap(raw: unknown): Record<string, StoredOwner> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, StoredOwner> = {}
  for (const [alias, entry] of Object.entries(raw)) {
    if (alias === "__proto__" || alias === "constructor" || alias === "prototype") continue
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue
    const rec = entry as { readonly credentialID?: unknown; readonly owner?: unknown }
    if (typeof rec.credentialID !== "string" || rec.credentialID.trim() === "") continue
    const owner = validOwner(rec.owner)
    if (owner === undefined) continue
    out[alias] = { credentialID: rec.credentialID, owner }
  }
  return out
}

export function createPersistedOwners(storage: AccountStorage, host: HostLookup, plugin: string): PersistedOwners {
  let queue: Promise<void> = Promise.resolve()
  const epochs = new Map<string, number>()
  const epochOf = (alias: string): number => epochs.get(alias) ?? 0

  const serialize = (task: () => Promise<void>): Promise<void> => {
    const next = queue.then(task, task).catch(() => undefined)
    queue = next
    return next
  }

  const activeCredentialID = async (alias: string): Promise<string | undefined> => {
    if (host.integration === undefined) return undefined
    const server = accountName(plugin, alias)
    const entry = (await host.mcp.list().catch(() => ({ data: [] }))).data.find((candidate) => candidate.name === server)
    const integrationID = typeof entry?.integrationID === "string" && entry.integrationID !== "" ? entry.integrationID : undefined
    if (integrationID === undefined) return undefined
    const conn = await host.integration.connection.active(integrationID).catch(() => undefined)
    if (conn?.type !== "credential" || typeof conn.id !== "string" || conn.id.trim() === "") return undefined
    return conn.id
  }

  const readStoredMap = async (): Promise<Record<string, StoredOwner> | undefined> => {
    try {
      return readMap(await storage.get(STORAGE_KEY))
    } catch {
      return undefined
    }
  }

  return {
    async get(alias) {
      if (!isSafeAlias(alias)) return undefined
      const liveID = await activeCredentialID(alias)
      if (liveID === undefined) return undefined
      const map = await readStoredMap()
      if (map === undefined) return undefined
      const entry = Object.hasOwn(map, alias) ? map[alias] : undefined
      return entry !== undefined && entry.credentialID === liveID ? entry.owner : undefined
    },
    async capture(alias) {
      if (!isSafeAlias(alias)) return undefined
      const epoch = epochOf(alias)
      const credentialID = await activeCredentialID(alias)
      if (credentialID === undefined || epochOf(alias) !== epoch) return undefined
      return { credentialID, epoch }
    },
    remember(alias, owner, expected) {
      if (!isSafeAlias(alias) || expected === undefined) return Promise.resolve()
      const clean = validOwner(owner)
      if (clean === undefined) return Promise.resolve()
      return serialize(async () => {
        if (epochOf(alias) !== expected.epoch) return
        const liveID = await activeCredentialID(alias)
        if (liveID !== expected.credentialID || epochOf(alias) !== expected.epoch) return
        const map = await readStoredMap()
        if (map === undefined) return
        map[alias] = { credentialID: liveID, owner: clean }
        await storage.set(STORAGE_KEY, map)
      })
    },
    clear(alias) {
      if (!isSafeAlias(alias)) return Promise.resolve()
      epochs.set(alias, epochOf(alias) + 1)
      return serialize(async () => {
        const map = await readStoredMap()
        if (map === undefined || !Object.hasOwn(map, alias)) return
        delete map[alias]
        await storage.set(STORAGE_KEY, map)
      })
    },
  }
}

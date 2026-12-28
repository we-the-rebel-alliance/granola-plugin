/**
 * The account wiring for the `mcp` mechanism: dynamic runtime accounts (Way B), validated `options.oauth` forwarding
 * (no env vars, no `client_secret`, no fixed port), one vendor MCP server per alias, and per-alias disconnect/revoke
 * cleanup so revoking or removing one alias never affects another.
 *
 * Every alias registers Granola's official endpoint under its own server name (`granola`, `granola-work`, …), and
 * OpenCode keys OAuth per server, so two aliases are two independent sign-ins.
 */
import {
  accountName,
  createDynamicAccountsManager,
  oauthClientOptions,
  openCodeOAuthConfig,
  type AccountProfile,
  type AccountStorage,
  type AccountsRegistration,
  type DynamicAccountsManager,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { MCP_URL } from "./provider/client.ts"

/** The context part registration needs: storage, transforms, optional reload hooks, and optional event/list listeners. */
export interface AccountsContext {
  readonly storage: AccountStorage
  readonly integration: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  readonly mcp: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly list?: () => Promise<{
      readonly data: readonly {
        readonly name: string
        readonly status?: { readonly status?: string; readonly error?: string }
        readonly integrationID?: string
      }[]
    }>
  }
  readonly event?: {
    readonly subscribe: (options: {
      readonly types?: readonly ("integration.updated" | "mcp.status.changed" | "credential.updated" | "credential.switched")[]
      readonly signal?: AbortSignal
    }) => AsyncIterable<unknown>
  } | undefined
}

/** Account registration result with live dynamic-account controls, per-alias revoke cleanup and lifecycle disposal. */
export interface GranolaAccountsRegistration extends AccountsRegistration, DynamicAccountsManager {
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
  readonly onStatusChange?: () => void | Promise<void>
}

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const

/** Register one MCP server per static and dynamic alias, forward validated `options.oauth`, and wire revoke cleanup. */
/** Hard execution deadline in milliseconds for each vendor MCP tool call. */
const EXECUTION_TIMEOUT_MS = 120_000

export async function registerMcpAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  hooks: RegisterHooks = {},
): Promise<GranolaAccountsRegistration> {
  const oauthChecked = oauthClientOptions(options)
  if (!oauthChecked.ok) {
    throw new Error(`OPTIONS_INVALID: ${oauthChecked.problems.join("; ")}. Next step: fix options.oauth in this plugin's options.`)
  }
  // Forward the validated oauth options (including clientId when provided) so providers read client metadata from the document.
  const oauth = oauthChecked.value === undefined ? {} : openCodeOAuthConfig(oauthChecked.value)

  const manager = createDynamicAccountsManager(context, {
    manifest,
    options,
    server: (_account, _name) => ({ type: "remote", url: MCP_URL, oauth, timeout: { execution: EXECUTION_TIMEOUT_MS } }),
  })
  const registration = await manager.sync()

  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const currentAliases = () => manager.profiles().map((account) => account.alias)
  const currentServerToAlias = () => new Map<string, string>(currentAliases().map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const pruneLastState = (aliases: readonly string[]): void => {
    const active = new Set(aliases)
    for (const alias of lastState.keys()) {
      if (!active.has(alias)) lastState.delete(alias)
    }
  }

  const revoke = async (alias: string): Promise<void> => {
    if (!currentAliases().includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const serverName = accountName(manifest.plugin.name, alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === serverName)
    const status = entry?.status?.status
    if (entry === undefined || status === undefined || status === "pending") return
    const connected = status === "connected"
    let credentialID: string | undefined
    if (entry.integrationID !== undefined && context.integration.connection !== undefined) {
      const active = await context.integration.connection.active(entry.integrationID).catch(() => undefined)
      if (active?.type === "credential" && typeof active.id === "string" && active.id !== "") {
        credentialID = active.id
      }
    }
    const previous = lastState.get(alias)
    lastState.set(alias, { connected, ...(credentialID === undefined ? {} : { credentialID }) })
    if (previous === undefined) return
    const disconnected = previous.connected && (status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const checkAll = async (targetServer?: string): Promise<void> => {
    const aliases = currentAliases()
    pruneLastState(aliases)
    if (targetServer !== undefined) {
      const alias = currentServerToAlias().get(targetServer)
      if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
    } else {
      for (const alias of aliases) {
        if (stopped.signal.aborted) break
        await checkAlias(alias).catch(() => undefined)
      }
    }
    await hooks.onStatusChange?.()
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined) {
    watchTask = (async () => {
      try {
        await checkAll().catch(() => undefined)
        for await (const event of subscribe({ types: [...WATCHED_EVENTS], signal: stopped.signal })) {
          if (stopped.signal.aborted) break
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            await checkAll(fired.data.server).catch(() => undefined)
            continue
          }
          await checkAll().catch(() => undefined)
        }
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    ...registration,
    add: async (input) => {
      const result = await manager.add(input)
      if (result.ok) await hooks.onStatusChange?.()
      return result
    },
    remove: async (input) => {
      const result = await manager.remove(input)
      if (result.ok) {
        lastState.delete(result.value.alias)
        await hooks.onRevoke?.(result.value.alias)
        await hooks.onStatusChange?.()
      }
      return result
    },
    list: () => manager.list(),
    profiles: (): readonly AccountProfile[] => manager.profiles(),
    sync: () => manager.sync(),
    revoke,
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}

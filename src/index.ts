/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, quiet-until-connected skills,
 * and one `register` call.
 *
 * `register` wires doors 1–3 from `handlers`, resolves accounts and generates the access rules. This file never calls
 * `ctx.tool`, `ctx.rpc` or `ctx.permission` itself. Skills are registered here through `createQuietSurface` so a
 * disconnected plugin registers none.
 */
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { Plugin } from "@opencode/plugin"
import {
  accountStatuses,
  accountsOf,
  createQuietSurface,
  hasConnectedAccount,
  type AccountSignal,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register, type McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerMcpAccounts } from "./accounts.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { createPersistedOwners } from "./owner-cache.ts"
import { createProvider } from "./provider/client.ts"
import { readSkills, registerSkills } from "./skills.ts"

const ACTION_ROUTES = {
  update_private_notes: "granola.notes-update",
  create_meeting_note_from_transcript: "granola.note-create",
  update_meeting_title: "granola.title-update",
  generate_summary: "granola.summary-generate",
  create_folder: "granola.folder-create",
  add_note_to_folder: "granola.folder-add",
  remove_note_from_folder: "granola.folder-remove",
} as const

/** An `McpActionAllowance` that refreshes whenever dynamic accounts are added or removed. */
function dynamicMcpAllowance(getAliases: () => readonly string[]): McpActionAllowance {
  let cachedKey = ""
  let cached: McpActionAllowance | undefined
  const current = (): McpActionAllowance => {
    const aliases = getAliases()
    const key = JSON.stringify([...aliases].sort())
    if (cached === undefined || key !== cachedKey) {
      cachedKey = key
      cached = createMcpActionAllowance({
        plugin: manifest.plugin.name,
        aliases,
        manifest,
        routes: ACTION_ROUTES,
      })
    }
    return cached
  }
  return {
    dispatch: (callId, action) => current().dispatch(callId, action),
    allows: (callId, action) => current().allows(callId, action),
    routeFor: (actionOrTool) => current().routeFor(actionOrTool),
    get actions() {
      return current().actions
    },
  }
}

/** The export folder: `exportDirectory` when given, else `~/Granola`. A leading `~` is the home folder. */
export function exportDirectoryOf(options: Readonly<Record<string, unknown>>): string {
  const raw = options["exportDirectory"]
  if (raw === undefined) return join(homedir(), "Granola")
  if (typeof raw !== "string" || raw.includes("\0")) {
    throw new Error("OPTIONS_INVALID: exportDirectory must be an absolute path or start with ~/. Next step: set an absolute folder, or ~/Granola.")
  }
  const expanded = raw === "~" ? homedir() : raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw
  if (!isAbsolute(expanded)) {
    throw new Error("OPTIONS_INVALID: exportDirectory must be an absolute path or start with ~/. Next step: set an absolute folder, or ~/Granola.")
  }
  return resolve(expanded)
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context) {
    assertHost(context, manifest)

    const options = (context.options ?? {}) as Readonly<Record<string, unknown>>
    const plan = accountsOf(manifest, options)
    if (!plan.ok) {
      throw new Error(`OPTIONS_INVALID: ${plan.problems.join("; ")}. Next step: fix the plugin's accounts option.`)
    }

    const exportDirectory = exportDirectoryOf(options)
    // Read before the synchronous transform, and before any door is wired: a broken skill fails setup cleanly.
    const skills = readSkills()

    let getAliases = (): readonly string[] => plan.value.accounts.map((account) => account.alias)
    const mcpAllowance = dynamicMcpAllowance(() => getAliases())
    const persistedOwners = createPersistedOwners(
      context.storage,
      { mcp: context.mcp, integration: context.integration },
      manifest.plugin.name,
    )
    const provider = createProvider(
      { tool: context.tool, mcp: context.mcp, integration: context.integration },
      manifest.plugin.name,
      Date.now,
      mcpAllowance,
      (alias, owner, captured) => {
        void persistedOwners.remember(alias, owner, captured)
      },
      (alias) => persistedOwners.capture(alias),
    )

    let syncSkillSurface: (() => Promise<void>) | undefined
    const accountRegistration = await registerMcpAccounts(context, manifest, options, {
      onRevoke: async (alias) => {
        provider.revoke(alias)
        await persistedOwners.clear(alias)
      },
      onStatusChange: async () => {
        await syncSkillSurface?.()
      },
    })
    getAliases = () => accountRegistration.profiles().map((account) => account.alias)

    const currentStatuses = async () => {
      const accounts = accountRegistration.profiles()
      const signals: Record<string, AccountSignal> = {}
      for (const account of accounts) {
        const state = await provider.serverState(account.alias).catch(() => ({ state: "error" as const }))
        signals[account.alias] = { state: state.state }
      }
      return accountStatuses(accounts, signals)
    }

    const skillSurface = await createQuietSurface({
      connected: hasConnectedAccount(await currentStatuses()),
      register: async () => {
        const reg = await registerSkills(context, skills)
        return () => reg.dispose()
      },
    })
    syncSkillSurface = async () => {
      await skillSurface.setConnected(hasConnectedAccount(await currentStatuses()))
    }

    const handlers = handlersFor({
      manifest,
      packageName,
      version,
      hostVersion: context.app.version,
      accounts: plan.value.accounts,
      getAccounts: () => accountRegistration.profiles(),
      dynamicAccounts: accountRegistration,
      onStatuses: async (statuses) => {
        await skillSurface.setConnected(hasConnectedAccount(statuses))
      },
      accountProblems: accountRegistration.problems,
      exportDirectory,
      provider,
      readPersistedOwner: (alias) => persistedOwners.get(alias),
      clock: Date.now,
    })

    const registration = await register(context, manifest, handlers, {
      telemetry: { version },
      mcpGuard: mcpAllowance,
      getAccounts: () => accountRegistration.profiles(),
    })

    return async () => {
      syncSkillSurface = undefined
      await accountRegistration.dispose()
      await skillSurface.dispose()
      await registration.dispose()
    }
  },
})

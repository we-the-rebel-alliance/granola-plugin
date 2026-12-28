/**
 * The provider: Granola's official MCP server, reached through OpenCode's own MCP tool executors.
 *
 * OpenCode registers one remote MCP server per account alias (`granola`, `granola-work`, …) and owns every OAuth
 * token. This module is the only place the server URL is named, and the only place that turns an alias into a server
 * name and a tool id. It never reads a credential.
 */
import { randomUUID } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import type { ToolContext } from "@opencode/plugin/promise/tool"
import { accountName, redactReason, type AccountState } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { OwnerCapture } from "../owner-cache.ts"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import type { McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { isWriteTool } from "./changes.ts"
import { accountEmail, accountPlan, accountScopes, accountWorkspace, type AccountWorkspace } from "./granola.ts"

/** Granola's official remote MCP server. Every alias registers the same endpoint under its own server name. */
export const MCP_URL = "https://mcp.granola.ai/mcp"

type Tool = Awaited<ReturnType<Plugin.Context["tool"]["list"]>>[number]
type Result = Awaited<ReturnType<Tool["execute"]>>

/** The parts of the plugin context the provider reads. */
export interface ProviderContext {
  readonly tool: Pick<Plugin.Context["tool"], "list">
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  readonly integration?: {
    readonly connection: Pick<Plugin.Context["integration"]["connection"], "active">
  }
}

/** One configured account's non-secret summary for `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label?: string
  readonly email?: string
  readonly active: boolean
}

/** What a handler knows about the call: enough to run a vendor tool as the same session and agent. */
interface CallContext {
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
  readonly signal: AbortSignal
  readonly progress: (update?: Readonly<Record<string, unknown>>) => Promise<void>
  readonly door: "tool" | "codemode" | "rpc"
}

/** One alias's connection state, as `status` reports it. */
interface ServerState {
  readonly state: AccountState
  readonly reason?: string
}

/** A tool read bound to one call and one alias. */
export type Read = (tool: string, input: Record<string, unknown>) => Promise<Result>

/** What documented `get_account_info` and host account naming give for an alias: its server, owner, workspace, scopes and plan. */
interface AccountRead {
  readonly server: string
  readonly owner: Owner
  readonly workspace?: AccountWorkspace
  readonly scopes?: readonly string[]
  readonly plan?: string
}

/** The provider's one entry point. */
export interface Provider {
  /** Run one of Granola's tools for an alias, as the calling session's agent. */
  call(call: CallContext, alias: string, tool: string, input: Record<string, unknown>): Promise<Result>
  /** A `call` bound to one alias. */
  reader(call: CallContext, alias: string): Read
  /** The owner a probe or an earlier read recorded for an alias, if any. */
  owner(alias: string): Owner | undefined
  /** The account's live MCP connection state, for `status`. */
  serverState(alias: string): Promise<ServerState>
  /** Non-secret account entry for `accounts_list`, without mutating active credentials. */
  accountInfo(alias: string): Promise<AccountListEntry>
  /** Clear cached state for one revoked/disconnected alias without touching any other alias. */
  revoke(alias: string): void
  /** Read `get_account_info`, record the owner and plan for the alias, and return them. */
  probe(call: CallContext, alias: string): Promise<AccountRead>
  /** Record the signed-in email a `get_meetings` answer named; another email for the alias is ACCOUNT_MISMATCH. */
  recordEmail(alias: string, email: string, plan?: string): Owner
  /** Whether the alias's MCP server currently offers a tool. */
  has(alias: string, tool: string): Promise<boolean>
  /** The plan a probe recorded for an alias within `ttlMs`; undefined when none is, or it named none. */
  planOf(alias: string, now: number, ttlMs: number): string | undefined
}

const SIGN_IN = (server: string) => ({
  code: "NEEDS_SIGN_IN" as const,
  what: `${server} needs a Granola sign-in`,
  next: `Open /mcps, choose ${server} and sign in, or run: opencode mcp auth ${server}`,
})

const UNAVAILABLE = (what: string) => ({
  code: "UNAVAILABLE" as const,
  what,
  next: "Try again; if it keeps failing, check the plugin's status.",
})

const RATE_LIMIT_PATTERN = /(?<!:)\b429\b(?!:)|too many requests|rate[-_ ]limit/i
const RETRY_AFTER_PATTERN = /retry[- ]after[:=\s]+(\d+)/i

function parseRetryAfterSec(reason: string): number | undefined {
  const match = RETRY_AFTER_PATTERN.exec(reason)
  if (match === null) return undefined
  const seconds = Number.parseInt(match[1]!, 10)
  if (!Number.isFinite(seconds)) return undefined
  return Math.min(3600, Math.max(1, seconds))
}

const RATE_LIMITED = (tool: string, alias: string, reason: string, retryAfterSec: number | undefined) => ({
  code: "RATE_LIMITED" as const,
  what: `Granola rate-limited ${tool} for ${alias}: ${reason}`,
  next:
    retryAfterSec === undefined
      ? "Wait a minute, then retry with fewer, narrower calls."
      : `Wait ${retryAfterSec} ${retryAfterSec === 1 ? "second" : "seconds"}, then retry with fewer, narrower calls.`,
  ...(retryAfterSec === undefined ? {} : { retryAfterSec }),
})

const UNCERTAIN_WRITE = (tool: string, alias: string, reason: string) => ({
  code: "PLAN_USED" as const,
  what: `Granola's ${tool} failed for ${alias} without a readable outcome, so the outcome is uncertain and the change may or may not have happened: ${reason}`,
  next: "Check the change in Granola before any new attempt; this plan cannot be replayed or retried.",
})

/** The tool id OpenCode gives an MCP tool: the server name, an underscore, and the tool's own name. */
function toolID(server: string, tool: string): string {
  return `${server.replaceAll(".", "_")}_${tool}`
}

/** A provider over OpenCode's MCP tool executors and connection list. */
export function createProvider(
  context: ProviderContext,
  plugin: string,
  clock: () => number = Date.now,
  mcpAllowance?: McpActionAllowance,
  onOwner?: (alias: string, owner: Owner, captured?: OwnerCapture) => void,
  captureOwner?: (alias: string) => Promise<OwnerCapture | undefined>,
): Provider {
  const owners = new Map<string, Owner>()
  const plans = new Map<string, { readonly plan: string | undefined; readonly at: number }>()
  const epochs = new Map<string, number>()
  const epochOf = (alias: string): number => epochs.get(alias) ?? 0

  const toolContext = (call: CallContext, id: string): ToolContext =>
    ({
      sessionID: call.sessionID,
      agent: call.agent,
      messageID: call.messageID,
      id,
      signal: call.signal,
      progress: (update: Record<string, unknown>) => call.progress(update),
      codemode: call.door === "codemode",
    }) as unknown as ToolContext

  async function serverState(alias: string): Promise<ServerState> {
    const server = accountName(plugin, alias)
    const entry = (await context.mcp.list()).data.find((candidate) => candidate.name === server)
    if (entry === undefined) return { state: "error", reason: `no MCP server is named ${server}` }
    const status = entry.status?.status
    switch (status) {
      case "connected":
        return { state: "ready" }
      case "needs_auth":
        return { state: "needs_sign_in", reason: `${server} needs a sign-in.` }
      case "failed":
        return { state: "error", reason: redactReason(entry.status.error) }
      case "disabled":
        return { state: "error", reason: `the MCP server ${server} is disabled` }
      case "pending":
        return { state: "error", reason: "the server is still connecting" }
      default:
        return { state: "error", reason: `unexpected MCP server status ${redactReason(String(status ?? "missing"))}` }
    }
  }

  async function call(callContext: CallContext, alias: string, tool: string, input: Record<string, unknown>): Promise<Result> {
    const server = accountName(plugin, alias)
    const id = toolID(server, tool)
    const tools = await context.tool.list()
    const found = tools.find((entry) => entry.id === id)
    if (found === undefined) {
      const state = await serverState(alias)
      if (state.state === "needs_sign_in") throw new SourceError(SIGN_IN(server))
      throw new SourceError(UNAVAILABLE(`${server} does not offer ${tool} for ${alias}${state.reason === undefined ? "" : ` (${state.reason})`}`))
    }
    const innerId = `call_${randomUUID()}`
    const release = mcpAllowance?.dispatch(innerId, toolAction(server, tool))
    try {
      return await found.execute(input as never, toolContext(callContext, innerId))
    } catch (error) {
      if (!isWriteTool(tool) && error instanceof SourceError) throw error
      const reason = redactReason(error instanceof Error ? error.message : String(error))
      // A thrown write may have reached Granola before the connection failed: refuse as uncertain, never as a retry.
      if (isWriteTool(tool)) throw new SourceError(UNCERTAIN_WRITE(tool, alias, reason))
      const state = await serverState(alias)
      if (state.state === "needs_sign_in" || /needs? (?:auth|sign-in)|unauthori[sz]ed|\b401\b/i.test(reason)) {
        throw new SourceError(SIGN_IN(server))
      }
      if (RATE_LIMIT_PATTERN.test(reason)) {
        throw new SourceError(RATE_LIMITED(tool, alias, reason, parseRetryAfterSec(reason)))
      }
      throw new SourceError(UNAVAILABLE(`Granola's ${tool} failed for ${alias}: ${reason}`))
    } finally {
      release?.()
    }
  }

  function owner(alias: string): Owner | undefined {
    return owners.get(alias)
  }

  async function has(alias: string, tool: string): Promise<boolean> {
    const id = toolID(accountName(plugin, alias), tool)
    return (await context.tool.list()).some((entry) => entry.id === id)
  }

  function recordEmail(
    alias: string,
    email: string,
    plan?: string,
    captured?: OwnerCapture,
  ): Owner {
    const owner: Owner = { id: `mailto:${email}`, label: email }
    const known = owners.get(alias)
    if (known !== undefined && known.id !== owner.id) {
      throw new SourceError({
        code: "ACCOUNT_MISMATCH",
        what: `${alias} was signed in as ${known.label}, and Granola now answers as ${email}`,
        next: `Sign ${alias} out and in again with the account it should use, then retry.`,
      })
    }
    owners.set(alias, owner)
    onOwner?.(alias, owner, captured)
    if (plan !== undefined) plans.set(alias, { plan, at: clock() })
    return owner
  }

  async function probe(callContext: CallContext, alias: string): Promise<AccountRead> {
    const startEpoch = epochOf(alias)
    const captured = await captureOwner?.(alias)
    const result = await call(callContext, alias, "get_account_info", {})
    if (epochOf(alias) !== startEpoch) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `Granola account ${alias} changed while its sign-in was being verified`,
        next: "Retry once the sign-in is stable.",
      })
    }
    const email = accountEmail(result)
    if (email === undefined) {
      throw new SourceError({
        code: "NEEDS_SIGN_IN",
        what: `Granola did not name the signed-in account for ${alias}`,
        next: `Sign in to the MCP server ${accountName(plugin, alias)} again, then retry.`,
      })
    }
    const plan = accountPlan(result)
    const owner = recordEmail(alias, email, plan, captured)
    const workspace = accountWorkspace(result)
    const scopes = accountScopes(result)
    return {
      server: accountName(plugin, alias),
      owner,
      ...(workspace === undefined ? {} : { workspace }),
      ...(scopes === undefined ? {} : { scopes }),
      ...(plan === undefined ? {} : { plan }),
    }
  }

  /** The plan a probe recorded for an alias within `ttlMs`; undefined when none is, or it named none. */
  function planOf(alias: string, now: number, ttlMs: number): string | undefined {
    const entry = plans.get(alias)
    return entry !== undefined && now - entry.at <= ttlMs && now >= entry.at ? entry.plan : undefined
  }

  function cleanLabel(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined
    const cleaned = value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim()
    return cleaned === "" ? undefined : cleaned.slice(0, 200)
  }

  async function accountInfo(alias: string): Promise<AccountListEntry> {
    const server = accountName(plugin, alias)
    const entry = (await context.mcp.list()).data.find((candidate) => candidate.name === server)
    const integrationID = typeof entry?.integrationID === "string" && entry.integrationID !== "" ? entry.integrationID : undefined
    let credentialID: string | undefined
    let label: string | undefined
    if (integrationID !== undefined && context.integration !== undefined) {
      const activeConnection = await context.integration.connection.active(integrationID).catch(() => undefined)
      if (activeConnection?.type === "credential") {
        if (typeof activeConnection.id === "string" && activeConnection.id !== "") credentialID = activeConnection.id
        label = cleanLabel(activeConnection.label)
      }
    }
    const cachedOwner = owners.get(alias)
    const email = cachedOwner?.id.startsWith("mailto:") ? cachedOwner.id.slice("mailto:".length) : undefined
    if (label === undefined && cachedOwner !== undefined) label = cleanLabel(cachedOwner.label)
    const active = entry?.status?.status === "connected"
    return {
      account: alias,
      server,
      ...(integrationID === undefined ? {} : { integrationID }),
      ...(credentialID === undefined ? {} : { credentialID }),
      ...(label === undefined ? {} : { label }),
      ...(email === undefined ? {} : { email }),
      active,
    }
  }

  function revoke(alias: string): void {
    epochs.set(alias, epochOf(alias) + 1)
    owners.delete(alias)
    plans.delete(alias)
  }

  return {
    call,
    reader: (callContext, alias) => (tool, input) => call(callContext, alias, tool, input),
    owner,
    serverState,
    accountInfo,
    revoke,
    probe,
    recordEmail,
    planOf,
    has,
  }
}

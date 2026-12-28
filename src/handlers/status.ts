/**
 * `status`: the plugin's version, host, one entry per alias and any next step. It carries no content and no credential.
 *
 * The owner is the address a probe or an earlier read recorded for the alias; the alias's live MCP connection state
 * comes from the host. `call.unguardedAgents()` answers a value, never throws; `statusAnswer` turns a failed agent list
 * into a problem so `state` says `error`, never a false zero.
 *
 * Every status list goes to the account recorder, so an account that becomes ready writes its sign-in event and one
 * that needs sign-in writes its own (contract §19). A state that repeats writes nothing. The call's `traceparent` and
 * `tracestate` travel with the record, so an `account.*@1` event continues the host's trace instead of starting one.
 */
import {
  accountStatuses,
  STATUS_SCHEMA,
  statusAnswer,
  type AccountSignal,
  type AccountTelemetry,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { EMPTY } from "./shared.ts"
import { runtimeAccounts, type HandlerRuntime } from "./index.ts"

/** `status`: name, version, host, state, one entry per alias, unguarded agents and a next step. */
export function statusHandler(runtime: HandlerRuntime, accountEvents: AccountTelemetry): MethodHandler {
  return {
    description: "Read the Granola plugin's version, OpenCode host, one state per account alias and any next step. Reads no meetings or credentials. Takes no input.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const accounts = runtimeAccounts(runtime)
      const signals: Record<string, AccountSignal> = {}
      for (const account of accounts) {
        const state = await runtime.provider.serverState(account.alias)
        const owner =
          runtime.provider.owner(account.alias) ??
          (state.state === "ready" ? await runtime.readPersistedOwner?.(account.alias) : undefined)
        signals[account.alias] = {
          state: state.state,
          ...(owner === undefined ? {} : { owner }),
          ...(state.reason === undefined ? {} : { reason: state.reason }),
        }
      }
      const statuses = accountStatuses(accounts, signals)
      await runtime.onStatuses?.(statuses)
      // A server that is still connecting says nothing about the sign-in, so the recorder keeps the last state it knew.
      accountEvents.record(
        statuses.filter((account) => account.reason !== "the server is still connecting"),
        {
          traceparent: call.traceparent,
          ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
        },
      )
      const answer = statusAnswer({
        manifest: runtime.manifest,
        version: runtime.version,
        hostVersion: runtime.hostVersion,
        accounts: statuses,
        problems: runtime.accountProblems,
        unguardedAgents: await call.unguardedAgents(),
      })
      if (answer.state === "ready" && statuses.some((account) => account.state === "error" && account.reason === "the server is still connecting")) {
        return { ...answer, state: "error", nextStep: "Ask again in a few seconds." }
      }
      return answer
    },
  }
}

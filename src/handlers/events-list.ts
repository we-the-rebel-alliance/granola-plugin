/**
 * `events_list`: the meetings source's one read (contract §7), and its `list` snapshot.
 *
 * The input parser, the page builder and the cursor codec come from the contract's `events` module. This handler
 * validates what only the plugin knows (the source and the `list` selector) and asks the provider.
 */
import { EVENTS_LIST_INPUT_SCHEMA, PAGE_SCHEMA, parseEventsListInput } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { LIST_SNAPSHOT_SCHEMA, refuseInput } from "./shared.ts"
import { PLAN_TTL_MS, SOURCE, foldersList, listEvents, meetingsList, ownerEmail } from "../provider/meetings.ts"
import { sourceUnknown } from "../provider/errors.ts"
import type { HandlerRuntime } from "./index.ts"

/** The events page or, with `list`, the list snapshot; each source's answer is checked by the kit. */
const OUTPUT = { anyOf: [PAGE_SCHEMA, LIST_SNAPSHOT_SCHEMA] }

const base = EVENTS_LIST_INPUT_SCHEMA as { readonly properties: Readonly<Record<string, unknown>>; readonly [key: string]: unknown }

/** The contract's events input, plus the plugin's `list` selector for the snapshot. */
const INPUT: JsonSchema = {
  ...base,
  properties: {
    ...base.properties,
    list: { type: "string", enum: ["meetings", "folders"], description: "Answer recent meeting titles or folder titles as a list snapshot instead of events." },
  },
}

/** The events fields a snapshot read does not take. */
const SNAPSHOT_ONLY = ["source", "list"] as const

/** The host-asserted grant binding a cursor is tied to, or a fixed marker when the host supplied no grant. */
function grantBinding(principal: MethodCall["principal"]): string {
  const pairs =
    principal?.grants !== undefined && principal.grants !== null && principal.grants.length > 0
      ? principal.grants
      : typeof principal?.grantId === "string" && principal.grantId !== "" && typeof principal.grantRev === "number"
        ? [{ grantId: principal.grantId, grantRev: principal.grantRev }]
        : []
  if (pairs.length === 0) return "none"
  return pairs
    .map((entry) => `${entry.grantId}:${entry.grantRev}`)
    .sort()
    .join(",")
}

/**
 * `events_list`: one account's page of meetings, oldest first, with a cursor bound to the alias, its provider-reported
 * current owner and the grant revision, or the `list` snapshot of recent meeting titles.
 */
export function eventsListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read Granola meetings as normalised events, oldest first, with a cursor bound to the account, provider-reported current owner and grant revision. Inputs: optional account, source (only granola), since, cursor, limit and scope; list: meetings returns a recent-title snapshot and list: folders returns the folder-title snapshot.",
    input: INPUT,
    output: OUTPUT,
    async run(input, call) {
      const { list, ...rest } = input
      if (list !== undefined) {
        if (list !== "meetings" && list !== "folders") refuseInput(["list must be meetings or folders"])
        const extra = Object.keys(rest).filter((key) => !(SNAPSHOT_ONLY as readonly string[]).includes(key))
        if (extra.length > 0) refuseInput([`a list read takes only source and list; it does not take ${extra.join(", ")}`])
        const source = rest["source"]
        if (typeof source === "string" && source !== SOURCE) throw sourceUnknown(source)
        if (list === "folders") return foldersList(runtime.provider.reader(call, call.account), call.account, runtime.clock())
        const known = runtime.provider.owner(call.account)
        return meetingsList(runtime.provider.reader(call, call.account), call.account, runtime.clock(), known === undefined ? undefined : ownerEmail(known))
      }

      const parsed = parseEventsListInput(rest)
      if (!parsed.ok) refuseInput(parsed.problems)
      if (parsed.value.source !== undefined && parsed.value.source !== SOURCE) throw sourceUnknown(parsed.value.source)
      // Probe on every read so the cursor binds to the provider-reported current owner, not a remembered alias identity.
      const owner = (await runtime.provider.probe(call, call.account)).owner
      const now = runtime.clock()
      return listEvents(runtime.provider.reader(call, call.account), rest, {
        alias: call.account,
        owner,
        grant: grantBinding(call.principal),
        now,
        plan: runtime.provider.planOf(call.account, now, PLAN_TTL_MS),
        plugin: runtime.packageName,
      })
    },
  }
}

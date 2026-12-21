/**
 * Builds `fixtures/conformance.json` from the handlers over the synthetic Granola server.
 *
 * The fixture records what the plugin answers for two aliases, so the conformance kit can replay it: two pages, an
 * empty page, an unknown source, a cursor another account may not use, a probe, the list snapshot and status. Every
 * value comes from running the real handler, so the recording cannot drift from the code. The answers are redacted as
 * `plugin-kit record` redacts them, and each event's hash is recomputed over the redacted content, so the fixture the
 * recorder writes is the one `test/fixture.test.ts` replays.
 */
import { resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { eventHash } from "@we-the-rebel-alliance/plugin-contract/events"
import { redactValue } from "@we-the-rebel-alliance/plugin-contract/kit"
import { manifest, packageName } from "../../src/manifest.ts"
import { NOW, SINCE } from "./granola.ts"
import { ALIASES, profiles, refusal, runHandler, testRuntime } from "./runtime.ts"

/** Redact every answer in the recorded tree, then reseal each events page over its redacted content. */
function redacted<T>(value: T): T {
  const copy = redactValue(value) as T
  const reseal = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const each of item) reseal(each)
      return
    }
    if (typeof item !== "object" || item === null) return
    const record = item as Record<string, unknown>
    if (Array.isArray(record["events"])) {
      for (const event of record["events"] as Record<string, unknown>[]) event["hash"] = eventHash(event as never)
    }
    for (const each of Object.values(record)) reseal(each)
  }
  reseal(copy)
  return copy
}

export async function buildFixture(): Promise<Record<string, unknown>> {
  const { runtime } = testRuntime()
  const workProbe = await runHandler(runtime, "probe", { source: "granola", account: "work" }, "work")
  await runHandler(runtime, "probe", { source: "granola", account: "personal" }, "personal")

  const workPage = (await runHandler(runtime, "events_list", { source: "granola", account: "work", since: SINCE }, "work")) as { cursor: string }
  const personalPage = await runHandler(runtime, "events_list", { source: "granola", account: "personal", since: SINCE }, "personal")
  const emptyPage = await runHandler(runtime, "events_list", { source: "granola", account: "work", since: new Date(NOW - 3_600_000).toISOString() }, "work")
  const snapshot = await runHandler(runtime, "events_list", { source: "granola", account: "work", list: "meetings" }, "work")
  const status = await runHandler(runtime, "status", {}, "default")

  const cursorRefusal = await refusal(() => runHandler(runtime, "events_list", { source: "granola", account: "personal", cursor: workPage.cursor }, "personal"))
  const sourceRefusal = await refusal(() => runHandler(runtime, "events_list", { source: "other", account: "work" }, "work"))

  const plan = profiles()
  const required = resolveAccount(plan, {})
  const unknown = resolveAccount(plan, { account: "nobodyhere" })

  return redacted({
    plugin: packageName,
    accounts: {
      real: false,
      aliases: [...ALIASES],
      required: { method: "events_list", code: required.ok ? "resolved" : required.code },
      unknown: { method: "events_list", account: "nobodyhere", code: unknown.ok ? "resolved" : unknown.code },
      cursors: [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }],
    },
    sources: {
      "granola.meetings": {
        cases: [
          { name: "a work page", input: { source: "granola", account: "work", since: SINCE }, expect: "page", answer: workPage },
          { name: "a personal page", input: { source: "granola", account: "personal", since: SINCE }, expect: "page", answer: personalPage },
          { name: "an empty window", input: { source: "granola", account: "work", since: new Date(NOW - 3_600_000).toISOString() }, expect: "empty", answer: emptyPage },
          {
            name: "another account's cursor is refused",
            input: { source: "granola", account: "personal", cursor: workPage.cursor },
            expect: "CURSOR_INVALID",
            refuses: cursorRefusal,
          },
          { name: "an unknown source is refused", input: { source: "other", account: "work" }, expect: "SOURCE_UNKNOWN", refuses: sourceRefusal },
        ],
        probe: { input: { source: "granola", account: "work" }, answer: workProbe },
      },
      "granola.meetings.list": {
        snapshot: { input: { source: "granola", account: "work", list: "meetings" }, answer: snapshot },
        probe: { input: { source: "granola", account: "work" }, answer: workProbe },
      },
    },
    events: { emitted: ["changed"], status },
    rpc: {
      inputs: {
        plan_export_markdown: { meeting_ids: ["m-01"], content: "notes" },
        plan_notes_update: { meeting_id: "m-01", purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
        plan_note_create: {
          title: "Weekly sync",
          meeting_started_at: "2026-11-05T09:30:00Z",
          transcript: "Speaker A [00:00:00]: Welcome to the weekly sync.",
        },
        plan_title_update: { meeting_id: "m-01", title: "Kickoff, renamed" },
        plan_summary_generate: { meeting_id: "m-01" },
        plan_folder_create: { title: "Pilot" },
        plan_folder_add: { meeting_id: "m-01", folder_id: "fol-synthetic-01" },
        plan_folder_remove: { meeting_id: "m-01", folder_id: "fol-synthetic-01" },
      },
    },
    namespace: manifest.plugin.summary,
  })
}

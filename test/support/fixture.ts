/**
 * Builds `fixtures/conformance.json` from the handlers over the synthetic Granola server.
 *
 * The fixture records what the plugin answers for two aliases, so the conformance kit can replay it: two pages, an
 * empty page, an unknown source, a cursor another account may not use, a probe, the list snapshot and status. Every
 * value comes from running the real handler, so the recording cannot drift from the code. The answers are redacted as
 * `plugin-kit record` redacts them, and each event's hash is recomputed over the redacted content, so the fixture the
 * recorder writes is the one `test/fixture.test.ts` replays.
 */
import { rmSync } from "node:fs"
import { resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { eventHash } from "@we-the-rebel-alliance/plugin-contract/events"
import { redactValue } from "@we-the-rebel-alliance/plugin-contract/kit"
import { manifest, packageName } from "../../src/manifest.ts"
import { NOW, SINCE } from "./granola.ts"
import { createSigner, grantCases } from "./grants.ts"
import { ALIASES, normalizeExportPath, profiles, refusal, runHandler, testRuntime } from "./runtime.ts"

/** One action's preview input and the two methods that answer it. */
interface PlanCase {
  readonly id: string
  readonly preview: string
  readonly commit: string
  readonly input: Readonly<Record<string, unknown>>
}

/** One action, its preview answer, its commit answer and the input its grant binds. */
interface Recorded {
  readonly id: string
  readonly preview: { readonly output?: unknown; readonly changes: unknown; readonly trust: unknown }
  readonly commit: unknown
  readonly input: Readonly<Record<string, unknown>>
  readonly plan: string
  readonly planId: string
  readonly commitMethod: string
}

const NOTE = "m-01"

/** Every action, with the input its preview records. The order is the manifest's. */
const PLAN_CASES: readonly PlanCase[] = [
  { id: "granola.meetings.export", preview: "plan_export_markdown", commit: "export_markdown", input: { meeting_ids: [NOTE], content: "notes" } },
  { id: "granola.notes-update", preview: "plan_notes_update", commit: "commit_notes_update", input: { meeting_id: NOTE, purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] } },
  {
    id: "granola.note-create",
    preview: "plan_note_create",
    commit: "commit_note_create",
    input: { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Welcome to the weekly sync." },
  },
  { id: "granola.title-update", preview: "plan_title_update", commit: "commit_title_update", input: { meeting_id: NOTE, title: "Kickoff, renamed" } },
  { id: "granola.summary-generate", preview: "plan_summary_generate", commit: "commit_summary_generate", input: { meeting_id: NOTE } },
  { id: "granola.folder-create", preview: "plan_folder_create", commit: "commit_folder_create", input: { title: "Pilot" } },
  { id: "granola.folder-add", preview: "plan_folder_add", commit: "commit_folder_add", input: { meeting_id: NOTE, folder_id: "fol-synthetic-01" } },
  { id: "granola.folder-remove", preview: "plan_folder_remove", commit: "commit_folder_remove", input: { meeting_id: NOTE, folder_id: "fol-synthetic-01" } },
]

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
  // The export action writes a real file: a recording starts from an empty folder, so its preview answers the same
  // path every time whatever an earlier run left behind.
  rmSync(runtime.exportDirectory, { recursive: true, force: true })
  const workProbe = await runHandler(runtime, "probe", { source: "granola", account: "work" }, "work")
  await runHandler(runtime, "probe", { source: "granola", account: "personal" }, "personal")

  const workPage = (await runHandler(runtime, "events_list", { source: "granola", account: "work", since: SINCE }, "work")) as { cursor: string }
  const personalPage = await runHandler(runtime, "events_list", { source: "granola", account: "personal", since: SINCE }, "personal")
  const emptyPage = await runHandler(runtime, "events_list", { source: "granola", account: "work", since: new Date(NOW - 3_600_000).toISOString() }, "work")
  const snapshot = await runHandler(runtime, "events_list", { source: "granola", account: "work", list: "meetings" }, "work")
  const foldersSnapshot = await runHandler(runtime, "events_list", { source: "granola", account: "work", list: "folders" }, "work")
  const status = await runHandler(runtime, "status", {}, "default")

  const cursorRefusal = await refusal(() => runHandler(runtime, "events_list", { source: "granola", account: "personal", cursor: workPage.cursor }, "personal"))
  const sourceRefusal = await refusal(() => runHandler(runtime, "events_list", { source: "other", account: "work" }, "work"))

  const plan = profiles()
  const required = resolveAccount(plan, {})
  const unknown = resolveAccount(plan, { account: "nobodyhere" })

  // Every declared action previews and commits once, so the kit sees a real plan and a real answer for each. A commit
  // runs with the preview's own answer as its plan and the test account as its caller, exactly as the register hands
  // both over.
  const recorded: Recorded[] = []
  for (const subject of PLAN_CASES) {
    const input = { ...subject.input, ...(manifest.methods[subject.preview]?.accounts === "optional" ? { account: "work" } : {}) }
    const preview = (await runHandler(runtime, subject.preview, input, "work")) as Record<string, unknown>
    const commit = (await runHandler(runtime, subject.commit, { planId: "plan_fixture" }, "work", { plan: preview })) as Record<string, unknown>
    recorded.push({
      id: subject.id,
      preview: normalizeExportPath(preview, runtime.exportDirectory) as unknown as Recorded["preview"],
      commit: normalizeExportPath(commit.output ?? commit, runtime.exportDirectory) as unknown,
      input: subject.input,
      plan: subject.preview,
      planId: "plan_fixture",
      commitMethod: subject.commit,
    })
  }

  const signer = createSigner()
  const nonLocal = new Set(manifest.actions.filter((action) => !action.effects.includes("local")).map((action) => action.id))

  const fixture = {
    plugin: packageName,
    accounts: {
      real: false,
      aliases: [...ALIASES],
      required: { method: "events_list", code: required.ok ? "resolved" : required.code },
      unknown: { method: "events_list", account: "nobodyhere", code: unknown.ok ? "resolved" : unknown.code },
      cursors: [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }],
      ownerSwap: {
        method: "events_list",
        account: "work",
        previousOwner: "mailto:<redacted:email>",
        nextOwner: "mailto:<redacted:email-swapped>",
        code: "ACCOUNT_MISMATCH",
      },
      isolation: {
        method: "events_list",
        first: "work",
        second: "personal",
        isolated: true,
      },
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
      "granola.folders": {
        snapshot: { input: { source: "granola", account: "work", list: "folders" }, answer: foldersSnapshot },
        probe: { input: { source: "granola", account: "work" }, answer: workProbe },
      },
    },
    events: { emitted: ["changed"], status },
    actions: recorded.map((entry) => ({
      id: entry.id,
      preview: { answer: { ...(entry.preview.output === undefined ? {} : { output: entry.preview.output }), changes: entry.preview.changes, trust: entry.preview.trust } },
      commit: { answer: entry.commit },
    })),
    rpc: {
      inputs: Object.fromEntries(recorded.map((entry) => [entry.plan, entry.input])),
    },
    namespace: manifest.plugin.summary,
  }
  // Only non-local actions need grants. The tokens are signed: the kit's redaction would replace every one and rewrite
  // the case names, and its secret scan exempts a signed token inside this one file. They are attached after that pass,
  // so the recording keeps them.
  return {
    ...(redacted(fixture) as Record<string, unknown>),
    grants: {
      publicKey: signer.publicKey,
      cases: recorded
        .filter((entry) => nonLocal.has(entry.id))
        .flatMap((entry) => grantCases(signer, { act: entry.id, capability: `granola.${entry.commitMethod}`, audience: packageName, input: { planId: entry.planId } })),
    },
  }
}

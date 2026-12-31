import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { ACCOUNTS_SCHEMA } from "../src/handlers/accounts.ts"
import { manifest, packageName, version } from "../src/manifest.ts"
import { createProvider } from "../src/provider/client.ts"
import { ACCOUNTS, EXPECTED, FREE_PLAN, NOW, PAID_PLAN, PERSONAL_MEETINGS, SINCE, WORK_EMAIL, createFakeMCP } from "./support/granola.ts"
import { dataRoot, refusal, runHandler, testRuntime } from "./support/runtime.ts"

const events = (input: Record<string, unknown>, account: string, runtime: ReturnType<typeof testRuntime>["runtime"]) =>
  runHandler(runtime, "events_list", { source: "granola", ...input }, account) as Promise<{
    source: string
    account: string
    owner: { id: string }
    events: { external_id: string; text: string; sections?: { heading: string; text: string }[] }[]
    refused?: { external_id: string; reason: string; detail?: string }[]
    cursor: string
    more: boolean
    gap?: { reason: string }
    asOf: string
  }>

test("a work page lists the attended, settled meetings oldest first", async () => {
  const { runtime } = testRuntime()
  const page = await events({ since: SINCE }, "work", runtime)
  assert.equal(page.source, "granola")
  assert.equal(page.account, "work")
  assert.equal(page.owner.id, `mailto:${WORK_EMAIL}`)
  assert.deepEqual(page.events.map((event) => event.external_id), EXPECTED)
  assert.equal(page.gap, undefined)
  assert.equal(page.more, false)
  assert.equal(page.asOf, new Date(NOW).toISOString())
})

test("the other alias reads its own meetings, under its own owner", async () => {
  const { runtime } = testRuntime()
  const page = await events({ since: SINCE }, "personal", runtime)
  assert.equal(page.account, "personal")
  assert.equal(page.owner.id, "mailto:ada.personal@example.test")
  assert.deepEqual(page.events.map((event) => event.external_id), ["p-01"])
  assert.equal(page.events.length, PERSONAL_MEETINGS.length)
})

test("an events read records the owner before it lists, so a page always names one", async () => {
  const { runtime, fake } = testRuntime()
  await events({ since: SINCE }, "work", runtime)
  assert.equal(fake.calls[0]?.tool, "get_account_info")
  assert.equal(fake.calls[0]?.server, "granola-work")
})

test("the free plan answers a window-truncated gap once and lists from inside the window", async () => {
  const fake = createFakeMCP(
    { work: { ...ACCOUNTS["work"]!, plan: FREE_PLAN }, personal: ACCOUNTS["personal"]! },
    { now: NOW },
  )
  const { runtime } = testRuntime({ fake })
  const page = await events({ since: SINCE }, "work", runtime)
  assert.equal(page.gap?.reason, "window-truncated")
  assert.equal(page.events.some((event) => event.external_id === "m-01"), false)
  assert.equal(page.events.some((event) => event.external_id === "m-05a"), true)
})

test("an empty window answers an empty page with a cursor, compactly", async () => {
  const { runtime } = testRuntime()
  const page = await events({ since: new Date(NOW - 3_600_000).toISOString() }, "work", runtime)
  assert.deepEqual(page.events, [])
  assert.equal(typeof page.cursor, "string")
  assert.equal(page.more, false)
})

test("a cursor issued for one alias is CURSOR_INVALID under another", async () => {
  const { runtime } = testRuntime()
  const work = await events({ since: SINCE }, "work", runtime)
  const message = await refusal(() => events({ cursor: work.cursor }, "personal", runtime))
  assert.match(message, /^CURSOR_INVALID: /)
  assert.match(message, /provider-reported owner/)
  assert.doesNotMatch(message, /verified user/)
  assert.match(message, /Next step: /)
})

test("a cursor is bound to the provider-reported current owner and grant revision, not only the alias", async () => {
  const { runtime, fake } = testRuntime()
  const principal = (grantRev: number) => ({
    actor: { kind: "person" as const, id: "acc_synthetic" },
    grantId: "grant_synthetic",
    grantRev,
  })
  const first = (await runHandler(runtime, "events_list", { source: "granola", since: SINCE }, "work", { principal: principal(1) })) as { cursor: string }
  assert.equal(fake.calls[0]?.tool, "get_account_info", "the read verifies the current user before binding")
  const same = await runHandler(runtime, "events_list", { source: "granola", cursor: first.cursor }, "work", { principal: principal(1) })
  assert.ok(same)
  const moved = await refusal(() => runHandler(runtime, "events_list", { source: "granola", cursor: first.cursor }, "work", { principal: principal(2) }))
  assert.match(moved, /^CURSOR_INVALID: /)
  const ungranted = await refusal(() => runHandler(runtime, "events_list", { source: "granola", cursor: first.cursor }, "work"))
  assert.match(ungranted, /^CURSOR_INVALID: /)

  const aliasReused = createFakeMCP(
    { work: { ...ACCOUNTS.work!, email: "new.owner@example.test" }, personal: ACCOUNTS.personal! },
    { now: NOW },
  )
  const { runtime: other } = testRuntime({ fake: aliasReused })
  const message = await refusal(() => runHandler(other, "events_list", { source: "granola", cursor: first.cursor }, "work"))
  assert.match(message, /^CURSOR_INVALID: /)
})

test("a since filter with a one-event page returns every matching event exactly once", async () => {
  const { runtime } = testRuntime()
  const ids: string[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    // Keep the since filter on every page, as an automation does; the cursor still wins over it.
    const answer = await events({ since: SINCE, ...(cursor === undefined ? {} : { cursor }), limit: 1 }, "work", runtime)
    ids.push(...answer.events.map((event) => event.external_id))
    cursor = answer.cursor
    if (!answer.more) break
  }
  assert.deepEqual(ids, EXPECTED, "every matching event is listed in order")
  assert.equal(new Set(ids).size, ids.length, "no event is repeated across the pages")
})

test("two events at one timestamp across a page boundary are neither skipped nor repeated", async () => {
  const { runtime } = testRuntime()
  // m-05a and m-05b both start at 2026-10-12T08:00:00Z; m-06 follows on another week.
  const since = "2026-10-12T07:59:00.000Z"
  const first = await events({ since, limit: 1 }, "work", runtime)
  assert.deepEqual(first.events.map((event) => event.external_id), ["m-05a"])
  assert.equal(first.more, true)
  const second = await events({ cursor: first.cursor, limit: 1 }, "work", runtime)
  assert.deepEqual(second.events.map((event) => event.external_id), ["m-05b"], "the second event at the same timestamp is not skipped")
  const third = await events({ cursor: second.cursor, limit: 1 }, "work", runtime)
  assert.deepEqual(third.events.map((event) => event.external_id), ["m-06"], "the page after the shared timestamp continues in order")
  const ids = [...first.events, ...second.events, ...third.events].map((event) => event.external_id)
  assert.deepEqual(ids, ["m-05a", "m-05b", "m-06"], "no event is repeated")
})

test("a saved cursor recovers similar-name meetings exactly once in a fresh runtime after restart", async () => {
  const meetings = [
    { id: "m-tie-a", title: "Planning sync A", at: "2026-10-01T09:00:00Z", attended: true, participants: [], summary: "Summary alpha." },
    { id: "m-tie-b", title: "Planning sync B", at: "2026-10-01T09:00:00Z", attended: true, participants: [], summary: "Summary beta." },
    { id: "m-tie-c", title: "Planning sync C", at: "2026-10-02T09:00:00Z", attended: true, participants: [], summary: "Summary gamma." },
  ]
  const account = { ...ACCOUNTS.work!, meetings }
  const first = testRuntime({ fake: createFakeMCP({ work: account, personal: ACCOUNTS.personal! }, { now: NOW }) })
  const page1 = await events({ since: "2026-09-30T00:00:00.000Z", limit: 1 }, "work", first.runtime)
  assert.deepEqual(page1.events.map((event) => [event.external_id, event.text]), [["m-tie-a", "Summary alpha."]])
  // A fresh runtime and fresh provider stand in for the process restart: the cursor must carry its own position.
  const second = testRuntime({ fake: createFakeMCP({ work: account, personal: ACCOUNTS.personal! }, { now: NOW }) })
  const page2 = await events({ cursor: page1.cursor, limit: 1 }, "work", second.runtime)
  assert.deepEqual(page2.events.map((event) => [event.external_id, event.text]), [["m-tie-b", "Summary beta."]])
  const page3 = await events({ cursor: page2.cursor, limit: 1 }, "work", second.runtime)
  assert.deepEqual(page3.events.map((event) => [event.external_id, event.text]), [["m-tie-c", "Summary gamma."]])
  const ids = [...page1.events, ...page2.events, ...page3.events].map((event) => event.external_id)
  assert.deepEqual(ids, ["m-tie-a", "m-tie-b", "m-tie-c"], "similar names and one timestamp recover exactly once")
})

test("an unknown source is refused before any read", async () => {
  const { runtime, fake } = testRuntime()
  const message = await refusal(() => runHandler(runtime, "events_list", { source: "other" }, "work"))
  assert.match(message, /^SOURCE_UNKNOWN: /)
  assert.deepEqual(fake.calls, [])
})

test("the list snapshot names recent meetings, newest first, and nothing private", async () => {
  const { runtime } = testRuntime()
  const answer = (await runHandler(runtime, "events_list", { source: "granola", list: "meetings" }, "work")) as { data: { items: { id: string; text: string }[]; editable: boolean }; asOf: string; trust: string }
  assert.equal(answer.trust, "untrusted")
  assert.equal(answer.data.editable, false)
  assert.deepEqual(answer.data.items.slice(0, 3).map((item) => item.id), ["m-08", "m-07", "m-06"])
  assert.equal(answer.data.items.some((item) => item.id === "m-06"), true, "a meeting inside the window is listed")
  assert.equal(JSON.stringify(answer).includes("Private notes"), false)
})

test("a snapshot read refuses events-only fields", async () => {
  const { runtime } = testRuntime()
  for (const list of ["meetings", "folders"]) {
    const message = await refusal(() => runHandler(runtime, "events_list", { source: "granola", list, cursor: "x" }, "work"))
    assert.match(message, /^INPUT_INVALID: /, list)
  }
})

test("the folders snapshot lists folder titles from list_meeting_folders and nothing editable", async () => {
  const { runtime, fake } = testRuntime()
  const answer = (await runHandler(runtime, "events_list", { source: "granola", list: "folders" }, "work")) as {
    data: { items: { id: string; text: string }[]; editable: boolean }
    asOf: string
    trust: string
  }
  assert.equal(answer.trust, "untrusted")
  assert.equal(answer.data.editable, false)
  assert.equal(answer.asOf, new Date(NOW).toISOString())
  assert.deepEqual(answer.data.items, [
    { id: "fol-synthetic-01", text: "Pilot" },
    { id: "fol-workspace-01", text: "Shared" },
  ])
  assert.deepEqual(fake.calls.map((call) => call.tool), ["list_meeting_folders"])
})

test("the folders snapshot drops a secret folder title and refuses an unreadable folder list", async () => {
  const secretToken = ["api", "key"].join("_") + '="' + "S".repeat(32) + '"'
  const secretFake = createFakeMCP({
    work: {
      ...ACCOUNTS["work"]!,
      answers: {
        list_meeting_folders: JSON.stringify({
          folders: [
            { id: "fol-secret", title: secretToken, visibility: "private", audience: "Only you", role: "owner" },
            { id: "fol-safe", title: "Safe\u0007 folder", visibility: "private", audience: "Only you", role: "owner" },
          ],
        }),
      },
    },
    personal: ACCOUNTS["personal"]!,
  })
  const { runtime } = testRuntime({ fake: secretFake })
  const answer = (await runHandler(runtime, "events_list", { source: "granola", list: "folders" }, "work")) as {
    data: { items: { id: string; text: string }[] }
  }
  assert.deepEqual(answer.data.items, [{ id: "fol-safe", text: "Safe folder" }])

  const brokenFake = createFakeMCP({
    work: { ...ACCOUNTS["work"]!, answers: { list_meeting_folders: "not a folder list" } },
    personal: ACCOUNTS["personal"]!,
  })
  const broken = testRuntime({ fake: brokenFake })
  const message = await refusal(() => runHandler(broken.runtime, "events_list", { source: "granola", list: "folders" }, "work"))
  assert.match(message, /^UNAVAILABLE: /)
  assert.match(message, /Next step: /)
})

test("probe reads the owner and scopes and no meeting content", async () => {
  const { runtime, fake } = testRuntime()
  const answer = (await runHandler(runtime, "probe", { source: "granola" }, "work")) as { source: string; account: string; owner: { id: string }; scopes: string[]; trust: string }
  assert.deepEqual(answer, {
    source: "granola",
    account: "work",
    owner: { id: `mailto:${WORK_EMAIL}`, label: WORK_EMAIL },
    scopes: ["personal", "public"],
    trust: "untrusted",
  })
  assert.deepEqual(fake.calls.map((call) => call.tool), ["get_account_info"])
})

test("status lists every alias, with its owner and its live server state", async () => {
  const { runtime } = testRuntime()
  await runHandler(runtime, "probe", {}, "work")
  await runHandler(runtime, "probe", {}, "personal")
  const status = (await runHandler(runtime, "status", {}, "default")) as { name: string; state: string; accounts: { alias: string; state: string; owner?: { id: string } }[]; unguardedAgents: string[]; nextStep: string | null; host: { range: string } }
  assert.equal(status.name, "granola")
  assert.equal(status.state, "ready")
  assert.equal(status.host.range, "2.6.7")
  assert.deepEqual(status.accounts.map((account) => account.alias), ["work", "personal"])
  assert.deepEqual(status.accounts.map((account) => account.state), ["ready", "ready"])
  assert.deepEqual(status.accounts.map((account) => account.owner?.id), [`mailto:${WORK_EMAIL}`, "mailto:ada.personal@example.test"])
  assert.deepEqual(status.unguardedAgents, [])
  assert.equal(status.nextStep, null)
})

test("status says needs_sign_in when an alias needs a sign-in", async () => {
  const { runtime, fake } = testRuntime()
  fake.setState("personal", "needs_auth")
  const status = (await runHandler(runtime, "status", {}, "default")) as { state: string; accounts: { alias: string; state: string; reason?: string }[]; nextStep: string | null }
  assert.equal(status.state, "needs_sign_in")
  assert.equal(status.accounts.find((account) => account.alias === "personal")?.state, "needs_sign_in")
  assert.equal(status.accounts.find((account) => account.alias === "personal")?.reason, "granola-personal needs a sign-in.")
  assert.equal(status.nextStep, "Open /mcps, choose granola-personal and sign in, or run: opencode mcp auth granola-personal")
})

test("status reports a pending server as error with still connecting and asks again in a few seconds", async () => {
  const { runtime, fake } = testRuntime()
  fake.setState("work", "pending")
  fake.setState("personal", "pending")
  const status = (await runHandler(runtime, "status", {}, "default")) as { state: string; accounts: { alias: string; state: string; reason?: string }[]; nextStep: string | null }
  assert.equal(status.state, "error")
  assert.equal(status.nextStep, "the server is still connecting")
  assert.equal(status.accounts.find((account) => account.alias === "work")?.state, "error")
  assert.equal(status.accounts.find((account) => account.alias === "work")?.reason, "the server is still connecting")
})

test("an unreadable agent list is an error, never a false zero", async () => {
  const { runtime } = testRuntime()
  const status = (await runHandler(runtime, "status", {}, "default", { unguardedAgents: async () => ({ ok: false, error: "the host list failed" }) })) as { state: string; unguardedAgents: string[]; nextStep: string | null }
  assert.equal(status.state, "error")
  assert.deepEqual(status.unguardedAgents, [])
  assert.match(status.nextStep ?? "", /the host list failed/)
})

test("a method call refuses a cursor from another plugin", async () => {
  const { runtime } = testRuntime()
  const message = await refusal(() => runHandler(runtime, "events_list", { source: "granola", cursor: "not-a-cursor" }, "work"))
  assert.match(message, /^CURSOR_INVALID: /)
})

test("provider refusals keep the contract's form", async () => {
  const { runtime } = testRuntime()
  await assert.rejects(
    () => runHandler(runtime, "probe", { source: "other" }, "work"),
    (error: unknown) => error instanceof SourceError && error.code === "SOURCE_UNKNOWN",
  )
})

test("accounts_list returns every configured alias with active state without mutating active credentials", async () => {
  const multiAccounts = {
    default: { email: "default@example.test", plan: PAID_PLAN, meetings: [] },
    work: ACCOUNTS.work!,
    personal: ACCOUNTS.personal!,
  }
  const fake = createFakeMCP(multiAccounts, { now: NOW, states: { personal: "needs_auth" } })
  let activateCalls = 0
  const integration = {
    connection: {
      active: async (integrationID: string) => {
        if (integrationID === "mcp_default") return { type: "credential" as const, id: "cred_default", label: "Default Granola" }
        if (integrationID === "mcp_work") return { type: "credential" as const, id: "cred_work", label: "Work Granola" }
        return undefined
      },
    },
    credential: {
      activate: async () => {
        activateCalls += 1
      },
    },
  }
  const context = {
    ...fake.context,
    mcp: {
      list: async () => {
        const listed = await fake.context.mcp.list()
        return {
          data: listed.data.map((entry) => ({
            ...entry,
            integrationID: entry.name === "granola" ? "mcp_default" : entry.name === "granola-work" ? "mcp_work" : "mcp_personal",
          })),
        }
      },
    },
    integration,
  }
  const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  const provider = createProvider(context as never, manifest.plugin.name, () => NOW)
  const runtime = {
    manifest,
    packageName,
    version,
    hostVersion: "2.6.7",
    accounts: plan.value.accounts,
    accountProblems: [],
    exportDirectory: `${dataRoot}/granola-export`,
    provider,
    clock: () => NOW,
  }

  await runHandler(runtime, "probe", {}, "work")
  const listed = (await runHandler(runtime, "accounts_list", {}, "default")) as {
    accounts: Array<{ account: string; server: string; integrationID?: string; credentialID?: string; label?: string; email?: string; active: boolean }>
    trust: string
  }
  const compiled = inlineOutputSchema(ACCOUNTS_SCHEMA)
  assert.equal(compiled.problem, undefined)
  assert.equal(compiled.check?.(listed).ok, true)
  assert.equal(activateCalls, 0)
  assert.deepEqual(listed, {
    accounts: [
      { account: "default", server: "granola", integrationID: "mcp_default", credentialID: "cred_default", label: "Default Granola", active: true },
      { account: "work", server: "granola-work", integrationID: "mcp_work", credentialID: "cred_work", label: "Work Granola", email: WORK_EMAIL, active: true },
      { account: "personal", server: "granola-personal", integrationID: "mcp_personal", active: false },
    ],
    trust: "untrusted",
  })

  // Revoking work clears only work's cached state and leaves default and personal intact.
  provider.revoke("work")
  fake.setState("work", "needs_auth")
  const afterRevoke = (await runHandler(runtime, "accounts_list", {}, "default")) as typeof listed
  assert.equal(afterRevoke.accounts[0]?.active, true)
  assert.equal(afterRevoke.accounts[1]?.active, false)
  assert.equal(afterRevoke.accounts[1]?.email, undefined)
  assert.equal(afterRevoke.accounts[2]?.active, false)
})

test("accounts_list rejects unexpected input fields", async () => {
  const { runtime } = testRuntime()
  const message = await refusal(() => runHandler(runtime, "accounts_list", { extra: "work" }, "default"))
  assert.match(message, /^INPUT_INVALID: /)
})

test("long meeting summaries preserve full text across text and sections while short summaries omit sections", async () => {
  const { runtime } = testRuntime()
  const page = await events({ since: SINCE }, "work", runtime)
  const short = page.events.find((event) => event.external_id === "m-01")
  assert.ok(short)
  assert.equal("sections" in short, false)

  const long = page.events.find((event) => event.external_id === "m-04")
  assert.ok(long)
  assert.equal(long.text.length, 4096)
  assert.deepEqual(long.sections, [{ heading: "Summary (part 2)", text: "x".repeat(1904) }])
  assert.equal(`${long.text}${long.sections[0]!.text}`, "x".repeat(6000))

  const partA = "a".repeat(3500)
  const partB = "b".repeat(2500)
  const secretToken = ["api", "key"].join("_") + '="' + "S".repeat(32) + '"'
  const custom = createFakeMCP(
    {
      work: {
        email: WORK_EMAIL,
        plan: PAID_PLAN,
        meetings: [
          {
            id: "split-newline",
            title: "Long newline summary",
            at: "2026-10-10T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${partA}\n${partB}`,
          },
          {
            id: "capped",
            title: "Very long summary",
            at: "2026-10-11T09:00:00Z",
            attended: true,
            participants: [],
            summary: "y".repeat(95_000),
          },
          {
            id: "section-secret",
            title: "Secret in continuation",
            at: "2026-10-12T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"z".repeat(4200)}\n${secretToken}`,
          },
        ],
      },
      personal: ACCOUNTS.personal!,
    },
    { now: NOW },
  )
  const { runtime: customRuntime } = testRuntime({ fake: custom })
  const customPage = await events({ since: SINCE }, "work", customRuntime)

  const newlineEvent = customPage.events.find((event) => event.external_id === "split-newline")
  assert.ok(newlineEvent)
  assert.equal(newlineEvent.text, partA)
  assert.deepEqual(newlineEvent.sections, [{ heading: "Summary (part 2)", text: partB }])

  const cappedEvent = customPage.events.find((event) => event.external_id === "capped")
  assert.ok(cappedEvent)
  assert.equal(cappedEvent.text.length, 4096)
  assert.equal(cappedEvent.sections?.length, 20)
  assert.equal(cappedEvent.sections?.[0]?.heading, "Summary (part 2)")
  assert.equal(cappedEvent.sections?.[19]?.heading, "Summary (part 21)")
  for (const section of cappedEvent.sections ?? []) assert.ok(section.text.length <= 4096)

  assert.equal(customPage.events.some((event) => event.external_id === "section-secret"), false)
  assert.deepEqual(
    customPage.refused?.map((entry) => ({ external_id: entry.external_id, reason: entry.reason })),
    [{ external_id: "section-secret", reason: "secret" }],
  )
})

test("long summary screening catches boundary, null-byte and past-cap secrets, preserves order and surrogate pairs", async () => {
  const bearerPrefix = ["Authorization", "Bearer"].join(": ")
  const bearerValue = ["abc123", "DEF456", "ghi789"].join("")
  const shapedKey = ["sk", "1234567890abcdefghij"].join("-")
  const secretToken = ["api", "key"].join("_") + '="' + "S".repeat(32) + '"'
  const nullSecret = `${["sk", "12345"].join("-")}\u000067890abcdefghij`

  const custom = createFakeMCP(
    {
      work: {
        email: WORK_EMAIL,
        plan: PAID_PLAN,
        meetings: [
          {
            id: "exact-4096",
            title: "Exact limit",
            at: "2026-10-01T09:00:00Z",
            attended: true,
            participants: [],
            summary: "d".repeat(4096),
          },
          {
            id: "plus-4097",
            title: "One over limit",
            at: "2026-10-02T09:00:00Z",
            attended: true,
            participants: [],
            summary: "g".repeat(4097),
          },
          {
            id: "surrogate-pair",
            title: "Emoji at boundary",
            at: "2026-10-03T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"e".repeat(4095)}😀${"f".repeat(100)}`,
          },
          {
            id: "bearer-split",
            title: "Bearer split at 4096",
            at: "2026-10-04T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"p".repeat(4096 - bearerPrefix.length - 1)} ${bearerPrefix} ${bearerValue}`,
          },
          {
            id: "short-secret",
            title: "Short secret",
            at: "2026-10-05T09:00:00Z",
            attended: true,
            participants: [],
            summary: secretToken,
          },
          {
            id: "shaped-split",
            title: "Shaped key across 4096",
            at: "2026-10-06T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"q".repeat(4094)},${shapedKey}${"q".repeat(100)}`,
          },
          {
            id: "null-secret",
            title: "Null byte in secret",
            at: "2026-10-07T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"n".repeat(4200)}\n${nullSecret}`,
          },
          {
            id: "past-cap-secret",
            title: "Secret past 20 sections",
            at: "2026-10-08T09:00:00Z",
            attended: true,
            participants: [],
            summary: `${"w".repeat(90_000)}\n${secretToken}`,
          },
        ],
      },
      personal: ACCOUNTS.personal!,
    },
    { now: NOW },
  )
  const { runtime: customRuntime } = testRuntime({ fake: custom })
  const page = await events({ since: SINCE }, "work", customRuntime)

  const exact = page.events.find((event) => event.external_id === "exact-4096")
  assert.ok(exact)
  assert.equal(exact.text.length, 4096)
  assert.equal("sections" in exact, false)

  const plus = page.events.find((event) => event.external_id === "plus-4097")
  assert.ok(plus)
  assert.equal(plus.text.length, 4096)
  assert.deepEqual(plus.sections, [{ heading: "Summary (part 2)", text: "g" }])

  const emoji = page.events.find((event) => event.external_id === "surrogate-pair")
  assert.ok(emoji)
  assert.equal(emoji.text.length, 4095)
  assert.equal(emoji.sections?.[0]?.text, `😀${"f".repeat(100)}`)

  assert.deepEqual(
    page.refused?.map((entry) => ({ external_id: entry.external_id, reason: entry.reason })),
    [
      { external_id: "bearer-split", reason: "secret" },
      { external_id: "short-secret", reason: "secret" },
      { external_id: "shaped-split", reason: "secret" },
      { external_id: "null-secret", reason: "secret" },
      { external_id: "past-cap-secret", reason: "secret" },
    ],
  )
})

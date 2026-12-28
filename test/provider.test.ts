import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { refusalOf } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest, packageName, version } from "../src/manifest.ts"
import { changedOutcome, writeFacts } from "../src/provider/changes.ts"
import { createProvider } from "../src/provider/client.ts"
import { PLAN_TTL_MS, ownerEmail } from "../src/provider/meetings.ts"
import { ACCOUNTS, NOW, createFakeMCP } from "./support/granola.ts"
import { dataRoot, methodCall, runHandler, testRuntime } from "./support/runtime.ts"

test("every call goes to the alias's own server", async () => {
  const { runtime, fake } = testRuntime()
  const result = await runtime.provider.call(methodCall("work"), "work", "get_account_info", {})
  assert.match(String(result.output), /ada@example\.test/)
  assert.deepEqual(fake.calls.map((call) => call.server), ["granola-work"])
})

test("a probe records the owner and plan per alias, and the plan expires", async () => {
  const { runtime } = testRuntime()
  assert.equal(runtime.provider.owner("work"), undefined)
  const read = await runtime.provider.probe(methodCall("work"), "work")
  assert.equal(read.owner.id, "mailto:ada@example.test")
  assert.deepEqual(read.scopes, ["personal", "public"])
  assert.equal(read.plan, "business")
  assert.equal(ownerEmail(read.owner), "ada@example.test")
  assert.deepEqual(runtime.provider.owner("work"), read.owner)
  assert.equal(runtime.provider.planOf("work", NOW, PLAN_TTL_MS), "business")
  assert.equal(runtime.provider.planOf("work", NOW + PLAN_TTL_MS + 1, PLAN_TTL_MS), undefined)
  assert.equal(runtime.provider.owner("personal"), undefined)
})

test("a second read that answers another email for the alias is ACCOUNT_MISMATCH", () => {
  const { runtime } = testRuntime()
  runtime.provider.recordEmail("work", "ada@example.test")
  assert.throws(
    () => runtime.provider.recordEmail("work", "someone.else@example.test"),
    (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_MISMATCH",
  )
})

test("a server that needs a sign-in answers NEEDS_SIGN_IN", async () => {
  const { runtime, fake } = testRuntime()
  fake.setState("personal", "needs_auth")
  const state = await runtime.provider.serverState("personal")
  assert.equal(state.state, "needs_sign_in")
  assert.equal(state.reason, "granola-personal needs a sign-in.")
  await assert.rejects(
    () => runtime.provider.call(methodCall("personal"), "personal", "get_meetings", { meeting_ids: ["p-01"] }),
    (error: unknown) =>
      error instanceof SourceError &&
      error.code === "NEEDS_SIGN_IN" &&
      error.message.includes("Open /mcps, choose granola-personal and sign in, or run: opencode mcp auth granola-personal"),
  )
})

test("a pending server reports still connecting, not ready, and src/ never sends MCP sign-ins to /connect", async () => {
  const { runtime, fake } = testRuntime()
  fake.setState("work", "pending")
  const state = await runtime.provider.serverState("work")
  assert.equal(state.state, "error")
  assert.equal(state.reason, "the server is still connecting")
  const { readdirSync, readFileSync } = await import("node:fs")
  const { join } = await import("node:path")
  const srcRoot = new URL("../src/", import.meta.url)
  for (const entry of readdirSync(srcRoot, { recursive: true }).map(String).filter((path) => path.endsWith(".ts"))) {
    const content = readFileSync(join(srcRoot.pathname, entry), "utf8")
    assert.equal(content.includes("/connect"), false, `src/${entry} must not point MCP sign-ins to /connect`)
  }
})

test("a failed server answers an error state, not ready", async () => {
  const { runtime, fake } = testRuntime()
  fake.setState("work", "failed")
  const state = await runtime.provider.serverState("work")
  assert.equal(state.state, "error")
  assert.match(state.reason ?? "", /connection failed/)
})

test("an unknown host status in serverState() returns an error state and leaves sibling accounts ready", async () => {
  const fake = createFakeMCP(ACCOUNTS, { now: NOW })
  const context = {
    ...fake.context,
    mcp: {
      list: async () => ({
        data: [
          { name: "granola-work", status: { status: "restarting" } },
          { name: "granola-personal", status: { status: "connected" } },
        ],
      }),
    },
  }
  const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  const provider = createProvider(context as never, manifest.plugin.name, () => NOW)

  const workState = await provider.serverState("work")
  assert.deepEqual(workState, { state: "error", reason: "unexpected MCP server status restarting" })
  const personalState = await provider.serverState("personal")
  assert.deepEqual(personalState, { state: "ready" })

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
  const status = (await runHandler(runtime, "status", {}, "default")) as {
    state: string
    accounts: { alias: string; state: string; reason?: string }[]
  }
  // `statusAnswer` aggregates an errored account to plugin state `error` while sibling accounts stay `ready`.
  assert.equal(status.state, "error")
  assert.deepEqual(status.accounts.find((account) => account.alias === "work"), {
    alias: "work",
    state: "error",
    reason: "unexpected MCP server status restarting",
  })
  assert.deepEqual(status.accounts.find((account) => account.alias === "personal"), {
    alias: "personal",
    state: "ready",
  })
})

test("a missing entry.status in mcp.list() returns an error state and active false", async () => {
  const fake = createFakeMCP(ACCOUNTS, { now: NOW })
  const context = {
    ...fake.context,
    mcp: {
      list: async () => ({
        data: [
          { name: "granola-work" },
          { name: "granola-personal", status: { status: "connected" } },
        ],
      }),
    },
  }
  const provider = createProvider(context as never, manifest.plugin.name, () => NOW)
  assert.deepEqual(await provider.serverState("work"), { state: "error", reason: "unexpected MCP server status missing" })
  assert.equal((await provider.accountInfo("work")).active, false)
  assert.deepEqual(await provider.serverState("personal"), { state: "ready" })
  assert.equal((await provider.accountInfo("personal")).active, true)
})

test("has() asks the alias's own server", async () => {
  const { runtime } = testRuntime()
  assert.equal(await runtime.provider.has("work", "get_meetings"), true)
  assert.equal(await runtime.provider.has("work", "not_a_tool"), false)
})

test("revoke() clears only the targeted alias's cached owner and plan", async () => {
  const { runtime } = testRuntime()
  await runtime.provider.probe(methodCall("work"), "work")
  await runtime.provider.probe(methodCall("personal"), "personal")
  assert.equal(runtime.provider.owner("work")?.id, "mailto:ada@example.test")
  assert.equal(runtime.provider.owner("personal")?.id, "mailto:ada.personal@example.test")

  runtime.provider.revoke("work")
  assert.equal(runtime.provider.owner("work"), undefined)
  assert.equal(runtime.provider.planOf("work", NOW, PLAN_TTL_MS), undefined)
  assert.equal(runtime.provider.owner("personal")?.id, "mailto:ada.personal@example.test")
  assert.equal(runtime.provider.planOf("personal", NOW, PLAN_TTL_MS), "business")

  // Re-signing in as a different email on work succeeds after revoke instead of throwing ACCOUNT_MISMATCH.
  const updated = runtime.provider.recordEmail("work", "new-work@example.test")
  assert.equal(updated.id, "mailto:new-work@example.test")
})

// A write answer is the provider's word: only an outcome word, an identifier and an https link are kept, and anything
// that is not one, such as note text or a title, never reaches a method's output.
test("the write facts keep a word, identifiers and a safe link, and drop everything else", () => {
  assert.deepEqual(
    writeFacts({ output: { outcome: "created", meeting_id: "m-new-01", folder_id: "fol-1", id: "x-1", upload_id: "up-1", url: "https://notes.granola.ai/d/m-new-01" } }),
    { outcome: "created", meetingID: "m-new-01", folderID: "fol-1", newID: "x-1", uploadID: "up-1", url: "https://notes.granola.ai/d/m-new-01" },
  )
  // A JSON text answer is read the same way; a key the reader does not keep, such as a title, is left out.
  assert.deepEqual(writeFacts({ content: [{ type: "text", text: JSON.stringify({ outcome: "updated", title: "A secret title", meeting_id: "m-01" }) }] }), {
    outcome: "updated",
    meetingID: "m-01",
  })
})

test("the write facts drop a bad identifier or link, and refuse a malformed or missing outcome as uncertain", () => {
  assert.deepEqual(writeFacts({ output: { outcome: "updated", meeting_id: "m 01", url: "javascript:alert(1)" } }), { outcome: "updated" })
  assert.deepEqual(writeFacts({ output: { outcome: "updated", url: "http://notes.granola.ai/d/m-01" } }), { outcome: "updated" })
  for (const output of [
    { outcome: "not a word", meeting_id: "m 01" },
    { url: "http://notes.granola.ai/d/m-01" },
    { outcome: "bad word", status: "updated" },
    { outcome: "queued" },
    "plain prose, not JSON",
    null,
  ]) {
    assert.throws(
      () => writeFacts({ output }),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "PLAN_USED" &&
        /outcome is uncertain/.test(error.message) &&
        /cannot be replayed or retried/.test(error.message) &&
        !/Try again|try again|retry once/i.test(error.message),
      JSON.stringify(output),
    )
  }
  assert.equal(changedOutcome("added"), true)
  assert.equal(changedOutcome("started"), true)
  assert.equal(changedOutcome("unchanged"), false)
  assert.equal(changedOutcome("already_in_folder"), false)
})

test("an explicit failure outcome is a failure, never an uncertain outcome, and never retried", () => {
  for (const output of [{ outcome: "error" }, { status: "failed" }, { outcome: "denied" }, { outcome: "error", status: "updated" }]) {
    assert.throws(
      () => writeFacts({ output }),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "PLAN_USED" &&
        /reported the write failed/.test(error.message) &&
        /the change was not made/.test(error.message) &&
        /cannot be replayed or retried/.test(error.message) &&
        !/uncertain/.test(error.message) &&
        !/Try again|try again|retry once/i.test(error.message),
      JSON.stringify(output),
    )
  }
})

test("a thrown write call is PLAN_USED without retry advice while a read failure stays UNAVAILABLE", async () => {
  const fake = createFakeMCP(
    {
      work: {
        ...ACCOUNTS.work!,
        errors: {
          update_meeting_title: "socket hang up after the request was sent",
          give_feedback: "socket hang up after the request was sent",
          get_meetings: "connection reset",
        },
      },
      personal: ACCOUNTS.personal!,
    },
    { now: NOW },
  )
  const { runtime } = testRuntime({ fake })
  for (const tool of ["update_meeting_title", "give_feedback"]) {
    await assert.rejects(
      () => runtime.provider.call(methodCall("work"), "work", tool, {}),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "PLAN_USED" &&
        /outcome is uncertain/.test(error.message) &&
        /cannot be replayed or retried/.test(error.message) &&
        !/Try again|try again|retry once/i.test(error.message),
      tool,
    )
  }
  await assert.rejects(
    () => runtime.provider.call(methodCall("work"), "work", "get_meetings", { meeting_ids: ["m-01"] }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE" && /Try again/.test(error.message),
  )
})

test("a rate-limited read tool answers RATE_LIMITED with optional clamped Retry-After, while a write tool stays PLAN_USED", async () => {
  const cases: ReadonlyArray<{ readonly message: string; readonly retryAfterSec: number | undefined; readonly nextMatch: RegExp }> = [
    { message: "HTTP 429 Too Many Requests", retryAfterSec: undefined, nextMatch: /Wait a minute/ },
    { message: "429 rate-limited; Retry-After: 45", retryAfterSec: 45, nextMatch: /Wait 45 seconds/ },
    { message: "too many requests retry-after=0", retryAfterSec: 1, nextMatch: /Wait 1 second,/ },
    { message: "rate_limit_exceeded; Retry-After: 1", retryAfterSec: 1, nextMatch: /Wait 1 second,/ },
    { message: "rate limit exceeded, retry after 9999", retryAfterSec: 3600, nextMatch: /Wait 3600 seconds/ },
  ]
  for (const { message, retryAfterSec, nextMatch } of cases) {
    const fake = createFakeMCP(
      {
        work: {
          ...ACCOUNTS.work!,
          errors: {
            get_meetings: message,
            update_meeting_title: message,
          },
        },
        personal: ACCOUNTS.personal!,
      },
      { now: NOW },
    )
    const { runtime } = testRuntime({ fake })
    await assert.rejects(
      () => runtime.provider.call(methodCall("work"), "work", "get_meetings", { meeting_ids: ["m-01"] }),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "RATE_LIMITED" &&
        error.retryAfterSec === retryAfterSec &&
        refusalOf(error)?.retryAfterSec === retryAfterSec &&
        nextMatch.test(error.message),
      message,
    )
    await assert.rejects(
      () => runtime.provider.call(methodCall("work"), "work", "update_meeting_title", {}),
      (error: unknown) =>
        error instanceof SourceError &&
        error.code === "PLAN_USED" &&
        /outcome is uncertain/.test(error.message) &&
        !/Try again|try again|retry once/i.test(error.message),
      message,
    )
  }
  const lineNumberFake = createFakeMCP(
    {
      work: {
        ...ACCOUNTS.work!,
        errors: {
          get_meetings: "TypeError at src/provider/meetings.ts:429:12",
        },
      },
      personal: ACCOUNTS.personal!,
    },
    { now: NOW },
  )
  const { runtime: lineNumberRuntime } = testRuntime({ fake: lineNumberFake })
  await assert.rejects(
    () => lineNumberRuntime.provider.call(methodCall("work"), "work", "get_meetings", { meeting_ids: ["m-01"] }),
    (error: unknown) => error instanceof SourceError && error.code === "UNAVAILABLE",
  )
})

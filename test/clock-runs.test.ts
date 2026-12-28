/**
 * Paid-plan window checks under a running clock and cursor generation checks.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import { encodeBoundCursor } from "@we-the-rebel-alliance/plugin-contract/cursor"
import { createProvider } from "../src/provider/client.ts"
import { ACCOUNTS, NOW, WORK_EMAIL, createFakeMCP } from "./support/granola.ts"
import { runHandler, testRuntime } from "./support/runtime.ts"

const DAY = 86_400_000
const paid = Object.fromEntries(Object.entries(ACCOUNTS as Record<string, object>).map(([key, value]) => [key, { ...value, plan: "plus" }]))

test("paid plans keep the full 90-day window when the clock advances during a read", async () => {
  let t = NOW
  const clock = () => (t += 1)
  const { fake, runtime } = testRuntime({ fake: createFakeMCP(paid as never, { now: NOW }) })
  const live = { ...runtime, clock, provider: createProvider(fake.context, runtime.manifest.plugin.name, clock) }
  for (const alias of ["work", "personal"] as const) {
    const page = (await runHandler(live as never, "events_list", { since: new Date(NOW - 90 * DAY).toISOString() }, alias)) as {
      events: unknown[]
      gap?: { reason: string }
    }
    assert.equal(page.gap, undefined, `${alias} on plus should not report a free-plan gap`)
    const expected = alias === "work" ? 7 : 1
    assert.equal(page.events.length, expected, `${alias} on plus should return all ${expected} meeting(s) across 90 days`)
  }
})

test("cursors from the previous generation are refused with CURSOR_INVALID", async () => {
  const { runtime } = testRuntime({ fake: createFakeMCP(paid as never, { now: NOW }) })
  const prior = encodeBoundCursor(
    {
      plugin: "granola",
      source: "granola",
      account: "work",
      scope: { user: `mailto:${WORK_EMAIL.toLowerCase()}`, grant: "none" },
    },
    { t: NOW - 10 * DAY, i: "m-01" },
  )
  await assert.rejects(
    runHandler(runtime as never, "events_list", { cursor: prior }, "work"),
    (error: unknown) => {
      assert.match((error as Error).message, /^CURSOR_INVALID: /)
      return true
    },
  )
  const current = encodeBoundCursor(
    {
      plugin: "granola",
      source: "granola",
      account: "work",
      scope: { user: `mailto:${WORK_EMAIL.toLowerCase()}`, grant: "none", gen: "2" },
    },
    { t: NOW - 10 * DAY, i: "m-01" },
  )
  const page = (await runHandler(runtime as never, "events_list", { cursor: current }, "work")) as { events: unknown[] }
  assert.ok(Array.isArray(page.events))
})

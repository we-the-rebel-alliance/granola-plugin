// The account events of contract §19: a status whose account state changed writes one event, and a status that repeats
// a state writes none. The recorder belongs to the handler table, so one table is driven across several reads.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { handlersFor } from "../src/handlers/index.ts"
import { version } from "../src/manifest.ts"
import { dataRoot, methodCall, testRuntime } from "./support/runtime.ts"

interface AccountEvent {
  readonly type: string
  readonly source: string
  readonly data: Readonly<Record<string, unknown>>
}

/** The log the contract's default path gives this plugin, under this test file's own data root. */
const LOG = join(dataRoot, "opencode", "plugin-data", "granola", "events.jsonl")

/** Every event the log holds, oldest first. */
function events(): AccountEvent[] {
  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AccountEvent)
}

/** Each event as `[type, alias]`, so a test reads the order the recorder wrote. */
function written(): [string, unknown][] {
  return events().map((event) => [event.type, event.data["account"]])
}

test("a status that changes an account writes its one event, and an unchanged status writes none", async () => {
  const { runtime, fake } = testRuntime()
  const status = handlersFor(runtime)["status"]
  assert.ok(status, "the table has a status handler")

  await status.run({}, methodCall("default"))
  assert.deepEqual(written(), [
    ["account.signed_in@1", "work"],
    ["account.signed_in@1", "personal"],
  ])
  assert.ok(
    events().every((event) => event.source === `plugin://granola/${version}`),
    "every event names the plugin and its version",
  )

  await status.run({}, methodCall("default"))
  assert.equal(events().length, 2, "an unchanged status writes nothing")

  fake.setState("personal", "pending")
  await status.run({}, methodCall("default"))
  fake.setState("personal", "connected")
  await status.run({}, methodCall("default"))
  assert.equal(events().length, 2, "a reconnect writes nothing")

  fake.setState("personal", "pending")
  await status.run({}, methodCall("default"))
  fake.setState("personal", "needs_auth")
  await status.run({}, methodCall("default"))
  assert.deepEqual(written(), [
    ["account.signed_in@1", "work"],
    ["account.signed_in@1", "personal"],
    ["account.signed_out@1", "personal"],
  ])

  await status.run({}, methodCall("default"))
  assert.equal(events().length, 3, "the same needs_sign_in status writes nothing again")
})

import assert from "node:assert/strict"
import { test } from "node:test"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest, packageName } from "../src/manifest.ts"
import { testRuntime } from "./support/runtime.ts"

test("the package and the manifest name one plugin", () => {
  assert.equal(packageName, "@we-the-rebel-alliance/granola-plugin")
  assert.equal(manifest.plugin.name, "granola")
  assert.equal(manifest.plugin.vendor.domain, "granola.ai")
  assert.deepEqual(manifest.plugin.host, { opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4", "2.5.1"] })
  assert.ok(manifest.plugin.summary.length <= 400, `the namespace line is ${manifest.plugin.summary.length} characters`)
  assert.equal(manifest.plugin.summary.includes("\n"), false)
})

test("methods classify every callable, including every reachable pass-through MCP tool", () => {
  const methods = manifest.methods
  const names = Object.keys(methods)
  assert.equal(names.length, 26)
  const classes: Record<string, string[]> = {}
  for (const [name, item] of Object.entries(methods)) {
    const bucket = classes[item.class] ?? []
    bucket.push(name)
    classes[item.class] = bucket
  }
  assert.equal(classes["read"]?.length, 15)
  assert.equal(classes["write"]?.length, 7)
  assert.equal(classes["send"]?.length, 1)
  assert.equal(classes["share"]?.length, 1)
  assert.equal(classes["delete"]?.length, 1)
  assert.equal(classes["export"]?.length, 1)
  assert.equal(classes["admin"], undefined)
  assert.equal(names.includes("mcp:sign_out"), false, "sign_out stays out: the plugin removes it and it is not a contract method")
  assert.equal(methods["mcp:add_note_to_folder"]?.class, "share")
  assert.equal(methods["mcp:remove_note_from_folder"]?.class, "delete")
  assert.equal(methods["mcp:give_feedback"]?.class, "send")
  assert.equal(methods["mcp:give_feedback"]?.effect, "ask")
  assert.equal(methods["mcp:get_meeting_transcript"]?.effect, "ask")
  assert.equal(methods["mcp:search_transcripts"]?.effect, "ask")
  assert.equal(methods["plan_export_markdown"]?.class, "read")
  assert.equal(methods["plan_export_markdown"]?.plans, true)
  assert.equal(methods["plan_export_markdown"]?.accounts, "optional")
  assert.equal(methods["export_markdown"]?.class, "export")
  assert.equal(methods["export_markdown"]?.commits, "plan_export_markdown")
  assert.equal(methods["export_markdown"]?.accounts, "none")
  assert.equal(methods["status"]?.accounts, "none")
  assert.equal(methods["accounts_list"]?.accounts, "none")
  assert.equal(methods["events_list"]?.accounts, "optional")
  assert.equal(methods["probe"]?.accounts, "optional")
  for (const [name, item] of Object.entries(methods)) {
    if (!name.startsWith("mcp:")) assert.equal(item.pinned, undefined, `${name} is not pinned`)
  }
})

test("the handler table and the manifest describe the same non-MCP methods", () => {
  const { runtime } = testRuntime()
  const handlers = Object.keys(handlersFor(runtime)).sort()
  const declared = Object.keys(manifest.methods)
    .filter((name) => !name.startsWith("mcp:"))
    .sort()
  assert.deepEqual(handlers, declared)
})

test("two sources share one service and one read", () => {
  assert.equal(manifest.sources.length, 2)
  const events = manifest.sources[0]
  const snapshot = manifest.sources[1]
  assert.equal(events?.id, "granola.meetings")
  assert.equal(events?.kind, "events")
  assert.equal(snapshot?.id, "granola.meetings.list")
  assert.equal(snapshot?.kind, "snapshot")
  assert.equal(typeof events?.service === "object" ? events.service.id : events?.service, typeof snapshot?.service === "object" ? snapshot.service.id : snapshot?.service)
  assert.equal(events?.method, "events_list")
  assert.deepEqual(events?.input, { source: "granola" })
  assert.deepEqual(snapshot?.input, { source: "granola", list: "meetings" })
  assert.deepEqual(events?.operations, ["get_account_info", "search_meetings", "get_meetings"])
  assert.deepEqual(events?.urlHosts, ["notes.granola.ai"])
  assert.equal(events?.private, true)
  assert.equal(events?.cost?.class, "free")
  assert.equal(events?.maxBytes, 65536)
})

// The plugin's own write is the local export. Pass-through writes are executed by Granola's MCP server, so no action
// names them: the contract's actions preview and commit the plugin's own methods, never a vendor's.
test("the local export is the one declared action, with a preview and a commit", () => {
  assert.equal(manifest.actions.length, 1)
  const action = manifest.actions[0]!
  assert.equal(action.id, "granola.meetings.export")
  assert.equal(action.effect, "local")
  assert.equal(action.preview, "plan_export_markdown")
  assert.equal(action.commit, "export_markdown")
  assert.equal(manifest.methods[action.preview]?.class, "read")
  assert.equal(manifest.methods[action.preview]?.plans, true)
  assert.equal(manifest.methods[action.commit]?.commits, action.preview)
  assert.notEqual(manifest.methods[action.commit]?.class, "read")
  assert.deepEqual(manifest.events, {})
})

test("every write-capable method of the plugin's own is covered by an action", () => {
  const covered = new Set(manifest.actions.flatMap((action) => [action.preview, action.commit]))
  const own = Object.entries(manifest.methods).filter(([name, item]) => !name.startsWith("mcp:") && item.class !== "read")
  assert.deepEqual(own.map(([name]) => name), ["export_markdown"])
  for (const [name] of own) assert.equal(covered.has(name), true, `${name} is not part of an action`)
})

test("every property of every action input carries a title", () => {
  const untitled: string[] = []
  const walk = (schema: unknown, where: string): void => {
    if (typeof schema !== "object" || schema === null) return
    const record = schema as Record<string, unknown>
    const properties = record["properties"]
    if (typeof properties === "object" && properties !== null) {
      for (const [name, property] of Object.entries(properties)) {
        const path = `${where}.${name}`
        if (typeof property !== "object" || property === null || typeof (property as Record<string, unknown>)["title"] !== "string" || (property as Record<string, unknown>)["title"] === "") {
          untitled.push(path)
        }
        walk(property, path)
      }
    }
    walk(record["items"], `${where}[]`)
  }
  for (const action of manifest.actions) walk(action.input, `actions.${action.id}.input`)
  assert.deepEqual(untitled, [])
})

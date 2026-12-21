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
  assert.equal(names.length, 40)
  const classes: Record<string, string[]> = {}
  for (const [name, item] of Object.entries(methods)) {
    const bucket = classes[item.class] ?? []
    bucket.push(name)
    classes[item.class] = bucket
  }
  assert.equal(classes["read"]?.length, 22)
  assert.equal(classes["write"]?.length, 12)
  assert.equal(classes["send"]?.length, 1)
  assert.equal(classes["share"]?.length, 2)
  assert.equal(classes["delete"]?.length, 2)
  assert.equal(classes["export"]?.length, 1)
  assert.equal(classes["admin"], undefined)
  assert.equal(names.includes("mcp:sign_out"), false, "sign_out stays out: the plugin removes it and it is not a contract method")
  assert.equal(methods["mcp:add_note_to_folder"]?.class, "share")
  assert.equal(methods["mcp:remove_note_from_folder"]?.class, "delete")
  // A commit is classified as the pass-through tool it calls, never looser: adding a note shares it, removing it
  // deletes, and the other five writes stay writes.
  assert.equal(methods["commit_folder_add"]?.class, "share")
  assert.equal(methods["commit_folder_remove"]?.class, "delete")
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

// The plugin's own writes are the local export and the seven Granola writes it previews and commits itself. A
// pass-through write is executed by Granola's MCP server and stays a method; an action names two of the plugin's own.
test("every action is one of the eight the plugin previews and commits", () => {
  assert.deepEqual(
    manifest.actions.map((action) => action.id),
    [
      "granola.meetings.export",
      "granola.notes-update",
      "granola.note-create",
      "granola.title-update",
      "granola.summary-generate",
      "granola.folder-create",
      "granola.folder-add",
      "granola.folder-remove",
    ],
  )
  for (const action of manifest.actions) {
    assert.ok(["local", "notify"].includes(action.effect), `${action.id}'s effect is local or notify`)
    assert.equal(manifest.methods[action.preview]?.class, "read", action.id)
    assert.equal(manifest.methods[action.preview]?.plans, true, action.id)
    assert.equal(manifest.methods[action.commit]?.commits, action.preview, action.id)
    assert.notEqual(manifest.methods[action.commit]?.class, "read", action.id)
  }
  const exportAction = manifest.actions[0]!
  assert.equal(exportAction.id, "granola.meetings.export")
  assert.equal(exportAction.preview, "plan_export_markdown")
  assert.equal(exportAction.commit, "export_markdown")
  assert.deepEqual(manifest.events, { changed: {} })
})

test("the seven Granola writes name the operations and sources they act on", () => {
  const expected: ReadonlyArray<readonly [string, string, string, readonly string[] | undefined]> = [
    ["granola.notes-update", "plan_notes_update", "update_private_notes", ["granola.meetings", "granola.meetings.list"]],
    ["granola.note-create", "plan_note_create", "create_meeting_note_from_transcript", undefined],
    ["granola.title-update", "plan_title_update", "update_meeting_title", ["granola.meetings", "granola.meetings.list"]],
    ["granola.summary-generate", "plan_summary_generate", "generate_summary", undefined],
    ["granola.folder-create", "plan_folder_create", "create_folder", undefined],
    ["granola.folder-add", "plan_folder_add", "add_note_to_folder", undefined],
    ["granola.folder-remove", "plan_folder_remove", "remove_note_from_folder", undefined],
  ]
  for (const [id, preview, operation, sources] of expected) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is declared`)
    assert.equal(action.preview, preview, id)
    assert.deepEqual(manifest.methods[action.commit]?.operations, [operation], id)
    assert.deepEqual(action.appliesTo?.sources, sources, id)
  }
  assert.equal(manifest.actions.find((action) => action.id === "granola.folder-add")?.reversible, true)
  assert.equal(manifest.actions.find((action) => action.id === "granola.folder-remove")?.reversible, true)
})

test("a folder write that shares its note carries effect notify, and the rest stay local", () => {
  // A note added to a workspace folder is shared with everyone in the workspace, so the action reaches people and its
  // grant names a person's confirmation. Removing it is a change the person confirms, but it reaches no one new.
  const effect = (id: string) => manifest.actions.find((action) => action.id === id)?.effect
  assert.equal(effect("granola.folder-add"), "notify")
  for (const id of ["granola.meetings.export", "granola.notes-update", "granola.note-create", "granola.title-update", "granola.summary-generate", "granola.folder-create", "granola.folder-remove"]) {
    assert.equal(effect(id), "local", id)
  }
})

test("every write-capable method of the plugin's own is covered by an action", () => {
  const covered = new Set(manifest.actions.flatMap((action) => [action.preview, action.commit]))
  const own = Object.entries(manifest.methods).filter(([name, item]) => !name.startsWith("mcp:") && item.class !== "read")
  assert.deepEqual(
    own.map(([name]) => name),
    ["export_markdown", "commit_notes_update", "commit_note_create", "commit_title_update", "commit_summary_generate", "commit_folder_create", "commit_folder_add", "commit_folder_remove"],
  )
  for (const [name] of own) assert.equal(covered.has(name), true, `${name} is not part of an action`)
})

test("no action, method or plan reaches give_feedback", () => {
  const surfaces = [
    ...manifest.actions.map((action) => JSON.stringify(action)),
    ...Object.entries(manifest.methods)
      .filter(([name]) => !name.startsWith("mcp:"))
      .map(([, item]) => JSON.stringify(item.operations ?? [])),
  ]
  for (const surface of surfaces) assert.equal(surface.includes("give_feedback"), false, surface)
  assert.equal(manifest.methods["mcp:give_feedback"]?.class, "send")
  assert.equal(manifest.methods["mcp:give_feedback"]?.effect, "ask")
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

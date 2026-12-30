import assert from "node:assert/strict"
import { test } from "node:test"
import { OAUTH_CLIENT_OPTIONS_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest, packageName } from "../src/manifest.ts"
import { testRuntime } from "./support/runtime.ts"

test("the package and the v2 manifest name one plugin on the exact beta host", () => {
  assert.equal(packageName, "@we-the-rebel-alliance/granola-plugin")
  assert.equal(manifest.plugin.name, "granola")
  assert.equal(manifest.plugin.vendor.domain, "granola.ai")
  assert.equal(manifest.version, 2)
  assert.deepEqual(manifest.plugin.host, { opencode: "2.6.7", tested: [] })
  assert.ok(manifest.plugin.summary.length <= 400, `the namespace line is ${manifest.plugin.summary.length} characters`)
  assert.equal(manifest.plugin.summary.includes("\n"), false)
})

test("methods classify every callable, including every reachable pass-through MCP tool", () => {
  const methods = manifest.methods
  const names = Object.keys(methods)
  assert.equal(names.length, 42)
  const classes: Record<string, string[]> = {}
  for (const [name, item] of Object.entries(methods)) {
    const bucket = classes[item.class] ?? []
    bucket.push(name)
    classes[item.class] = bucket
  }
  assert.equal(classes["read"]?.length, 22)
  assert.equal(classes["write"]?.length, 11)
  assert.equal(classes["send"]?.length, 1)
  assert.equal(classes["share"]?.length, 3)
  assert.equal(classes["delete"]?.length, 2)
  assert.equal(classes["export"]?.length, 1)
  assert.equal(classes["admin"]?.length, 2)
  assert.equal(methods["accounts_add"]?.class, "admin")
  assert.equal(methods["accounts_add"]?.accounts, "none")
  assert.equal(methods["accounts_add"]?.effect, "ask")
  assert.equal(methods["accounts_remove"]?.class, "admin")
  assert.equal(methods["accounts_remove"]?.accounts, "none")
  assert.equal(methods["accounts_remove"]?.effect, "ask")
  assert.deepEqual(
    (manifest.options["properties"] as Record<string, unknown> | undefined)?.["oauth"],
    OAUTH_CLIENT_OPTIONS_SCHEMA,
  )
  assert.equal(names.includes("mcp:sign_out"), false, "sign_out stays out: the plugin removes it and it is not a contract method")
  assert.equal(methods["mcp:add_note_to_folder"]?.class, "share")
  assert.equal(methods["mcp:remove_note_from_folder"]?.class, "delete")
  // A commit is classified as the pass-through tool it calls, never looser: adding a note shares it, removing it
  // deletes, committing a folder can make a workspace-visible folder so it shares, and the other four writes stay
  // writes.
  assert.equal(methods["commit_folder_create"]?.class, "share")
  assert.equal(methods["commit_folder_add"]?.class, "share")
  assert.equal(methods["commit_folder_remove"]?.class, "delete")
  assert.equal(methods["mcp:give_feedback"]?.class, "send")
  assert.equal(methods["mcp:give_feedback"]?.effect, "ask")
  assert.equal(methods["mcp:get_meeting_transcript"]?.effect, "ask")
  assert.equal(methods["mcp:search_transcripts"]?.effect, "ask")
  for (const name of [
    "mcp:add_note_to_folder",
    "mcp:create_folder",
    "mcp:create_meeting_note_from_transcript",
    "mcp:generate_summary",
    "mcp:remove_note_from_folder",
    "mcp:update_meeting_title",
    "mcp:update_private_notes",
  ]) {
    assert.equal(methods[name]?.effect, "ask", `${name} is hook-guarded ask so direct raw calls are refused by the guard`)
  }
  for (const name of ["mcp:update_folder", "mcp:update_summary"]) {
    assert.equal(methods[name]?.class, "write", `${name} is class write`)
    assert.equal(methods[name]?.effect, undefined, `${name} follows its write class`)
  }
  for (const name of [
    "export_markdown",
    "commit_notes_update",
    "commit_note_create",
    "commit_title_update",
    "commit_summary_generate",
    "commit_folder_create",
    "commit_folder_add",
    "commit_folder_remove",
  ]) {
    assert.equal(methods[name]?.effect, "ask", `${name} asks even under access all`)
  }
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

test("three private meeting sources share the meeting service and only the meetings sources advertise the changed signal", () => {
  assert.equal(manifest.sources.length, 3)
  const events = manifest.sources[0]
  const snapshot = manifest.sources[1]
  const folders = manifest.sources[2]
  assert.equal(events?.id, "granola.meetings")
  assert.equal(events?.kind, "events")
  assert.equal(events?.category, "meeting")
  assert.equal(snapshot?.id, "granola.meetings.list")
  assert.equal(snapshot?.kind, "snapshot")
  assert.equal(snapshot?.category, "meeting")
  assert.equal(folders?.id, "granola.folders")
  assert.equal(folders?.kind, "snapshot")
  assert.equal(folders?.output, "list")
  assert.equal(folders?.category, "meeting")
  assert.equal(typeof events?.service === "object" ? events.service.id : events?.service, typeof snapshot?.service === "object" ? snapshot.service.id : snapshot?.service)
  assert.deepEqual(folders?.service, { id: "granola.folders", label: "Folders" })
  assert.equal(events?.method, "events_list")
  assert.equal(folders?.method, "events_list")
  assert.deepEqual(events?.input, { source: "granola" })
  assert.deepEqual(snapshot?.input, { source: "granola", list: "meetings" })
  assert.deepEqual(folders?.input, { source: "granola", list: "folders" })
  assert.deepEqual(events?.operations, ["get_account_info", "search_meetings", "get_meetings"])
  assert.deepEqual(folders?.operations, ["list_meeting_folders"])
  assert.deepEqual(events?.urlHosts, ["notes.granola.ai"])
  assert.deepEqual(events?.signals, ["bus"])
  assert.deepEqual(snapshot?.signals, ["bus"])
  assert.deepEqual(folders?.signals, ["bus"])
  for (const source of [events, snapshot, folders]) {
    assert.equal(source?.private, true)
    assert.equal(source?.cost?.class, "free")
    assert.equal(source?.scope, undefined, "an absent scope descriptor means whole-source consent")
    assert.equal(source?.identityService, undefined, "address actors are not provider subjects")
    assert.ok((source?.operations.length ?? 0) > 0)
  }
  assert.equal(events?.maxBytes, 262144)
  assert.equal(snapshot?.maxBytes, 65536)
  assert.equal(folders?.maxBytes, 65536)
  assert.deepEqual(manifest.methods["events_list"]?.operations, ["get_account_info", "search_meetings", "get_meetings", "list_meeting_folders"])
})

// The plugin's own writes are the local export and the Granola writes it previews and commits itself. A pass-through
// write is executed by Granola's MCP server and stays a method; an action names two of the plugin's own.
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
    assert.ok(action.title.length > 0 && action.title.length <= 80, `${action.id}'s title`)
    assert.ok(action.description.length > 0 && action.description.length <= 500, `${action.id}'s description`)
    assert.equal(typeof action.reversible, "boolean", `${action.id}'s reversibility`)
    assert.ok(Array.isArray(action.effects) && action.effects.length > 0, `${action.id}'s effects`)
    assert.equal(new Set(action.effects).size, action.effects.length, `${action.id}'s effects are unique`)
    assert.ok(
      action.effects.length === 1 && action.effects[0] === "local" || action.effects.every((effect) => ["notify", "spend", "irreversible"].includes(effect)),
      `${action.id}'s effects use local alone or combined consequences`,
    )
    if (action.reversible) {
      assert.ok(action.undo !== undefined && action.undo !== action.id, `${action.id} names a distinct undo action`)
      assert.ok(manifest.actions.some((other) => other.id === action.undo), `${action.id}'s undo action is declared`)
      assert.equal(action.effects.includes("irreversible"), false, `${action.id} is not irreversible`)
    } else {
      assert.equal(action.undo, undefined, `${action.id} has no undo claim`)
    }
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

test("the offered Granola writes name the operations and sources they act on", () => {
  const expected: ReadonlyArray<readonly [string, string, string, readonly string[] | undefined]> = [
    ["granola.notes-update", "plan_notes_update", "update_private_notes", ["granola.meetings", "granola.meetings.list"]],
    ["granola.note-create", "plan_note_create", "create_meeting_note_from_transcript", undefined],
    ["granola.title-update", "plan_title_update", "update_meeting_title", ["granola.meetings", "granola.meetings.list"]],
    ["granola.summary-generate", "plan_summary_generate", "generate_summary", ["granola.meetings", "granola.meetings.list"]],
    ["granola.folder-create", "plan_folder_create", "create_folder", undefined],
  ]
  for (const [id, preview, operation, sources] of expected) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is declared`)
    assert.equal(action.preview, preview, id)
    assert.deepEqual(manifest.methods[action.commit]?.operations, ["get_account_info", operation], id)
    assert.deepEqual(action.appliesTo?.sources, sources, id)
  }
  for (const [id, preview, operation] of [
    ["granola.folder-add", "plan_folder_add", "add_note_to_folder"],
    ["granola.folder-remove", "plan_folder_remove", "remove_note_from_folder"],
  ] as const) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is declared`)
    assert.equal(action.preview, preview, id)
    assert.deepEqual(manifest.methods[action.commit]?.operations, ["get_account_info", "list_meeting_folders", operation], id)
    assert.deepEqual(action.appliesTo, {
      sources: ["granola.meetings", "granola.meetings.list"],
      events: [{ kind: "meeting", input: { meeting_id: "ids.meeting_id" } }],
    }, id)
  }
  assert.deepEqual(manifest.methods["plan_export_markdown"]?.operations, ["get_account_info"])
  assert.deepEqual(manifest.actions.find((action) => action.id === "granola.meetings.export")?.appliesTo?.sources, ["granola.meetings", "granola.meetings.list"])
  for (const id of [
    "granola.meetings.export",
    "granola.notes-update",
    "granola.title-update",
    "granola.summary-generate",
    "granola.folder-add",
    "granola.folder-remove",
  ]) {
    const action = manifest.actions.find((entry) => entry.id === id)
    assert.ok(action, `${id} is declared`)
    assert.deepEqual(action.appliesTo?.events?.map((binding) => binding.kind), ["meeting"], id)
    for (const binding of action.appliesTo?.events ?? []) {
      assert.deepEqual(Object.values(binding.input), ["ids.meeting_id"], id)
    }
  }
  assert.deepEqual(manifest.actions.find((action) => action.id === "granola.title-update")?.appliesTo?.events, [
    { kind: "meeting", input: { meeting_id: "ids.meeting_id" }, promptField: "title" },
  ])
  for (const id of ["granola.note-create", "granola.folder-create"]) {
    assert.equal(manifest.actions.find((entry) => entry.id === id)?.appliesTo, undefined, id)
  }
  for (const preview of ["plan_notes_update", "plan_note_create", "plan_title_update", "plan_summary_generate", "plan_folder_create"]) {
    assert.deepEqual(manifest.methods[preview]?.operations, ["get_account_info"], preview)
  }
  assert.deepEqual(manifest.methods["plan_folder_add"]?.operations, ["get_account_info", "list_meeting_folders"])
  assert.deepEqual(manifest.methods["plan_folder_remove"]?.operations, ["get_account_info", "list_meeting_folders"])
  assert.deepEqual(manifest.methods["export_markdown"]?.operations, ["get_account_info", "get_meetings", "get_meeting_transcript"])
})

test("folder actions keep conservative notify effects and expose membership previews and commits", () => {
  const effects = (id: string) => manifest.actions.find((action) => action.id === id)?.effects
  assert.deepEqual(effects("granola.folder-create"), ["notify"])
  assert.deepEqual(effects("granola.folder-add"), ["notify"])
  assert.deepEqual(effects("granola.folder-remove"), ["notify"])
  for (const id of ["granola.meetings.export", "granola.notes-update", "granola.note-create", "granola.title-update", "granola.summary-generate"]) {
    assert.deepEqual(effects(id), ["local"], id)
  }
  assert.equal(manifest.methods["plan_folder_add"]?.class, "read")
  assert.equal(manifest.methods["commit_folder_add"]?.class, "share")
  assert.equal(manifest.methods["plan_folder_remove"]?.class, "read")
  assert.equal(manifest.methods["commit_folder_remove"]?.class, "delete")
})

test("every offered write-capable method of the plugin's own is covered by an action", () => {
  const covered = new Set(manifest.actions.flatMap((action) => [action.preview, action.commit]))
  const lifecycle = new Set(["accounts_add", "accounts_remove"])
  const own = Object.entries(manifest.methods).filter(([name, item]) => !name.startsWith("mcp:") && !lifecycle.has(name) && item.class !== "read")
  assert.deepEqual(
    own.map(([name]) => name),
    ["export_markdown", "commit_notes_update", "commit_note_create", "commit_title_update", "commit_summary_generate", "commit_folder_create", "commit_folder_add", "commit_folder_remove"],
  )
  for (const [name] of own) assert.equal(covered.has(name), true, `${name} is not part of an action`)
})

test("update_folder and update_summary follow their write class with no invented pair", () => {
  for (const tool of ["update_folder", "update_summary"]) {
    const method = manifest.methods[`mcp:${tool}`]
    assert.equal(method?.class, "write")
    assert.equal(method?.effect, undefined)
    assert.equal(method?.plans, undefined)
    const reaches = [
      ...manifest.actions.flatMap((action) => [action.preview, action.commit]),
      ...Object.entries(manifest.methods).filter(([name]) => !name.startsWith("mcp:")).map(([name]) => name),
    ]
    assert.equal(reaches.some((name) => name.includes(tool)), false, `${tool} has no invented plan or commit`)
  }
  for (const tool of ["add_note_to_folder", "remove_note_from_folder"]) {
    const method = manifest.methods[`mcp:${tool}`]
    assert.equal(method?.class, tool === "add_note_to_folder" ? "share" : "delete")
    assert.equal(method?.effect, "ask")
  }
  assert.equal(manifest.methods["plan_folder_add"]?.plans, true)
  assert.equal(manifest.methods["plan_folder_remove"]?.plans, true)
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

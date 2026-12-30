// Contract v0.8.3 permissions are allow-by-default under `access: "all"`: every non-denied method runs without
// forcing a prompt, `ask-changes` asks for mutating methods, `read-only` denies them, and explicit user OpenCode rules
// and manifest `effect: "deny"` still apply. These tests read the real manifest through the contract's `rulesFor` and
// `evaluate`, the same two functions `register` uses to add rules to an agent and to decide one call.
import assert from "node:assert/strict"
import { test } from "node:test"
import {
  type AccessLevel,
  evaluate,
  type PermissionRule,
  rulesFor,
  serverOf,
  toolAction,
} from "@we-the-rebel-alliance/plugin-contract/access"
import { manifest } from "../src/manifest.ts"

/** The two aliases the fixture records, so a rule for `work` is asserted beside the default one. */
const ALIASES = ["default", "work"] as const

/** The server one alias's pass-through tools answer on: `granola` or `granola-<alias>`. */
function serverFor(alias: string): string {
  const server = serverOf(manifest.plugin.name, alias, ALIASES)
  assert.ok(server.ok, `no server for the account alias ${alias}`)
  return server.value
}

/** The permission action of one pass-through tool on one alias. */
const action = (tool: string, alias: string = "default"): string => toolAction(serverFor(alias), tool)

/** What OpenCode decides for an action: the last matching rule wins, and no match asks. */
const effect = (level: AccessLevel, name: string): PermissionRule["effect"] =>
  evaluate(rulesFor(manifest, level, ALIASES), name, "*")

test("the manifest classifies give_feedback as a send that narrows access with effect ask", () => {
  const method = manifest.methods["mcp:give_feedback"]
  assert.ok(method, "mcp:give_feedback is not declared")
  assert.equal(method.class, "send")
  assert.equal(method.effect, "ask")
})

for (const [level, expected] of [
  ["all", "allow"],
  ["ask-changes", "ask"],
  ["read-only", "deny"],
] as const) {
  test(`give_feedback follows the allow-by-default access table under ${level}`, () => {
    for (const alias of ALIASES) assert.equal(effect(level, action("give_feedback", alias)), expected, alias)
  })
}

test("a user ask rule still narrows give_feedback under access all, so a declined send cannot run", () => {
  const userAsk: PermissionRule[] = [{ action: action("give_feedback", "work"), resource: "*", effect: "ask" }]
  assert.equal(evaluate(userAsk, action("give_feedback", "work"), "*"), "ask")
  assert.equal(evaluate([...rulesFor(manifest, "all", ALIASES), ...userAsk], action("give_feedback", "work"), "*"), "ask")
})

test("each alias gets its own give_feedback rule, and no wildcard covers another alias", () => {
  const actions = rulesFor(manifest, "all", ALIASES)
    .map((rule) => rule.action)
    .filter((name) => name.endsWith("_give_feedback"))
    .sort()
  assert.deepEqual(actions, [action("give_feedback", "default"), action("give_feedback", "work")].sort())
})

test("raw mutations follow their class, and the transcript reads keep their declared ask effects", () => {
  for (const tool of [
    "add_note_to_folder",
    "create_folder",
    "create_meeting_note_from_transcript",
    "generate_summary",
    "remove_note_from_folder",
    "update_meeting_title",
    "update_private_notes",
    "update_folder",
    "update_summary",
  ]) {
    assert.equal(effect("all", action(tool)), "allow", `${tool} under all`)
    assert.equal(effect("ask-changes", action(tool)), "ask", `${tool} under ask-changes`)
    assert.equal(effect("read-only", action(tool)), "deny", `${tool} under read-only`)
  }
  // Raw reads stay available at every level. The two transcript reads still declare effect ask and class read.
  for (const tool of ["search_meetings", "get_meetings", "search_transcripts", "get_meeting_transcript"]) {
    for (const level of ["all", "ask-changes", "read-only"] as const) {
      assert.equal(effect(level, action(tool)), "allow", `${tool} under ${level}`)
    }
  }
  for (const tool of ["search_transcripts", "get_meeting_transcript"]) {
    assert.equal(manifest.methods[`mcp:${tool}`]?.effect, "ask", `${tool} declares its transcript-read ask`)
  }
})

test("own export and non-local commits allow by default, ask under ask-changes and deny under read-only", () => {
  const name = manifest.plugin.name
  for (const method of [
    "export_markdown",
    "commit_notes_update",
    "commit_note_create",
    "commit_title_update",
    "commit_summary_generate",
    "commit_folder_create",
    "commit_folder_add",
    "commit_folder_remove",
  ]) {
    assert.equal(effect("all", `${name}.${method}`), "allow", `${method} under all`)
    assert.equal(effect("ask-changes", `${name}.${method}`), "ask", `${method} under ask-changes`)
    assert.equal(effect("read-only", `${name}.${method}`), "deny", `${method} under read-only`)
  }
})

test("the helper reads an unmatched action as an ask, as OpenCode does", () => {
  assert.equal(effect("all", action("no_such_tool")), "ask")
})

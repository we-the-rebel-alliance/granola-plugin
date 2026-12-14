// Decision 0060: `give_feedback` asks first, at every access level. Granola's own server instructions invite an agent
// to report a tool error with `give_feedback`, and a line in the namespace is only a hint a model may skip. The
// manifest's `effect: "ask"` narrows every generated rule, so OpenCode's native permission prompt stands between the
// model and the send under `access: "all"` too. These tests read the real manifest through the contract's `rulesFor`
// and `evaluate`, the same two functions `register` uses to add rules to an agent and to decide one call.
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

test("the manifest classifies give_feedback as a send that always asks", () => {
  const method = manifest.methods["mcp:give_feedback"]
  assert.ok(method, "mcp:give_feedback is not declared")
  assert.equal(method.class, "send")
  assert.equal(method.effect, "ask")
})

for (const level of ["all", "ask-changes"] as const) {
  test(`give_feedback asks under access ${level}, so it cannot run without approval`, () => {
    for (const alias of ALIASES) assert.equal(effect(level, action("give_feedback", alias)), "ask", alias)
  })
}

test("give_feedback is denied under read-only", () => {
  for (const alias of ALIASES) assert.equal(effect("read-only", action("give_feedback", alias)), "deny", alias)
})

test("each alias gets its own give_feedback rule, and no wildcard covers another alias", () => {
  const actions = rulesFor(manifest, "all", ALIASES)
    .map((rule) => rule.action)
    .filter((name) => name.endsWith("_give_feedback"))
    .sort()
  assert.deepEqual(actions, [action("give_feedback", "default"), action("give_feedback", "work")].sort())
})

test("the ask narrows one method and loosens nothing else", () => {
  // A pass-through write keeps the level's own effect, so the narrowing is local to give_feedback.
  assert.equal(effect("all", action("update_meeting_title")), "allow")
  assert.equal(effect("ask-changes", action("update_meeting_title")), "ask")
  assert.equal(effect("read-only", action("update_meeting_title")), "deny")
  // The transcript reads ask at every level for the same reason, and keep doing so beside give_feedback.
  for (const level of ["all", "ask-changes", "read-only"] as const) {
    assert.equal(effect(level, action("search_transcripts")), "ask", level)
  }
})

test("the helper reads an unmatched action as an ask, as OpenCode does", () => {
  assert.equal(effect("all", action("no_such_tool")), "ask")
})

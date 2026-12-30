import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { readSkills, registerSkills } from "../src/skills.ts"

const roots: string[] = []
after(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tree(skills: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "granola-skills-"))
  roots.push(root)
  for (const [directory, text] of Object.entries(skills)) {
    mkdirSync(join(root, directory))
    writeFileSync(join(root, directory, "SKILL.md"), text)
  }
  return root
}

test("reads every skills/<name>/SKILL.md from the package root", () => {
  assert.deepEqual(
    readSkills().map((skill) => skill.id),
    ["granola", "granola-meeting-brief"],
  )
})

test("both skills send account on every plan_* call and describe folder visibility checks", () => {
  const skills = readSkills()
  const granola = skills.find((skill) => skill.id === "granola")
  const brief = skills.find((skill) => skill.id === "granola-meeting-brief")
  assert.ok(granola && brief)
  assert.match(granola.content, /every `plan_\*` method/)
  assert.match(granola.content, /hook-guarded/)
  assert.match(granola.content, /list_meeting_folders/)
  assert.match(granola.content, /title, visibility and audience/)
  assert.match(brief.content, /pass `account`\s+to every `plan_\*` call/)
  assert.match(brief.content, /title, visibility and audience in `list_meeting_folders`/)
})

test("the granola skill covers all three sources and all eight actions", () => {
  const granola = readSkills().find((skill) => skill.id === "granola")
  assert.ok(granola)
  for (const source of ["granola.meetings", "granola.meetings.list", "granola.folders"]) {
    assert.ok(granola.content.includes(source), `the granola skill covers the source ${source}`)
  }
  for (const action of [
    "granola.meetings.export",
    "granola.notes-update",
    "granola.note-create",
    "granola.title-update",
    "granola.summary-generate",
    "granola.folder-create",
    "granola.folder-add",
    "granola.folder-remove",
  ]) {
    assert.ok(granola.content.includes(action), `the granola skill covers the action ${action}`)
  }
})

test("the granola skill names the write-class raw tools and never tells an agent to retry an uncertain write", () => {
  const granola = readSkills().find((skill) => skill.id === "granola")
  assert.ok(granola)
  assert.match(granola.content, /`update_folder`\s+and `update_summary` are class `write`/)
  assert.match(granola.content, /have no verified preview\s+and commit pair/)
  assert.doesNotMatch(granola.content, /deliberately unavailable/)
  assert.match(granola.content, /raw mutating MCP tools a declared\s+action commits are hook-guarded/)
  assert.doesNotMatch(granola.content, /did not answer; try again/)
  assert.match(granola.content, /do not retry the plan/)
})

test("parses folded and literal block descriptions from the front matter", () => {
  const skills = readSkills(
    tree({
      granola: "---\nname: granola\ndescription: >\n  Read meetings and notes.\n  Keep the account in mind.\n---\nbody",
      "granola-meeting-brief": "---\nname: granola-meeting-brief\ndescription: |\n  First line.\n  Second line.\n---\nbody",
    }),
  )
  assert.deepEqual(
    skills.map((skill) => [skill.id, skill.description]),
    [
      ["granola", "Read meetings and notes. Keep the account in mind.\n"],
      ["granola-meeting-brief", "First line.\nSecond line.\n"],
    ],
  )
})

test("registers each skill under its directory name, with the parsed front matter and body", async () => {
  const skills = readSkills()
  const added: { id: string; name: string; description?: string; path: string; content: string }[] = []
  const ctx = {
    skill: {
      transform: async (callback: (editor: { add: (skill: (typeof added)[number]) => void }) => void) => {
        callback({ add: (skill) => void added.push(skill) })
        return { dispose: async () => {} }
      },
    },
  } as unknown as Plugin.Context
  await registerSkills(ctx, skills)
  assert.deepEqual(
    added.map((skill) => skill.id),
    ["granola", "granola-meeting-brief"],
  )
  for (const [index, skill] of skills.entries()) {
    const item = added[index]
    assert.ok(item !== undefined)
    assert.equal(item.name, skill.name)
    assert.equal(item.description, skill.description)
    assert.equal(item.path, skill.path)
    assert.equal(item.content, skill.content)
  }
})

for (const [label, files] of [
  ["a name that differs from the directory", { granola: "---\nname: other\ndescription: d\n---\nbody" }],
  ["no description", { granola: "---\nname: granola\n---\nbody" }],
  ["a block marker with no text", { granola: "---\nname: granola\ndescription: >\n---\nbody" }],
  ["a literal block marker as the description", { granola: "---\nname: granola\ndescription: '>'\n---\nbody" }],
  ["no front matter", { granola: "# Granola" }],
  ["an empty body", { granola: "---\nname: granola\ndescription: d\n---\n" }],
] as const) {
  test(`refuses a skill with ${label}, with a contract code and a next step`, () => {
    assert.throws(
      () => readSkills(tree(files)),
      (error: unknown) => {
        assert.ok(error instanceof Error)
        assert.match(error.message, /^SCHEMA_VIOLATION: /)
        assert.match(error.message, /Next step: /)
        return true
      },
    )
  })
}

// Greenfield holds the tree to what it uses (AGENTS.md rule 8, the plugin standard's rule 4.11). An export nothing
// imports is a second name for a private value, and a reader cannot tell whether it is part of the plugin's surface or
// a leftover of an earlier shape. So every `export` in `src/`, `test/` and `scripts/` must be named by a file other than
// the one that declares it, and the doc pages must name the code the plugin actually raises.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8")
const CODE = /\.(?:ts|mjs)$/

/** Every hand-written source file: the plugin, its tests and its scripts. `dist/` is built output and is not read. */
function sources(): string[] {
  return ["src", "test", "scripts"]
    .flatMap((directory) =>
      readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join("/")),
    )
    .filter((path) => CODE.test(path))
    .sort()
}

/** `export function name`, `export const name`, `export interface name`, `export type name`, and so on. */
const DECLARATION = /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|interface|type|class)\s+([A-Za-z_$][\w$]*)/gm

/**
 * An `export { a, b as c }` or `export type { a }` clause, over one or more lines. A clause renames what it lists, so
 * the exported name is the one after `as`, or the bare name when there is none. `type` and `default` markers are
 * skipped, and a string literal (`export { x } from "./a.ts"`) would still name its binding here: this repository uses
 * none, and a re-export is a use of the name it is given.
 */
const CLAUSE = /^\s*export\s+(?:type\s+)?\{([\s\S]*?)\}/gm

/** The names one file exports, from its declarations and from its export clauses. */
function exportsOf(text: string): string[] {
  const declared = [...text.matchAll(DECLARATION)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
  const clauses = [...text.matchAll(CLAUSE)].flatMap((match) =>
    (match[1] ?? "")
      .split(",")
      .map((entry) => entry.trim().replace(/^type\s+/, ""))
      .filter(Boolean)
      .map((entry) => entry.split(/\s+as\s+/).at(-1)?.trim() ?? "")
      .filter(Boolean),
  )
  return [...new Set([...declared, ...clauses])]
}

/**
 * The exports no other file names, as `path: name`, so the test proves itself on a planted case. A bare `\bname\b`
 * match is deliberate: it catches an import, a re-export and a doc comment alike, which is the wider net a dead export
 * should fall through. The cost is that a name left in a comment elsewhere keeps it alive, so `biome` still decides
 * whether the declaration is used.
 */
function orphans(files: ReadonlyMap<string, string>): string[] {
  const found: string[] = []
  for (const [path, text] of files) {
    for (const name of exportsOf(text)) {
      const named = new RegExp(`\\b${name}\\b`)
      if (![...files].some(([other, body]) => other !== path && named.test(body))) found.push(`${path}: ${name}`)
    }
  }
  return found.sort()
}

test("every export is imported by another file", () => {
  const files = new Map(sources().map((path) => [path, read(path)]))
  assert.deepEqual(orphans(files), [], "an export is only read by the file that declares it")
})

test("the dead-export guard catches a planted orphan, an export clause and an alias", () => {
  const planted = new Map([
    ["src/a.ts", 'export const USED = 1\nexport const ORPHAN = 2'],
    ["src/b.ts", 'import { USED } from "./a.ts"\nconsole.log(USED)'],
  ])
  assert.deepEqual(orphans(planted), ["src/a.ts: ORPHAN"])

  // The same rule over the two clause forms: a list spans lines, renames with `as`, and repeats under `export type`.
  const clauses = new Map([
    ["src/c.ts", 'const A = 1\nconst B = 2\nconst C = 3\nexport { A, B as RENAMED }\nexport type {\n  C,\n}'],
    ["src/d.ts", 'import { A } from "./c.ts"\nimport type { RENAMED } from "./c.ts"\nconsole.log(A, RENAMED)'],
  ])
  assert.deepEqual(orphans(clauses), ["src/c.ts: C"])
})

test("every error code on the errors page is one the manifest declares", () => {
  // The README's table is generated from the contract, so it holds every code the plugin can answer. A row on the
  // errors page for any other code sends the reader looking for a failure that cannot happen.
  const declared = new Set(
    [...read("README.md").matchAll(/^\| `([A-Z][A-Z_]{3,})` \|/gm)].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
  )
  const documented = [...read("docs/reference/errors.md").matchAll(/^\| `([A-Z][A-Z_]{3,})` \|/gm)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
  assert.ok(declared.size > 0, "the README declares no error code")
  assert.ok(documented.length > 0, "the errors page has no code rows")
  assert.deepEqual(
    documented.filter((code) => !declared.has(code)),
    [],
    "the errors page documents a code the manifest does not declare",
  )
})

test("the errors-page guard catches a code no table declares", () => {
  const declared = new Set(["SCHEMA_VIOLATION", "INPUT_INVALID"])
  const documented = ["SCHEMA_VIOLATION", "NOT_A_CODE"]
  assert.deepEqual(documented.filter((code) => !declared.has(code)), ["NOT_A_CODE"])
})

test("the prose about a malformed skill file names the code setup raises", () => {
  // `src/skills.ts` is where setup builds the failure, so its code is the one the two pages must name. A page that
  // promises another code sends the reader looking for a failure that never appears.
  const raised = /SCHEMA_VIOLATION: \$\{file\}/.exec(read("src/skills.ts"))
  assert.ok(raised, "src/skills.ts no longer raises a code for a malformed skill file")
  const prose: ReadonlyArray<readonly [string, string]> = [
    ["AGENTS.md", "a broken file fails setup with `([A-Z_]+)`"],
    ["docs/reference/errors.md", "fails setup with `([A-Z_]+)`"],
  ]
  for (const [path, pattern] of prose) {
    const named = new RegExp(pattern).exec(read(path))?.[1]
    assert.equal(named, "SCHEMA_VIOLATION", `${path} names ${named} for a malformed skill file`)
  }
})

// `AGENTS.md` and `CONTRIBUTING.md` open with the same two links to the contract repository, and both were once
// written by hand. The contract moved its two pages under `docs/reference/`, so a page that names the old `docs/`
// path is a 404 a reader meets before the first line of prose. Comparing the two pages catches a return to it without
// a network call in CI.
test("the two pages that point at the contract name the same paths", () => {
  const links = (path: string): string[] =>
    [...read(path).matchAll(/https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\/blob\/master\/(docs\/\S+\.md)/g)]
      .flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
      .sort()
  const agents = links("AGENTS.md")
  assert.ok(agents.length > 0, "AGENTS.md links no contract page")
  assert.deepEqual(links("CONTRIBUTING.md"), agents, "CONTRIBUTING.md names a different contract path than AGENTS.md")
  for (const path of agents) assert.match(path, /^docs\/reference\//, `${path} is not the contract's documented location`)
})

// Greenfield holds the tree to what it uses (AGENTS.md rule 8, the plugin standard's rule 4.11). An export nothing
// imports is a second name for a private value, and a reader cannot tell whether it is part of the plugin's surface or
// a leftover of an earlier shape. So every `export` in `src/`, `test/` and `scripts/` must be named by a file other than
// the one that declares it, and the doc pages must name the code the plugin actually raises.
//
// Every guard here is one helper over strings, so its own test can drive the real parser with a planted input and
// prove it fails when the rule trips. A test that only repeats the helper's assertion on two hand-built arrays proves
// nothing about the parser a page is read through.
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

/** One row of a page's error table: a code in backticks in the first cell. */
const CODE_ROW = /^\|\s*`([A-Z][A-Z_]{3,})`\s*\|/gm

/** The codes one page's tables name, in order. */
function tableCodes(text: string): string[] {
  return [...text.matchAll(CODE_ROW)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
}

/**
 * The codes a documenting page names that a declaring page does not, as findings. A page with no row at all is a
 * finding too, so a table regex that stops matching fails here instead of passing on two empty lists.
 */
function unknownErrorCodes(declaringText: string, documentingText: string): string[] {
  const declared = new Set(tableCodes(declaringText))
  const documented = tableCodes(documentingText)
  const findings: string[] = []
  if (declared.size === 0) findings.push("the declaring table has no code row")
  if (documented.length === 0) findings.push("the documenting table has no code row")
  for (const code of documented) if (!declared.has(code)) findings.push(`${code} is documented, not declared`)
  return findings
}

/**
 * The code `src/skills.ts` raises for a malformed skill file: the one a page must name when it says what setup does
 * with a broken file. It is read from the source rather than written here, so a page and the code cannot drift apart
 * without this failing.
 */
const SKILL_CODE = /new Error\(\s*`([A-Z][A-Z_]{3,}): \$\{file\}/u

/** The code a page names for a malformed skill file. Both `AGENTS.md` and the errors page use the same phrase. */
const NAMED_SKILL_CODE = /fails setup with `([A-Z][A-Z_]{3,})`/u

/** The findings on the pages that say what setup does with a malformed skill file, against the code it raises. */
function malformedSkillFindings(skillsSource: string, pages: ReadonlyMap<string, string>): string[] {
  const raised = SKILL_CODE.exec(skillsSource)?.[1]
  if (raised === undefined) return ["src/skills.ts raises no code for a malformed skill file"]
  const findings: string[] = []
  for (const [path, text] of pages) {
    const named = NAMED_SKILL_CODE.exec(text)?.[1]
    if (named === undefined) findings.push(`${path} names no code for a malformed skill file`)
    else if (named !== raised) findings.push(`${path} names ${named}, and src/skills.ts raises ${raised}`)
  }
  return findings
}

/** A link to a page in the contract repository, kept as the path after `blob/master/`. */
const CONTRACT_LINK = /https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\/blob\/master\/(docs\/\S+\.md)/gu

/** The contract pages one file links, sorted and deduplicated. */
function contractPaths(text: string): string[] {
  return [...new Set([...text.matchAll(CONTRACT_LINK)].flatMap((match) => (match[1] === undefined ? [] : [match[1]])))].sort()
}

/**
 * The findings on the two pages that open with the contract's links. The contract moved its two pages under
 * `docs/reference/`, so a page that names the old `docs/` path is a 404 a reader meets before the first line of prose.
 * The pages are compared with each other rather than with a network call, which CI cannot depend on.
 */
function strayContractPaths(agentsText: string, contributingText: string): string[] {
  const agents = contractPaths(agentsText)
  const contributing = contractPaths(contributingText)
  const findings: string[] = []
  if (agents.length === 0) findings.push("AGENTS.md links no contract page")
  if (contributing.length === 0) findings.push("CONTRIBUTING.md links no contract page")
  for (const path of [...new Set([...agents, ...contributing])].sort()) {
    if (!path.startsWith("docs/reference/")) findings.push(`${path} is not the contract's documented location`)
    if (!agents.includes(path)) findings.push(`CONTRIBUTING.md names ${path}, and AGENTS.md does not`)
  }
  return findings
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
  assert.deepEqual(unknownErrorCodes(read("README.md"), read("docs/reference/errors.md")), [])
})

test("the errors-page guard reads both tables and catches a code no table declares", () => {
  const declared = ["| `SCHEMA_VIOLATION` | an answer is wrong |", "| `INPUT_INVALID` | the input is wrong |"].join("\n")
  const documented = ["| `SCHEMA_VIOLATION` | fix the file |", "| `NOT_A_CODE` | nothing raises this |"].join("\n")
  assert.deepEqual(unknownErrorCodes(declared, documented), ["NOT_A_CODE is documented, not declared"])

  // A page whose rows no longer parse is a finding of its own, so a broken regex cannot pass on two empty lists.
  assert.deepEqual(unknownErrorCodes(declared, "no table here"), ["the documenting table has no code row"])
})

test("the prose about a malformed skill file names the code setup raises", () => {
  const pages = new Map([
    ["AGENTS.md", read("AGENTS.md")],
    ["docs/reference/errors.md", read("docs/reference/errors.md")],
  ])
  assert.deepEqual(malformedSkillFindings(read("src/skills.ts"), pages), [])
})

test("the malformed-skill guard reads the code from src/skills.ts and catches a page that names another", () => {
  // The planted source spells its template placeholders in two pieces, so no plain string here holds the marker that
  // `noTemplateCurlyInString` looks for.
  const field = (name: string): string => "$" + `{${name}}`
  const skills = `return new Error(\`SCHEMA_VIOLATION: ${field("file")} ${field("what")}. Next step: fix the skill file.\`)`
  const agreed = new Map([["AGENTS.md", "a broken file fails setup with `SCHEMA_VIOLATION` and a next step."]])
  assert.deepEqual(malformedSkillFindings(skills, agreed), [])

  const drifted = new Map([["docs/reference/errors.md", "a missing field fails setup with `OPTIONS_INVALID`."]])
  assert.deepEqual(malformedSkillFindings(skills, drifted), [
    "docs/reference/errors.md names OPTIONS_INVALID, and src/skills.ts raises SCHEMA_VIOLATION",
  ])
})

test("the two pages that point at the contract name the same paths", () => {
  assert.deepEqual(strayContractPaths(read("AGENTS.md"), read("CONTRIBUTING.md")), [])
})

test("the contract-link guard catches the path the contract no longer serves", () => {
  const link = (path: string) => `https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/${path}`
  const agents = `[the contract](${link("docs/reference/contract.md")}) and [the standard](${link("docs/reference/plugin-standard.md")})`
  const moved = `The contract is [docs/contract.md](${link("docs/contract.md")}), and the standard is ${link("docs/reference/plugin-standard.md")}`
  assert.deepEqual(strayContractPaths(agents, moved), [
    "docs/contract.md is not the contract's documented location",
    "CONTRIBUTING.md names docs/contract.md, and AGENTS.md does not",
  ])
})

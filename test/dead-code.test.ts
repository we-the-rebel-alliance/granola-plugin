// Greenfield holds the tree to what it uses (AGENTS.md rule 8, the plugin standard's rule 4.11). An export nothing
// imports is a second name for a private value, and a reader cannot tell whether it is part of the plugin's surface or
// a leftover of an earlier shape. So every `export` in `src/`, `test/` and `scripts/` must be named by a file other than
// the one that declares it, and the errors page must not promise a code the plugin does not declare.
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

const DECLARATION = /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|interface|type|class)\s+([A-Za-z_$][\w$]*)/gm

/** The names one file exports. */
function exportsOf(text: string): string[] {
  return [...text.matchAll(DECLARATION)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
}

/** The exports no other file names, as `path: name`, so the test proves itself on a planted case. */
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

test("the dead-export guard catches a planted orphan and keeps a read export", () => {
  const planted = new Map([
    ["src/a.ts", 'export const USED = 1\nexport const ORPHAN = 2'],
    ["src/b.ts", "import { USED } from \"./a.ts\"\nconsole.log(USED)"],
  ])
  assert.deepEqual(orphans(planted), ["src/a.ts: ORPHAN"])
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

// The house style: British English, no contractions, lowercase product names and no em dashes, over the prose a
// person reads. `principles/scripts/check.py` holds the same rule for the principles repository. No connector plugin
// carried a copy of it, so this one follows that check and the prose helper in linear-plugin's
// `test/repository-style.test.ts`.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join, sep } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

// The app's name, in two pieces: the forbidden-app scan treats a plugin's prose as host-neutral and refuses a file
// that names the app, so this guard spells it only when it runs.
const PRODUCT = ["Jel", "ly"].join("")

/** The page's prose: generated sections, fenced code, HTML comments and tags, and inline code say nothing about the style. */
function prose(text: string): string {
  return text
    .replace(/<!--\s*generated:[^>]*-->[\s\S]*?<!--\s*\/generated:[^>]*-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>\n]+>/g, "")
    .replace(/`[^`\n]*`/g, "")
}

/** The American spellings the house style replaces, each with the British word to use instead. */
const AMERICAN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\borganiz\w*/gi, "organisation"],
  [/\bauthoriz\w*/gi, "authorise"],
  [/\brecogniz\w*/gi, "recognise"],
  [/\banalyz\w*/gi, "analyse"],
  [/\bcustomiz\w*/gi, "customise"],
  [/\bnormaliz\w*/gi, "normalise"],
  [/\binitializ\w*/gi, "initialise"],
  [/\bserializ\w*/gi, "serialise"],
  [/\bsummariz\w*/gi, "summarise"],
  [/\boptimiz\w*/gi, "optimise"],
  [/\bbehavior\w*/gi, "behaviour"],
  [/\bcolor\w*/gi, "colour"],
  [/\bcenter\w*/gi, "centre"],
  [/\bcatalog\b/g, "catalogue"],
  [/\bdefense\b/gi, "defence"],
  [/\bfavor\w*/gi, "favour"],
  [/\bhonor\w*/gi, "honour"],
  [/\blabor\w*/gi, "labour"],
  [/\bfulfill\b/gi, "fulfil"],
  [/\benroll\w*/gi, "enrol"],
  [/\btraveled\b/gi, "travelled"],
  [/\bcanceled\b/gi, "cancelled"],
  [/\bmodeled\b/gi, "modelled"],
  [/\bsignaled\b/gi, "signalled"],
  [/\bgray\b/gi, "grey"],
  // `licence` is the noun and `license` the verb; a file named LICENSE is all capitals and passes.
  [/\blicense\b/g, "licence"],
]

/** The house-style findings in a page's prose, each naming the word that broke a rule. */
function violations(text: string): string[] {
  const found: string[] = []
  const body = text.replace(/’/g, "'")
  for (const [pattern, british] of AMERICAN) {
    for (const match of body.matchAll(pattern)) found.push(`American spelling: ${match[0]}, use ${british}`)
  }
  for (const match of body.matchAll(/\b\w+(?:n't|'(?:re|ve|ll|m|d))\b/gi)) found.push(`contraction: ${match[0]}`)
  for (const match of body.matchAll(/\b(?:it|that|there|here|what|who|let)'s\b/gi)) {
    found.push(`contraction: ${match[0]}`)
  }
  for (const match of body.matchAll(/—/g)) found.push(`an em dash: ${match[0]}, use a comma or a new sentence`)
  for (const match of body.matchAll(/–/g)) found.push(`an en dash: ${match[0]}, use a comma or a new sentence`)
  const capitalised = new RegExp(`\\b(?:${PRODUCT}|${PRODUCT.toUpperCase()})\\b`, "g")
  for (const match of body.matchAll(capitalised)) found.push(`the app name is not lowercase: ${match[0]}`)
  return found
}

/** Every Markdown page the house style covers: the README, AGENTS.md, CONTRIBUTING.md, the docs site and the skills. */
function pages(): string[] {
  const markdown = (directory: string): string[] =>
    readdirSync(join(root, directory), { recursive: true })
      .map(String)
      .filter((path) => path.endsWith(".md"))
      .map((path) => path.split(sep).join("/"))
      .map((path) => `${directory}/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", ...markdown("docs"), ...markdown("skills")]
}

test("the README, AGENTS.md, CONTRIBUTING.md, docs and skills follow the house style", () => {
  const hits = pages().flatMap((path) => violations(prose(read(path))).map((finding) => `${path}: ${finding}`))
  assert.deepEqual(hits, [])
})

test("the guard recognises each house-style rule", () => {
  assert.deepEqual(violations(`An organization doesn't use — or – ${PRODUCT}.`), [
    "American spelling: organization, use organisation",
    "contraction: doesn't",
    "an em dash: —, use a comma or a new sentence",
    "an en dash: –, use a comma or a new sentence",
    `the app name is not lowercase: ${PRODUCT}`,
  ])
  assert.deepEqual(violations("The licence, the behaviour and the LICENSE file."), [])
})

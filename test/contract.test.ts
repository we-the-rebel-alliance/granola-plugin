// The repository contract: what this repository is for, what it publishes, what it consumes and who runs it. The
// README holds the short form in five lines; docs/reference/contract.md holds the full one. These tests read both
// against the code, the lockfile and the release workflow, so a contract line cannot drift from what the repository
// actually does.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

const LABELS = ["For", "Not for", "Publishes", "Consumes", "Run by"] as const

/** The commit of we-the-rebel-alliance/.github that the release workflow pins. */
const REUSABLE = "676c58ee37ae4d3661ffca68150f37bfe84adabc"

interface Workflow {
  readonly jobs?: Readonly<
    Record<
      string,
      {
        readonly uses?: unknown
        readonly permissions?: Readonly<Record<string, unknown>>
        readonly with?: Readonly<Record<string, unknown>>
        readonly steps?: ReadonlyArray<{ readonly run?: unknown }>
      }
    >
  >
}

const parsedWorkflow = (path: string): Workflow => parse(read(path), { logLevel: "error" }) as Workflow

/** The body of one `##` section, without its heading or the next section's. */
function section(markdown: string, heading: string): string {
  const start = new RegExp(`^## ${heading}\\s*$`, "m").exec(markdown)
  assert.ok(start, `no \`## ${heading}\` section`)
  const rest = markdown.slice(start.index + start[0].length)
  const end = /^## /m.exec(rest)
  return end ? rest.slice(0, end.index) : rest
}

/** The five lines of the README's contract, by label. */
function contract(markdown: string): Map<string, string> {
  const body = section(markdown, "Contract")
  return new Map(
    LABELS.map((label) => {
      const line = new RegExp(`^- \\*\\*${label}:\\*\\* (.+)$`, "m").exec(body)
      assert.ok(line, `the contract has no \`**${label}:**\` line`)
      const text = line[1]
      assert.ok(text)
      return [label, text.trim()]
    }),
  )
}

test("the contract comes right after What it does", () => {
  const headings = [...read("README.md").matchAll(/^## (.+)$/gm)].map((match) => (match[1] ?? "").trim())
  const at = headings.indexOf("Contract")
  assert.ok(at > 0, "the README has no `## Contract` section")
  assert.equal(headings[at - 1], "What it does")
  assert.equal(headings[at + 1], "Highlights")
})

test("every contract line says something", () => {
  const lines = contract(read("README.md"))
  assert.deepEqual([...lines.keys()], [...LABELS])
  for (const [label, text] of lines) assert.ok(text.length > 0, `**${label}:** is empty`)
})

test("the docs page says the same in five sections and sits under Reference", () => {
  const page = read("docs/reference/contract.md")
  assert.match(page, /^# Contract$/m)
  for (const label of LABELS) assert.match(page, new RegExp(`^## ${label}$`, "m"))

  const nav = read("mkdocs.yml").split(/^nav:\s*$/m)[1]
  assert.ok(nav, "mkdocs.yml has no nav")
  const reference = nav.split(/^ {2}- /m).find((part) => part.startsWith("Reference:"))
  assert.ok(reference, "the nav has no Reference section")
  assert.match(reference, /^\s+- Contract: reference\/contract\.md$/m)
})

test("the contract names the pins the lockfile records and the vendor endpoint the provider calls", () => {
  const pkg = JSON.parse(read("package.json")) as { devDependencies: Record<string, string> }
  const lock = JSON.parse(read("package-lock.json")) as {
    packages: Record<string, { resolved?: string }>
  }
  const spec = pkg.devDependencies["@we-the-rebel-alliance/plugin-contract"]
  const ref = /#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})$/.exec(spec ?? "")?.[1]
  const commit = /#([0-9a-f]{40})$/.exec(
    lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? "",
  )?.[1]
  const endpoint = /export const MCP_URL = "([^"]+)"/.exec(read("src/provider/client.ts"))?.[1]
  assert.ok(ref, "package.json pins plugin-contract by tag or commit")
  assert.ok(commit, "package-lock.json pins plugin-contract by commit")
  assert.ok(endpoint, "the provider names its endpoint")

  for (const source of ["README.md", "docs/reference/contract.md"]) {
    const consumes = source === "README.md" ? contract(read(source)).get("Consumes") ?? "" : section(read(source), "Consumes")
    assert.ok(consumes.includes(ref), `${source} names the contract ref ${ref}`)
    assert.ok(consumes.includes(commit), `${source} names the contract commit ${commit}`)
    assert.ok(consumes.includes(endpoint), `${source} names the vendor endpoint ${endpoint}`)
  }
})

test("the contract publishes what the release workflow creates", () => {
  const workflow = parsedWorkflow(".github/workflows/release.yml")
  const release = workflow.jobs?.["release"]
  assert.equal(
    release?.uses,
    `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@${REUSABLE}`,
    "release.yml does not call the reviewed reusable plugin release",
  )
  assert.equal(release?.with?.["runner"], "boxd-public")
  assert.equal(release?.permissions?.["contents"], "write", "the called release cannot write without contents: write")
  assert.doesNotMatch(read(".github/workflows/release.yml"), /npm publish/)

  for (const source of ["README.md", "docs/reference/contract.md"]) {
    const publishes = source === "README.md" ? contract(read(source)).get("Publishes") ?? "" : section(read(source), "Publishes")
    assert.match(publishes, /tarball/, `${source} names the tarball`)
    for (const artefact of ["conformance.json", "SHA256SUMS"]) {
      assert.ok(publishes.includes(artefact), `${source} names ${artefact}`)
    }
  }
})

test("the release workflow delegates the bare-filename SHA256SUMS to the reviewed reusable workflow", () => {
  const workflow = parsedWorkflow(".github/workflows/release.yml")
  const release = workflow.jobs?.["release"]
  assert.equal(
    release?.uses,
    `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@${REUSABLE}`,
    "release.yml does not pin the reusable plugin release to the reviewed commit",
  )
  // The reusable workflow writes SHA256SUMS with bare names. A step of its own would bring back the `./` prefix and
  // the download check would fail, so the caller delegates it and holds no release command.
  assert.deepEqual(
    Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []),
    [],
    "release.yml runs the release itself",
  )
})

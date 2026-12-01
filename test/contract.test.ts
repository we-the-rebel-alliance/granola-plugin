// The repository contract: what this repository is for, what it publishes, what it consumes and who runs it. The
// README holds the short form in five lines; docs/reference/contract.md holds the full one. These tests read both
// against the code, the lockfile and the release workflow, so a contract line cannot drift from what the repository
// actually does.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

const LABELS = ["For", "Not for", "Publishes", "Consumes", "Run by"] as const

interface Workflow {
  readonly jobs?: Readonly<Record<string, { readonly steps?: ReadonlyArray<{ readonly run?: unknown }> }>>
}

const parsedWorkflow = (path: string): Workflow => parse(read(path), { logLevel: "error" }) as Workflow

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  return Object.values(parsedWorkflow(path).jobs ?? {}).flatMap((job) =>
    (job.steps ?? []).map((step) => (typeof step.run === "string" ? step.run : "")),
  )
}

/** The first step script and trimmed line that match the pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
}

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
  const tag = /#(v\d+\.\d+\.\d+)$/.exec(spec ?? "")?.[1]
  const commit = /#([0-9a-f]{40})$/.exec(
    lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? "",
  )?.[1]
  const endpoint = /export const MCP_URL = "([^"]+)"/.exec(read("src/provider/client.ts"))?.[1]
  assert.ok(tag, "package.json pins plugin-contract by tag")
  assert.ok(commit, "package-lock.json pins plugin-contract by commit")
  assert.ok(endpoint, "the provider names its endpoint")

  for (const source of ["README.md", "docs/reference/contract.md"]) {
    const consumes = source === "README.md" ? contract(read(source)).get("Consumes") ?? "" : section(read(source), "Consumes")
    assert.ok(consumes.includes(tag), `${source} names the contract tag ${tag}`)
    assert.ok(consumes.includes(commit), `${source} names the contract commit ${commit}`)
    assert.ok(consumes.includes(endpoint), `${source} names the vendor endpoint ${endpoint}`)
  }
})

test("the contract publishes what the release workflow creates", () => {
  const workflow = read(".github/workflows/release.yml")
  assert.match(workflow, /npm pack/)
  assert.doesNotMatch(workflow, /npm publish/)
  for (const source of ["README.md", "docs/reference/contract.md"]) {
    const publishes = source === "README.md" ? contract(read(source)).get("Publishes") ?? "" : section(read(source), "Publishes")
    assert.match(publishes, /tarball/, `${source} names the tarball`)
    for (const artefact of ["conformance.json", "SHA256SUMS"]) {
      assert.ok(workflow.includes(artefact), `the release workflow creates ${artefact}`)
      assert.ok(publishes.includes(artefact), `${source} names ${artefact}`)
    }
  }
})

test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
  const write = findLine(".github/workflows/release.yml", /sha256sum\b.*> .*SHA256SUMS\)?$/)
  assert.ok(write !== undefined, "release.yml writes no SHA256SUMS")
  assert.equal(
    write.line,
    "(cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)",
    "release.yml writes SHA256SUMS with a folder in each name",
  )
  const check = findLine(".github/workflows/release.yml", /sha256sum -c SHA256SUMS\)?$/)
  assert.ok(check !== undefined, "release.yml does not check SHA256SUMS")
  assert.equal(check.line, "(cd release && sha256sum -c SHA256SUMS)", "release.yml checks SHA256SUMS somewhere else")
  assert.ok(check.at > write.at, "release.yml checks SHA256SUMS before it writes them")

  const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
  const download = mkdtempSync(join(tmpdir(), "release-download-"))
  try {
    mkdirSync(join(directory, "release"))
    writeFileSync(join(directory, "release", "example-0.0.0.tgz"), "the tarball")
    writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
    execFileSync("bash", ["-c", `set -euo pipefail\n${write.line}\n${check.line}`], { cwd: directory, stdio: "pipe" })
    const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
    assert.equal(sums.length, 2, "SHA256SUMS does not name both release files")
    for (const line of sums) {
      const name = line.split(/\s+/).slice(1).join(" ")
      assert.match(name, /^\.\/[^/]+$/, `SHA256SUMS names ${name}, not a file beside it`)
    }
    for (const file of ["example-0.0.0.tgz", "conformance.json", "SHA256SUMS"]) {
      copyFileSync(join(directory, "release", file), join(download, file))
    }
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
  } finally {
    rmSync(directory, { recursive: true, force: true })
    rmSync(download, { recursive: true, force: true })
  }
})

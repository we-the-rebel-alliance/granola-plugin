// The committed lock is what CI installs with, so the test reads it as it ships. It holds one line for a critical
// advisory: cross-spawn below 7.1.2 is GHSA-ghv9-86vm-4v8m (CVE-2026-137199), command injection on Windows when it
// spawns batch files. A dev dependency pins 7.0.6, so the package.json override carries the fix; this test refuses a
// lock that came back under it.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const LOCK = new URL("../package-lock.json", import.meta.url)

interface Lock {
  readonly packages: Readonly<Record<string, { readonly version?: string; readonly resolved?: string }>>
}

/** A version as its numbers, so `7.1.2` compares as a tuple against the floor. */
function numbers(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10))
}

/** Whether `version` is `floor` or later, by major, then minor, then patch. */
function atLeast(version: string, floor: string): boolean {
  const found = numbers(version)
  const wanted = numbers(floor)
  for (let index = 0; index < 3; index += 1) {
    const left = found[index] ?? 0
    const right = wanted[index] ?? 0
    if (left !== right) return left > right
  }
  return true
}

test("the committed lock fetches the contract over HTTPS, not ssh", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8")) as Lock
  const entry = lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]
  assert.match(entry?.resolved ?? "", /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
  assert.doesNotMatch(JSON.stringify(lock), /git\+ssh:/, "the lock still carries an ssh URL")
})

test("the committed lock pins the contract at the tag's commit over HTTPS", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8")) as Lock
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    readonly devDependencies: Readonly<Record<string, string>>
  }
  const spec = manifest.devDependencies["@we-the-rebel-alliance/plugin-contract"] ?? ""
  const tag = /#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(spec)?.[1]
  assert.match(tag ?? "", /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
  assert.equal(spec, `git+https://github.com/we-the-rebel-alliance/plugin-contract.git#${tag}`)
  const entry = lock.packages["node_modules/@we-the-rebel-alliance/plugin-contract"]
  assert.equal(entry?.version, tag?.slice(1))
  assert.match(entry?.resolved ?? "", /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
})

test("the committed lock resolves cross-spawn 7.1.2 or later", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8")) as Lock
  const copies = Object.entries(lock.packages).filter(
    ([path]) => path === "node_modules/cross-spawn" || path.endsWith("/node_modules/cross-spawn"),
  )

  assert.notEqual(copies.length, 0, "the lock resolves cross-spawn")
  for (const [path, entry] of copies) {
    const version = entry.version ?? "no version"
    assert.ok(atLeast(version, "7.1.2"), `${path} is ${version}, below 7.1.2 (GHSA-ghv9-86vm-4v8m)`)
  }
})

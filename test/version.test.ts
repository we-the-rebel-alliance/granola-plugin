// The package version is the release's. A bump has to reach every place a person reads it: the lockfile, the
// changelog's newest section and each install line in the README and the docs. One left behind tells a person to
// install a tag the release is not, so the check fails here rather than after the tag is cut.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join, sep } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** Every page that may tell a person how to install the release. */
function pages(): string[] {
  const docs = readdirSync(join(root, "docs"), { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".md"))
    .map((path) => path.split(sep).join("/"))
    .map((path) => `docs/${path}`)
  return ["README.md", ...docs]
}

const { version } = JSON.parse(read("package.json")) as { version: string }

test("the package version is a release or beta version", () => {
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
})

test("the lockfile names the package version", () => {
  const lock = JSON.parse(read("package-lock.json")) as { version?: string; packages?: Record<string, { version?: string }> }
  assert.equal(lock.version, version, "package-lock.json's version")
  assert.equal(lock.packages?.[""]?.version, version, "package-lock.json's own package")
})

test("the changelog's newest section names the package version", () => {
  const newest = /^## (?:\[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]|(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) \()/m.exec(read("CHANGELOG.md"))
  assert.ok(newest !== null, "CHANGELOG.md holds no released section")
  assert.equal(newest[1] ?? newest[2], version)
})

test("every install line pins the package version", () => {
  const pins = pages().flatMap((path) =>
    [...read(path).matchAll(/granola-plugin#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g)].map((match) => ({ path, pin: match[1] as string })),
  )
  assert.ok(pins.length > 0, "no page pins a release tag")
  for (const { path, pin } of pins) assert.equal(pin, `v${version}`, `${path} pins ${pin}`)
})

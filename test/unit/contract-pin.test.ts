/**
 * The contract pin has one truth: `package.json` carries the tag, `package-lock.json` the commit npm resolved from it,
 * and the pages that repeat them say the same. A page left at an older tag is a second truth, so this guard reads all
 * of them together.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")

test("every page that names the contract pin names the tag and commit it is installed at", () => {
  // A release tag is vX.Y.Z; a prerelease such as v0.0.0-beta adds one hyphenated suffix.
  const pin = /plugin-contract\.git#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(read("package.json"))?.[1]
  const resolved = /"node_modules\/@we-the-rebel-alliance\/plugin-contract":\s*\{[^}]*?"resolved":\s*"git\+https:\/\/[^"]*#([0-9a-f]{40})"/.exec(
    read("package-lock.json"),
  )?.[1]
  assert.match(pin ?? "", /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
  assert.match(resolved ?? "", /^[0-9a-f]{40}$/)

  for (const file of ["README.md", "docs/reference/contract.md", "CONTRIBUTING.md"]) {
    assert.ok(read(file).includes(pin!), `${file} names the contract tag ${pin}`)
    assert.ok(read(file).includes(resolved!), `${file} names the contract commit ${resolved}`)
  }
  assert.ok(read("docs/getting-started/installation.md").includes(pin!), "installation names the contract tag")
  assert.ok(read("CHANGELOG.md").includes(pin!), "CHANGELOG names the contract tag")
  assert.ok(read("CHANGELOG.md").includes(resolved!), "CHANGELOG names the contract commit")
  assert.ok(read("NOTICE").includes(`## @we-the-rebel-alliance/plugin-contract ${pin!.slice(1)} (MIT)`), "NOTICE names the contract version")
})

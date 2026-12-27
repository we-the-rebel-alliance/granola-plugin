/**
 * The contract pin has one truth: `package.json` carries the tag (or commit SHA while pre-tag), `package-lock.json`
 * the commit npm resolved from it, and the pages that repeat them say the same. A page left at an older tag is a
 * second truth, so this guard reads all of them together.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")

test("every page that names the contract pin names the tag or commit it is installed at", () => {
  // A release tag is vX.Y.Z (with optional prerelease suffix); pre-tag adoption pins a 40-hex commit SHA.
  const pin = /plugin-contract\.git#(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})/.exec(read("package.json"))?.[1]
  const lockEntry = /"node_modules\/@we-the-rebel-alliance\/plugin-contract":\s*\{[^}]*?"version":\s*"([^"]+)"[^}]*?"resolved":\s*"git\+https:\/\/[^"]*#([0-9a-f]{40})"/.exec(
    read("package-lock.json"),
  )
  const contractVersion = lockEntry?.[1]
  const resolved = lockEntry?.[2]
  assert.ok(pin !== undefined, "package.json pins plugin-contract by tag or commit SHA")
  assert.match(resolved ?? "", /^[0-9a-f]{40}$/)
  assert.ok(contractVersion !== undefined, "package-lock.json names the contract version")

  if (pin.startsWith("v")) {
    for (const file of ["README.md", "docs/reference/contract.md", "CONTRIBUTING.md"]) {
      assert.ok(read(file).includes(pin), `${file} names the contract tag ${pin}`)
      assert.ok(read(file).includes(resolved!), `${file} names the contract commit ${resolved}`)
    }
    assert.ok(read("docs/getting-started/installation.md").includes(pin), "installation names the contract tag")
    assert.ok(read("CHANGELOG.md").includes(pin), "CHANGELOG names the contract tag")
    assert.ok(read("CHANGELOG.md").includes(resolved!), "CHANGELOG names the contract commit")
    assert.ok(read("NOTICE").includes(`## @we-the-rebel-alliance/plugin-contract ${pin.slice(1)} (MIT)`), "NOTICE names the contract version")
  } else {
    assert.equal(pin, resolved, "package.json commit pin matches package-lock.json resolved commit")
    for (const file of ["README.md", "docs/reference/contract.md"]) {
      assert.ok(read(file).includes(resolved!), `${file} names the contract commit ${resolved}`)
    }
    assert.ok(read("NOTICE").includes(`## @we-the-rebel-alliance/plugin-contract ${contractVersion} (MIT)`), "NOTICE names the contract version")
  }
})

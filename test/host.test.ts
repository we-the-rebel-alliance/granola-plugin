import assert from "node:assert/strict"
import { test } from "node:test"
import { assertHost } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../src/manifest.ts"

test("the exact stock OpenCode 2.6.7 release starts and reports that it is not yet recorded as tested", () => {
  const status = assertHost({ app: { version: "2.6.7" }, options: {} }, manifest)
  assert.deepEqual(status, {
    version: "2.6.7",
    range: "2.6.7",
    testedOn: [],
    tested: false,
    note: "OpenCode 2.6.7 is the supported target for granola, and has not been recorded as tested yet.",
  })
})

test("other host versions also start and report untested status, including when allowUntestedHost is set", () => {
  for (const version of ["2.6.4", "2.5.1", "2.7.0"]) {
    for (const options of [{}, { allowUntestedHost: true }]) {
      const status = assertHost({ app: { version }, options } as Parameters<typeof assertHost>[0], manifest)
      assert.equal(status.version, version)
      assert.equal(status.range, "2.6.7")
      assert.deepEqual(status.testedOn, [])
      assert.equal(status.tested, false)
      assert.match(status.note ?? "", new RegExp(`OpenCode ${version} is untested with granola`))
    }
  }
})

test("a missing required host API refuses with UNAVAILABLE naming every missing API", () => {
  assert.throws(
    () => assertHost({ app: { version: "2.7.0" }, options: {}, permission: {} } as unknown as Parameters<typeof assertHost>[0], manifest),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /^UNAVAILABLE: granola needs /)
      assert.match(error.message, /ctx\.permission\.assert/)
      assert.match(error.message, /Next step: /)
      return true
    },
  )
})

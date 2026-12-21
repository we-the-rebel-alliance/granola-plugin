/**
 * The recorded grant cases, replayed through the contract's own verifier.
 *
 * A non-`local` action needs a host-signed, single-use grant, so `plugin-kit` refuses a recording that proves no
 * `GRANT_AUDIENCE_MISMATCH`, `GRANT_DIGEST_MISMATCH`, `GRANT_EXPIRED` or `GRANT_REPLAYED`, and one whose cases never
 * verify. This test holds the same contract from the other side: every recorded case answers what the fixture says, and
 * a valid case for a local action proves the format the kit replays.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { verifyGrant, type GrantClaims } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifest } from "../src/manifest.ts"

interface GrantCase {
  readonly name: string
  readonly token: string
  readonly input: unknown
  readonly request: Record<string, unknown>
  readonly store: { readonly used: readonly string[] }
  readonly expect: { readonly ok: boolean; readonly code?: string }
}

interface Grants {
  readonly publicKey: string
  readonly cases: readonly GrantCase[]
}

const fixture = JSON.parse(readFileSync(new URL("../fixtures/conformance.json", import.meta.url), "utf8")) as { readonly grants: Grants }

/** The verifier's answer for one case, over the recording's own key and store. */
async function replay(item: GrantCase): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string }> {
  const used = new Set(item.store.used)
  // The key id is the header's, not the payload's: a verifier reads the header before it trusts a key.
  const header = JSON.parse(Buffer.from(item.token.split(".")[0] ?? "", "base64url").toString("utf8")) as { readonly kid: string }
  const request = item.request as {
    readonly act: string
    readonly actions: Readonly<Record<string, "required" | "optional">>
    readonly audience: string
    readonly consumer: string
    readonly capability: string
    readonly account: string
    readonly scope: Readonly<Record<string, string | readonly string[]>>
    readonly manifest: string
    readonly now: number
  }
  const outcome = await verifyGrant({
    ...request,
    grant: item.token,
    input: item.input,
    keys: { keys: { [header.kid]: fixture.grants.publicKey } },
    store: {
      async consume(claim: GrantClaims) {
        if (used.has(claim.jti)) return false
        used.add(claim.jti)
        return true
      },
    },
  })
  return outcome.ok ? { ok: true } : { ok: false, code: outcome.code }
}

test("the recorded grants name only acts the manifest declares", () => {
  assert.ok(fixture.grants.cases.length > 0, "the fixture records grant cases")
  for (const item of fixture.grants.cases) {
    assert.ok(manifest.actions.some((action) => action.id === item.request["act"]), `${item.name} names a declared act`)
  }
})

test("every recorded grant case answers what the fixture says", async () => {
  const codes = new Set<string>()
  let verified = false
  for (const item of fixture.grants.cases) {
    const outcome = await replay(item)
    assert.equal(outcome.ok, item.expect.ok, item.name)
    if (!outcome.ok && item.expect.code !== undefined) {
      assert.equal(outcome.code, item.expect.code, item.name)
      codes.add(outcome.code)
    }
    if (outcome.ok) verified = true
  }
  assert.equal(verified, true, "at least one case verifies")
  for (const code of ["GRANT_AUDIENCE_MISMATCH", "GRANT_DIGEST_MISMATCH", "GRANT_EXPIRED", "GRANT_REPLAYED"]) {
    assert.ok(codes.has(code), `the recording proves ${code}`)
  }
})

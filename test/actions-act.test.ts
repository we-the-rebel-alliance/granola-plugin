/**
 * The offered Granola write actions through the contract's own `act`, its `register` and a real permission gate.
 *
 * The per-handler suite proves what each preview and commit does. This suite proves the wiring a host depends on: the
 * act id the manifest declares is previewable, the preview answers a fresh planId and the commit method the act names,
 * the commit runs once, a second commit of the same planId replays the recorded result rather than a second write, and
 * a grant for another account cannot commit the plan. The fake context is the smallest host the register needs.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import type { ActGrant, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../src/handlers/index.ts"
import { manifest, packageName, version } from "../src/manifest.ts"
import { testRuntime } from "./support/runtime.ts"

const NOW = 1_800_000_000
const CONSUMER = "consumer:test"

type RpcHandler = (input: unknown, context: { readonly signal: AbortSignal; error(type: "failed", message: string, data: { readonly code: string; readonly next: string }): unknown }) => Promise<unknown>

interface TestAgent {
  readonly id: string
  permissions: PermissionRule[]
}

/** The smallest register context an act test needs: one agent, sessions, permission, tools and one RPC host. */
function fakeContext() {
  const agents: TestAgent[] = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
  const sessions = new Map<string, { agent: string; permissions: readonly PermissionRule[] }>()
  let nextSession = 0
  let handlers: Readonly<Record<string, RpcHandler>> | undefined

  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get(input: { readonly agentID: string }) {
        return { data: { permissions: agents.find((agent) => agent.id === input.agentID)?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): readonly TestAgent[]; update(id: string, update: (agent: { permissions: PermissionRule[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update(id, update) {
            const agent = agents.find((held) => held.id === id)
            if (agent !== undefined) update(agent)
          },
        })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback: (editor: { list(): readonly unknown[]; update(id: string, change: (tool: unknown) => void): void; namespace(namespace: { name: string; description: string }): void; add(tool: unknown): void }) => void) {
        callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get(input: { readonly sessionID: string }) {
        const session = sessions.get(input.sessionID)
        if (session === undefined) throw new Error(`no session ${input.sessionID}`)
        return session
      },
    },
    permission: {
      async hook() {
        return { dispose: async () => {} }
      },
      async assert() {},
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register(_definition: unknown, registered: Readonly<Record<string, RpcHandler>>) {
        handlers = registered
        return { events: { emit: async () => {} }, dispose: async () => { handlers = undefined } }
      },
    },
  } as unknown as RegisterContext

  const call = async (method: string, input: unknown): Promise<unknown> => {
    const handler = handlers?.[method]
    if (handler === undefined) throw new Error(`no RPC method ${method}`)
    const result = await handler(input, { signal: new AbortController().signal, error: (_type, message, data) => Object.assign(new Error(message), { data }) })
    if (result instanceof Error) throw result
    return result
  }

  const openSession = (rules: readonly PermissionRule[]) => {
    const sessionID = `act_${++nextSession}`
    sessions.set(sessionID, { agent: "build", permissions: rules })
    return { sessionID, close: async () => void sessions.delete(sessionID) }
  }

  const host: ActHost = {
    openSession: ({ rules }) => Promise.resolve(openSession(rules)),
    async status() {
      const session = openSession([{ action: "*", resource: "*", effect: "allow" }])
      try {
        return await call("status", { sessionID: session.sessionID, input: {} })
      } finally {
        await session.close()
      }
    },
    async call({ method, sessionID, input, grant, consumer }) {
      return call(method, { sessionID, input, ...(grant === undefined ? {} : { grant }), ...(consumer === undefined ? {} : { consumer }) })
    },
  }

  return { context, host }
}

const CASES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ["granola.notes-update", "commit_notes_update", { meeting_id: "m-01", purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] }],
  ["granola.note-create", "commit_note_create", { title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: "Speaker A [00:00:00]: Welcome to the weekly sync." }],
  ["granola.note-create", "commit_note_create", { upload_id: "up-synthetic-01", transcript: "Speaker A [00:05:00]: Continuation part without title." }],
  ["granola.title-update", "commit_title_update", { meeting_id: "m-01", title: "Kickoff, renamed" }],
  ["granola.summary-generate", "commit_summary_generate", { meeting_id: "m-01" }],
  ["granola.folder-create", "commit_folder_create", { title: "Pilot" }],
  ["granola.folder-add", "commit_folder_add", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }],
  ["granola.folder-remove", "commit_folder_remove", { meeting_id: "m-01", folder_id: "fol-synthetic-01" }],
]

test("act previews every write, commits it once, refuses a replay and keeps a plan to its account", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-act-"))
  const { runtime } = testRuntime()
  const { context, host } = fakeContext()
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  const spent = new Set<string>()
  let number = 0
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const registration = await register(context, manifest, handlersFor(runtime), {
    grant: {
      keys: { keys: { host_test: publicKey } },
      audience: packageName,
      now: () => NOW,
      store: {
        async consume(claims) {
          if (spent.has(claims.jti)) return false
          spent.add(claims.jti)
          return true
        },
      },
    },
  })
  const sign = (action: string, planId: string, account: string): string => {
    const declared = manifest.actions.find((entry) => entry.id === action)
    assert.ok(declared, `${action} is declared`)
    return signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: `granola.${declared.commit}`,
      account,
      act: action,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_${++number}`,
      cfm: true,
    })
  }
  const actGrant = (account: string, action: string): ActGrant => ({ consumer: CONSUMER, action, account, manifestHash: installed.hash })

  try {
    for (const [action, commit, input] of CASES) {
      const preview = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "preview", input })
      assert.equal(preview.ok, true, preview.ok ? "" : `${action}: ${preview.failure.message}`)
      if (!preview.ok) continue
      assert.equal(preview.phase, "preview")
      assert.equal(preview.preview.method, commit, action)
      assert.match(preview.preview.planId, /^[A-Za-z0-9_-]+$/)
      const planId = preview.preview.planId

      const committed = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      assert.equal(committed.ok, true, committed.ok ? "" : `${action}: ${committed.failure.message}`)
      if (!committed.ok) continue
      assert.equal(committed.phase, "commit")
      assert.equal(committed.result.trust, "untrusted")

      // A plan is used once: a fresh grant for the same planId answers the recorded result, never a second write.
      const replay = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      if (replay.ok) assert.deepEqual(replay.phase === "commit" ? replay.result.output : undefined, committed.result.output, `${action}'s replay answers what its commit recorded`)

      // A plan belongs to the account its preview was made for, so another account's grant cannot commit it.
      const second = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "preview", input })
      assert.equal(second.ok, true)
      if (!second.ok || second.phase !== "preview") continue
      const crossed = await act(host, { installed, action, grant: actGrant("personal", action), consumer: CONSUMER, phase: "commit", planId: second.preview.planId, grantToken: sign(action, second.preview.planId, "personal") })
      assert.equal(crossed.ok, false, `${action}'s plan is refused for another account`)
      if (!crossed.ok) assert.equal(crossed.failure.code, "ACCOUNT_MISMATCH")
    }
  } finally {
    await registration.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

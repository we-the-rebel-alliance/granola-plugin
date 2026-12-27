/**
 * The export action end to end through the contract's own `register` and `act`: the preview mints a plan id, the
 * commit runs once, a second commit replays the recorded result, and a grant for another account cannot commit it. The
 * fake context is the smallest host the register needs; the handler runtime is the same one the other tests use.
 */
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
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
const ACTION = "granola.meetings.export"
const CONSUMER = "consumer:test"
const CAPABILITY = "granola.export_markdown"

interface RpcHandler {
  (input: unknown, context: { readonly signal: AbortSignal; error(type: "failed", message: string, data: { readonly code: string; readonly next: string }): unknown }): Promise<unknown>
}

interface TestAgent {
  readonly id: string
  permissions: PermissionRule[]
}

/** The smallest register context an action test needs: one agent, sessions, permission, tools and one RPC host. */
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
    const result = await handler(input, {
      signal: new AbortController().signal,
      error: (_type, message, data) => Object.assign(new Error(message), { data }),
    })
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

  return { context, host, call }
}

test("act previews and commits the export once, replays its recorded result, and keeps a plan to its account", async () => {
  const root = mkdtempSync(join(tmpdir(), "granola-action-"))
  const exportDirectory = join(root, "Granola")
  const { runtime } = testRuntime({ exportDirectory })
  const { context, host } = fakeContext()
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  const spent = new Set<string>()
  let grantNumber = 0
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
  const actGrant = (account: string): ActGrant => ({ consumer: CONSUMER, action: ACTION, account, manifestHash: installed.hash })
  const grantFor = (planId: string, account: string): string =>
    signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: CAPABILITY,
      account,
      act: ACTION,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_${++grantNumber}`,
      cfm: true,
    })

  try {
    const preview = await act(host, {
      installed,
      action: ACTION,
      grant: actGrant("work"),
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_ids: ["m-01"], content: "notes" },
    })
    assert.equal(preview.ok, true, preview.ok ? "" : preview.failure.message)
    if (!preview.ok) return
    assert.equal(preview.phase, "preview")
    assert.equal(preview.preview.method, "export_markdown")
    assert.match(preview.preview.planId, /^[A-Za-z0-9_-]+$/)
    const shown = preview.preview.output as { path: string; meeting_ids: string[]; content: string; overwrite: boolean }
    assert.equal(shown.path.startsWith(exportDirectory), true)
    assert.deepEqual(shown.meeting_ids, ["m-01"])
    assert.equal(shown.content, "notes")
    assert.equal(shown.overwrite, false)
    assert.equal(existsSync(shown.path), false, "the preview writes nothing")

    const committed = await act(host, {
      installed,
      action: ACTION,
      grant: actGrant("work"),
      consumer: CONSUMER,
      phase: "commit",
      planId: preview.preview.planId,
      grantToken: grantFor(preview.preview.planId, "work"),
    })
    assert.equal(committed.ok, true, committed.ok ? "" : committed.failure.message)
    if (!committed.ok) return
    assert.equal(committed.phase, "commit")
    assert.equal(committed.result.trust, "untrusted")
    const output = committed.result.output as { path: string; bytes: number; sha256: string }
    assert.equal(output.path, shown.path)
    assert.equal(existsSync(output.path), true)
    assert.match(output.sha256, /^[0-9a-f]{64}$/)

    // Contract 0.6.0 makes a commit idempotent: the same plan answers the result it recorded, and the handler never
    // runs a second time.
    const replay = await act(host, {
      installed,
      action: ACTION,
      grant: actGrant("work"),
      consumer: CONSUMER,
      phase: "commit",
      planId: preview.preview.planId,
      grantToken: grantFor(preview.preview.planId, "work"),
    })
    assert.equal(replay.ok, true, replay.ok ? "" : replay.failure.message)
    if (!replay.ok) return
    assert.equal(replay.phase, "commit")
    assert.deepEqual(replay.result.output, output, "the replay answers the result the commit recorded")

    const other = await act(host, {
      installed,
      action: ACTION,
      grant: actGrant("work"),
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_ids: ["m-01"], content: "notes", path: "second.md" },
    })
    assert.equal(other.ok, true, other.ok ? "" : other.failure.message)
    if (!other.ok || other.phase !== "preview") return
    const crossed = await act(host, {
      installed,
      action: ACTION,
      grant: actGrant("personal"),
      consumer: CONSUMER,
      phase: "commit",
      planId: other.preview.planId,
      grantToken: grantFor(other.preview.planId, "personal"),
    })
    assert.equal(crossed.ok, false)
    if (!crossed.ok) assert.equal(crossed.failure.code, "ACCOUNT_MISMATCH")
  } finally {
    await registration.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

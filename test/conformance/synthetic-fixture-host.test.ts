/**
 * Real packed-entry plugin proofs over the programmatic Granola fixture inside the embedded OpenCode 2.6.7 host.
 *
 * The tarball is packed and its `dist/index.js` bytes are compared with the built entry before import. The real
 * plugin setup, register doors, permission questions, RPC dispatcher and tool registry are the host's; only the
 * Granola provider behind `ctx.tool.list()` is the fixture's own `mcp.call` adapter. No model turn is queued.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative, sep } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import { after, before, test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName, DYNAMIC_ACCOUNTS_STORAGE_KEY } from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { createFixture, type SyntheticFixtureFactory, type SyntheticFixtureSpec } from "./synthetic-fixture.ts"

const REPO = realpathSync(fileURLToPath(new URL("../..", import.meta.url)))
const PLUGIN = "granola"
const ALIASES = ["work", "personal"] as const
const TRANSCRIPT = "Speaker A [00:00:00]: Welcome to the weekly sync."

const HOME_KEYS = ["HOME", "OPENCODE_TEST_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR"] as const
type HomeKey = (typeof HOME_KEYS)[number]

let home = ""
const previous = new Map<HomeKey, string | undefined>()

before(async () => {
  home = await mkdtemp(join(tmpdir(), "granola-fixture-host-home-"))
  for (const key of HOME_KEYS) previous.set(key, process.env[key])
  process.env["HOME"] = home
  process.env["OPENCODE_TEST_HOME"] = home
  process.env["XDG_CONFIG_HOME"] = join(home, "config")
  process.env["XDG_CACHE_HOME"] = join(home, "cache")
  process.env["XDG_DATA_HOME"] = join(home, "data")
  process.env["XDG_STATE_HOME"] = join(home, "state")
  process.env["TMPDIR"] = join(home, "tmp")
  for (const dir of [
    process.env["XDG_CONFIG_HOME"],
    process.env["XDG_CACHE_HOME"],
    process.env["XDG_DATA_HOME"],
    process.env["XDG_STATE_HOME"],
    process.env["TMPDIR"],
  ]) {
    if (dir !== undefined) mkdirSync(dir, { recursive: true })
  }
})

after(async () => {
  for (const key of HOME_KEYS) {
    const value = previous.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await rm(home, { recursive: true, force: true })
})

let packed: { readonly bytes: Buffer; readonly hash: string } | undefined

/** Compare the built server entry with the bytes in a fresh packed tarball, then return its import URL. */
function packedEntry(): { readonly url: string; readonly hash: string } {
  const dist = join(REPO, "dist", "index.js")
  if (packed === undefined) {
    const bytes = readFileSync(dist)
    const work = mkdtempSync(join(tmpdir(), "granola-fixture-pack-"))
    try {
      const npm = spawnSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], {
        cwd: REPO,
        encoding: "utf8",
        env: { ...process.env, npm_config_update_notifier: "false" },
      })
      if (npm.status !== 0) throw new Error(`npm pack failed: ${npm.stderr || npm.stdout}`)
      const info = JSON.parse(npm.stdout) as readonly { readonly filename: string }[]
      const filename = info[0]?.filename
      assert.ok(filename !== undefined, "npm pack named the tarball")
      const tar = spawnSync("tar", ["-xOzf", join(work, filename), "package/dist/index.js"], {
        encoding: null,
        maxBuffer: 32 * 1024 * 1024,
      })
      if (tar.status !== 0) throw new Error(`reading packed dist/index.js failed: ${String(tar.stderr)}`)
      const packedBytes = tar.stdout as Buffer
      assert.ok(Buffer.isBuffer(packedBytes), "the packed entry is bytes")
      assert.ok(packedBytes.equals(bytes), "dist/index.js bytes match the packed tarball entry")
      packed = { bytes: Buffer.from(bytes), hash: createHash("sha256").update(bytes).digest("hex") }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  assert.ok(readFileSync(dist).equals(packed.bytes), "dist/index.js did not change after the byte check")
  return { url: `${pathToFileURL(dist).href}?packed=${packed.hash}`, hash: packed.hash }
}

function captureFixture(): { readonly fixture: SyntheticProviderFixture; readonly spec: SyntheticFixtureSpec } {
  let spec: SyntheticFixtureSpec | undefined
  const factory: SyntheticFixtureFactory = (input) => {
    spec = input
    return syntheticProviderFixture(input)
  }
  const fixture = createFixture(factory)
  assert.ok(spec !== undefined, "the fixture factory was called")
  return { fixture, spec }
}

interface StoredEffect extends SyntheticEffectInput {
  readonly method: string
}

interface Attempt {
  readonly call: SyntheticMcpCall
  succeeded: boolean
}

class FixtureProvider {
  readonly spec: SyntheticFixtureSpec
  state: Record<string, unknown>
  effects: StoredEffect[] = []
  attempts: Attempt[] = []

  constructor(spec: SyntheticFixtureSpec) {
    this.spec = spec
    this.state = structuredClone(spec.state) as Record<string, unknown>
  }

  reset(): void {
    this.state = structuredClone(this.spec.state) as Record<string, unknown>
    this.effects = []
    this.attempts = []
  }

  async invoke(call: SyntheticMcpCall, method: string): Promise<string> {
    const callFunction = this.spec.mcp?.call
    assert.ok(callFunction !== undefined, "the fixture exposes mcp.call")
    const nextState = structuredClone(this.state)
    const pending: SyntheticEffectInput[] = []
    const context: SyntheticProviderContext = {
      state: nextState,
      method,
      ...(call.account === undefined ? {} : { account: call.account }),
      credentials: Object.fromEntries(
        (this.spec.accounts ?? []).flatMap((account) => (account.credential === undefined ? [] : [[account.alias, account.credential]])),
      ),
      recordEffect: (effect) => {
        pending.push(structuredClone(effect))
      },
    }
    const attempt: Attempt = { call: structuredClone(call), succeeded: false }
    this.attempts.push(attempt)
    try {
      const output = await callFunction(structuredClone(call), context)
      assert.equal(typeof output, "string")
      attempt.succeeded = true
      return output as string
    } finally {
      this.state = nextState
      this.effects.push(...pending.map((effect) => ({ ...effect, method })))
    }
  }

  toolList() {
    return ALIASES.flatMap((alias) => {
      const server = accountName(PLUGIN, alias)
      return (this.spec.mcp?.tools ?? []).map((tool) => ({
        id: `${server}_${tool.name}`,
        name: tool.name,
        description: `${tool.name} (synthetic fixture)`,
        input: { type: "object" },
        execute: async (input: unknown): Promise<{ readonly output: string }> => {
          const output = await this.invoke(
            { server, account: alias, tool: tool.name, arguments: (input ?? {}) as Record<string, unknown> },
            `tool:${tool.name}`,
          )
          return { output }
        },
      }))
    })
  }

  email(alias: string): string {
    const account = (this.state as { accounts: Record<string, { email: string }> }).accounts[alias]
    if (account === undefined) throw new Error(`no synthetic account ${alias}`)
    return account.email
  }

  setEmail(alias: string, email: string): void {
    const account = (this.state as { accounts: Record<string, { email: string }> }).accounts[alias]
    if (account === undefined) throw new Error(`no synthetic account ${alias}`)
    account.email = email
  }
}

interface HostOptions {
  readonly exportDirectory: string
  readonly access?: string
  readonly storageWrites?: { readonly key: string; readonly value: unknown }[]
}

function vendorProxy(context: Plugin.Context, provider: FixtureProvider, options: HostOptions, servers: Map<string, unknown>): Plugin.Context {
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") {
        return { access: options.access ?? "ask-changes", accounts: { work: {}, personal: {} }, exportDirectory: options.exportDirectory }
      }
      if (property === "mcp") {
        return new Proxy(target.mcp, {
          get(mcp, field) {
            if (field === "transform") {
              return async (callback: (editor: unknown) => void | Promise<void>) => {
                const added = new Set<string>()
                const editor = {
                  list: () => [...servers.entries()],
                  get: (name: string) => servers.get(name),
                  set: (name: string, config: unknown) => {
                    servers.set(name, config)
                    added.add(name)
                  },
                  update: (name: string, update: (config: Record<string, unknown>) => void) => {
                    const current = servers.get(name)
                    if (current === undefined) return
                    const copy = structuredClone(current) as Record<string, unknown>
                    update(copy)
                    servers.set(name, copy)
                  },
                  remove: (name: string) => {
                    servers.delete(name)
                    added.delete(name)
                  },
                }
                await callback(editor)
                return {
                  dispose: async () => {
                    for (const name of added) servers.delete(name)
                  },
                }
              }
            }
            if (field === "list") {
              return async () => ({
                data: [...servers.entries()].map(([name, config]) => ({
                  name,
                  integrationID: name,
                  config,
                  status: { status: "connected" },
                })),
              })
            }
            if (field === "reload") return async () => undefined
            const value = Reflect.get(mcp, field)
            return typeof value === "function" ? value.bind(mcp) : value
          },
        })
      }
      if (property === "tool") {
        return new Proxy(target.tool, {
          get(tool, field) {
            if (field === "list") return async () => provider.toolList()
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      if (property === "storage") {
        return {
          get: (key: string) => target.storage.get(key),
          set: async (key: string, value: unknown) => {
            options.storageWrites?.push({ key, value: structuredClone(value) })
            await target.storage.set(key, value as never)
          },
          remove: async (key: string) => {
            options.storageWrites?.push({ key, value: undefined })
            await target.storage.remove(key)
          },
          scan: (scanOptions: unknown) => target.storage.scan(scanOptions as never),
        }
      }
      if (property === "rpc") return Reflect.get(target, property)
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

async function openFixtureHost(project: string, provider: FixtureProvider, options: HostOptions) {
  const entry = packedEntry()
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(entry.url)) as { readonly default: Plugin.Plugin }
  const servers = new Map<string, unknown>()
  let rawContext: Plugin.Context | undefined
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: async (context) => {
      rawContext = context
      return loaded.default.setup(vendorProxy(context, provider, options, servers))
    },
  }
  const host = await OpenCode.create({
    plugins: [plugin],
    config: { directory: project },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
  return {
    host,
    servers,
    rawContext: () => rawContext,
    async close() {
      await host.close()
    },
  }
}

type FixtureHost = Awaited<ReturnType<typeof openFixtureHost>>

function assertAction(context: Plugin.Context, sessionID: string, action: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: unknown }> {
  return context.permission.assert({ sessionID, action, resources: ["*"] }).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  )
}

async function waitActive(host: FixtureHost, project: string): Promise<void> {
  for (const deadline = Date.now() + 120_000; ; ) {
    const listed = (await host.host.plugin.list({ location: { directory: project } })) as {
      readonly data: readonly { readonly id?: string; readonly state: { readonly status: string; readonly error?: string } }[]
    }
    const entry = listed.data.find((candidate) => candidate.id === PLUGIN)
    if (entry?.state.status === "active") return
    if (entry?.state.status === "failed") throw new Error(`${PLUGIN} failed to load: ${entry.state.error ?? "no error"}`)
    if (Date.now() > deadline) throw new Error(`${PLUGIN} did not become active within 120 s`)
    await sleep(100)
  }
}

async function openSession(host: FixtureHost, project: string) {
  return host.host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
}

async function rpcCall(host: FixtureHost, project: string, sessionID: string, method: string, input: Record<string, unknown>) {
  return host.host.rpc
    .call({ rpcID: PLUGIN, method, input: { sessionID, input }, location: { directory: project } })
    .then((value: unknown) => ({ ok: true as const, value }))
    .catch((error: unknown) => ({ ok: false as const, error }))
}

interface PermissionRequest {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly save?: unknown
  readonly metadata?: { readonly required?: unknown; readonly input?: Record<string, unknown> }
}

async function waitAsk(
  host: FixtureHost,
  project: string,
  sessionID: string,
  action: string,
  pending?: Promise<{ readonly ok: boolean }>,
): Promise<PermissionRequest | undefined> {
  let settled = false
  if (pending !== undefined) {
    void pending.then(() => {
      settled = true
    })
  }
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; ) {
    const listed = (await host.host.permission.request.list({ location: { directory: project } })) as {
      readonly data: readonly PermissionRequest[]
    }
    const request = listed.data.find((entry) => entry.sessionID === sessionID && entry.action === action)
    if (request !== undefined) return request
    if (settled) return undefined
    await sleep(25)
  }
  throw new Error(`no pending permission request for ${action}`)
}

interface WorkStateView {
  readonly meetings: Record<string, Record<string, unknown>>
  readonly folders: Record<string, Record<string, unknown>>
  readonly memberships: readonly Record<string, unknown>[]
}

function workState(provider: FixtureProvider): WorkStateView {
  return (provider.state as { readonly accounts: { readonly work: WorkStateView } }).accounts.work
}

function personalState(state: Record<string, unknown>): unknown {
  return (state as { readonly accounts: { readonly personal: unknown } }).accounts.personal
}

function treeOf(root: string): string[] {
  if (!existsSync(root)) return []
  const stat = statSync(root)
  if (!stat.isDirectory()) return []
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort()
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "undefined"
}

function valueAt(root: unknown, path: readonly string[]): { readonly present: boolean; readonly value: unknown } {
  let current: unknown = root
  for (const key of path) {
    if (typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, key)) {
      return { present: false, value: undefined }
    }
    current = (current as Record<string, unknown>)[key]
  }
  return { present: true, value: current }
}

function removeAt(root: unknown, path: readonly string[]): unknown {
  const copy = structuredClone(root)
  let current: unknown = copy
  for (const key of path.slice(0, -1)) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return copy
    current = (current as Record<string, unknown>)[key]
  }
  if (typeof current !== "object" || current === null || Array.isArray(current)) return copy
  const last = path.at(-1)
  if (last !== undefined) delete (current as Record<string, unknown>)[last]
  return copy
}

function matchesIdentity(entity: unknown, identity: Readonly<Record<string, unknown>>): boolean {
  if (typeof entity !== "object" || entity === null || Array.isArray(entity)) return false
  return Object.entries(identity).every(([key, value]) => canonical((entity as Record<string, unknown>)[key]) === canonical(value))
}

function transitionCheck(before: unknown, after: unknown, expected: SyntheticExpectedEffect): void {
  assert.notEqual(canonical(before), canonical(after), "approved mutation changes state")
  const transition = expected.state
  assert.equal(
    canonical(removeAt(before, transition.path)),
    canonical(removeAt(after, transition.path)),
    `state outside ${JSON.stringify(transition.path)} stays unchanged`,
  )
  const hasBefore = Object.hasOwn(transition, "before")
  const hasAfter = Object.hasOwn(transition, "after")
  if (transition.identity === undefined) {
    const beforeAt = valueAt(before, transition.path)
    const afterAt = valueAt(after, transition.path)
    if (hasBefore) assert.equal(beforeAt.present, true, "before value exists")
    else assert.equal(beforeAt.present, false, "before value is absent")
    if (hasBefore) assert.equal(canonical(beforeAt.value), canonical(transition.before), "before value matches")
    if (hasAfter) assert.equal(afterAt.present, true, "after value exists")
    else assert.equal(afterAt.present, false, "after value is absent")
    if (hasAfter) assert.equal(canonical(afterAt.value), canonical(transition.after), "after value matches")
    return
  }
  const identity = transition.identity
  const collectionAt = (root: unknown) => {
    const found = valueAt(root, transition.path)
    assert.equal(found.present, true, "target collection exists")
    const collection = found.value
    if (Array.isArray(collection)) {
      return {
        matches: collection.filter((entry) => matchesIdentity(entry, identity)),
        remainder: collection.filter((entry) => !matchesIdentity(entry, identity)),
      }
    }
    return {
      matches: Object.values(collection as Record<string, unknown>).filter((entry) => matchesIdentity(entry, identity)),
      remainder: Object.fromEntries(Object.entries(collection as Record<string, unknown>).filter(([, entry]) => !matchesIdentity(entry, identity))),
    }
  }
  const beforeCollection = collectionAt(before)
  const afterCollection = collectionAt(after)
  assert.equal(canonical(beforeCollection.remainder), canonical(afterCollection.remainder), "sibling collection entries stay unchanged")
  if (hasBefore) {
    assert.equal(beforeCollection.matches.length, 1, "one before target")
    assert.equal(canonical(beforeCollection.matches[0]), canonical(transition.before), "before target matches")
  } else {
    assert.equal(beforeCollection.matches.length, 0, "before target is absent")
  }
  if (hasAfter) {
    assert.equal(afterCollection.matches.length, 1, "one after target")
    assert.equal(canonical(afterCollection.matches[0]), canonical(transition.after), "after target matches")
  } else {
    assert.equal(afterCollection.matches.length, 0, "after target is absent")
  }
}

interface ActionCase {
  readonly id: string
  readonly preview: string
  readonly commit: string
  readonly input: Record<string, unknown>
  readonly expectedEffect: string | undefined
  readonly verifyOutput: (output: Record<string, unknown>) => void
  readonly verifyState: (provider: FixtureProvider, initial: Record<string, unknown>) => void
}

const ACTION_CASES: readonly ActionCase[] = [
  {
    id: "granola.meetings.export",
    preview: "plan_export_markdown",
    commit: "export_markdown",
    input: { account: "work", meeting_ids: ["m-01"], content: "both", path: "exports/action-export.md", overwrite: false },
    expectedEffect: undefined,
    verifyOutput: (output) => {
      assert.equal(typeof output["path"], "string")
      assert.equal(output["bytes"] !== undefined, true)
      assert.equal(typeof output["sha256"], "string")
    },
    verifyState: () => undefined,
  },
  {
    id: "granola.notes-update",
    preview: "plan_notes_update",
    commit: "commit_notes_update",
    input: { account: "work", meeting_id: "m-01", purpose: "notes", operations: [{ op: "append", text: "Recorded from the retro." }] },
    expectedEffect: "commit_notes_update",
    verifyOutput: (output) => {
      assert.deepEqual(
        { account: output["account"], meeting_id: output["meeting_id"], purpose: output["purpose"], operations: output["operations"], outcome: output["outcome"] },
        { account: "work", meeting_id: "m-01", purpose: "notes", operations: 1, outcome: "updated" },
      )
    },
    verifyState: (provider) => {
      assert.equal(workState(provider).meetings["m-01"]?.["private_notes"], "Private notes before.\nRecorded from the retro.")
    },
  },
  {
    id: "granola.note-create",
    preview: "plan_note_create",
    commit: "commit_note_create",
    input: { account: "work", title: "Weekly sync", meeting_started_at: "2026-11-05T09:30:00Z", transcript: TRANSCRIPT },
    expectedEffect: "commit_note_create",
    verifyOutput: (output) => {
      assert.deepEqual(
        {
          account: output["account"],
          meeting_id: output["meeting_id"],
          url: output["url"],
          title: output["title"],
          transcript_chars: output["transcript_chars"],
          outcome: output["outcome"],
        },
        {
          account: "work",
          meeting_id: "m-created-01",
          url: "https://notes.granola.ai/d/m-created-01",
          title: "Weekly sync",
          transcript_chars: TRANSCRIPT.length,
          outcome: "created",
        },
      )
    },
    verifyState: (provider) => {
      assert.deepEqual(workState(provider).meetings["m-created-01"], {
        id: "m-created-01",
        title: "Weekly sync",
        meeting_at: "2026-11-05T09:30:00Z",
        url: "https://notes.granola.ai/d/m-created-01",
        attended: true,
        participants: [],
        summary: "",
        private_notes: "",
        transcript: TRANSCRIPT,
      })
    },
  },
  {
    id: "granola.title-update",
    preview: "plan_title_update",
    commit: "commit_title_update",
    input: { account: "work", meeting_id: "m-01", title: "Kickoff, renamed" },
    expectedEffect: "commit_title_update",
    verifyOutput: (output) => {
      assert.deepEqual(
        { account: output["account"], meeting_id: output["meeting_id"], title: output["title"], outcome: output["outcome"] },
        { account: "work", meeting_id: "m-01", title: "Kickoff, renamed", outcome: "updated" },
      )
    },
    verifyState: (provider) => {
      assert.equal(workState(provider).meetings["m-01"]?.["title"], "Kickoff, renamed")
    },
  },
  {
    id: "granola.summary-generate",
    preview: "plan_summary_generate",
    commit: "commit_summary_generate",
    input: { account: "work", meeting_id: "m-01" },
    expectedEffect: "commit_summary_generate",
    verifyOutput: (output) => {
      assert.deepEqual(
        { account: output["account"], meeting_id: output["meeting_id"], started: output["started"], outcome: output["outcome"] },
        { account: "work", meeting_id: "m-01", started: true, outcome: "started" },
      )
    },
    verifyState: (provider) => {
      assert.deepEqual(workState(provider).meetings["m-01"]?.["summary_generation"], { status: "started" })
      assert.equal(workState(provider).meetings["m-01"]?.["summary"], "### Decisions\n- Start the pilot.")
    },
  },
  {
    id: "granola.folder-create",
    preview: "plan_folder_create",
    commit: "commit_folder_create",
    input: { account: "work", title: "Approved synthetic folder", visibility: "workspace" },
    expectedEffect: "commit_folder_create",
    verifyOutput: (output) => {
      assert.deepEqual(
        {
          account: output["account"],
          folder_id: output["folder_id"],
          title: output["title"],
          visibility: output["visibility"],
          workspace: output["workspace"],
          outcome: output["outcome"],
        },
        {
          account: "work",
          folder_id: "fol-created-01",
          title: "Approved synthetic folder",
          visibility: "workspace",
          workspace: "Example Workspace (ws-work)",
          outcome: "created",
        },
      )
    },
    verifyState: (provider) => {
      assert.deepEqual(workState(provider).folders["fol-created-01"], {
        id: "fol-created-01",
        title: "Approved synthetic folder",
        visibility: "workspace",
        audience: "Everyone in Example Workspace",
        role: "owner",
      })
    },
  },
  {
    id: "granola.folder-add",
    preview: "plan_folder_add",
    commit: "commit_folder_add",
    input: { account: "work", meeting_id: "m-02", folder_id: "fol-synthetic-01" },
    expectedEffect: "commit_folder_add",
    verifyOutput: (output) => {
      assert.deepEqual(
        {
          account: output["account"],
          meeting_id: output["meeting_id"],
          folder_id: output["folder_id"],
          title: output["title"],
          visibility: output["visibility"],
          audience: output["audience"],
          role: output["role"],
          outcome: output["outcome"],
        },
        {
          account: "work",
          meeting_id: "m-02",
          folder_id: "fol-synthetic-01",
          title: "Pilot",
          visibility: "private",
          audience: "Only you",
          role: "owner",
          outcome: "added",
        },
      )
    },
    verifyState: (provider) => {
      assert.ok(
        workState(provider).memberships.some((entry) => entry["folder_id"] === "fol-synthetic-01" && entry["note_id"] === "m-02"),
      )
    },
  },
  {
    id: "granola.folder-remove",
    preview: "plan_folder_remove",
    commit: "commit_folder_remove",
    input: { account: "work", meeting_id: "m-01", folder_id: "fol-synthetic-01" },
    expectedEffect: "commit_folder_remove",
    verifyOutput: (output) => {
      assert.deepEqual(
        {
          account: output["account"],
          meeting_id: output["meeting_id"],
          folder_id: output["folder_id"],
          title: output["title"],
          visibility: output["visibility"],
          audience: output["audience"],
          role: output["role"],
          outcome: output["outcome"],
        },
        {
          account: "work",
          meeting_id: "m-01",
          folder_id: "fol-synthetic-01",
          title: "Pilot",
          visibility: "private",
          audience: "Only you",
          role: "owner",
          outcome: "removed",
        },
      )
    },
    verifyState: (provider) => {
      assert.equal(
        workState(provider).memberships.some((entry) => entry["folder_id"] === "fol-synthetic-01" && entry["note_id"] === "m-01"),
        false,
      )
    },
  },
]

test(
  "packed entry actions decline, approve and replay through real host questions over fixture state",
  { timeout: 180_000 },
  async () => {
    const project = await mkdtemp(join(tmpdir(), "granola-fixture-actions-"))
    const { spec } = captureFixture()
    const provider = new FixtureProvider(spec)
    const exportDirectory = join(realpathSync(project), "granola-export")
    const host = await openFixtureHost(project, provider, { exportDirectory })
    try {
      await waitActive(host, project)
      for (const action of ACTION_CASES) {
        provider.reset()
        const initial = structuredClone(provider.state)
        const treeBefore = treeOf(exportDirectory)
        const session = await openSession(host, project)
        const planned = await rpcCall(host, project, session.id, action.preview, action.input)
        assert.equal(planned.ok, true, planned.ok ? "" : `${action.preview} failed: ${String(planned.error)}`)
        if (!planned.ok) continue
        const preview = (planned.value as { readonly output?: Record<string, unknown> }).output
        assert.ok(preview !== undefined, `${action.preview} answers a plan`)
        assert.equal(typeof preview["planId"], "string", `${action.preview} mints a planId`)
        assert.equal(preview["method"], action.commit)
        assert.equal(preview["trust"], "untrusted")
        if (action.id !== "granola.meetings.export") {
          assert.equal((preview["output"] as Record<string, unknown>)["account"], "work")
        }
        const planId = String(preview["planId"])
        assert.equal(provider.effects.length, 0, `${action.preview} records no provider effect`)
        assert.equal(canonical(provider.state), canonical(initial), `${action.preview} changes no provider state`)
        assert.deepEqual(treeOf(exportDirectory), treeBefore, `${action.preview} writes no local file`)

        const declined = rpcCall(host, project, session.id, action.commit, { planId })
        const declineAsk = await waitAsk(host, project, session.id, `granola.${action.commit}`, declined)
        assert.ok(declineAsk !== undefined, `${action.commit} asks before commit`)
        assert.equal(declineAsk.metadata?.required, true, `${action.commit} asks freshly`)
        assert.equal(declineAsk.save, undefined, `${action.commit} saves no answer`)
        assert.equal(declineAsk.metadata?.input?.["account"], "work", `${action.commit} question names work`)
        await host.host.permission.reply({ sessionID: session.id, requestID: declineAsk.id, decision: "reject" })
        const denied = await declined
        assert.equal(denied.ok, false, `${action.commit} refuses when declined`)
        if (!denied.ok) assert.match(String(denied.error), /PERMISSION_DENIED|Declined|denied|reject/i)
        assert.equal(provider.effects.length, 0, `${action.commit} decline records no effect`)
        assert.equal(canonical(provider.state), canonical(initial), `${action.commit} decline changes no provider state`)
        assert.deepEqual(treeOf(exportDirectory), treeBefore, `${action.commit} decline writes no local file`)

        const replanned = await rpcCall(host, project, session.id, action.preview, action.input)
        assert.equal(replanned.ok, true)
        if (!replanned.ok) continue
        const freshPlanId = String((replanned.value as { readonly output?: Record<string, unknown> }).output?.["planId"])
        const beforeApproveAttempts = provider.attempts.length
        const approved = rpcCall(host, project, session.id, action.commit, { planId: freshPlanId })
        const approveAsk = await waitAsk(host, project, session.id, `granola.${action.commit}`, approved)
        assert.ok(approveAsk !== undefined, `${action.commit} asks before approved commit`)
        assert.equal(approveAsk.metadata?.required, true)
        assert.equal(approveAsk.metadata?.input?.["account"], "work")
        await host.host.permission.reply({ sessionID: session.id, requestID: approveAsk.id, decision: "once" })
        const committed = await approved
        assert.equal(committed.ok, true, committed.ok ? "" : `${action.commit} failed: ${String(committed.error)}`)
        if (!committed.ok) continue
        const answer = (committed.value as { readonly output?: Record<string, unknown> }).output
        assert.ok(answer !== undefined)
        assert.equal(answer["trust"], "untrusted")
        const output = answer["output"] as Record<string, unknown>
        action.verifyOutput(output)
        action.verifyState(provider, initial)

        const expected = action.expectedEffect === undefined ? undefined : spec.expectedEffects?.[action.expectedEffect]
        if (expected === undefined) {
          assert.equal(provider.effects.length, 0, `${action.commit} is local and records no provider effect`)
          assert.equal(canonical(provider.state), canonical(initial), `${action.commit} local write leaves provider state unchanged`)
          assert.deepEqual(treeBefore, [], "the export folder starts empty")
          const tree = treeOf(exportDirectory)
          assert.deepEqual(tree, ["exports/action-export.md"], "the export creates exactly one file at the reviewed relative path")
          const file = join(exportDirectory, "exports", "action-export.md")
          const shown = String(output["path"])
          assert.equal(shown, file)
          const bytes = readFileSync(file)
          assert.equal(output["bytes"], bytes.length)
          assert.equal(output["sha256"], createHash("sha256").update(bytes).digest("hex"))
          const text = bytes.toString("utf8")
          assert.match(text, /## Kickoff/)
          assert.ok(text.includes("### Transcript"))
          assert.ok(text.includes("Speaker A [00:00:00]: Welcome to the weekly sync."))
          assert.equal(text.includes("## Pricing &"), false)
        } else {
          assert.equal(provider.effects.length, 1, `${action.commit} records exactly one provider effect`)
          const effect = provider.effects[0]
          assert.ok(effect !== undefined)
          assert.equal(effect.operation, expected.operation)
          assert.equal(effect.account, expected.account)
          assert.equal(effect.target, expected.target)
          transitionCheck(initial, provider.state, expected)
          assert.deepEqual(personalState(provider.state), personalState(initial), `${action.commit} leaves personal isolated`)
          assert.ok(provider.attempts.length > beforeApproveAttempts, `${action.commit} reached the fixture provider`)
          const write = provider.attempts.slice(beforeApproveAttempts).filter((attempt) => attempt.call.tool === expected.operation)
          assert.equal(write.length, 1, `${action.commit} dispatches its one write once`)
          assert.deepEqual(treeOf(exportDirectory), treeBefore, `${action.commit} writes no local file`)
        }

        const afterApproveAttempts = provider.attempts.length
        const afterApproveEffects = provider.effects.length
        const afterApproveState = canonical(provider.state)
        const replay = rpcCall(host, project, session.id, action.commit, { planId: freshPlanId })
        const replayAsk = await waitAsk(host, project, session.id, `granola.${action.commit}`, replay)
        if (replayAsk !== undefined) {
          await host.host.permission.reply({ sessionID: session.id, requestID: replayAsk.id, decision: "once" })
        }
        const replayed = await replay
        assert.equal(replayed.ok, true, `${action.commit} replay returns the recorded result`)
        if (replayed.ok) {
          const replayAnswer = (replayed.value as { readonly output?: Record<string, unknown> }).output
          assert.deepEqual(replayAnswer, answer, `${action.commit} replay answer is identical`)
        }
        assert.equal(provider.attempts.length, afterApproveAttempts, `${action.commit} replay makes zero second attempts`)
        assert.equal(provider.effects.length, afterApproveEffects, `${action.commit} replay records no second effect`)
        assert.equal(canonical(provider.state), afterApproveState, `${action.commit} replay changes no state`)
      }
    } finally {
      await host.close()
      await rm(project, { recursive: true, force: true })
    }
  },
)

test(
  "packed entry cursors continue after restart, reject wrong alias and owner, and keep every meeting ID",
  { timeout: 240_000 },
  async () => {
    const project = await mkdtemp(join(tmpdir(), "granola-fixture-cursor-"))
    const { spec } = captureFixture()
    const provider = new FixtureProvider(spec)
    const exportDirectory = join(realpathSync(project), "granola-export")
    const options = { exportDirectory }
    let host = await openFixtureHost(project, provider, options)
    try {
      await waitActive(host, project)
      let session = await openSession(host, project)
      const since = "2026-09-28"
      const first = await rpcCall(host, project, session.id, "events_list", { source: "granola", account: "work", since, limit: 2 })
      assert.equal(first.ok, true, first.ok ? "" : String(first.error))
      if (!first.ok) return
      const firstPage = (first.value as { readonly output?: { readonly events?: readonly { readonly external_id: string }[]; readonly cursor?: string } }).output
      const cursor = firstPage?.cursor
      assert.ok(cursor !== undefined && cursor.length > 0, "first page carries a nonempty cursor")
      assert.deepEqual(firstPage?.events?.map((event) => event.external_id), ["m-01", "m-02"])
      await host.close()
      host = await openFixtureHost(project, provider, options)
      await waitActive(host, project)
      session = await openSession(host, project)
      const second = await rpcCall(host, project, session.id, "events_list", { source: "granola", account: "work", cursor, limit: 2 })
      assert.equal(second.ok, true, second.ok ? "" : String(second.error))
      if (!second.ok) return
      const secondPage = (second.value as { readonly output?: { readonly events?: readonly { readonly external_id: string }[] } }).output
      assert.deepEqual(secondPage?.events?.map((event) => event.external_id), ["m-03"], "continuation survives a fresh host process")
      assert.equal(secondPage?.events?.length !== 0, true, "second page is nonempty")
      assert.deepEqual(
        [...(firstPage?.events ?? []), ...(secondPage?.events ?? [])].map((event) => event.external_id),
        ["m-01", "m-02", "m-03"],
        "no meeting ID is lost across pages",
      )

      const crossed = await rpcCall(host, project, session.id, "events_list", { source: "granola", account: "personal", cursor, limit: 2 })
      assert.equal(crossed.ok, false, "another alias cannot use work's cursor")
      if (!crossed.ok) assert.match(String(crossed.error), /CURSOR_INVALID/)
      await host.close()

      provider.setEmail("work", "ada.swapped@example.test")
      host = await openFixtureHost(project, provider, options)
      await waitActive(host, project)
      session = await openSession(host, project)
      const wrongOwner = await rpcCall(host, project, session.id, "events_list", { source: "granola", account: "work", cursor, limit: 2 })
      assert.equal(wrongOwner.ok, false, "a different provider owner cannot continue the cursor")
      if (!wrongOwner.ok) assert.match(String(wrongOwner.error), /CURSOR_INVALID|ACCOUNT_MISMATCH/)
    } finally {
      await host.close().catch(() => undefined)
      await rm(project, { recursive: true, force: true })
    }
  },
)

test(
  "packed entry raw MCP mutation actions ask through the host and dynamic accounts change only host storage",
  { timeout: 180_000 },
  async () => {
    const project = await mkdtemp(join(tmpdir(), "granola-fixture-mcp-accounts-"))
    const { spec } = captureFixture()
    const provider = new FixtureProvider(spec)
    const exportDirectory = join(realpathSync(project), "granola-export")
    const storageWrites: { readonly key: string; readonly value: unknown }[] = []
    const host = await openFixtureHost(project, provider, { exportDirectory, storageWrites })
    try {
      await waitActive(host, project)
      const raw = host.rawContext()
      assert.ok(raw !== undefined, "the real host context is captured")

      for (const tool of (spec.mcp?.tools ?? []).filter((entry) => entry.mutating === true)) {
        provider.reset()
        const initial = structuredClone(provider.state)
        const action = toolAction("granola-work", tool.name)
        const personalAction = toolAction("granola-personal", tool.name)
        assert.notEqual(action, personalAction, `${tool.name} actions are server-specific`)
        const session = await openSession(host, project)
        const deniedPending = assertAction(raw, session.id, action)
        const deniedAsk = await waitAsk(host, project, session.id, action, deniedPending)
        assert.ok(deniedAsk !== undefined, `${tool.name} raw mutation asks`)
        assert.equal(deniedAsk.action, action)
        await host.host.permission.reply({ sessionID: session.id, requestID: deniedAsk.id, decision: "reject" })
        const denied = await deniedPending
        assert.equal(denied.ok, false, `${tool.name} denial refuses`)
        if (!denied.ok) assert.match(String(denied.error), /PERMISSION_DENIED|Declined|denied|reject/i)
        assert.equal(provider.attempts.length, 0, `${tool.name} denial reaches no provider call`)
        assert.equal(provider.effects.length, 0, `${tool.name} denial records no effect`)
        assert.equal(canonical(provider.state), canonical(initial), `${tool.name} denial changes no state`)

        const approvedPending = assertAction(raw, session.id, action)
        const approvedAsk = await waitAsk(host, project, session.id, action, approvedPending)
        assert.ok(approvedAsk !== undefined, `${tool.name} approval asks`)
        await host.host.permission.reply({ sessionID: session.id, requestID: approvedAsk.id, decision: "once" })
        const approved = await approvedPending
        assert.equal(approved.ok, true, `${tool.name} approval allows the host action`)
        assert.equal(provider.attempts.length, 0, `${tool.name} approval itself sends nothing; dispatch is one explicit call`)
        const output = await provider.invoke(
          { server: "granola-work", account: "work", tool: tool.name, arguments: structuredClone(tool.arguments ?? {}) },
          `mcp:${tool.name}`,
        )
        assert.equal(typeof output, "string")
        assert.equal(provider.attempts.length, 1, `${tool.name} applies once when dispatched`)
        assert.equal(provider.effects.length, 1, `${tool.name} records one effect`)
        const expected = spec.expectedEffects?.[`mcp:${tool.name}`]
        assert.ok(expected !== undefined, `${tool.name} has an expected effect`)
        assert.equal(provider.effects[0]?.operation, expected.operation)
        assert.equal(provider.effects[0]?.account, "work")
        assert.equal(provider.effects[0]?.target, expected.target)
        transitionCheck(initial, provider.state, expected)
        assert.equal(
          provider.attempts.some((attempt) => attempt.call.server !== "granola-work" || attempt.call.account !== "work"),
          false,
          `${tool.name} stays on work's server and alias`,
        )

        const afterApply = canonical(provider.state)
        const replayPending = assertAction(raw, session.id, action)
        const replayAsk = await waitAsk(host, project, session.id, action, replayPending)
        assert.ok(replayAsk !== undefined, `${tool.name} replay asks again`)
        await host.host.permission.reply({ sessionID: session.id, requestID: replayAsk.id, decision: "reject" })
        assert.equal((await replayPending).ok, false, `${tool.name} replay denial refuses`)
        assert.equal(provider.attempts.length, 1, `${tool.name} denied replay makes no second attempt`)
        assert.equal(canonical(provider.state), afterApply, `${tool.name} denied replay changes no state`)
      }

      provider.reset()
      const session = await openSession(host, project)
      const beforeList = await rpcCall(host, project, session.id, "accounts_list", {})
      assert.equal(beforeList.ok, true)
      if (!beforeList.ok) return
      const beforeAccounts = ((beforeList.value as { readonly output?: { readonly accounts?: readonly Record<string, unknown>[] } }).output?.accounts ?? []).map(
        (entry) => structuredClone(entry),
      )
      assert.deepEqual(
        beforeAccounts.map((entry) => [entry["account"], entry["server"], entry["active"]]),
        [
          ["work", "granola-work", true],
          ["personal", "granola-personal", true],
        ],
      )
      const storedBefore = await raw.storage.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)
      assert.equal(storedBefore === undefined || (Array.isArray(storedBefore) && storedBefore.length === 0), true)

      const addDeclined = rpcCall(host, project, session.id, "accounts_add", { alias: "dynamic", label: "Synthetic extra account" })
      const addDeniedAsk = await waitAsk(host, project, session.id, "granola.accounts_add", addDeclined)
      assert.ok(addDeniedAsk !== undefined, "accounts_add asks")
      await host.host.permission.reply({ sessionID: session.id, requestID: addDeniedAsk.id, decision: "reject" })
      const addDenied = await addDeclined
      assert.equal(addDenied.ok, false, "declined accounts_add changes nothing")
      assert.equal(canonical(await raw.storage.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)), canonical(storedBefore))
      assert.equal(provider.attempts.length, 0, "accounts_add calls no provider tool")
      assert.equal(provider.effects.length, 0, "accounts_add records no provider effect")

      const addPending = rpcCall(host, project, session.id, "accounts_add", { alias: "dynamic", label: "Synthetic extra account" })
      const addAsk = await waitAsk(host, project, session.id, "granola.accounts_add", addPending)
      assert.ok(addAsk !== undefined)
      await host.host.permission.reply({ sessionID: session.id, requestID: addAsk.id, decision: "once" })
      const added = await addPending
      assert.equal(added.ok, true, added.ok ? "" : String(added.error))
      const addOutput = (added.ok ? (added.value as { readonly output?: Record<string, unknown> }).output : undefined) ?? {}
      assert.equal(addOutput["alias"], "dynamic")
      assert.equal(addOutput["name"], "granola-dynamic")
      assert.deepEqual(addOutput["problems"], [])
      assert.equal(provider.attempts.length, 0, "approved accounts_add still makes no provider call")
      assert.equal(provider.effects.length, 0)
      const storedAfterAdd = (await raw.storage.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)) as readonly Record<string, unknown>[]
      assert.equal(Array.isArray(storedAfterAdd), true)
      assert.deepEqual(storedAfterAdd.map((entry) => entry["alias"]), ["dynamic"])
      assert.equal(storedAfterAdd[0]?.["label"], "Synthetic extra account")
      assert.equal(host.servers.has("granola-dynamic"), true, "the dynamic account registers its own MCP server")

      const duringList = await rpcCall(host, project, session.id, "accounts_list", {})
      assert.equal(duringList.ok, true)
      if (!duringList.ok) return
      const duringAccounts = ((duringList.value as { readonly output?: { readonly accounts?: readonly Record<string, unknown>[] } }).output?.accounts ?? []).map(
        (entry) => structuredClone(entry),
      )
      assert.deepEqual(duringAccounts.slice(0, 2), beforeAccounts, "existing sibling account entries are unchanged")
      assert.deepEqual(
        [duringAccounts[2]?.["account"], duringAccounts[2]?.["server"], duringAccounts[2]?.["active"]],
        ["dynamic", "granola-dynamic", true],
      )

      const removeDeniedPending = rpcCall(host, project, session.id, "accounts_remove", { alias: "dynamic" })
      const removeDeniedAsk = await waitAsk(host, project, session.id, "granola.accounts_remove", removeDeniedPending)
      assert.ok(removeDeniedAsk !== undefined, "accounts_remove asks")
      await host.host.permission.reply({ sessionID: session.id, requestID: removeDeniedAsk.id, decision: "reject" })
      const removeDenied = await removeDeniedPending
      assert.equal(removeDenied.ok, false, "declined accounts_remove keeps the dynamic account")
      if (!removeDenied.ok) assert.match(String(removeDenied.error), /PERMISSION_DENIED|Declined|denied|reject/i)
      assert.deepEqual(await raw.storage.get(DYNAMIC_ACCOUNTS_STORAGE_KEY), storedAfterAdd)
      assert.equal(host.servers.has("granola-dynamic"), true)

      const removePending = rpcCall(host, project, session.id, "accounts_remove", { alias: "dynamic" })
      const removeAsk = await waitAsk(host, project, session.id, "granola.accounts_remove", removePending)
      assert.ok(removeAsk !== undefined)
      await host.host.permission.reply({ sessionID: session.id, requestID: removeAsk.id, decision: "once" })
      const removed = await removePending
      assert.equal(removed.ok, true, removed.ok ? "" : String(removed.error))
      const removeOutput = (removed.ok ? (removed.value as { readonly output?: Record<string, unknown> }).output : undefined) ?? {}
      assert.equal(removeOutput["alias"], "dynamic")
      assert.equal(removeOutput["name"], "granola-dynamic")
      assert.equal(removeOutput["removed"], true)
      assert.deepEqual(removeOutput["problems"], [])
      const storedAfterRemove = await raw.storage.get(DYNAMIC_ACCOUNTS_STORAGE_KEY)
      assert.equal(Array.isArray(storedAfterRemove) ? storedAfterRemove.length : 0, 0, "host storage has no dynamic account after removal")
      assert.equal(host.servers.has("granola-dynamic"), false, "the dynamic MCP server is unregistered")
      assert.equal(provider.attempts.length, 0, "accounts_remove calls no provider tool")
      assert.equal(provider.effects.length, 0, "accounts_remove records no provider effect")
      assert.equal(
        storageWrites.some((write) => write.key === DYNAMIC_ACCOUNTS_STORAGE_KEY),
        true,
        "the host storage write was observed",
      )

      const afterList = await rpcCall(host, project, session.id, "accounts_list", {})
      assert.equal(afterList.ok, true)
      if (!afterList.ok) return
      const afterAccounts = ((afterList.value as { readonly output?: { readonly accounts?: readonly Record<string, unknown>[] } }).output?.accounts ?? []).map(
        (entry) => structuredClone(entry),
      )
      assert.deepEqual(afterAccounts, beforeAccounts, "complete alias list and sibling identities return exactly")
      assert.equal(provider.attempts.length, 0, "no dynamic account operation called a provider tool")
    } finally {
      await host.close().catch(() => undefined)
      await rm(project, { recursive: true, force: true })
    }
  },
)

// Keep the manifest import live: the packed entry must still declare every pass-through method this test drives.
assert.equal(Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:")).length, 20)

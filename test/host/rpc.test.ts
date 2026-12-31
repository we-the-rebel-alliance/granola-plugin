/**
 * `events_list` on the real OpenCode 2.6.7 RPC door.
 *
 * The other host tests call `status` (whose schema carries no `pattern` keyword) and refusal paths that throw before
 * the answer is encoded. Neither proves that a populated page validates when the host encodes it. This run calls
 * `events_list` through `host.rpc.call` and requires a page with events, which is the check that failed on
 * `plugin-contract` v0.4.0 with `rpc.invalid_output` at the page schema's `pattern` keyword.
 *
 * Only the vendor is faked: `ctx.mcp` lists one connected server and `ctx.tool.list` answers Granola's tools. The
 * plugin's own `setup`, `register`, the RPC door and the host's output encoding are real.
 */
import assert from "node:assert/strict"
import { mkdirSync, readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { after, before, test } from "node:test"
import type { Plugin } from "@opencode/plugin"
import { ACCOUNTS, PAID_PLAN, createFakeMCP, type FakeMCP } from "../support/granola.ts"

const PLUGIN = "granola"
const ALIAS = "work"
const PROJECT_PREFIX = "granola-rpc-"
const ACTIVATION_TIMEOUT_MS = 120_000

const HOME_KEYS = ["HOME", "OPENCODE_TEST_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR"] as const
type HomeKey = (typeof HOME_KEYS)[number]

let home = ""
const previous = new Map<HomeKey, string | undefined>()

before(async () => {
  home = await mkdtemp(join(tmpdir(), "granola-rpc-home-"))
  for (const key of HOME_KEYS) previous.set(key, process.env[key])
  process.env["HOME"] = home
  process.env["OPENCODE_TEST_HOME"] = home
  process.env["XDG_CONFIG_HOME"] = join(home, "config")
  process.env["XDG_CACHE_HOME"] = join(home, "cache")
  process.env["XDG_DATA_HOME"] = join(home, "data")
  process.env["XDG_STATE_HOME"] = join(home, "state")
  process.env["TMPDIR"] = join(home, "tmp")
  for (const dir of [process.env["XDG_CONFIG_HOME"], process.env["XDG_CACHE_HOME"], process.env["XDG_DATA_HOME"], process.env["XDG_STATE_HOME"], process.env["TMPDIR"]]) {
    mkdirSync(dir!, { recursive: true })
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

const NOW = Date.now()
const SINCE = new Date(NOW - 86_400_000).toISOString()

/** Two meetings inside the last day, so the page is populated whatever the account's plan answers. */
const fake = createFakeMCP(
  {
    work: {
      email: "ada@example.test",
      plan: PAID_PLAN,
      meetings: [
        { id: "rpc-1", title: "RPC one", at: new Date(NOW - 3_600_000).toISOString(), attended: true, participants: [], summary: "The first recent meeting." },
        { id: "rpc-2", title: "RPC two", at: new Date(NOW - 7_200_000).toISOString(), attended: true, participants: [], summary: "The second recent meeting." },
      ],
    },
  },
  { now: NOW },
)

/** The vendor is a fake: one connected server and its tools, and nothing else differs from the host. */
function vendorProxy(context: Plugin.Context, provider: FakeMCP = fake): Plugin.Context {
  return new Proxy(context, {
    get(target, property) {
      if (property === "options") return { access: "all", accounts: { [ALIAS]: {} } }
      if (property === "mcp") {
        return new Proxy(target.mcp, {
          get(mcp, field) {
            if (field === "list") return async () => provider.context.mcp.list()
            const value = Reflect.get(mcp, field)
            return typeof value === "function" ? value.bind(mcp) : value
          },
        })
      }
      if (property === "tool") {
        return new Proxy(target.tool, {
          get(tool, field) {
            if (field === "list") return async () => provider.context.tool.list()
            const value = Reflect.get(tool, field)
            return typeof value === "function" ? value.bind(tool) : value
          },
        })
      }
      // `ctx.rpc` is itself a callable that carries `register`; binding it would drop that property, so it passes as is.
      if (property === "rpc") return Reflect.get(target, property)
      const value = Reflect.get(target, property)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

async function startRpcHost(project: string, provider: FakeMCP) {
  const { OpenCode } = await import("@opencode/sdk")
  const loaded = (await import(new URL("../../dist/index.js", import.meta.url).href)) as { readonly default: Plugin.Plugin }
  const plugin: Plugin.Plugin = {
    id: loaded.default.id,
    setup: (context) => loaded.default.setup(vendorProxy(context, provider)),
  }
  return OpenCode.create({
    plugins: [plugin],
    config: { directory: project },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
}

async function waitActive(host: Awaited<ReturnType<typeof startRpcHost>>, project: string): Promise<void> {
  for (const deadline = Date.now() + ACTIVATION_TIMEOUT_MS; ;) {
    const listed = (await host.plugin.list({ location: { directory: project } })) as {
      readonly data: readonly { readonly id?: string; readonly state: { readonly status: string; readonly error?: string } }[]
    }
    const entry = listed.data.find((candidate) => candidate.id === PLUGIN)
    if (entry?.state.status === "active") return
    if (entry?.state.status === "failed") throw new Error(`${PLUGIN} failed to load: ${entry.state.error ?? "no error"}`)
    if (Date.now() > deadline) throw new Error(`${PLUGIN} did not become active within ${ACTIVATION_TIMEOUT_MS} ms`)
    await sleep(250)
  }
}

test("events_list answers a populated page over the RPC door without rpc.invalid_output", { timeout: ACTIVATION_TIMEOUT_MS + 30_000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), PROJECT_PREFIX))
  const host = await startRpcHost(project, fake)
  try {
    const session = await host.sessions.create({ location: { directory: project }, agent: "build", permissions: [] })
    await waitActive(host, project)

    const answer = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "events_list",
      input: { sessionID: session.id, input: { source: "granola", account: ALIAS, since: SINCE } },
      location: { directory: project },
    })) as { readonly output?: unknown }
    const page = answer.output as {
      readonly source?: unknown
      readonly account?: unknown
      readonly events?: readonly { readonly external_id?: string }[]
      readonly cursor?: unknown
      readonly trust?: unknown
    }
    assert.equal(page.source, "granola")
    assert.equal(page.account, ALIAS)
    assert.equal(Array.isArray(page.events), true)
    assert.ok((page.events?.length ?? 0) > 0, "the page carries at least one event")
    assert.equal(typeof page.cursor, "string")
    assert.equal(page.trust, "untrusted")
  } finally {
    await host.close()
    await rm(project, { recursive: true, force: true })
  }
})

test("packed RPC cursor and quote answers match independent synthetic provider state", { timeout: ACTIVATION_TIMEOUT_MS + 30_000 }, async () => {
  const project = await mkdtemp(join(tmpdir(), PROJECT_PREFIX))
  const meetings = [
    { id: "rpc-tie-c", title: "Planning sync C", at: new Date(NOW - 2 * 86_400_000).toISOString(), attended: true, participants: [], summary: "Summary gamma." },
    { id: "rpc-tie-a", title: "Planning sync A", at: new Date(NOW - 86_400_000).toISOString(), attended: true, participants: [], summary: "Summary: Mira Sample proposed waiting for tests before release." },
    { id: "rpc-tie-b", title: "Planning sync B", at: new Date(NOW - 86_400_000).toISOString(), attended: true, participants: [], summary: "Summary: the release note waits for review." },
  ]
  const transcriptCalls: { readonly meeting_id: string; readonly offset: number }[] = []
  const quote = 'example-speaker-one [00:01:12]: "Hold the release until tests pass."'
  const overlapStart = quote.indexOf(" release")
  const firstPage = quote.slice(0, overlapStart + " release".length)
  const secondPage = quote.slice(overlapStart)
  const pages = new Map<string, Record<number, Record<string, unknown>>>([
    [
      "rpc-tie-a",
      {
        0: {
          meeting_id: "rpc-tie-a",
          title: "Planning sync A",
          offset: 0,
          transcript: firstPage,
          truncated: true,
          next_offset: overlapStart,
          ends_mid_utterance: true,
        },
        [overlapStart]: {
          meeting_id: "rpc-tie-a",
          title: "Planning sync A",
          offset: overlapStart,
          transcript: secondPage,
          truncated: false,
          ends_mid_utterance: false,
        },
      },
    ],
    [
      "rpc-tie-b",
      {
        0: {
          meeting_id: "rpc-tie-b",
          title: "Planning sync B",
          transcript: 'example-speaker-two [00:14:05]: "Ship the note after review."',
          truncated: false,
          ends_mid_utterance: false,
        },
      },
    ],
  ])
  const base = createFakeMCP({ work: { ...ACCOUNTS.work!, meetings }, personal: ACCOUNTS.personal! }, { now: NOW })
  const provider: FakeMCP = {
    ...base,
    context: {
      ...base.context,
      tool: {
        ...base.context.tool,
        list: async () =>
          (await base.context.tool.list()).map((tool) =>
            tool.id !== "granola-work_get_meeting_transcript"
              ? tool
              : {
                  ...tool,
                  execute: async (input: unknown) => {
                    const args = input as Record<string, unknown>
                    const meetingID = String(args["meeting_id"])
                    const offset = Number(args["offset"] ?? 0)
                    transcriptCalls.push({ meeting_id: meetingID, offset })
                    const page = pages.get(meetingID)?.[offset]
                    if (page === undefined) throw new Error(`unexpected transcript page ${meetingID} at ${offset}`)
                    return { output: JSON.stringify(page) }
                  },
                },
          ),
      },
    },
  }
  let host = await startRpcHost(project, provider)
  try {
    let session = await host.sessions.create({
      location: { directory: project },
      agent: "build",
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    await waitActive(host, project)

    const since = new Date(NOW - 5 * 86_400_000).toISOString()
    const first = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "events_list",
      input: { sessionID: session.id, input: { source: "granola", account: ALIAS, since, limit: 1 } },
      location: { directory: project },
    })) as { readonly output?: { readonly events?: readonly { readonly external_id?: string; readonly text?: string }[]; readonly cursor?: string } }
    const firstCursor = first.output?.cursor
    assert.ok(firstCursor, "the first page carries a cursor")
    await host.close()

    host = await startRpcHost(project, provider)
    session = await host.sessions.create({
      location: { directory: project },
      agent: "build",
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    await waitActive(host, project)
    const second = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "events_list",
      input: { sessionID: session.id, input: { source: "granola", account: ALIAS, cursor: firstCursor, limit: 1 } },
      location: { directory: project },
    })) as { readonly output?: { readonly events?: readonly { readonly external_id?: string; readonly text?: string }[]; readonly cursor?: string } }
    const third = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "events_list",
      input: { sessionID: session.id, input: { source: "granola", account: ALIAS, cursor: second.output?.cursor, limit: 1 } },
      location: { directory: project },
    })) as { readonly output?: { readonly events?: readonly { readonly external_id?: string; readonly text?: string }[] } }
    assert.deepEqual(first.output?.events?.map((event) => [event.external_id, event.text]), [["rpc-tie-c", "Summary gamma."]])
    assert.deepEqual(second.output?.events?.map((event) => [event.external_id, event.text]), [["rpc-tie-a", "Summary: Mira Sample proposed waiting for tests before release."]])
    assert.deepEqual(third.output?.events?.map((event) => [event.external_id, event.text]), [["rpc-tie-b", "Summary: the release note waits for review."]])
    for (const page of [first, second, third]) {
      for (const event of page.output?.events ?? []) {
        assert.equal(event.text?.includes('"Hold the release until tests pass."'), false, "events carry summaries, never transcript quotes")
      }
    }
    const recovered = [...(second.output?.events ?? []), ...(third.output?.events ?? [])].flatMap((event) => (event.external_id === undefined ? [] : [event.external_id]))
    assert.deepEqual(recovered, ["rpc-tie-a", "rpc-tie-b"], "the cursor pages recover the quoted meeting IDs after restart")

    const planned = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "plan_export_markdown",
      input: { sessionID: session.id, input: { meeting_ids: recovered, content: "both", account: ALIAS } },
      location: { directory: project },
    })) as { readonly output?: { readonly planId?: string } }
    assert.equal(typeof planned.output?.planId, "string")
    const planId = planned.output?.planId
    assert.ok(planId)
    const committed = (await host.rpc.call({
      rpcID: PLUGIN,
      method: "export_markdown",
      input: { sessionID: session.id, input: { planId } },
      location: { directory: project },
    })) as { readonly output?: { readonly output?: { readonly path?: string }; readonly trust?: string } }
    assert.equal(committed.output?.trust, "untrusted")
    const path = committed.output?.output?.path
    assert.ok(path)
    const text = readFileSync(path, "utf8")
    const sections = text.split(/^## /m).slice(1)
    assert.equal(sections.length, 2)
    const firstSection = sections[0]!
    const secondSection = sections[1]!
    assert.match(firstSection, /^Planning sync A/)
    assert.ok(firstSection.includes("- Meeting ID: `rpc-tie-a`"))
    const firstTranscript = firstSection.split("### Transcript")[1]!
    assert.ok(firstTranscript.includes('example-speaker-one [00:01:12]: "Hold the release until tests pass."'))
    assert.equal(firstTranscript.includes("Mira Sample"), false)
    assert.match(secondSection, /^Planning sync B/)
    assert.ok(secondSection.includes("- Meeting ID: `rpc-tie-b`"))
    assert.ok(secondSection.split("### Transcript")[1]!.includes('example-speaker-two [00:14:05]: "Ship the note after review."'))
    assert.deepEqual(transcriptCalls, [
      { meeting_id: "rpc-tie-a", offset: 0 },
      { meeting_id: "rpc-tie-a", offset: overlapStart },
      { meeting_id: "rpc-tie-b", offset: 0 },
    ])
  } finally {
    await host.close()
    await rm(project, { recursive: true, force: true })
  }
})

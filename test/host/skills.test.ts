/**
 * The built bundle in the real OpenCode 2.6.7 host, through the installed `@opencode/sdk`.
 *
 * Proves the skills this repository ships are registered after load (the contract's `register` does not register
 * them), that every declared method still reaches every agent's rules, and that sign-in and status keep the
 * surfaces the last pre-4b release had.
 */
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, sep } from "node:path"
import { test, after, before } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"
import { evaluate, rulesFor, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { manifest } from "../../src/manifest.ts"
import { REPO, startHost, type Host } from "../support/host.ts"

const SKILLS = fileURLToPath(new URL("../../skills/", import.meta.url))
const ALIASES = ["default", "work"] as const
const SERVERS = ALIASES.map((alias) => (alias === "default" ? manifest.plugin.name : `${manifest.plugin.name}-${alias}`))

/** The skills the package ships, read from the files themselves: the front matter's name must be the directory. */
function expectedSkills(): { id: string; description: string }[] {
  return readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((id) => {
      const text = readFileSync(join(SKILLS, id, "SKILL.md"), "utf8")
      const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1]
      assert.ok(front !== undefined, `skills/${id}/SKILL.md has front matter`)
      const fields = parse(front) as { name?: unknown; description?: unknown }
      assert.equal(fields.name, id)
      assert.equal(typeof fields.description, "string", `skills/${id}/SKILL.md has a description`)
      const description = fields.description as string
      assert.notEqual(description.trim(), "", `skills/${id}/SKILL.md has a non-empty description`)
      assert.doesNotMatch(description.trim(), /^[>|][+-]?\d*$/, `skills/${id}/SKILL.md has a real description, not a block marker`)
      return { id, description }
    })
}

/** Every permission action the manifest declares: `<name>.<method>`, and one MCP tool per alias. */
function expectedActions(): string[] {
  const actions: string[] = []
  for (const method of Object.keys(manifest.methods)) {
    if (method.startsWith("mcp:")) {
      for (const server of SERVERS) actions.push(`${server}_${method.slice("mcp:".length)}`)
    } else {
      actions.push(`${manifest.plugin.name}.${method}`)
    }
  }
  return actions
}

let host: Host | undefined
before(async () => {
  // Two aliases prove the per-alias sign-in servers without a network.
  host = await startHost(manifest.plugin.name, { accounts: { default: {}, work: {} } })
})
after(async () => {
  await host?.close()
})

test("bundled skills stay quiet when no account is connected in OpenCode 2.6.7", async () => {
  assert.ok(host !== undefined)
  // OpenCode discovers <project>/skills itself, so the project must be an empty temp directory: only the plugin's
  // own registration can make these ids appear.
  assert.equal(host.location.directory.startsWith(REPO + sep), false)
  assert.equal(existsSync(join(host.location.directory, "skills")), false)
  const expected = expectedSkills()
  assert.deepEqual(
    expected.map((skill) => skill.id),
    ["granola", "granola-meeting-brief"],
  )
  const listed = (await host.client.skill.list({ location: host.location })).data
  for (const skill of expected) {
    assert.equal(
      listed.some((entry) => entry.id === skill.id),
      false,
      `${skill.id} stays unregistered while disconnected: ${listed.map((entry) => entry.id).join(", ")}`,
    )
  }
})

test("every declared method still reaches every agent's rules when the awake plugin loads", async () => {
  const loaded = (await import(new URL("../../dist/plugin.js", import.meta.url).href)) as {
    readonly default: {
      readonly id: string
      setup(context: Record<string, unknown>): Promise<() => Promise<void>>
    }
  }
  const agents: { readonly id: string; permissions: PermissionRule[] }[] = [
    { id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] },
    { id: "plan", permissions: [{ action: "*", resource: "*", effect: "allow" }] },
  ]
  const storage = new Map<string, unknown>()
  const dispose = await loaded.default.setup({
    app: { version: "2.6.7" },
    options: { accounts: { default: {}, work: {} } },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => void storage.set(key, value),
    },
    agent: {
      list: async () => ({ data: agents }),
      get: async () => ({ data: { permissions: agents[0]!.permissions } }),
      transform: async (
        callback: (editor: {
          list(): typeof agents
          update(id: string, change: (agent: (typeof agents)[number]) => void): void
        }) => void,
      ) => {
        callback({
          list: () => agents,
          update: (id, change) => {
            const found = agents.find((entry) => entry.id === id)
            if (found !== undefined) change(found)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    tool: {
      list: async () => [],
      transform: async (callback: (editor: { list(): readonly unknown[]; update(): void; namespace(): void; add(): void }) => void) => {
        callback({ list: () => [], update: () => undefined, namespace: () => undefined, add: () => undefined })
        return { dispose: async () => undefined }
      },
    },
    skill: {
      transform: async () => ({ dispose: async () => undefined }),
    },
    mcp: {
      list: async () => ({ data: [] }),
      transform: async (callback: (editor: { set(): void; remove(): void }) => void) => {
        callback({ set: () => undefined, remove: () => undefined })
        return { dispose: async () => undefined }
      },
    },
    integration: {
      transform: async () => ({ dispose: async () => undefined }),
    },
    session: {
      get: async () => ({ agent: "build", permissions: [] }),
    },
    permission: {
      hook: async () => ({ dispose: async () => undefined }),
      assert: async () => undefined,
      list: async () => [],
      reply: async () => undefined,
    },
    rpc: {
      register: async () => ({ events: { emit: async () => undefined }, dispose: async () => undefined }),
    },
  })
  try {
    const expected = expectedActions()
    const own = Object.keys(manifest.methods).filter((method) => !method.startsWith("mcp:")).length
    assert.equal(expected.length, own + 20 * SERVERS.length)
    const contractRules = rulesFor(manifest, "all", ALIASES)
    for (const agent of agents) {
      // plugin-contract beta.6 reduces redundant explicit allow rules behind a wildcard allow, so check effective
      // permissions for every declared action and explicit presence of every non-allow rule.
      const actions = new Set(agent.permissions.map((rule) => rule.action))
      for (const action of expected) {
        const expectedEffect = evaluate(contractRules, action, "*")
        assert.equal(evaluate(agent.permissions, action, "*"), expectedEffect, `${agent.id} effective effect for ${action}`)
        if (expectedEffect !== "allow") {
          assert.equal(actions.has(action), true, `${agent.id} holds explicit ${expectedEffect} rule for ${action}`)
        }
      }
      for (const server of SERVERS) assert.equal(actions.has(`${server}_sign_out`), false, `${agent.id} has no sign_out`)
    }
  } finally {
    await dispose()
  }
})

test("registers one MCP server per account on the real host", async () => {
  assert.ok(host !== undefined)
  const servers = (await host.client.mcp.list({ location: host.location })).data.map((entry) => entry.name)
  assert.deepEqual(
    servers.filter((name) => name === manifest.plugin.name || name.startsWith(`${manifest.plugin.name}-`)).sort(),
    [...SERVERS].sort(),
  )
})

test("sleeping status keeps its surface on the real host without waking dist/plugin.js", async () => {
  assert.ok(host !== undefined)
  const session = await host.client.sessions.create({ location: host.location, agent: "build", permissions: [] })
  const status = (
    await host.client.rpc.call({ rpcID: manifest.plugin.name, method: "status", input: { sessionID: session.id, input: {} }, location: host.location })
  ).output as {
    name: string
    version: string
    state: string
    host: { version: string; range: string }
    accounts: { alias: string }[]
    unguardedAgents: string[]
  }
  assert.equal(status.name, manifest.plugin.name)
  assert.equal(status.version, "0.0.0-beta.7")
  assert.equal(status.state, "needs_sign_in")
  assert.equal(status.host.version, "2.6.7")
  assert.deepEqual(
    status.accounts.map((account) => account.alias),
    [...ALIASES],
  )
  assert.deepEqual(status.unguardedAgents, [])
})

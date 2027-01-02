// The workflow wiring the organisation's standard requires: the reusable workflows, the one required check named
// `ci`, the merge queue, and the permissions each called workflow needs. Plugin CI tracks `master`.
// The repository checker and release workflow have separate pins.
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** The commit of we-the-rebel-alliance/.github that the release workflow pins. The plugin CI is called at `master`. */
const PIN = "676c58ee37ae4d3661ffca68150f37bfe84adabc"
const REPOSITORY_PIN = "9574e8f84a89706c8837fd6efa4919635d5bcb3a"
const WORKFLOWS = join(root, ".github/workflows")

interface Job {
  readonly name?: unknown
  readonly "runs-on"?: unknown
  readonly uses?: unknown
  readonly if?: unknown
  readonly needs?: string | readonly string[]
  readonly permissions?: Readonly<Record<string, unknown>>
  readonly with?: Readonly<Record<string, unknown>>
  readonly steps?: ReadonlyArray<{ readonly run?: unknown }>
}

interface Workflow {
  readonly on?: Readonly<Record<string, unknown>>
  readonly concurrency?: Readonly<Record<string, unknown>>
  readonly jobs?: Readonly<Record<string, Job>>
}

const workflow = (path: string): Workflow => parse(read(`.github/workflows/${path}`), { logLevel: "error" }) as Workflow

const needs = (job: Job | undefined): string[] => (typeof job?.needs === "string" ? [job.needs] : [...(job?.needs ?? [])])

test("ci calls the reusable plugin CI from a caller named plugin, and the required check ci needs it", () => {
  const ci = workflow("ci.yml")
  const plugin = ci.jobs?.["plugin"]
  assert.equal(plugin?.name, "plugin")
  assert.equal(
    plugin?.uses,
    "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@master",
    "ci.yml does not call the reusable plugin CI at master",
  )
  assert.equal(plugin?.with?.["runner"], "boxd-public")
  assert.equal(plugin?.with?.["install"], true)
  assert.equal(plugin?.with?.["opencode-version"], "2.6.7")

  const aggregate = ci.jobs?.["ci"]
  assert.equal(aggregate?.name, "ci")
  assert.equal(aggregate?.["if"], "always()")
  assert.deepEqual(needs(aggregate).sort(), ["docs", "pack", "plugin", "repo-check"])
  assert.ok(
    aggregate?.steps?.some((step) => typeof step.run === "string" && step.run.includes("plugin")),
    "ci does not compare the plugin job's result",
  )
})

test("ci calls the organisation's repository standards check, and the required check needs it", () => {
  const ci = workflow("ci.yml")
  const standards = ci.jobs?.["repo-check"]
  assert.equal(
    standards?.uses,
    `we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check-v2.yml@${REPOSITORY_PIN}`,
    "ci.yml does not call the pinned repository standards check v2",
  )
  assert.deepEqual(standards?.with, {
    runner: "boxd-public",
    kind: "plugin",
    scripts_ref: REPOSITORY_PIN,
    check_site_assets: true,
    check_llms: true,
  })
  assert.ok(needs(ci.jobs?.["ci"]).includes("repo-check"), "ci does not need repo-check")
})

test("ci runs on a pull request, a push to master and the merge queue, with the standard concurrency", () => {
  const ci = workflow("ci.yml")
  assert.ok(ci.on?.["pull_request"] !== undefined)
  assert.ok(ci.on?.["merge_group"] !== undefined)
  assert.deepEqual(ci.on?.["push"], { branches: ["master"] })
  assert.match(String(ci.concurrency?.["group"]), /^ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/)
  assert.match(
    String(ci.concurrency?.["cancel-in-progress"]),
    /^\$\{\{ github\.ref != 'refs\/heads\/master' \}\}$/,
  )
})

test("the brand guard runs in a job the ci job needs", () => {
  const ci = workflow("ci.yml")
  assert.ok(needs(ci.jobs?.["ci"]).includes("pack"))
  assert.match(JSON.stringify(ci.jobs?.["pack"]?.steps), /brand-guard/i)
})

test("the docs job builds the site and proves it carries its faces and asks no font host", () => {
  const docs = workflow("ci.yml").jobs?.["docs"]
  assert.equal(docs?.["runs-on"], "boxd-public")
  const steps = JSON.stringify(docs?.steps)
  assert.match(steps, /mkdocs build --strict/)
  assert.match(steps, /OpenMono-Regular\.woff2/)
  assert.match(steps, /InterVariable\.woff2/)
  assert.match(steps, /--md-code-font/)
  assert.match(steps, /font host/)
  assert.match(steps, /gstatic/)
})

test("release calls the reusable plugin release and grants it contents: write", () => {
  const release = workflow("release.yml")
  const job = release.jobs?.["release"]
  assert.equal(
    job?.uses,
    `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@${PIN}`,
    "release.yml does not call the reviewed reusable plugin release",
  )
  assert.equal(job?.with?.["runner"], "boxd-public")
  assert.equal(job?.permissions?.["contents"], "write")
})

test("docs builds the site and publishes it only from a push to master, with every action pinned", () => {
  const docs = workflow("docs.yml")
  const build = docs.jobs?.["build"]
  const deploy = docs.jobs?.["deploy"]
  assert.equal(build?.["runs-on"], "boxd-public")
  assert.deepEqual(build?.permissions, { contents: "read", pages: "write" }, "the build may configure and upload Pages, and it gets no OIDC token")
  assert.equal(deploy?.["runs-on"], "boxd-public")
  assert.equal(deploy?.["if"], "github.event_name == 'push' && github.ref == 'refs/heads/master'")
  assert.deepEqual(deploy?.permissions, { pages: "write", "id-token": "write" }, "the deploy may mint an OIDC token, and the build may not")

  const buildSteps = JSON.stringify(build?.steps)
  assert.match(buildSteps, /mkdocs build --strict/)
  assert.match(buildSteps, /OpenMono-Regular\.woff2/)
  assert.match(buildSteps, /actions\/configure-pages@[0-9a-f]{40}/)
  assert.match(buildSteps, /actions\/upload-pages-artifact@[0-9a-f]{40}/)
  assert.match(JSON.stringify(deploy?.steps), /actions\/deploy-pages@[0-9a-f]{40}/)

  const triggers = docs.on as { push?: { branches?: string[] }; workflow_dispatch?: unknown } | undefined
  assert.ok(triggers?.push?.branches?.includes("master"))
  assert.ok(triggers?.workflow_dispatch !== undefined)
})

test("no workflow carries the git insteadOf workaround, and each pinned workflow uses its expected commit", () => {
  const files = readdirSync(WORKFLOWS).filter((name) => name.endsWith(".yml"))
  assert.notDeepEqual(files, [])
  for (const file of files) {
    const text = read(`.github/workflows/${file}`)
    assert.doesNotMatch(text, /insteadOf|git\+ssh:/, `${file} carries the git insteadOf workaround`)
    for (const [, name, pin] of text.matchAll(/we-the-rebel-alliance\/\.github\/\.github\/workflows\/([\w-]+)\.yml@([0-9a-f]{40})/g)) {
      const expected = file === "ci.yml" && name === "reusable-repository-check-v2" ? REPOSITORY_PIN : PIN
      assert.equal(pin, expected, `${file} pins a different commit for ${name}`)
    }
  }
})

// `npm run check` runs lint first, and the documented local workflow makes a `.venv` for the docs build and a `site/`
// directory from `mkdocs build`. Biome walks every file it is not told to skip, so a tree holding either one is read
// into memory and the OOM killer ends the check before a single rule runs. A person who follows the README must not
// meet that, so both generated directories stay out of the lint's walk.
test("the lint skips the generated docs tree and the docs virtualenv", () => {
  const config = JSON.parse(read("biome.json")) as { files?: { includes?: unknown } }
  const includes = config.files?.includes
  assert.ok(Array.isArray(includes), "biome.json declares no files.includes")
  for (const directory of [".venv", "site"]) {
    assert.ok(includes.includes(`!!**/${directory}`), `the lint walks ${directory}/, which the docs workflow generates`)
  }
})

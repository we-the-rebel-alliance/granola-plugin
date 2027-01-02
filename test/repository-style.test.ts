// The repository rules this wave holds: no product brand in the tree's prose, source, tests or scripts, and a docs
// site that sets code in self-hosted OpenMono and text in self-hosted Inter with every face pinned. `dist/` is built
// output and is not prose: the contract's own sign-in default travels in the bundle, so the brand scan reads the
// repository's own files instead.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8")
const exists = (path: string): boolean => existsSync(join(ROOT, path))

/** The three product names this standalone repository never says. They are assembled so this guard carries none. */
const BRANDS = [
  ["jel", "ly"],
  ["to", "qan"],
  ["ru", "ne"],
].map((parts) => parts.join(""))

const TEXT = /\.(?:md|json|ya?ml|ts|mjs|js|css|txt)$/

/** One workflow's jobs, as far as the release and the required check are read. */
interface Workflow {
  readonly jobs?: Readonly<
    Record<string, { readonly uses?: unknown; readonly needs?: unknown; readonly with?: Readonly<Record<string, unknown>> }>
  >
}

const workflow = (path: string): Workflow => parse(read(path), { logLevel: "error" }) as Workflow

/** A job's `needs`, as a list, so the aggregate check is read the same way GitHub reads it. */
const needs = (job: { readonly needs?: unknown } | undefined): string[] =>
  typeof job?.needs === "string" ? [job.needs] : Array.isArray(job?.needs) ? [...(job.needs as string[])] : []

function filesIn(directory: string): string[] {
  return readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join("/"))
}

/** Every file the brand rule reads: the pages a person reads, the code, the tests, the fixtures, the scripts and the workflows. */
function scannedFiles(): string[] {
  const root = ["README.md", "AGENTS.md", "CONTRIBUTING.md", "CHANGELOG.md", "package.json", "mkdocs.yml"]
  const directories = ["docs", "skills", "src", "test", "scripts", "fixtures", ".github"]
  return [...root, ...directories.flatMap(filesIn)].filter((path) => TEXT.test(path)).sort()
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(join(ROOT, path))).digest("hex")
}

/** A product name as a token or a compound (`name_x`, `nameConfig`), in a file's path or its text. */
const BRAND = new RegExp(`\\b(?:${BRANDS.join("|")})[-\\w.+]*`, "i")

/** The brand findings in one file, so the guard can prove itself on planted values. */
function brandHits(path: string, text: string): string[] {
  const found: string[] = []
  const named = BRAND.exec(path)
  if (named !== null) found.push(`${path}: a product name in the path (${named[0]})`)
  const carried = BRAND.exec(text)
  if (carried !== null) found.push(`${path}: a product name (${carried[0]})`)
  return found
}

test("no product brand word appears in the repository's own prose, source, tests, fixtures, scripts or workflows", () => {
  assert.ok(scannedFiles().some((path) => path.startsWith("fixtures/")), "the fixtures are scanned")
  const found = scannedFiles().flatMap((path) => brandHits(path, read(path)))
  assert.deepEqual(found, [])
})

test("the brand guard catches a planted token and a named path", () => {
  const token = `${BRANDS[0]}_x`
  assert.deepEqual(brandHits("src/clean.ts", `const ${token} = 1`), [`src/clean.ts: a product name (${token})`])
  const path = `src/${BRANDS[1]}Config.ts`
  assert.deepEqual(brandHits(path, "const value = 1"), [`${path}: a product name in the path (${BRANDS[1]}Config.ts)`])
  assert.deepEqual(brandHits("src/clean.ts", "const value = 1"), [])
})

test("the docs site keeps OpenMono and Inter, with a licence and a SHA-256 pin for every face", () => {
  const faces: ReadonlyArray<readonly [string, string]> = [
    ["docs/fonts/openmono/OpenMono-Regular.woff2", "ad22946d643f79cd1e25e2df49f69b129ea9f720bdb9fb8019c1fa6a42894aa1"],
    ["docs/fonts/openmono/OpenMono-Italic.woff2", "d990e6fe61dcd5778e145165e3c2e8c413b4bcb042762ccaab85a150b26bf25d"],
    ["docs/fonts/openmono/OpenMono-SemiBold.woff2", "a1cd79ec9f6224e1bf867b9fb4af90360556ed81b35a60e73e4550a35c7efbfb"],
    ["docs/fonts/openmono/OpenMono-Bold.woff2", "7d1023ccfa1a01bf78d41198f9b34eccb872a89811812bbbfb9b63a67c9ad575"],
    ["docs/fonts/inter/InterVariable.woff2", "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3"],
    ["docs/fonts/inter/InterVariable-Italic.woff2", "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a"],
  ]
  for (const [path, pin] of faces) {
    assert.equal(exists(path), true, `${path} is missing`)
    assert.equal(sha256(path), pin, `${path} is not the pinned face`)
  }
  for (const licence of ["docs/fonts/openmono/OFL.txt", "docs/fonts/inter/OFL.txt"]) assert.equal(exists(licence), true, `${licence} is missing`)

  const openmono = read("docs/fonts/openmono/ATTRIBUTION.md")
  assert.match(openmono, /anomalyco\/openmono/)
  assert.match(openmono, /9432b508cb1e7a839262616e6967c58cdafcf18d1ef6dba46d11ac3695637477/)
  for (const [path] of faces.filter(([path]) => path.includes("/openmono/"))) {
    const face = path.split("/").at(-1)!
    assert.match(openmono, new RegExp(`\\|\\s*\`${face.replace(".", "\\.")}\`\\s*\\|[^|]+\\|[^|]+\\|\\s*\`[0-9a-f]{64}\`\\s*\\|`), `${face} is not pinned in ATTRIBUTION.md`)
  }
  const inter = read("docs/fonts/inter/ATTRIBUTION.md")
  assert.match(inter, /rsms\/inter/)
  assert.match(inter, /9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e/)
  for (const [path] of faces.filter(([path]) => path.includes("/inter/"))) {
    const face = path.split("/").at(-1)!
    assert.match(inter, new RegExp(`\\|\\s*\`${face.replace(".", "\\.")}\`\\s*\\|[^|]+\\|[^|]+\\|\\s*\`[0-9a-f]{64}\`\\s*\\|`), `${face} is not pinned in ATTRIBUTION.md`)
  }
})

test("the theme loads no font and the stylesheet sets code in OpenMono and text in Inter", () => {
  assert.match(read("mkdocs.yml"), /^\s{2}font: false$/m, "mkdocs.yml leaves the theme's font loader on")
  const css = read("docs/stylesheets/extra.css")
  for (const face of ["OpenMono-Regular.woff2", "OpenMono-Italic.woff2", "OpenMono-SemiBold.woff2", "OpenMono-Bold.woff2"]) {
    assert.ok(css.includes(`url("../fonts/openmono/${face}")`), `extra.css declares no @font-face for ${face}`)
  }
  for (const face of ["InterVariable.woff2", "InterVariable-Italic.woff2"]) {
    assert.ok(css.includes(`url("../fonts/inter/${face}")`), `extra.css declares no @font-face for ${face}`)
  }
  assert.match(css, /--md-code-font: "OpenMono"/)
  assert.match(css, /--md-text-font: "Inter"/)

  const host = /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net/
  const pages = filesIn("docs").filter((path) => /\.(?:md|css|ya?ml|html|js)$/.test(path))
  const named = pages.filter((path) => host.test(read(path)))
  assert.deepEqual(named, [], "a page or stylesheet asks a font host")
})

test("the repository names the release it carries: the package, the contract and the host it runs on", () => {
  const pkg = JSON.parse(read("package.json")) as {
    readonly version: string
    readonly devDependencies?: Readonly<Record<string, string>>
    readonly capabilities: { readonly plugin: { readonly host: { readonly opencode: string; readonly tested: string[] } } }
  }
  assert.equal(pkg.version, "0.0.14")
  assert.equal(pkg.devDependencies?.["@opencode/plugin"], "2.6.7")
  assert.equal(pkg.devDependencies?.["@opencode/sdk"], "2.6.7")
  assert.equal(
    pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"],
    "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3",
    "package.json does not pin plugin-contract tag v0.8.3",
  )
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Readonly<Record<string, { readonly resolved?: string }>>
  }
  assert.ok(
    lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved?.includes(
      "cccf84a31421717b335bde9f7d06bf86e5a863ec",
    ),
    "package-lock.json does not resolve plugin-contract to commit cccf84a31421717b335bde9f7d06bf86e5a863ec",
  )
  assert.deepEqual(pkg.capabilities.plugin.host, { opencode: "2.6.7", tested: [] })
})

test("the CI calls the organisation's plugin CI at master, on OpenCode 2.6.7", () => {
  const plugin = workflow(".github/workflows/ci.yml").jobs?.["plugin"]
  assert.equal(
    plugin?.uses,
    "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@master",
    "ci.yml does not call the reusable plugin CI at master",
  )
  assert.deepEqual(plugin?.with, { runner: "boxd-public", install: true, "opencode-version": "2.6.7" })
})

test("the CI calls the organisation's repository standards check, and the required check needs it", () => {
  const ci = workflow(".github/workflows/ci.yml")
  const standards = ci.jobs?.["repo-check"]
  const repositoryPin = "1d5cdcc4ce63e6419b3a53ed2f0ce13aa1f173d1"
  assert.equal(
    standards?.uses,
    `we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check-v2.yml@${repositoryPin}`,
    "ci.yml does not call the pinned repository standards check v2",
  )
  assert.deepEqual(standards?.with, {
    runner: "boxd-public",
    kind: "plugin",
    scripts_ref: repositoryPin,
    check_site_assets: true,
    check_llms: true,
  })
  assert.ok(needs(ci.jobs?.["ci"]).includes("repo-check"), "the required check does not need repo-check")
})

test("the release pins the reviewed reusable plugin release commit", () => {
  const release = workflow(".github/workflows/release.yml").jobs?.["release"]
  assert.equal(
    release?.uses,
    "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@676c58ee37ae4d3661ffca68150f37bfe84adabc",
    "release.yml does not pin the reviewed reusable plugin release",
  )
})

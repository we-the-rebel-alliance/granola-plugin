// Builds dist/plugin.js (the full self-contained server module) and dist/index.js (the zero-import lazy startup stub
// that package.json exports).
//
//   npm run bundle
//
// @opencode/* stays external, because OpenCode provides it at run time. The contract modules are bundled into
// dist/plugin.js, so a tag installs and runs with no build and no runtime dependency. dist/ is generated and committed,
// never edited by hand.
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { buildLazyStubSource } from "@we-the-rebel-alliance/plugin-contract/lazy"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { build } from "esbuild"

const MCP_URL = "https://mcp.granola.ai/mcp"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const dist = join(root, "dist")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const checked = checkManifest(pkg.capabilities)
if (!checked.ok) {
  throw new Error(`capabilities in package.json failed validation: ${checked.problems.join("; ")}`)
}
const manifest = checked.value

rmSync(dist, { recursive: true, force: true })
await build({
  entryPoints: [{ in: join(root, "src", "index.ts"), out: "plugin" }],
  outdir: dist,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  external: ["@opencode/*"],
  legalComments: "none",
  logLevel: "warning",
  // The YAML parser is CommonJS and reads `process` with require(); the bundle is ESM, so give it a real require.
  banner: {
    js: `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n// ${pkg.name} ${pkg.version}. Built by scripts/build.mjs; do not edit.`,
  },
})

const stub = buildLazyStubSource({
  name: manifest.plugin.name,
  title: manifest.plugin.title,
  version: pkg.version,
  hostRange: manifest.plugin.host.opencode,
  testedHosts: [...manifest.plugin.host.tested],
  via: "mcp",
  mcpUrl: MCP_URL,
  mcpOAuth: "client",
  pluginEntry: "./plugin.js",
})
writeFileSync(join(dist, "index.js"), stub)

console.log(`built ${pkg.name} ${pkg.version} into dist/index.js (${Buffer.byteLength(stub)} bytes) and dist/plugin.js`)

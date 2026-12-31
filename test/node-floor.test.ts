import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  getExportsModule,
  getLockedVersion,
  getNodeFloorOptions,
  listExportEntries,
  getNotLoadedReason,
  listLoadKinds,
  listParentModules,
  run,
} from "../scripts/node-floor/run.mjs"
import { listNodeFloorSteps, runFloorSteps } from "./support/node-floor-steps.js"

const MADE: string[] = []
afterEach(() => {
  for (const dir of MADE.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const makeDir = (prefix: string) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  MADE.push(dir)
  return dir
}

/** A package checkout with a built dist, as the job has it after `npm run build`. */
function makeCheckout(input: {
  engines?: unknown
  nodeFloor?: unknown
  smoke?: string | false
  lock?: unknown
  dist?: string
}): string {
  const dir = makeDir("ipc-node-floor-pkg-")
  const manifest: Record<string, unknown> = {
    name: "floor-fixture",
    version: "1.0.0",
    type: "module",
    exports: {
      ".": { import: "./dist/index.js", require: "./dist/index.cjs" },
      "./extra": "./dist/extra.js",
      "./package.json": "./package.json",
    },
    files: ["dist"],
  }
  if (input.engines !== undefined) manifest["engines"] = { node: input.engines }
  if (input.nodeFloor !== undefined)
    manifest["internal-package-contract"] = { nodeFloor: input.nodeFloor }
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest))
  mkdirSync(path.join(dir, "dist"))
  writeFileSync(
    path.join(dir, "dist", "index.js"),
    input.dist ?? "export function getHost(url) { return new URL(url).host }\n",
  )
  writeFileSync(
    path.join(dir, "dist", "index.cjs"),
    "exports.getHost = (url) => new URL(url).host\n",
  )
  writeFileSync(path.join(dir, "dist", "extra.js"), "export const EXTRA = 1\n")
  if (input.lock !== undefined)
    writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify(input.lock))
  if (input.smoke !== false) {
    mkdirSync(path.join(dir, "scripts"))
    writeFileSync(
      path.join(dir, "scripts", "smoke-floor.mjs"),
      input.smoke ??
        [
          'import { createRequire } from "node:module"',
          'import path from "node:path"',
          'import { pathToFileURL } from "node:url"',
          "const consumer = path.resolve(process.argv[2])",
          'const require = createRequire(path.join(consumer, "package.json"))',
          'const entry = path.join(path.dirname(require.resolve("floor-fixture/package.json")), "dist", "index.js")',
          "const { getHost } = await import(pathToFileURL(entry).href)",
          'if (getHost("https://example.test/a") !== "example.test") process.exit(1)',
          'console.log("smoke ok")',
          "",
        ].join("\n"),
    )
  }
  return dir
}

const runIn = (cwd: string, argv: string[], hooks: { tmpdir?: string } = {}) => {
  const out: string[] = []
  const err: string[] = []
  const status = run({
    argv,
    cwd,
    io: { writeOut: (text) => out.push(text), writeError: (text) => err.push(text) },
    hooks,
  })
  return { status, out: out.join(""), err: err.join("") }
}

/** Runs the command as the job does, with a fresh step-output file, and reads back what it wrote there. */
const prepare = (checkout: string, hooks: { tmpdir?: string } = {}) => {
  const output = path.join(makeDir("ipc-node-floor-output-"), "github-output")
  writeFileSync(output, "")
  const result = runIn(checkout, ["--output", output], hooks)
  const written = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  )
  if (typeof written["consumer"] === "string") MADE.push(written["consumer"])
  return { ...result, written }
}

describe("node-floor (command)", () => {
  it("asks for --output <file> and nothing else", () => {
    const checkout = makeCheckout({ engines: ">=22.0.0" })
    for (const argv of [
      [],
      ["--output"],
      ["--output", "--x"],
      ["--output", "a", "b"],
      ["--into", "a"],
    ]) {
      expect(runIn(checkout, argv)).toMatchObject({
        status: 2,
        err: 'Usage: internal-package-contract node-floor --output <file>\nIn GitHub Actions: node-floor --output "$GITHUB_OUTPUT"\n',
      })
    }
  })

  it("fails with a named message on an engines.node range it cannot read a floor from", () => {
    for (const engines of ["lts", "*", "<24"]) {
      const result = prepare(makeCheckout({ engines }))
      expect(result.status).toBe(1)
      expect(result.err).toBe(
        `node-floor: package.json "engines.node" is ${JSON.stringify(engines)}, which is not a range with a lower bound semver can read, so there is no floor to set up. Use a form such as ">=22.12.0".\n`,
      )
      expect(result.written).toEqual({})
    }
    expect(prepare(makeCheckout({})).err).toContain('"engines.node" is undefined')
  })

  it("fails, never skips, when scripts/smoke-floor.mjs is missing, and says what the job calls", () => {
    const result = prepare(makeCheckout({ engines: ">=22.12.0", smoke: false }))
    expect(result).toMatchObject({ status: 1, out: "", written: {} })
    expect(result.err).toBe(
      "node-floor: scripts/smoke-floor.mjs is missing. Write it: the job runs `node scripts/smoke-floor.mjs <consumer>` from the checkout on Node.js 22.12.0, after installing the packed package into <consumer>, and it must load the package only through <consumer>/node_modules.\n",
    )
  })

  it("refuses a consumer with a node_modules in a folder above it, where an uninstalled package could load", () => {
    const parent = makeDir("ipc-node-floor-stray-")
    mkdirSync(path.join(parent, "node_modules"))
    mkdirSync(path.join(parent, "temp"))
    const result = prepare(makeCheckout({ engines: ">=22.0.0" }), {
      tmpdir: path.join(parent, "temp"),
    })
    expect(result).toMatchObject({ status: 1, written: {} })
    expect(result.err).toBe(
      `node-floor: a folder above the consumer holds ${path.join(parent, "node_modules")}, so a package the consumer never installed could load from it and the smoke could pass falsely. Remove it, or point the OS temp folder elsewhere.\n`,
    )
    expect(readdirSync(path.join(parent, "temp"))).toEqual([])
  })

  it("finds a node_modules link above the consumer, even a broken one", () => {
    const parent = makeDir("ipc-node-floor-stray-")
    symlinkSync(path.join(parent, "nowhere"), path.join(parent, "node_modules"))
    mkdirSync(path.join(parent, "a", "b"), { recursive: true })
    expect(listParentModules(path.join(parent, "a", "b"))).toContain(
      path.join(parent, "node_modules"),
    )
  })

  it("writes the exact floor and a fresh consumer of the tarball under the temp folder, and prints the smoke call", () => {
    const checkout = makeCheckout({ engines: ">=22.12.0" })
    const result = prepare(checkout)
    expect(result.err).toBe("")
    expect(result.status).toBe(0)
    const consumer = String(result.written["consumer"])
    expect(result.written).toEqual({ version: "22.12.0", consumer })
    expect(path.dirname(consumer)).toBe(realpathSync(tmpdir()))
    expect(path.basename(consumer)).toMatch(/^node-floor-/u)
    expect(JSON.parse(readFileSync(path.join(consumer, "package.json"), "utf8"))).toEqual({
      name: "node-floor-consumer",
      private: true,
      dependencies: { "floor-fixture": "file:./floor-fixture-1.0.0.tgz" },
    })
    expect(result.out).toBe(
      [
        'Node.js floor: 22.12.0 (engines.node ">=22.12.0")',
        `Consumer: ${consumer}, with floor-fixture-1.0.0.tgz`,
        "Skipped exports: none",
        `Smoke call, from the checkout on Node.js 22.12.0: node scripts/smoke-floor.mjs ${JSON.stringify(consumer)}`,
        "",
      ].join("\n"),
    )
  })

  it("adds each declared consumer dependency at its package-lock.json version, and fails on one the lock lacks", () => {
    const lock = { packages: { "node_modules/react": { version: "19.2.1" } } }
    const ok = prepare(
      makeCheckout({ engines: ">=22", nodeFloor: { consumerDependencies: ["react"] }, lock }),
    )
    expect(ok.status).toBe(0)
    expect(
      JSON.parse(readFileSync(path.join(String(ok.written["consumer"]), "package.json"), "utf8"))
        .dependencies,
    ).toEqual({ "floor-fixture": "file:./floor-fixture-1.0.0.tgz", react: "19.2.1" })
    expect(ok.out).toContain("with floor-fixture-1.0.0.tgz and react@19.2.1")
    const missing = prepare(
      makeCheckout({ engines: ">=22", nodeFloor: { consumerDependencies: ["eslint"] }, lock }),
    )
    expect(missing.err).toBe(
      'node-floor: nodeFloor.consumerDependencies names "eslint", which package-lock.json does not hold at node_modules/eslint. Add it to devDependencies, or remove it from the list.\n',
    )
    const noLock = prepare(
      makeCheckout({ engines: ">=22", nodeFloor: { consumerDependencies: ["react"] } }),
    )
    expect(noLock.err).toContain("needs package-lock.json")
  })

  it("prints each skipped export with its reason, and leaves it out of exports.mjs", () => {
    const skip = [{ export: "./extra", reason: "its peer's own floor is higher" }]
    const result = prepare(makeCheckout({ engines: ">=22", nodeFloor: { skipExports: skip } }))
    expect(result.out).toContain("Skipped export ./extra: its peer's own floor is higher\n")
    const module = readFileSync(
      path.join(String(result.written["consumer"]), "exports.mjs"),
      "utf8",
    )
    expect(module).toContain('console.log("skipped ./extra: its peer\'s own floor is higher")')
    expect(module).not.toContain('import("floor-fixture/extra")')
  })
})

describe("node-floor settings", () => {
  const entries = { ".": "./a.js", "./b": "./b.js" }
  it("reads nothing as no extra dependencies and no skips", () => {
    expect(getNodeFloorOptions(undefined, entries)).toEqual({
      consumerDependencies: [],
      skipExports: [],
    })
  })
  it("refuses an unknown key, a bad list, a skip without a reason and a skip of an export that does not exist", () => {
    expect(() => getNodeFloorOptions([], entries)).toThrow("must be an object")
    expect(() => getNodeFloorOptions({ consumerDeps: [] }, entries)).toThrow(
      'has a key the job does not read: "consumerDeps". Use consumerDependencies or skipExports, or remove it.',
    )
    expect(() => getNodeFloorOptions({ consumerDependencies: [""] }, entries)).toThrow(
      "must be a list of package names",
    )
    expect(() => getNodeFloorOptions({ skipExports: {} }, entries)).toThrow("must be a list")
    expect(() =>
      getNodeFloorOptions({ skipExports: [{ export: "./b", reason: " " }] }, entries),
    ).toThrow("needs an export and a reason in each entry")
    expect(() =>
      getNodeFloorOptions({ skipExports: [{ export: "./c", reason: "r" }] }, entries),
    ).toThrow('names "./c", which is not in the package\'s exports. Name one of: ., ./b.')
  })
  it("reads this repository's own nodeFloor block: each skipped export is one the package has", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as { "internal-package-contract": { nodeFloor?: unknown } }
    const read = () =>
      getNodeFloorOptions(
        manifest["internal-package-contract"].nodeFloor,
        listExportEntries(manifest),
      )
    expect(read).not.toThrow()
    expect(read().skipExports.map((entry) => entry.export)).toEqual(["./tsconfig"])
  })
  it("reads the version package-lock.json holds for a root dependency only", () => {
    const lock = {
      packages: {
        "node_modules/a": { version: "1.2.3" },
        "node_modules/x/node_modules/b": { version: "2.0.0" },
      },
    }
    expect(getLockedVersion(lock, "a")).toBe("1.2.3")
    expect(getLockedVersion(lock, "b")).toBeUndefined()
    expect(getLockedVersion(undefined, "a")).toBeUndefined()
  })
})

describe("node-floor exports", () => {
  it("reads a string or missing exports as the one entry `.`", () => {
    expect(listExportEntries({ exports: "./i.js" })).toEqual({ ".": "./i.js" })
    expect(listExportEntries({ main: "./m.cjs" })).toEqual({ ".": "./m.cjs" })
    expect(listExportEntries({ exports: { import: "./i.js" } })).toEqual({
      ".": { import: "./i.js" },
    })
  })
  it("loads an entry by each condition it has, JSON by require, and a plain string by import only", () => {
    expect(listLoadKinds(".", "./i.js")).toEqual(["import"])
    expect(listLoadKinds(".", "./i.cjs")).toEqual(["import"])
    expect(listLoadKinds(".", ["./i.js"])).toEqual(["import"])
    expect(
      listLoadKinds(".", { import: { default: "./i.js" }, require: { default: "./i.cjs" } }),
    ).toEqual(["import", "require"])
    expect(listLoadKinds(".", { node: "./i.js" })).toEqual(["import"])
    expect(listLoadKinds(".", { require: "./i.cjs" })).toEqual(["require"])
    expect(listLoadKinds("./package.json", "./package.json")).toEqual(["require"])
    expect(listLoadKinds("./c", { default: "./c.json" })).toEqual(["require"])
  })
  it("names why it cannot load a pattern, a types-only entry, TypeScript source or a file that is not JavaScript", () => {
    expect(getNotLoadedReason("./*", "./*.js")).toBe("a pattern, which names no one file")
    expect(getNotLoadedReason(".", { types: "./i.d.ts" })).toBe("a types-only entry")
    expect(getNotLoadedReason(".", { default: "./i.d.mts" })).toBe("a types-only entry")
    expect(getNotLoadedReason("./logs", "./logs.ts")).toBe(
      "TypeScript source, which Node.js does not load from node_modules",
    )
    expect(getNotLoadedReason("./m", "./m.jsonc")).toBe(".jsonc is not a file Node.js loads")
    expect(getNotLoadedReason(".", "./bin/tool")).toBeUndefined()
    expect(getNotLoadedReason(".", "./i.mjs")).toBeUndefined()
    expect(listLoadKinds("./logs", "./logs.ts")).toEqual([])
  })
  it("writes a module that loads each entry by name, comparing a dual entry's names, and says what it did", () => {
    expect(
      getExportsModule({
        name: "p",
        entries: {
          ".": { import: "./i.js", require: "./i.cjs" },
          "./t": { types: "./t.d.ts" },
          "./e": "./e.js",
        },
        skipped: [],
      }),
    ).toBe(
      [
        "// Written by `internal-package-contract node-floor`. Loads every export of the package on this Node.js.",
        'import { createRequire } from "node:module"',
        "const require = createRequire(import.meta.url)",
        "function listNames(value, left) {",
        '  return Object.keys(value).filter((key) => !left.includes(key)).sort().join(", ")',
        "}",
        "{",
        '  const byImport = listNames(await import("p"), ["default", "module.exports"])',
        '  console.log("loaded . by import")',
        '  const byRequire = listNames(require("p"), ["default", "__esModule"])',
        '  console.log("loaded . by require")',
        "  if (byImport !== byRequire) {",
        '    console.error("the import and require sides of . export different names: by import [" + byImport + "], by require [" + byRequire + "]")',
        "    process.exit(1)",
        "  }",
        "}",
        'console.log("not loaded ./t: a types-only entry")',
        'await import("p/e")',
        'console.log("loaded ./e by import")',
        "",
      ].join("\n"),
    )
  })
})

describe("the scaffolded node-floor job", () => {
  const steps = listNodeFloorSteps()
  const floorPath = `${path.dirname(process.execPath)}${path.delimiter}${process.env["PATH"] ?? ""}`

  it("packs on 24, then sets up exactly the version node-floor read and checks that it runs", () => {
    const setups = steps.filter((step) => step.uses?.startsWith("actions/setup-node@"))
    expect(setups.map((step) => step.with?.["node-version"])).toEqual([
      "24.x",
      "${{ steps.floor.outputs.version }}",
    ])
    expect(steps.find((step) => step.id === "floor")?.run).toBe(
      'npm run contract -- node-floor --output "$GITHUB_OUTPUT"',
    )
    expect(
      steps
        .map((step) => [step.run, step["working-directory"]])
        .filter(([command]) => command !== undefined),
    ).toEqual([
      ["npm ci", undefined],
      ["npm run build --if-present", undefined],
      ['npm run contract -- node-floor --output "$GITHUB_OUTPUT"', undefined],
      ['test "$(node --version)" = "v${{ steps.floor.outputs.version }}"', undefined],
      ["npm install --no-audit --no-fund --ignore-scripts", "${{ steps.floor.outputs.consumer }}"],
      ["node exports.mjs", "${{ steps.floor.outputs.consumer }}"],
      ['node scripts/smoke-floor.mjs "${{ steps.floor.outputs.consumer }}"', undefined],
    ])
  })

  it("installs the tarball, loads every export and runs the smoke script on the floor, end to end", () => {
    const checkout = makeCheckout({ engines: `>=${process.versions.node}` })
    const prepared = prepare(checkout)
    expect(prepared.status).toBe(0)
    const outcomes = runFloorSteps({
      checkout,
      consumer: String(prepared.written["consumer"]),
      version: String(prepared.written["version"]),
      pathValue: floorPath,
    })
    expect(outcomes.map((outcome) => [outcome.step, outcome.status])).toEqual([
      ["The floor is the Node.js that runs", 0],
      ["Install the packed package on the floor", 0],
      ["Load every export on the floor", 0],
      ["Run the package's smoke script on the floor", 0],
    ])
    expect(outcomes[2]?.output).toBe(
      "loaded . by import\nloaded . by require\nloaded ./extra by import\nloaded ./package.json by require\n",
    )
    expect(outcomes[3]?.output).toBe("smoke ok\n")
  })

  it("fails at the export step when a dual entry's require side exports a name its import side lacks", () => {
    const checkout = makeCheckout({ engines: `>=${process.versions.node}` })
    writeFileSync(
      path.join(checkout, "dist", "index.cjs"),
      "exports.getHost = (url) => new URL(url).host\nexports.getOnlyByRequire = () => 1\n",
    )
    const prepared = prepare(checkout)
    const outcomes = runFloorSteps({
      checkout,
      consumer: String(prepared.written["consumer"]),
      version: String(prepared.written["version"]),
      pathValue: floorPath,
    })
    expect(outcomes.at(-1)?.step).toBe("Load every export on the floor")
    expect(outcomes.at(-1)?.status).toBe(1)
    expect(outcomes.at(-1)?.output).toContain(
      "the import and require sides of . export different names: by import [getHost], by require [getHost, getOnlyByRequire]",
    )
  })

  it("fails at the smoke step when the package calls what the floor lacks", () => {
    // The red evidence runs this on Node.js 22.0.0, where URL.parse does not exist; here the call is to a name no
    // Node.js has, so the same failure shows on any version.
    const checkout = makeCheckout({
      engines: `>=${process.versions.node}`,
      dist: "export function getHost(url) { return URL.notOnAnyNode(url).host }\n",
    })
    const prepared = prepare(checkout)
    const outcomes = runFloorSteps({
      checkout,
      consumer: String(prepared.written["consumer"]),
      version: String(prepared.written["version"]),
      pathValue: floorPath,
    })
    expect(outcomes.at(-1)?.step).toBe("Run the package's smoke script on the floor")
    expect(outcomes.at(-1)?.status).not.toBe(0)
    expect(outcomes.at(-1)?.output).toContain("URL.notOnAnyNode is not a function")
  })
})

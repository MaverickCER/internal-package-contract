import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  getExportsModule,
  getLockedVersion,
  getNodeFloorOptions,
  getNotLoadedReason,
  listExportEntries,
  listLoadKinds,
  listParentModules,
  run,
} from "../scripts/node-floor/run.mjs"

// The settings' exact messages, the shapes an `exports` field can take, and what the command says when npm fails.

const WHERE = 'package.json "internal-package-contract".nodeFloor'

describe("getNodeFloorOptions()", () => {
  const ENTRIES = { ".": "./a.js", "./b": "./b.js" }
  const getError = (block: unknown) => {
    try {
      getNodeFloorOptions(block, ENTRIES)
    } catch (error) {
      return (error as Error).message
    }
    return undefined
  }

  it("names the block that is not an object, and each key it does not read", () => {
    for (const block of [null, "x", 5, []])
      expect(getError(block)).toBe(
        `${WHERE} must be an object. Make it one, such as { "consumerDependencies": ["react"] }.`,
      )
    expect(getError({ a: 1, b: 2 })).toBe(
      `${WHERE} has a key the job does not read: "a", "b". Use consumerDependencies or skipExports, or remove it.`,
    )
  })

  it("takes package names that are text", () => {
    for (const consumerDependencies of ["react", [5], ["react", ""]])
      expect(getError({ consumerDependencies })).toBe(
        `${WHERE}.consumerDependencies must be a list of package names; each is installed at its package-lock.json version. Write it as ["react"].`,
      )
  })

  it("needs an export and a reason, both text, in every skip", () => {
    for (const entry of [null, "./b", {}, { export: 5, reason: "r" }, { export: "./b", reason: 5 }])
      expect(getError({ skipExports: [entry] })).toBe(
        `${WHERE}.skipExports needs an export and a reason in each entry; got ${JSON.stringify(entry)}. Write it as { "export": "./eslint-plugin", "reason": "eslint's own floor is higher" }.`,
      )
    expect(getError({ skipExports: [{ export: "./b", reason: "r" }] })).toBeUndefined()
  })
})

describe("the shapes of `exports`", () => {
  it("are one entry unless every key is a subpath", () => {
    expect(listExportEntries({})).toEqual({ ".": "./index.js" })
    for (const shape of ["", "./i.js", ["./i.js"], {}, { ".": "./i.js", import: "./i.js" }])
      expect(listExportEntries({ exports: shape })).toEqual({ ".": shape })
  })

  it("may exclude a subpath, or hold conditions neither side takes", () => {
    for (const target of [null, [], {}, { types: "./i.d.ts" }, { import: null }]) {
      expect(getNotLoadedReason(".", target), JSON.stringify(target)).toBe("a types-only entry")
      expect(listLoadKinds(".", target)).toEqual([])
    }
    expect(listLoadKinds(".", { require: { import: "./i.js" } })).toEqual([])
  })

  it("name a file judged by how it ends", () => {
    for (const file of ["./i.d.ts", "./i.d.mts", "./i.d.cts"])
      expect(getNotLoadedReason(".", file), file).toBe("a types-only entry")
    for (const file of ["./i.ts", "./i.mts", "./i.cts"])
      expect(getNotLoadedReason(".", file), file).toBe(
        "TypeScript source, which Node.js does not load from node_modules",
      )
    for (const file of ["./i.d.ts.js", "./i.ts.js"])
      expect(getNotLoadedReason(".", file), file).toBeUndefined()
  })
})

describe("getExportsModule()", () => {
  it("gives each skipped export its own reason, and requires what only require loads", () => {
    const lines = getExportsModule({
      name: "p",
      entries: { ".": "./i.js", "./a": "./a.js", "./b": "./b.js", "./c.json": "./c.json" },
      skipped: [
        { export: "./a", reason: "first" },
        { export: "./b", reason: "second" },
      ],
    }).split("\n")
    expect(lines.slice(6)).toEqual([
      'await import("p")',
      'console.log("loaded . by import")',
      'console.log("skipped ./a: first")',
      'console.log("skipped ./b: second")',
      'require("p/c.json")',
      'console.log("loaded ./c.json by require")',
      "",
    ])
  })
})

describe("getLockedVersion()", () => {
  it("has none for a lock without packages, or without a version", () => {
    for (const lock of [
      null,
      {},
      { packages: {} },
      { packages: { "node_modules/a": { version: 5 } } },
    ])
      expect(getLockedVersion(lock, "a")).toBeUndefined()
  })
})

describe("the command", () => {
  let base: string
  let checkout: string
  let temp: string
  beforeEach(() => {
    base = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-floor-exact-")))
    checkout = path.join(base, "checkout")
    temp = path.join(base, "a", "temp")
    mkdirSync(path.join(checkout, "scripts"), { recursive: true })
    mkdirSync(temp, { recursive: true })
    writeFileSync(path.join(checkout, "scripts", "smoke-floor.mjs"), "")
    putManifest({})
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  const putManifest = (over: Record<string, unknown>) =>
    writeFileSync(
      path.join(checkout, "package.json"),
      JSON.stringify({ name: "p", version: "1.0.0", engines: { node: ">=22.12.0" }, ...over }),
    )
  /**
   * An npm that prints `text`, through the interpreter line cross-spawn reads on every platform. Given a name, it
   * also packs a tarball of that name into the folder it is told.
   */
  const putNpm = (text: string, tarball = "") => {
    const file = path.join(base, "fake-npm")
    const pack = `require("node:fs").writeFileSync(require("node:path").join(process.argv.at(-1), ${JSON.stringify(tarball)}), "")\n`
    writeFileSync(
      file,
      `#!/usr/bin/env node\n${tarball === "" ? "" : pack}process.stdout.write(${JSON.stringify(text)})\nprocess.stderr.write("note\\n")\nprocess.exitCode = ${text === "bad" ? "1" : "0"}\n`,
    )
    chmodSync(file, 0o755)
    return file
  }
  const runWith = (npm: string, output = path.join(base, "output")) => {
    let out = ""
    let err = ""
    const status = run({
      argv: ["--output", output],
      cwd: checkout,
      io: {
        writeOut: (text) => {
          out += text
        },
        writeError: (text) => {
          err += text
        },
      },
      hooks: { npm, tmpdir: temp },
    })
    return { status, out, err }
  }

  it("refuses an empty output file name", () => {
    expect(runWith("npm", "").status).toBe(2)
  })

  it("says where it looked for package.json, and passes on what is wrong with the settings", () => {
    putManifest({ "internal-package-contract": { nodeFloor: null } })
    expect(runWith("npm")).toEqual({
      status: 1,
      out: "",
      err: `node-floor: ${WHERE} must be an object. Make it one, such as { "consumerDependencies": ["react"] }.\n`,
    })
    rmSync(path.join(checkout, "package.json"))
    expect(runWith("npm").err).toBe(
      `node-floor: there is no package.json in ${checkout}. Run it from the package checkout.\n`,
    )
  })

  it("prints what npm printed when it fails, and why when it cannot start", () => {
    expect(runWith(putNpm("bad"))).toEqual({
      status: 1,
      out: "",
      err: "node-floor: npm pack failed:\nnote\nbad\n",
    })
    expect(runWith(path.join(base, "no-such-npm")).err).toMatch(
      /^node-floor: npm pack failed:\nspawn(?:Sync)? .*ENOENT\n$/u,
    )
  })

  it("prints npm's answer when it names no tarball", () => {
    for (const text of ["[]", '[{"filename":5}]'])
      expect(runWith(putNpm(text)).err).toBe(
        `node-floor: npm pack printed no tarball name:\n${text}\n`,
      )
    expect(existsSync(path.join(base, "output"))).toBe(false)
  })

  it("takes no other file for the tarball", () => {
    expect(runWith(putNpm("", "notes.txt")).err).toBe(
      "node-floor: npm pack printed no tarball name:\n\n",
    )
  })

  it("packs this package alone where an .npmrc turns workspaces on", () => {
    putManifest({ name: "root-p", workspaces: ["packages/*"] })
    writeFileSync(path.join(checkout, ".npmrc"), "workspaces=true\n")
    for (const name of ["one", "two"]) {
      const folder = path.join(checkout, "packages", name)
      mkdirSync(folder, { recursive: true })
      writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name, version: "1.0.0" }))
    }
    const { status, out, err } = runWith("npm")
    expect(err).toBe("")
    expect(status).toBe(0)
    expect(out).toContain(", with root-p-1.0.0.tgz")
  })

  it("lists each consumer dependency with its version", () => {
    putManifest({
      "internal-package-contract": { nodeFloor: { consumerDependencies: ["a", "b"] } },
    })
    const packages = {
      "node_modules/a": { version: "1.0.0" },
      "node_modules/b": { version: "2.0.0" },
    }
    writeFileSync(path.join(checkout, "package-lock.json"), JSON.stringify({ packages }))
    const { status, out } = runWith(
      putNpm("[build] a script of the package printed this", "p-1.0.0.tgz"),
    )
    expect(status).toBe(0)
    expect(out).toContain(", with p-1.0.0.tgz and a@1.0.0, b@2.0.0\n")
    expect(readFileSync(path.join(base, "output"), "utf8")).toMatch(
      /^version=22\.12\.0\nconsumer=/u,
    )
  })

  it("lists every node_modules above the consumer, nearest first", () => {
    const near = path.join(base, "a", "node_modules")
    const far = path.join(base, "node_modules")
    mkdirSync(near)
    mkdirSync(far)
    expect(listParentModules(temp).slice(0, 2)).toEqual([near, far])
    expect(listParentModules(path.join(base, "a"))[0]).toBe(far)
    expect(runWith("npm").err).toContain(
      `node-floor: a folder above the consumer holds ${near}, ${far}`,
    )
  })
})

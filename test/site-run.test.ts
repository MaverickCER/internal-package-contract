import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getLegalEntries, renderFiles, run } from "../scripts/site/render-site.mjs"
import { getValidSite } from "./support-site.js"
import { writeModelFile } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-site-"))
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "demo-pkg", version: "0.4.2", license: "MIT" }),
  )
  mkdirSync(path.join(dir, "docs"))
  writeFileSync(path.join(dir, "docs", "site.json"), JSON.stringify(getValidSite()))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}
const read = (name: string) => readFileSync(path.join(dir, "docs", name), "utf8")

describe("renderFiles", () => {
  it("returns the page, the brief and the two shared assets, formatted", async () => {
    const files = await renderFiles({
      site: getValidSite(),
      pkg: { name: "demo-pkg", version: "0.4.2", license: "MIT" },
      outDir: dir,
    })
    expect(files.map((f) => f.name)).toEqual([
      "index.html",
      "brief.html",
      "styles.css",
      "script.js",
    ])
    const index = files[0]!.text
    expect(index.startsWith("<!doctype html>")).toBe(true)
    expect(index.split("\n").length).toBeGreaterThan(50)
    expect(files[2]!.text).toContain("Landing page shared by every MaverickCER package")
    const listed = await renderFiles({
      site: getValidSite(),
      pkg: { name: "demo-pkg", version: "0.4.2", license: "MIT" },
      outDir: dir,
      legal: [],
    })
    expect(files).toEqual(listed)
  })
})

describe("run", () => {
  it("writes the four files into the output directory and says so", async () => {
    const r = getIo()
    expect(await run([], dir, r.io)).toBe(0)
    for (const name of ["index.html", "brief.html", "styles.css", "script.js"])
      expect(read(name).length).toBeGreaterThan(100)
    expect(r.out.join("")).toBe(
      "[site] wrote index.html, brief.html, styles.css, script.js to docs\n",
    )
  })
  it("is stable: a second run changes nothing, and --check agrees", async () => {
    await run([], dir, getIo().io)
    const first = read("index.html")
    await run([], dir, getIo().io)
    expect(read("index.html")).toBe(first)
    const r = getIo()
    expect(await run(["--check"], dir, r.io)).toBe(0)
    expect(r.out.join("")).toBe("[site] docs is up to date.\n")
  })
  it("--check fails, naming each stale file and the command that fixes it, and writes nothing", async () => {
    await run([], dir, getIo().io)
    writeFileSync(path.join(dir, "docs", "index.html"), "hand edited")
    rmSync(path.join(dir, "docs", "script.js"))
    const r = getIo()
    expect(await run(["--check"], dir, r.io)).toBe(1)
    expect(r.err.join("")).toBe(
      "[site] docs is stale: index.html, script.js. Run `npx internal-package-contract site` and commit the result.\n",
    )
    expect(read("index.html")).toBe("hand edited")
  })
  it("refuses invalid content, listing every problem, and writes nothing", async () => {
    const bad = getValidSite() as Record<string, unknown>
    delete bad["hero"]
    delete bad["brief"]
    writeFileSync(path.join(dir, "docs", "site.json"), JSON.stringify(bad))
    const r = getIo()
    expect(await run([], dir, r.io)).toBe(1)
    expect(r.err.join("")).toBe(
      "[site] docs/site.json does not meet the bar:\n- hero is required. Add the section.\n- brief is required. Add the section.\n",
    )
    expect(() => read("index.html")).toThrow()
  })
  it("says clearly when there is no content file, or it is not JSON", async () => {
    rmSync(path.join(dir, "docs", "site.json"))
    const r = getIo()
    expect(await run([], dir, r.io)).toBe(1)
    expect(r.err.join("")).toContain("docs/site.json not found")
    writeFileSync(path.join(dir, "docs", "site.json"), "{ nope")
    const r2 = getIo()
    expect(await run([], dir, r2.io)).toBe(1)
    expect(r2.err.join("")).toContain("docs/site.json is not valid JSON")
  })
  it("says clearly when package.json is missing or is not JSON, instead of crashing", async () => {
    const r = getIo()
    rmSync(path.join(dir, "package.json"))
    expect(await run([], dir, r.io)).toBe(1)
    expect(r.err.join("")).toBe("[site] package.json is missing or is not valid JSON.\n")
    writeFileSync(path.join(dir, "package.json"), "{ nope")
    const r2 = getIo()
    expect(await run([], dir, r2.io)).toBe(1)
    expect(r2.err.join("")).toBe("[site] package.json is missing or is not valid JSON.\n")
  })
  it("takes the content file and the output directory from flags", async () => {
    mkdirSync(path.join(dir, "site-src"))
    writeFileSync(path.join(dir, "site-src", "content.json"), JSON.stringify(getValidSite()))
    const r = getIo()
    expect(await run(["--content", "site-src/content.json", "--out", "public"], dir, r.io)).toBe(0)
    expect(readFileSync(path.join(dir, "public", "index.html"), "utf8").length).toBeGreaterThan(100)
    expect(r.out.join("")).toContain("to public")
  })
  it("indexes the legal considerations the API model records, each export once, and --check sees a change", async () => {
    const getModel = (docComment: string) => ({
      members: [
        {
          members: [
            {
              kind: "Function",
              name: "readStorage",
              releaseTag: "Public",
              docComment,
              fileUrlPath: "src/read.ts",
              excerptTokens: [
                { kind: "Content", text: "export declare function readStorage(): void;" },
              ],
            },
            {
              kind: "Function",
              name: "plain",
              releaseTag: "Public",
              docComment: "/** Plain. */",
              excerptTokens: [],
            },
          ],
        },
      ],
    })
    const write = (target: string, docComment: string) => {
      const folder = path.join(dir, ".repo-contract", "api-contract", target)
      mkdirSync(folder, { recursive: true })
      writeModelFile(path.join(folder, "baseline.api.json"), JSON.stringify(getModel(docComment)))
    }
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "demo-pkg",
        version: "0.4.2",
        license: "MIT",
        exports: { ".": "./dist/index.js", "./more": "./dist/more.js" },
      }),
    )
    const legal = "/**\n * Reads.\n * @legalConsiderations\n * - Default and why: off.\n */"
    write("index", legal)
    write("more", legal)
    const first = getIo()
    expect(await run([], dir, first.io)).toBe(0)
    const index = read("index.html")
    expect(index.split("<code>readStorage</code> from <code>demo-pkg</code>")).toHaveLength(2)
    expect(index).not.toContain("<code>plain</code>")
    expect(index).not.toContain("demo-pkg/more</code>")
    write("index", "/**\n * Reads.\n * @legalConsiderations\n * - Default and why: on.\n */")
    const check = getIo()
    expect(await run(["--check"], dir, check.io)).toBe(1)
    expect(check.err.join("")).toContain("index.html")
  })

  it("lists what each export and each of its members documents, and nothing for one that documents neither", () => {
    const getItem = (name: string, body: string, members: unknown[] = []) => ({
      kind: "Interface",
      name,
      releaseTag: "Public",
      docComment: `/**\n * ${name}.\n${body} */`,
      excerptTokens: [{ kind: "Content", text: name }],
      members,
    })
    const LEGAL = " * @legalConsiderations\n * - Default and why: off.\n"
    const TRADEOFFS = " * @tradeoffs\n * - Slower.\n"
    const folder = path.join(dir, ".repo-contract", "api-contract", "index")
    mkdirSync(folder, { recursive: true })
    writeModelFile(
      path.join(folder, "baseline.api.json"),
      JSON.stringify({
        members: [
          {
            members: [
              getItem("Both", LEGAL + TRADEOFFS),
              getItem("Neither", "", [
                { ...getItem("cost", TRADEOFFS), kind: "PropertySignature" },
                { ...getItem("law", LEGAL), kind: "PropertySignature" },
                { ...getItem("plain", ""), kind: "PropertySignature" },
              ]),
            ],
          },
        ],
      }),
    )
    const pkg = { name: "demo-pkg", version: "0.4.2", exports: { ".": "./dist/index.js" } }
    const found = getLegalEntries(dir, pkg)
    expect(
      found.map((entry) => [entry.name, entry.specifier, Object.keys(entry).slice(2)]),
    ).toEqual([
      ["Both", "demo-pkg", ["legalConsiderations", "tradeoffs"]],
      ["Neither.cost", "demo-pkg", ["tradeoffs"]],
      ["Neither.law", "demo-pkg", ["legalConsiderations"]],
    ])
  })

  it("rejects an unknown flag with the usage", async () => {
    const r = getIo()
    expect(await run(["--bogus"], dir, r.io)).toBe(1)
    expect(r.err.join("")).toContain("Usage: internal-package-contract site")
  })
})

describe("internal-package-contract site", () => {
  it("is reachable from the command line, with the same exit code and message", () => {
    const bin = path.resolve(import.meta.dirname, "../bin/contract.mjs")
    const ok = spawnSync(process.execPath, [bin, "site"], { cwd: dir, encoding: "utf8" })
    expect(ok.status).toBe(0)
    expect(ok.stdout).toBe("[site] wrote index.html, brief.html, styles.css, script.js to docs\n")
    const stale = spawnSync(process.execPath, [bin, "site", "--bogus"], {
      cwd: dir,
      encoding: "utf8",
    })
    expect(stale.status).toBe(1)
    expect(stale.stderr).toContain("Usage: internal-package-contract site")
  })
})

describe("renderFiles -- the package's own Prettier settings", () => {
  it("formats the generated script with the consumer's configuration", async () => {
    // Prettier caches a directory's configuration, so each setting gets its own directory.
    const getScriptWith = async (semi: boolean) => {
      const own = mkdtempSync(path.join(tmpdir(), "ipc-site-prettier-"))
      try {
        writeFileSync(path.join(own, ".prettierrc.json"), JSON.stringify({ semi }))
        const files = await renderFiles({
          site: getValidSite(),
          pkg: { name: "demo-pkg", version: "0.4.2" },
          outDir: own,
        })
        return files.find((file) => file.name === "script.js")?.text ?? ""
      } finally {
        rmSync(own, { recursive: true, force: true })
      }
    }
    expect(await getScriptWith(false)).not.toMatch(/;\n/)
    expect(await getScriptWith(true)).toMatch(/;\n/)
  })
})

describe("run -- flags", () => {
  it("takes the value after --content and --out, in either order", async () => {
    writeFileSync(path.join(dir, "elsewhere.json"), JSON.stringify(getValidSite()))
    const { out, io: sinks } = getIo()
    expect(await run(["--out", "site-out", "--content", "elsewhere.json"], dir, sinks)).toBe(0)
    expect(out.join("")).toBe(
      "[site] wrote index.html, brief.html, styles.css, script.js to site-out\n",
    )
  })
  it("rejects a flag with no value and an unknown flag with the usage line", async () => {
    const first = getIo()
    expect(await run(["--out"], dir, first.io)).toBe(1)
    expect(first.err.join("")).toContain("Usage: internal-package-contract site")
    const second = getIo()
    expect(await run(["--nope"], dir, second.io)).toBe(1)
    expect(second.err.join("")).toContain("Usage: internal-package-contract site")
  })
})

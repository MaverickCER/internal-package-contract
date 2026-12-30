// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const CHECK_SCRIPT = path.join(REPO_ROOT, "scripts", "check-typedoc-config.mjs")
const SPEC = "@maverickcer/internal-package-contract/config/typedoc-markdown"
const A11Y = "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label"
const LAND = "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks"
const LEGAL = "@maverickcer/internal-package-contract/config/typedoc-legal-notice"
const MINIMATCH = "@maverickcer/internal-package-contract/config/typedoc-minimatch"
const MARKDOWN = "typedoc-plugin-markdown"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-typedoc-markdown-"))
  mkdirSync(path.join(dir, "node_modules", "@maverickcer"), { recursive: true })
  // The package's installed copy of this one, so `extends` and the config export resolve as in a package.
  symlinkSync(
    REPO_ROOT,
    path.join(dir, "node_modules", "@maverickcer", "internal-package-contract"),
    "dir",
  )
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "0.1.0" }))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, value: unknown) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), JSON.stringify(value))
}

/** The options the Markdown report's config export gives TypeDoc, loaded the way TypeDoc loads one: from the package's root. */
const getMarkdownOptions = () => {
  const source = `const spec = ${JSON.stringify(SPEC)}
// A JSON options file needs the import attribute; any other error is the file's own, and is what the test reads.
const loaded = await import(spec).catch((error) => {
  if (error.code !== "ERR_IMPORT_ATTRIBUTE_MISSING") throw error
  return import(spec, { with: { type: "json" } })
})
process.stdout.write(JSON.stringify(loaded.default))`
  const out = spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    cwd: dir,
    encoding: "utf8",
  })
  return {
    status: out.status,
    stderr: out.stderr,
    options: out.status === 0 ? JSON.parse(out.stdout) : undefined,
  }
}

describe("the Markdown API report's TypeDoc options", { timeout: 180_000 }, () => {
  it("keep the plugins typedoc.json ends with, but the HTML-only ones, and add the Markdown plugin last", () => {
    write("typedoc.json", {
      extends: ["@maverickcer/internal-package-contract/config/typedoc"],
      plugin: [A11Y, LAND, LEGAL, "typedoc-plugin-mdn-links"],
    })
    const { options, stderr } = getMarkdownOptions()
    expect(options?.plugin, stderr).toEqual([LEGAL, "typedoc-plugin-mdn-links", MARKDOWN])
  })

  it("leave out the landmarks and search-label plugins however they are named, since they rewrite HTML pages", () => {
    const config = path.join(REPO_ROOT, "config")
    write("typedoc.json", {
      extends: ["@maverickcer/internal-package-contract/config/typedoc"],
      plugin: [
        `${A11Y}.mjs`,
        path.join(config, "typedoc-a11y-landmarks.mjs"),
        "internal-package-contract/config/typedoc-a11y-landmarks",
        LEGAL,
        "typedoc-a11y-landmarks-extra",
        "./plugins/typedoc-a11y-search-label.mjs",
      ],
    })
    const { options, stderr } = getMarkdownOptions()
    expect(options?.plugin, stderr).toEqual([
      LEGAL,
      "typedoc-a11y-landmarks-extra",
      path.join(realpathSync(dir), "plugins", "typedoc-a11y-search-label.mjs"),
      MARKDOWN,
    ])
  })

  it("leave out an HTML-only plugin reached through a symlinked folder, matched by its real path", () => {
    // A package whose copy of the standard sits behind a link with another name, as a workspace or a linked install
    // gives it: no "internal-package-contract/config/" in the path, the same file underneath.
    symlinkSync(REPO_ROOT, path.join(dir, "vendor-standard"), "dir")
    write("typedoc.json", {
      extends: ["@maverickcer/internal-package-contract/config/typedoc"],
      plugin: [
        LEGAL,
        "./vendor-standard/config/typedoc-a11y-landmarks.mjs",
        path.join(dir, "vendor-standard", "config", "typedoc-a11y-search-label.mjs"),
      ],
    })
    const { options, stderr } = getMarkdownOptions()
    expect(options?.plugin, stderr).toEqual([LEGAL, MARKDOWN])
  })

  it("take the bundled plugins from the configuration typedoc.json extends", () => {
    write("typedoc.json", { extends: ["@maverickcer/internal-package-contract/config/typedoc"] })
    const { options, stderr } = getMarkdownOptions()
    expect(options?.plugin, stderr).toEqual([MINIMATCH, LEGAL, MARKDOWN])
  })

  it("resolve a relative plugin against the file that names it, as TypeDoc does", () => {
    write("config/typedoc.base.json", {
      extends: ["@maverickcer/internal-package-contract/config/typedoc"],
      plugin: [A11Y, LAND, LEGAL, "./plugins/own.mjs"],
    })
    write("typedoc.json", { extends: ["./config/typedoc.base.json"] })
    const { options, stderr } = getMarkdownOptions()
    expect(options?.plugin, stderr).toEqual([
      LEGAL,
      // TypeDoc runs in the package's real folder, so the path is the real one.
      path.join(realpathSync(dir), "config", "plugins", "own.mjs"),
      MARKDOWN,
    ])
  })

  it("stop with what to do when TypeDoc runs where there is no typedoc.json", () => {
    const { status, stderr } = getMarkdownOptions()
    expect(status).not.toBe(0)
    expect(stderr).toContain("Run TypeDoc from the package's root, where typedoc.json is")
  })

  /** A package made from the template's TypeDoc and TypeScript files, then TypeDoc run in it with `args`. */
  const buildWithTemplate = (...args: string[]) => buildWithSource(ADD_ONE, ...args)
  const ADD_ONE =
    "/**\n * Adds one.\n * @param n - a number.\n * @returns the number plus one.\n * @legalConsiderations\n * - None for a number.\n */\nexport function addOne(n: number): number {\n  return n + 1\n}\n"
  /** {@link buildWithTemplate} with `source` as src/index.ts. */
  const buildWithSource = (source: string, ...args: string[]) => {
    for (const file of ["typedoc.json", "typedoc.markdown.json", "tsconfig.json"])
      cpSync(path.join(REPO_ROOT, "template", "package", file), path.join(dir, file))
    mkdirSync(path.join(dir, "src"))
    writeFileSync(path.join(dir, "src", "index.ts"), source)
    // A package's install as npm lays it out: TypeDoc, the Markdown plugin and this package are real folders in its
    // node_modules, so a plugin TypeDoc imports by name resolves from there and every plugin shares one TypeDoc.
    // Through a symlink Node would load TypeDoc from this repository's real path instead, where this package's own
    // name does not resolve.
    const ipc = path.join(dir, "node_modules", "@maverickcer", "internal-package-contract")
    rmSync(ipc, { recursive: true, force: true })
    mkdirSync(ipc)
    for (const entry of ["package.json", "tsconfig.json", "config"])
      cpSync(path.join(REPO_ROOT, entry), path.join(ipc, entry), { recursive: true })
    const copied = new Set(["typedoc", "typedoc-plugin-markdown"])
    for (const tool of copied)
      cpSync(path.join(REPO_ROOT, "node_modules", tool), path.join(dir, "node_modules", tool), {
        recursive: true,
      })
    // Everything else they import, from this repository's own install.
    for (const entry of readdirSync(path.join(REPO_ROOT, "node_modules"))) {
      if (entry.startsWith(".") || entry === "@maverickcer" || copied.has(entry)) continue
      symlinkSync(
        path.join(REPO_ROOT, "node_modules", entry),
        path.join(dir, "node_modules", entry),
        "dir",
      )
    }
    return spawnSync(
      process.execPath,
      [path.join(dir, "node_modules", "typedoc", "bin", "typedoc"), ...args],
      { cwd: dir, encoding: "utf8" },
    )
  }
  const getLoaded = (log: string) =>
    log.split("\n").filter((line) => line.includes("Loaded plugin"))

  it(
    "build the HTML site with the template's typedoc.json and both accessibility plugins",
    { timeout: 180_000 },
    () => {
      const out = buildWithTemplate()
      const log = `${out.stdout}\n${out.stderr}`
      expect(out.status, log).toBe(0)
      expect(getLoaded(log).join("\n")).toMatch(/typedoc-a11y-landmarks/u)
      expect(getLoaded(log).join("\n")).toMatch(/typedoc-a11y-search-label/u)
      const page = readFileSync(path.join(dir, "docs", "api", "index.html"), "utf8")
      expect(page).toContain('id="tsd-main"')
      expect(page).toContain("tsd-skip-links")
      expect(page).toContain("Search the documentation")
    },
  )

  it(
    "build the Markdown report with the template's files and the whole bundled chain",
    { timeout: 180_000 },
    () => {
      // Guides the HTML site publishes as project documents: the Markdown report leaves them out, since it diffs the
      // API surface and a guide edit would otherwise change it.
      writeFileSync(path.join(dir, "GUIDE.md"), "# Guide\n")
      mkdirSync(path.join(dir, "docs"), { recursive: true })
      writeFileSync(path.join(dir, "docs", "usage.md"), "# Usage\n")
      const out = buildWithTemplate("--options", "typedoc.markdown.json")
      const log = `${out.stdout}\n${out.stderr}`
      expect(out.status, log).toBe(0)
      // The legal notice and the Markdown plugin load; the two that work on HTML pages do not.
      expect(getLoaded(log).join("\n")).toMatch(/typedoc-legal-notice/u)
      expect(getLoaded(log).join("\n")).toMatch(/typedoc-plugin-markdown/u)
      expect(log).not.toMatch(/typedoc-a11y-(landmarks|search-label)/u)
      const report = path.join(dir, "docs", "api-report")
      expect(existsSync(report)).toBe(true)
      const pages = readdirSync(report, { recursive: true, encoding: "utf8" }).filter((file) =>
        file.endsWith(".md"),
      )
      expect(pages.length).toBeGreaterThan(0)
      expect(existsSync(path.join(report, "documents"))).toBe(false)
      expect(pages.filter((file) => /guide|usage/iu.test(file))).toEqual([])
      // The legal notice works on the comments, not the HTML, so the Markdown report keeps it.
      const text = pages.map((file) => readFileSync(path.join(report, file), "utf8")).join("\n")
      expect(text).toContain("This is not legal advice.")
    },
  )

  /**
   * Runs TypeDocConfig in the package after a build. The build copies this package into node_modules; the check runs
   * from this repository, so it is linked back first, as an install the check runs from resolves its own bundled
   * configuration.
   */
  const runCheckLinked = () => {
    const ipc = path.join(dir, "node_modules", "@maverickcer", "internal-package-contract")
    rmSync(ipc, { recursive: true, force: true })
    symlinkSync(REPO_ROOT, ipc, "dir")
    return spawnSync(process.execPath, [CHECK_SCRIPT], { cwd: dir, encoding: "utf8" })
  }
  /** An export tagged @internal beside the template's public one. */
  const WITH_INTERNAL = `${ADD_ONE}/**\n * Rounds for addOne.\n * @internal\n * @param n - a number.\n * @returns the rounded number.\n * @legalConsiderations\n * - None for a number.\n */\nexport function roundForAddOne(n: number): number {\n  return Math.round(n)\n}\n`
  const readAll = (folder: string, suffix: string) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(suffix))
      .map((file) => readFileSync(path.join(folder, file), "utf8"))
      .join("\n")

  it(
    "leave an export tagged @internal out of the HTML site and the Markdown report, as stripInternal leaves it out of the types",
    { timeout: 360_000 },
    () => {
      const site = buildWithSource(WITH_INTERNAL)
      expect(site.status, `${site.stdout}\n${site.stderr}`).toBe(0)
      const html = readAll(path.join(dir, "docs", "api"), ".html")
      expect(html).toContain("addOne")
      expect(html).not.toContain("roundForAddOne")
      const report = spawnSync(
        process.execPath,
        [
          path.join(dir, "node_modules", "typedoc", "bin", "typedoc"),
          "--options",
          "typedoc.markdown.json",
        ],
        { cwd: dir, encoding: "utf8" },
      )
      expect(report.status, `${report.stdout}\n${report.stderr}`).toBe(0)
      const markdown = readAll(path.join(dir, "docs", "api-report"), ".md")
      expect(markdown).toContain("addOne")
      expect(markdown).not.toContain("roundForAddOne")
      // The report TypeDocConfig reads passes as it is.
      const check = runCheckLinked()
      const problems = (JSON.parse(check.stdout) as { problems?: string[] }).problems ?? []
      expect(problems, problems.join("\n")).toEqual([])
    },
  )

  it(
    "flag an export tagged @internal with the Internal mark TypeDocConfig finds, when excludeInternal is off",
    { timeout: 180_000 },
    () => {
      const out = buildWithSource(
        WITH_INTERNAL,
        "--options",
        "typedoc.markdown.json",
        "--excludeInternal",
        "false",
      )
      expect(out.status, `${out.stdout}\n${out.stderr}`).toBe(0)
      const markdown = readAll(path.join(dir, "docs", "api-report"), ".md")
      expect(markdown).toContain("roundForAddOne")
      expect(markdown).toContain("**`Internal`**")
      const check = runCheckLinked()
      const problems = (JSON.parse(check.stdout) as { problems?: string[] }).problems ?? []
      expect(problems.join("\n")).toMatch(/publishes an export tagged @internal/u)
    },
  )

  it("still fail TypeDocConfig on a typedoc.json that drops either accessibility plugin, beside the Markdown one", () => {
    cpSync(
      path.join(REPO_ROOT, "template", "package", "typedoc.markdown.json"),
      path.join(dir, "typedoc.markdown.json"),
    )
    for (const [kept, dropped] of [
      [A11Y, LAND],
      [LAND, A11Y],
    ]) {
      write("typedoc.json", {
        extends: ["@maverickcer/internal-package-contract/config/typedoc"],
        plugin: [kept, LEGAL],
      })
      const out = spawnSync(process.execPath, [CHECK_SCRIPT], { cwd: dir, encoding: "utf8" })
      const result = JSON.parse(out.stdout) as { state: string; problems: string[] }
      expect(result.state).toBe("problem")
      // Both configurations end with typedoc.json's list, so each names the dropped plugin; the Markdown one is
      // not asked for it.
      expect(result.problems).toEqual([
        expect.stringMatching(
          new RegExp(
            `^typedoc\\.json: its "plugin" list replaces the bundled one and leaves out "${dropped}"`,
            "u",
          ),
        ),
      ])
    }
  })

  it("pass TypeDocConfig in a package that has the template's typedoc.json and typedoc.markdown.json", () => {
    cpSync(
      path.join(REPO_ROOT, "template", "package", "typedoc.json"),
      path.join(dir, "typedoc.json"),
    )
    cpSync(
      path.join(REPO_ROOT, "template", "package", "typedoc.markdown.json"),
      path.join(dir, "typedoc.markdown.json"),
    )
    const out = spawnSync(process.execPath, [CHECK_SCRIPT], { cwd: dir, encoding: "utf8" })
    expect(out.status, out.stderr).toBe(0)
    expect(JSON.parse(out.stdout)).toEqual({
      ok: true,
      state: "current",
      file: "typedoc.json, typedoc.markdown.json",
      files: ["typedoc.json", "typedoc.markdown.json"],
    })
  })
})

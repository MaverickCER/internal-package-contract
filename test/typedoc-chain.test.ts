import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  HTML_ONLY_PLUGINS,
  getEffective,
  getIsHtmlOnly,
  getMarkdownOptions,
  getMarkdownPlugins,
  getReal,
  MARKDOWN_CONFIG,
  MARKDOWN_OPTIONS,
  MARKDOWN_PLUGIN,
  resolveFrom,
} from "../config/typedoc-chain.mjs"

const CONFIG_DIR = path.resolve(import.meta.dirname, "..", "config")
const BUNDLED = "@maverickcer/internal-package-contract/config"

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-typedoc-chain-")))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const at = (name: string): string => path.join(dir, name)
const write = (name: string, value: unknown): string => {
  mkdirSync(path.dirname(at(name)), { recursive: true })
  writeFileSync(at(name), typeof value === "string" ? value : JSON.stringify(value))
  return at(name)
}
/** Reads a configuration as the check does, naming a file by its path from the folder. */
const read = (name: string) => {
  const problems: string[] = []
  const context = { name: (file: string) => path.relative(dir, file), root: dir }
  const options = getEffective(at(name), [], problems, context)
  return { options: { ...options }, problems }
}

describe("the constants", () => {
  it("name the Markdown configuration, its plugin and its options", () => {
    expect(MARKDOWN_CONFIG).toBe(path.join(CONFIG_DIR, "typedoc-markdown.mjs"))
    expect(MARKDOWN_PLUGIN).toBe("typedoc-plugin-markdown")
    expect(MARKDOWN_OPTIONS).toEqual({
      disableSources: true,
      outputFileStrategy: "modules",
      hidePageHeader: true,
      hideBreadcrumbs: true,
      useCodeBlocks: true,
      expandObjects: true,
      parametersFormat: "table",
      excludeInternal: true,
      projectDocuments: [],
    })
    expect(HTML_ONLY_PLUGINS).toEqual(["typedoc-a11y-landmarks", "typedoc-a11y-search-label"])
  })
})

describe("getIsHtmlOnly", () => {
  it("knows a bundled HTML plugin by either package name, with or without its extension, on any platform", () => {
    for (const entry of [
      `${BUNDLED}/typedoc-a11y-landmarks`,
      `${BUNDLED}/typedoc-a11y-search-label.mjs`,
      "internal-package-contract/config/typedoc-a11y-landmarks",
      String.raw`C:\p\node_modules\internal-package-contract\config\typedoc-a11y-landmarks.mjs`,
    ])
      expect(getIsHtmlOnly(entry), entry).toBe(true)
  })

  it("does not take another plugin, or a name that only contains one, for it", () => {
    for (const entry of [
      `${BUNDLED}/typedoc-legal-notice`,
      "my-internal-package-contract/config/typedoc-a11y-landmarks",
      `${BUNDLED}/typedoc-a11y-landmarks-extra`,
      `${BUNDLED}/typedoc-a11y-landmarksxmjs`,
      "",
      7,
      undefined,
    ])
      expect(getIsHtmlOnly(entry), String(entry)).toBe(false)
  })

  it("knows the file itself under another name", () => {
    symlinkSync(path.join(CONFIG_DIR, "typedoc-a11y-landmarks.mjs"), at("mine.mjs"), "file")
    symlinkSync(path.join(CONFIG_DIR, "typedoc-legal-notice.mjs"), at("legal.mjs"), "file")
    expect(getIsHtmlOnly(at("mine.mjs"))).toBe(true)
    expect(getIsHtmlOnly(at("legal.mjs"))).toBe(false)
  })
})

describe("getReal and resolveFrom", () => {
  it("gives back a path that is not there", () => {
    expect(getReal(at("none"))).toBe(at("none"))
  })

  it("resolves a path against the file that names it, exactly as written", () => {
    const file = write("sub/base.json", {})
    expect(resolveFrom("./base.json", at("sub/typedoc.json"))).toBe(file)
    expect(resolveFrom("../sub/base.json", at("sub/typedoc.json"))).toBe(file)
    expect(resolveFrom(file, at("typedoc.json"))).toBe(file)
    expect(resolveFrom("./base", at("sub/typedoc.json"))).toBeUndefined()
    expect(resolveFrom(at("sub/base"), at("typedoc.json"))).toBeUndefined()
  })

  it("resolves a package from the file's folder, and nothing for one that is not installed", () => {
    const file = write("node_modules/base/typedoc.json", {})
    expect(resolveFrom("base/typedoc.json", at("typedoc.json"))).toBe(file)
    expect(resolveFrom("not-installed/typedoc.json", at("typedoc.json"))).toBeUndefined()
  })
})

describe("getEffective", () => {
  it("reads each option with the file that set it, a file's own options over what it extends", () => {
    write("a.json", { plugin: ["a"], blockTags: ["@a"], excludeInternal: true })
    write("b.json", { plugin: ["b"], modifierTags: ["@b"], projectDocuments: ["b.md"] })
    write("typedoc.json", { extends: ["./a.json", "./b.json"], blockTags: ["@own"] })
    expect(read("typedoc.json")).toEqual({
      problems: [],
      options: {
        plugin: { list: ["b"], file: at("b.json") },
        blockTags: { list: ["@own"], file: at("typedoc.json") },
        modifierTags: { list: ["@b"], file: at("b.json") },
        projectDocuments: { list: ["b.md"], file: at("b.json") },
        excludeInternal: { value: true, file: at("a.json") },
      },
    })
  })

  it("takes one extends written as text, and an excludeInternal of false", () => {
    write("a.json", { excludeInternal: true })
    write("typedoc.json", { extends: "./a.json", excludeInternal: false })
    expect(read("typedoc.json")).toEqual({
      problems: [],
      options: { excludeInternal: { value: false, file: at("typedoc.json") } },
    })
  })

  it("leaves out an option of the wrong kind, and reads nothing from an empty file", () => {
    write("typedoc.json", { plugin: "a", excludeInternal: "yes" })
    expect(read("typedoc.json")).toEqual({ problems: [], options: {} })
    write("typedoc.json", "")
    expect(read("typedoc.json")).toEqual({ problems: [], options: {} })
  })

  it("says which file cannot be read, and why", () => {
    expect(read("none.json")).toEqual({
      options: {},
      problems: [
        "none.json cannot be read (ENOENT), so the check cannot read its plugins and tags. Make it a file you can read, then run the contract again.",
      ],
    })
  })

  it("says which file is not JSON, and reads nothing from it", () => {
    const problem =
      "typedoc.json is not JSON, so the check cannot read its plugins and tags. Fix it and run the contract again."
    for (const text of ["{", "null", '[{ "plugin": ["a"] }]']) {
      write("typedoc.json", text)
      expect(read("typedoc.json"), text).toEqual({ options: {}, problems: [problem] })
    }
  })

  it("names an extends it cannot follow and goes on with the next", () => {
    write("folder/typedoc.json", {})
    write("last.json", { plugin: ["last"] })
    write("typedoc.json", {
      extends: ["./none.json", "./folder", "./folder/", "./typedoc.json", "./last.json"],
    })
    expect(read("typedoc.json")).toEqual({
      options: { plugin: { list: ["last"], file: at("last.json") } },
      problems: [
        'typedoc.json: extends "./none.json", which cannot be found from there. Fix the path or install the package it names.',
        'typedoc.json: extends "./folder", which is a folder. Name the configuration file inside it, such as "./folder/typedoc.json".',
        'typedoc.json: extends "./folder/", which is a folder. Name the configuration file inside it, such as "./folder/typedoc.json".',
        'typedoc.json: extends "./typedoc.json", which extends it again. Remove the loop.',
      ],
    })
  })

  it("stops at a loop through another file", () => {
    write("a.json", { extends: ["./typedoc.json"] })
    write("typedoc.json", { extends: ["./a.json"] })
    expect(read("typedoc.json").problems).toEqual([
      'a.json: extends "./typedoc.json", which extends it again. Remove the loop.',
    ])
  })

  it("reads a file that two others extend, which is no loop", () => {
    write("shared.json", { plugin: ["shared"] })
    write("a.json", { extends: ["./shared.json"] })
    write("b.json", { extends: ["./shared.json"] })
    write("typedoc.json", { extends: ["./a.json", "./b.json"] })
    expect(read("typedoc.json")).toEqual({
      problems: [],
      options: { plugin: { list: ["shared"], file: at("shared.json") } },
    })
  })

  it("follows a hundred files deep, and says so when there are more", () => {
    write("0.json", { plugin: ["deep"] })
    for (let i = 1; i <= 100; i += 1)
      write(`${String(i)}.json`, { extends: [`./${String(i - 1)}.json`] })
    expect(read("99.json")).toEqual({
      problems: [],
      options: { plugin: { list: ["deep"], file: at("0.json") } },
    })
    expect(read("100.json")).toEqual({
      options: {},
      problems: [
        "0.json: is extended through 100 other files, which is more than this package follows. Extend it from a file nearer the first one.",
      ],
    })
  })

  it("works out the Markdown configuration's plugins from the folder's typedoc.json", () => {
    write("typedoc.json", { plugin: ["mine"], excludeInternal: false })
    write("report.json", { extends: [MARKDOWN_CONFIG] })
    expect(read("report.json")).toEqual({
      problems: [],
      options: {
        plugin: { list: ["mine", MARKDOWN_PLUGIN], file: MARKDOWN_CONFIG },
        excludeInternal: { value: true, file: MARKDOWN_CONFIG },
      },
    })
  })

  it("refuses the Markdown configuration in the typedoc.json its plugins come from", () => {
    const problem = (name: string) =>
      `${name}: extends "${MARKDOWN_CONFIG}", whose plugins come from typedoc.json, which extends it. Remove that "extends" from typedoc.json.`
    write("typedoc.json", { extends: [MARKDOWN_CONFIG, "./a.json"] })
    write("a.json", { plugin: ["a"] })
    expect(read("typedoc.json")).toEqual({
      options: { plugin: { list: ["a"], file: at("a.json") } },
      problems: [problem("typedoc.json")],
    })
    write("typedoc.json", { extends: ["./b.json"] })
    write("b.json", { extends: [MARKDOWN_CONFIG] })
    expect(read("typedoc.json").problems).toEqual([problem("b.json")])
  })
})

describe("the Markdown report's options", () => {
  it("keeps the package's plugins, resolves its relative ones and adds the Markdown plugin once, last", () => {
    write("sub/base.json", {
      plugin: [
        MARKDOWN_PLUGIN,
        "./mine.mjs",
        "theirs",
        `${BUNDLED}/typedoc-a11y-landmarks`,
        `${BUNDLED}/typedoc-legal-notice`,
        7,
      ],
    })
    const file = write("typedoc.json", { extends: ["./sub/base.json"] })
    const plugin = [
      at("sub/mine.mjs"),
      "theirs",
      `${BUNDLED}/typedoc-legal-notice`,
      7,
      MARKDOWN_PLUGIN,
    ]
    expect(getMarkdownPlugins(file, [], [], { name: String, root: dir })).toEqual(plugin)
    expect(getMarkdownOptions(file)).toEqual({ ...MARKDOWN_OPTIONS, plugin })
  })

  it("follows a typedoc.json as deep as the check does", () => {
    write("0.json", { plugin: ["deep"] })
    for (let i = 1; i <= 98; i += 1)
      write(`${String(i)}.json`, { extends: [`./${String(i - 1)}.json`] })
    const file = write("typedoc.json", { extends: ["./98.json"] })
    expect(getMarkdownOptions(file)["plugin"]).toEqual(["deep", MARKDOWN_PLUGIN])
  })

  it("has only the Markdown plugin when the package sets none", () => {
    expect(getMarkdownOptions(write("typedoc.json", {}))["plugin"]).toEqual([MARKDOWN_PLUGIN])
  })

  it("fails with no typedoc.json, or one it cannot read, saying what to do", () => {
    expect(() => getMarkdownOptions(at("typedoc.json"))).toThrow(
      new Error(
        `The Markdown API report keeps the plugins typedoc.json loads, and there is no typedoc.json at ${at("typedoc.json")}. Run TypeDoc from the package's root, where typedoc.json is.`,
      ),
    )
    const file = write("typedoc.json", { extends: ["./x.json", "./y.json"] })
    expect(() => getMarkdownOptions(file)).toThrow(
      new Error(
        'The Markdown API report cannot read its plugins. Fix each problem, then run TypeDoc again: typedoc.json: extends "./x.json", which cannot be found from there. Fix the path or install the package it names. typedoc.json: extends "./y.json", which cannot be found from there. Fix the path or install the package it names.',
      ),
    )
  })

  it("names a file in a folder with / separators", () => {
    write("shared/base.json", { extends: ["./x.json"] })
    const file = write("typedoc.json", { extends: ["./shared/base.json"] })
    expect(() => getMarkdownOptions(file)).toThrow(' again: shared/base.json: extends "./x.json"')
  })
})

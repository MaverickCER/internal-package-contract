import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"

import { OPTIONAL_CHECKS } from "../checks/optional.js"
import contract from "../contract.js"
import { createGeneratedBanner } from "../runtime/generated-banner.js"
import {
  PRESETS,
  comparePages,
  describeCheck,
  getDocParagraphs,
  listChecks,
  renderCheckPages,
} from "../scripts/documentation/check-pages.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The pages are read from the checks' source text, so the tests need the text as it was written.
const ROOT = getSourceRoot(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."))
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")
const BANNER = createGeneratedBanner(() => ({
  product: "internal-package-contract",
  guideUrl: "",
  cliCommand: "",
  reportRegenerateHint: "",
}))
const EVERY_CHECK = [...Object.keys(contract.checks), ...Object.keys(OPTIONAL_CHECKS)]
/**
 * The checks listChecks reads from checks/standard.ts and checks/optional.ts, in order, frozen here. EVERY_CHECK is
 * derived from the code; this list is not, so a parser that reads too few or too many checks fails even when the code
 * moved with it. Adding or removing a check updates this list in the same change.
 */
const FROZEN_CHECKS = [
  "ApiDocs",
  "ApiDocsReport",
  "ReadmeExample",
  "Lint",
  "Format",
  "Schema",
  "Build",
  "ApiContract",
  "SurfaceContract",
  "BehaviorChanges",
  "SourceRules",
  "Typecheck",
  "CleanCheckout",
  "Tests",
  "Architecture",
  "GithubActions",
  "GitHygiene",
  "GitHooks",
  "LandingPage",
  "AdoptionMode",
  "GeneratedRegions",
  "DocComments",
  "TypeDocConfig",
  "PromptBlocks",
  "EnvContract",
  "ReadmeStructure",
  "ScorecardWorkflow",
  "EngineMatrix",
  "ManagedFiles",
  "PinConsistency",
  "LockfileAgreement",
  "SiblingRanges",
  "BranchProtection",
  "Coverage",
  "Crap",
  "Size",
  "NoMinify",
  "DistNoUrls",
  "BuiltChunks",
  "Duplication",
  "Packaging",
  "BundledDependencies",
  "TypeResolution",
  "PackedConsumer",
  "Licenses",
  "DocsMarkdown",
  "BenchmarkGuides",
  "BenchmarkComplexity",
  "BenchmarkCoverage",
  "DocsLinks",
  "DocsFragments",
  "DocumentedImports",
  "Prose",
  "Accessibility",
  "SecurityDeps",
  "SecurityDevDeps",
  "SecuritySecrets",
  "SecuritySocket",
  "CodeScanning",
  "Suppressions",
  "DeadCode",
  "Commits",
  "CodeRabbit",
  "Mutation",
  "AgentSkill",
  "AmbientCapabilities",
  "QuickStart",
  "UpdateFrames",
]

// A copy of the files the pages are read from, so a test can break one without touching the repository.
const COPIES: string[] = []
function copyOfRoot(): string {
  const copy = mkdtempSync(path.join(tmpdir(), "ipc-check-pages-"))
  COPIES.push(copy)
  cpSync(path.join(ROOT, "checks"), path.join(copy, "checks"), { recursive: true })
  cpSync(path.join(ROOT, "docs/checks"), path.join(copy, "docs/checks"), { recursive: true })
  cpSync(path.join(ROOT, "docs/checks.md"), path.join(copy, "docs/checks.md"))
  cpSync(path.join(ROOT, "prettier.config.mjs"), path.join(copy, "prettier.config.mjs"))
  return copy
}
afterAll(() => {
  for (const copy of COPIES) rmSync(copy, { recursive: true, force: true })
})

describe("the check pages", () => {
  it("reads exactly the frozen checks, in order", () => {
    expect(listChecks(ROOT).map((check) => check.id)).toEqual(FROZEN_CHECKS)
  })

  it("lists exactly the checks the contract and the optional checks declare", () => {
    expect(listChecks(ROOT).map((check) => check.id)).toEqual(EVERY_CHECK)
  })

  it("has one page for every check and no page for anything else", async () => {
    const pages = await renderCheckPages(ROOT)
    const files = readdirSync(path.join(ROOT, "docs/checks")).map((name) => `docs/checks/${name}`)
    expect(files.sort()).toEqual(EVERY_CHECK.map((id) => `docs/checks/${id}.md`).sort())
    expect(comparePages(ROOT, pages)).toEqual({ missing: [], stale: [], orphans: [] })
  })

  it("matches what the doc comments of the checks produce, so no page is stale", async () => {
    const { stale } = comparePages(ROOT, await renderCheckPages(ROOT))
    expect(stale, "run: npm run docs:checks").toEqual([])
  })

  it("starts every generated page with the generated-file marker and the command that regenerates it", () => {
    for (const id of EVERY_CHECK) {
      const text = read(`docs/checks/${id}.md`)
      expect(BANNER.getIsGeneratedFile(text), id).toBe(true)
      expect(text.split("\n")[0], id).toContain("npm run docs:checks")
    }
    expect(BANNER.getIsGeneratedFile(read("docs/checks.md"))).toBe(true)
  })

  it("gives each page the sections a reader looks for, and links the index to every page", () => {
    const index = read("docs/checks.md")
    for (const id of EVERY_CHECK) {
      const text = read(`docs/checks/${id}.md`)
      expect(text, id).toMatch(/^# /m)
      expect(text, id).toContain("## Reads")
      expect(text, id).toContain("## Passes when")
      expect(text, id).toContain("## Exceptions")
      expect(text, id).toContain("## Runs where")
      expect(text, id).toMatch(/\*\*Next:\*\* \[Customizing\]\(\.\.\/customizing\.md\)\.\n$/)
      expect(index, id).toContain(`(checks/${id}.md)`)
    }
  })

  it("fails when a check has no page", async () => {
    const copy = copyOfRoot()
    rmSync(path.join(copy, "docs/checks/Mutation.md"))
    const found = comparePages(copy, await renderCheckPages(copy))
    expect(found.missing).toEqual(["docs/checks/Mutation.md"])
  })

  it("fails when a page is stale after its check's doc comment changes", async () => {
    const copy = copyOfRoot()
    const file = path.join(copy, "checks/prose.ts")
    writeFileSync(file, readFileSync(file, "utf8").replace("no em-dash", "no long dash"))
    const found = comparePages(copy, await renderCheckPages(copy))
    expect(found.stale).toEqual(["docs/checks/Prose.md", "docs/checks.md"])
  })

  it("fails when a page belongs to no check", async () => {
    const copy = copyOfRoot()
    mkdirSync(path.join(copy, "docs/checks"), { recursive: true })
    writeFileSync(path.join(copy, "docs/checks/Gone.md"), "# Gone\n")
    const found = comparePages(copy, await renderCheckPages(copy))
    expect(found.orphans).toEqual(["docs/checks/Gone.md"])
  })
})

describe("getDocParagraphs", () => {
  it("joins the lines of a paragraph, keeps a fenced block whole and turns a link tag into its text", () => {
    const source =
      "/**\n * One {@link Thing}\n * more.\n *\n * ```json\n * {\n *\n * }\n * ```\n */\nexport {}"
    expect(getDocParagraphs(source)).toEqual(["One Thing more.", "```json\n{\n\n}\n```"])
  })

  it("returns nothing for a file with no doc comment", () => {
    expect(getDocParagraphs("export {}")).toEqual([])
  })
})

describe("describeCheck", () => {
  it("moves the Passes sentences of the failing paragraph into their own section", () => {
    const check = listChecks(ROOT).find((entry) => entry.id === "SecuritySocket")
    const info = describeCheck(check as NonNullable<typeof check>, ROOT)
    expect(info.sections["Passes when"]).toMatch(/^Passes for a private package/)
    expect(info.sections["Fails when"]).not.toContain("Passes")
  })

  it("describes a check that runs a package script by that script", () => {
    const check = listChecks(ROOT).find((entry) => entry.id === "ApiDocs")
    expect(describeCheck(check as NonNullable<typeof check>, ROOT).summary).toBe(
      "Runs the package's own `npm run docs:api` script as a check.",
    )
  })

  it("describes the checks of repo-contract's presets from the rules held here", () => {
    for (const id of Object.keys(PRESETS)) {
      const check = listChecks(ROOT).find((entry) => entry.id === id)
      expect(check?.file, id).toBeUndefined()
      const { sections } = describeCheck(check as NonNullable<typeof check>, ROOT)
      expect(sections["Reads"], id).toBe(PRESETS[id]?.reads)
    }
  })
})

describe("the documentation pages", () => {
  const pages = readdirSync(path.join(ROOT, "docs"))
    .filter((name) => name.endsWith(".md") && name !== "ENVIRONMENT.md")
    .map((name) => `docs/${name}`)
  /** The relative targets of the Markdown links in a file, resolved against that file. */
  const getLinksOf = (file: string): string[] =>
    [...read(file).matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
      .map((match) => match[1] as string)
      .filter((target) => !/^[a-z]+:/.test(target))
      .map((target) => path.posix.normalize(path.posix.join(path.posix.dirname(file), target)))

  it("links every page from the README, directly or through another page", () => {
    const reached = new Set<string>(["README.md"])
    const queue = ["README.md"]
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
      for (const target of getLinksOf(file)) {
        if (!target.endsWith(".md") || reached.has(target)) continue
        reached.add(target)
        queue.push(target)
      }
    }
    const everyPage = [...pages, ...EVERY_CHECK.map((id) => `docs/checks/${id}.md`)]
    expect(everyPage.filter((page) => !reached.has(page))).toEqual([])
  })

  it("links every page from the README directly, except the generated check pages", () => {
    const direct = new Set(getLinksOf("README.md"))
    expect(pages.filter((page) => !direct.has(page))).toEqual([])
  })

  it("opens each page with one sentence for its reader and ends it with a Next link", () => {
    for (const page of pages) {
      const lines = read(page).split("\n")
      const heading = lines.findIndex((line) => line.startsWith("# "))
      const sentence = lines.slice(heading + 1).find((line) => line.trim() !== "") ?? ""
      expect(sentence, page).toMatch(/^For an? /)
      expect(sentence.split(/\s+/).length, page).toBeLessThanOrEqual(25)
      expect(lines.at(-2), page).toMatch(/^\*\*Next:\*\* \[[^\]]+\]\([^)]+\)\.$/)
    }
  })

  it("keeps the quick start under 60 lines", () => {
    expect(read("docs/quick-start.md").split("\n").length).toBeLessThan(60)
  })

  it("keeps the README under 200 lines", () => {
    expect(read("README.md").split("\n").length).toBeLessThan(200)
  })
})

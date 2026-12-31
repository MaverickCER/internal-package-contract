import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import * as searchLabel from "../config/typedoc-a11y-search-label.mjs"
import * as legalNotice from "../config/typedoc-legal-notice.mjs"
import { LEGAL_NOTICE } from "../scripts/documentation/manifest.mjs"

const CONFIG_DIR = path.resolve(import.meta.dirname, "../config")

vi.mock("typedoc", () => ({
  JSX: {
    createElement: (tag: string, props: unknown, ...children: unknown[]) => ({
      tag,
      props,
      children,
    }),
    Raw: "raw",
  },
  Converter: { EVENT_RESOLVE_END: "resolveEnd" },
}))

// TypeDoc 0.28's own defaults (`OptionDefaults.blockTags`): a `blockTags` setting replaces them, so the shared
// config must repeat every one.
const TYPEDOC_DEFAULT_BLOCK_TAGS = [
  "@defaultValue",
  "@deprecated",
  "@example",
  "@jsx",
  "@param",
  "@privateRemarks",
  "@remarks",
  "@returns",
  "@see",
  "@throws",
  "@typeParam",
  "@author",
  "@callback",
  "@category",
  "@categoryDescription",
  "@default",
  "@document",
  "@extends",
  "@augments",
  "@yields",
  "@group",
  "@groupDescription",
  "@import",
  "@inheritDoc",
  "@license",
  "@module",
  "@mergeModuleWith",
  "@prop",
  "@property",
  "@return",
  "@satisfies",
  "@since",
  "@sortStrategy",
  "@template",
  "@this",
  "@type",
  "@typedef",
  "@summary",
  "@preventInline",
  "@inlineType",
  "@preventExpand",
  "@expandType",
]

describe("shared TypeDoc accessibility config", () => {
  const config = JSON.parse(readFileSync(path.join(CONFIG_DIR, "typedoc.json"), "utf8")) as {
    customCss: string
    plugin: string[]
    blockTags: string[]
  }

  it("keeps TypeDoc's own block tags and adds the standard's, each once", () => {
    expect(config.blockTags).toEqual([
      ...TYPEDOC_DEFAULT_BLOCK_TAGS,
      "@error",
      "@legalConsiderations",
      "@tradeoffs",
    ])
  })

  it("loads the minimatch, search label, landmarks and legal notice plugins", () => {
    expect(config.plugin).toEqual([
      "@maverickcer/internal-package-contract/config/typedoc-minimatch",
      "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label",
      "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks",
      "@maverickcer/internal-package-contract/config/typedoc-legal-notice",
    ])
  })

  it("has TypeDoc read the package version, which the landmarks plugin names on every page", () => {
    expect((config as { includeVersion?: boolean }).includeVersion).toBe(true)
  })

  it("ships the stylesheet it points at", () => {
    expect(existsSync(path.resolve(CONFIG_DIR, config.customCss))).toBe(true)
  })

  it("underlines links that sit in running text and keeps focus visible under forced colors", () => {
    const css = readFileSync(path.resolve(CONFIG_DIR, config.customCss), "utf8")
    expect(css).toContain("text-decoration: underline")
    expect(css).toContain(".tsd-signature a")
    expect(css).toContain("@media (forced-colors: active)")
  })

  it("injects a script that names the search box and defuses nested permalinks", async () => {
    // Typed by config/typedoc-a11y-search-label.d.mts.
    const plugin = searchLabel
    let rendered: unknown
    plugin.load({
      renderer: {
        hooks: {
          on: (name, fn) => {
            if (name === "body.end") rendered = fn()
          },
        },
      },
    })
    const script = JSON.stringify(rendered)
    expect(script).toContain("tsd-search-input")
    expect(script).toContain("aria-label")
    expect(script).toContain('querySelectorAll(\\"summary a.tsd-anchor-icon\\")')
    expect(script).toContain("replaceWith")
    expect(script).toContain("MutationObserver")
    expect(script).toContain("seen[id]")
  })
})

describe("the legal notice plugin", () => {
  type Part = { kind: string; text: string }
  type Comment = { blockTags: { tag: string; content: Part[] }[] }

  async function resolve(comments: (Comment | undefined)[]) {
    // Typed by config/typedoc-legal-notice.d.mts.
    const plugin = legalNotice
    let onResolveEnd: ((context: unknown) => void) | undefined
    plugin.load({
      converter: {
        on: (name: string, fn: (context: unknown) => void) => {
          if (name === "resolveEnd") onResolveEnd = fn
        },
      },
    })
    const reflections = Object.fromEntries(comments.map((comment, id) => [id, { comment }]))
    onResolveEnd?.({ project: { reflections } })
    return plugin.NOTICE
  }

  it("shows the same notice documentation.json, the hover and the landing page show", async () => {
    expect(await resolve([])).toBe(LEGAL_NOTICE)
  })

  it("ends each legal considerations block with the notice, once, and leaves other tags alone", async () => {
    const legal: Comment = {
      blockTags: [
        {
          tag: "@legalConsiderations",
          content: [{ kind: "text", text: "- Data it touches: none." }],
        },
        { tag: "@tradeoffs", content: [{ kind: "text", text: "- Faster." }] },
      ],
    }
    const notice = await resolve([legal, undefined, { blockTags: [] }])
    expect(notice).toBe(
      "This is not legal advice. Check your obligations with a qualified adviser.",
    )
    expect(legal.blockTags[0]?.content).toEqual([
      { kind: "text", text: "- Data it touches: none." },
      { kind: "text", text: `\n\n${notice}` },
    ])
    expect(legal.blockTags[1]?.content).toEqual([{ kind: "text", text: "- Faster." }])
    await resolve([legal])
    expect(legal.blockTags[0]?.content).toHaveLength(2)
  })
})

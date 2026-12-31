import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { LandmarkElement, LandmarkHookContext } from "../config/typedoc-a11y-landmarks.mjs"

vi.mock("typedoc", () => ({
  JSX: {
    createElement: (tag: string, props: unknown, ...children: unknown[]) => ({
      tag,
      props,
      children,
    }),
  },
  PageEvent: { END: "endPage" },
}))

// Imported after the typedoc mock above; typed by config/typedoc-a11y-landmarks.d.mts.
const PLUGIN = await import("../config/typedoc-a11y-landmarks.mjs")

/** The shape of TypeDoc 0.28's default layout, with the headings its pages have. */
const getPage = (headings: string[] = ["<h1>Class Registry</h1>"]) =>
  `<body><header class="tsd-page-toolbar"></header><div class="container container-main"><div class="col-content"><p class="tsd-version-banner">x</p>${headings.join("<p>text</p>")}</div>\n<div class="col-sidebar"><div class="page-menu"><h3>On This Page</h3></div><div class="site-menu"><nav></nav></div></div></div></body>`

describe("restructurePage: landmarks", () => {
  const out = PLUGIN.restructurePage(getPage())
  it("wraps the content in one main element, focusable by the skip link", () => {
    expect(out).toContain('<main class="col-content" id="tsd-main" tabindex="-1">')
    expect(out.match(/<main/g)).toHaveLength(1)
    expect(out).toContain('</main><div class="col-sidebar">')
    expect(out).not.toContain('<div class="col-content">')
  })
  it("gives the navigation tree the id the second skip link targets", () => {
    expect(out).toContain('<div class="site-menu" id="tsd-nav">')
  })
  it("fails with what to do when TypeDoc's layout is not the one it knows", () => {
    for (const broken of [
      getPage().replace('<div class="col-content">', '<div class="content">'),
      getPage().replace('<div class="col-sidebar">', '<div class="side">'),
      getPage().replace('<div class="site-menu">', '<div class="menu">'),
    ])
      expect(() => PLUGIN.restructurePage(broken, "classes/A.html")).toThrow(
        /in classes\/A\.html\. Update internal-package-contract to a release that supports this TypeDoc version, or remove "@maverickcer\/internal-package-contract\/config\/typedoc-a11y-landmarks"/,
      )
  })
})

describe("restructurePage: heading levels", () => {
  const getLevels = (html: string) => [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]))
  it("lowers a heading that would skip a level, as TypeDoc's h1 then h5 index does", () => {
    const out = PLUGIN.restructurePage(
      getPage([
        "<h1>Class A</h1>",
        '<h5 class="tsd-index-heading uppercase">Index</h5>',
        '<h3 class="tsd-index-heading" id="c">Constructors</h3>',
        "<h4>Parameters</h4>",
      ]),
    )
    expect(getLevels(out)).toEqual([1, 2, 3, 4, 3])
    expect(out).toContain('<h2 class="tsd-index-heading uppercase">Index</h2>')
    expect(out).toContain('<h3 class="tsd-index-heading" id="c">Constructors</h3>')
    expect(out).toContain("<h4>Parameters</h4>")
  })
  it("never skips a level going down the page, and leaves a page that already nests alone", () => {
    const messy = getPage(["<h1>a</h1>", "<h4>b</h4>", "<h6>c</h6>", "<h2>d</h2>", "<h5>e</h5>"])
    const fixed = getLevels(PLUGIN.restructurePage(messy))
    fixed.forEach((level, i) => expect(level <= (fixed[i - 1] ?? 0) + 1).toBe(true))
    const clean = getPage(["<h1>a</h1>", "<h2>b</h2>", "<h3>c</h3>", "<h2>d</h2>"])
    expect(getLevels(PLUGIN.restructurePage(clean))).toEqual([1, 2, 3, 2, 3])
  })
  it("keeps the attributes and content of a rewritten heading, nested elements included", () => {
    const out = PLUGIN.restructurePage(
      getPage(["<h1>a</h1>", '<h4 id="x" class="y"><a href="#x">T</a></h4>']),
    )
    expect(out).toContain('<h2 id="x" class="y"><a href="#x">T</a></h2>')
  })
})

describe("formatBannerText", () => {
  it("names the package and its version", () => {
    expect(
      PLUGIN.formatBannerText({ packageName: "demo-pkg", name: "Docs", packageVersion: "1.2.3" }),
    ).toBe("API reference for demo-pkg version 1.2.3")
    expect(PLUGIN.formatBannerText({ name: "Docs", packageVersion: "1.2.3" })).toBe(
      "API reference for Docs version 1.2.3",
    )
  })
  it("fails with the fix when TypeDoc read no version", () => {
    expect(() => PLUGIN.formatBannerText({ name: "Docs" })).toThrow(
      /Set "includeVersion": true in typedoc\.json/,
    )
  })
})

describe("load", () => {
  type Hook = (context: LandmarkHookContext) => LandmarkElement
  const hooks = new Map<string, Hook>()
  let onEnd: ((page: { contents: string; url: string }) => void) | undefined
  PLUGIN.load({
    renderer: {
      hooks: {
        on: (name: string, fn: Hook) => {
          hooks.set(name, fn)
        },
      },
      on: (name: string, fn: typeof onEnd) => {
        if (name === "endPage") onEnd = fn
      },
    },
  })
  it("puts both skip links ahead of the toolbar", () => {
    const links = hooks.get("body.begin")!({ page: { project: { name: "demo-pkg" } } })
    expect(links.props?.["class"]).toBe("tsd-skip-links")
    expect(links.children).toEqual([
      { tag: "a", props: { href: "#tsd-main" }, children: ["Skip to main content"] },
      { tag: "a", props: { href: "#tsd-nav" }, children: ["Skip to navigation"] },
    ])
  })
  it("starts every page's content with the version banner", () => {
    const banner = hooks.get("content.begin")!({
      page: { project: { packageName: "demo-pkg", name: "demo-pkg", packageVersion: "1.2.3" } },
    })
    expect(banner).toEqual({
      tag: "p",
      props: { class: "tsd-version-banner" },
      children: ["API reference for demo-pkg version 1.2.3"],
    })
  })
  it("rewrites each finished page", () => {
    const event = { contents: getPage(), url: "index.html" }
    onEnd!(event)
    expect(event.contents).toContain("<main ")
  })
})

describe("the stylesheet", () => {
  const css = readFileSync(path.resolve(import.meta.dirname, "../config/typedoc-a11y.css"), "utf8")
  it("styles the skip links and the banner the plugin adds, and shows a link on focus", () => {
    for (const hook of [".tsd-skip-links a", ".tsd-skip-links a:focus", ".tsd-version-banner"])
      expect(css).toContain(hook)
  })
})

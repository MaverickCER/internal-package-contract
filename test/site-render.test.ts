import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { getInline, renderBrief, renderIndex, getSlugOf } from "../scripts/site/render.mjs"
import { getValidSite, type Loose } from "./support-site.js"

const PKG = { name: "demo-pkg", version: "0.4.2", license: "MIT" }
const getPage = (mutate: (s: Loose) => void = () => {}, p = PKG) => {
  const site = structuredClone(getValidSite()) as Loose
  mutate(site)
  return renderIndex(site, p)
}
const count = (html: string, needle: string) => html.split(needle).length - 1
const getIds = (html: string) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))

describe("inline", () => {
  it("escapes HTML, then turns `code`, **bold** and [links](url) into markup", () => {
    expect(getInline("a <b> & c")).toBe("a &lt;b&gt; &amp; c")
    expect(getInline("run `npm i <x>` now")).toBe("run <code>npm i &lt;x&gt;</code> now")
    expect(getInline("a **strong** word")).toBe("a <strong>strong</strong> word")
    // Formatting marks never reach inside an address: such a link is left as the text it was written as.
    expect(getInline("[x](https://e.com/`a`)")).toBe("[x](https://e.com/<code>a</code>)")
    expect(getInline("[x](https://e.com/**b**)")).toBe("[x](https://e.com/<strong>b</strong>)")
    expect(getInline("see [the docs](https://example.com/a?b=1&c=2)")).toBe(
      'see <a href="https://example.com/a?b=1&amp;c=2">the docs</a>',
    )
    expect(getInline("see [local](api/)")).toBe('see <a href="api/">local</a>')
  })
  it("never produces an attribute-breaking or script link", () => {
    expect(getInline('[x](https://a.com/"onclick="y)')).not.toContain('"onclick')
    expect(getInline("[x](javascript:alert(1))")).toBe("[x](javascript:alert(1))")
  })
})

describe("getSlugOf", () => {
  it("makes a storage-safe key from a package name", () => {
    expect(getSlugOf("@scope/My Pkg")).toBe("scope-my-pkg")
    expect(getSlugOf("repo-contract")).toBe("repo-contract")
  })
})

describe("renderIndex: structure", () => {
  const html = getPage()
  it("is a complete, language-tagged document with one h1, a skip link and landmarks", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true)
    expect(html).toContain('<html lang="en"')
    expect(count(html, "<h1")).toBe(1)
    expect(html).toContain('<a class="skip-link" href="#main">Skip to content</a>')
    for (const landmark of ["<header", "<nav", '<main id="main"', "<footer"])
      expect(html).toContain(landmark)
  })
  it("gives every section a heading that names it", () => {
    for (const m of html.matchAll(/<section[^>]*aria-labelledby="([^"]+)"/g)) {
      expect(getIds(html).has(m[1]!), m[1]).toBe(true)
    }
  })
  it("has a nav link and a footer link only to sections that exist", () => {
    for (const m of html.matchAll(/href="#([^"]+)"/g))
      expect(getIds(html).has(m[1]!), m[1]).toBe(true)
  })
  it("makes every copy button point at a code block that exists", () => {
    for (const m of html.matchAll(/data-copy-target="([^"]+)"/g))
      expect(getIds(html).has(m[1]!), m[1]).toBe(true)
  })
  it("orders the sections the way a decision-maker reads them", () => {
    const order = [
      "top",
      "why",
      "how",
      "see-it",
      "guarantees",
      "why-not-ci",
      "adoption",
      "brief",
      "proof",
      "fit",
    ]
    const at = order.map((id) => html.indexOf(`id="${id}"`))
    expect(at.every((n) => n > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  it("links the stylesheet and script that ship beside it, and sets the theme key from the package", () => {
    expect(html).toContain('<link rel="stylesheet" href="styles.css" />')
    expect(html).toContain('<script src="script.js"></script>')
    expect(html).toContain('"demo-pkg-theme"')
  })
})

describe("renderIndex: content", () => {
  it("shows the heading, the organizational outcome and the quick start in the hero", () => {
    const html = getPage()
    expect(html).toContain('<h1 id="hero-heading">Do the thing once, everywhere.</h1>')
    expect(html).toContain('<p class="hero-outcome">Give every repository one versioned standard')
    expect(html).toContain('<code id="install-npm-code">npm install --save-dev demo-pkg</code>')
    expect(html).toContain('<code id="hero-install-rest">npx demo-pkg init</code>')
    expect(html).toContain("Install only the tools you already use.")
  })
  it("uses the primary call to action twice, in the hero and the close, and never in the header", () => {
    const html = getPage()
    const url = "https://github.com/example/demo-pkg#readme"
    expect(count(html, `class="button button--primary" href="${url}"`)).toBe(2)
    expect(count(html, `href="${url}"`)).toBe(2)
    expect(html).toContain("Run the examples")
  })
  it("states each guarantee with its scope and a link, right next to each other", () => {
    const html = getPage()
    expect(html).toContain("No network calls in the shipped code.")
    expect(html).toContain(
      "Covers this package&#39;s own code; it does not cover commands you configure.",
    )
    expect(html).toContain('href="https://github.com/example/demo-pkg/blob/main/SECURITY.md"')
  })
  it("shows the demo output verbatim, escaped, with the command and its source", () => {
    const html = getPage((s) => (s["demo"].output = "a <b> & c\n  next"))
    expect(html).toContain('<code id="demo-output">a &lt;b&gt; &amp; c\n  next</code>')
    expect(html).toContain("npm run demo")
    expect(html).toContain('href="https://github.com/example/demo-pkg/tree/main/examples/demo"')
  })
  it("renders the comparison as a captioned table, with the columns the package names", () => {
    const html = getPage()
    expect(html).toContain("<caption>Where common approaches stop</caption>")
    expect(html).toContain('<th scope="col">Today</th><th scope="col">With demo-pkg</th>')
    expect(html).toContain('<th scope="row">Rules scattered</th><td>One contract</td>')
    const three = getPage((s) => {
      s["comparison"].columns = ["Tool", "Solves", "Does not"]
      s["comparison"].rows = [["dotenv", "Loads values", "Says nothing about owners"]]
    })
    expect(three).toContain(
      '<th scope="col">Tool</th><th scope="col">Solves</th><th scope="col">Does not</th>',
    )
    expect(three).toContain(
      '<th scope="row">dotenv</th><td>Loads values</td><td>Says nothing about owners</td>',
    )
  })
  it("offers a theme toggle that the shared script drives, named for assistive technology", () => {
    const html = getPage()
    expect(html).toContain(
      '<button class="icon-button" type="button" id="theme-toggle" aria-pressed="false"><span aria-hidden="true" class="theme-toggle-icon">◐</span><span class="sr-only">Toggle dark mode</span></button>',
    )
  })
  it("says when the package is probably not for you, if the content does", () => {
    expect(getPage()).toContain(
      '<p class="callout-title">You probably do not need it when</p><p>Your project is small and one team owns every rule.</p>',
    )
    expect(getPage((s) => delete s["adoption"].notFor)).not.toContain("You probably do not need it")
  })
  it("gives diagrams an accessible description and hides the drawing from assistive technology", () => {
    const html = getPage()
    expect(html).toContain(
      '<p class="sr-only">Tools feed demo-pkg, which produces one verdict.</p>',
    )
    expect(html).toContain('<ol class="diagram-tree" aria-hidden="true">')
  })
  it("ends the problem diagram's description with one full stop, whether or not the conclusion has punctuation", () => {
    const plain = getPage()
    expect(plain).toContain("CI files, scripts — no single place answers what is acceptable.</p>")
    const asked = getPage((s) => (s["problem"].conclusion = "what does acceptable mean here?"))
    expect(asked).toContain("CI files, scripts — what does acceptable mean here?</p>")
    expect(asked).not.toContain("here?.")
  })
  it("makes every code block keyboard-focusable, so one that scrolls sideways can still be read", () => {
    const html = getPage()
    const blocks = [...html.matchAll(/<pre[^>]*>/g)].map((m) => m[0])
    // The two install panels (npm and pnpm), the commands after the first, and the demo output.
    expect(blocks.length).toBe(4)
    for (const tag of blocks) expect(tag).toBe('<pre tabindex="0">')
  })
  it("offers the brief with the standard secondary button, whose contrast is already checked", () => {
    const html = getPage()
    expect(html).toContain(
      '<a class="button button--secondary" href="brief.html">Open the one-page brief</a>',
    )
    expect(html).not.toContain("primary-outline")
  })
  it("escapes package-controlled text", () => {
    const html = getPage((s) => (s["hero"].heading = "<script>alert(1)</script>"))
    expect(html).not.toContain("<script>alert(1)</script>")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
  })
})

describe("renderIndex: maturity", () => {
  it("says pre-1.0 in the hero and repeats the statement in the closing section", () => {
    const html = getPage()
    expect(html).toContain('<p class="hero-meta">Pre-1.0 · v0.4.2 · MIT</p>')
    expect(
      count(html, "demo-pkg is pre-1.0. A 0.x minor may carry a breaking change; pin accordingly."),
    ).toBe(1)
    expect(html.indexOf("is pre-1.0.")).toBeGreaterThan(html.indexOf('id="fit"'))
  })
  it("shows only the version and licence once the package is 1.0 or later", () => {
    const html = getPage((s) => delete s["maturity"], {
      name: "demo-pkg",
      version: "1.2.0",
      license: "MIT",
    })
    expect(html).toContain('<p class="hero-meta">v1.2.0 · MIT</p>')
    expect(html).not.toContain("Pre-1.0")
  })
})

describe("renderIndex: the manager's brief", () => {
  it("points to the one-page brief from its own section and from the hero", () => {
    const html = getPage()
    expect(count(html, 'href="brief.html"')).toBeGreaterThanOrEqual(2)
    expect(html).toContain("demo-pkg lets every repository follow one shared engineering standard.")
  })
})

describe("renderBrief", () => {
  const site = getValidSite() as Loose
  const html = renderBrief(site, PKG)
  it("is a standalone page that prints on one sheet, with its own title and a way back", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true)
    expect(html).toContain("<title>demo-pkg: a one-page brief</title>")
    expect(count(html, "<h1")).toBe(1)
    expect(html).toContain('href="styles.css"')
    expect(html).toContain('<a href="index.html">')
  })
  it("answers the manager's questions in a fixed order, in their own words", () => {
    const order = [
      "The problem",
      "What it does",
      "Why it matters",
      "What it costs",
      "What could go wrong",
      "What we are asking for",
    ]
    const at = order.map((heading) => html.indexOf(`>${heading}<`))
    expect(at.every((n) => n > 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).toContain("Teams keep their quality rules in many different places")
    expect(html).toContain("<li>Every team is held to the same bar.</li>")
  })
  it("lists the maturity statement first among the risks when there is one", () => {
    expect(html).toContain(
      "<li>demo-pkg is pre-1.0. A 0.x minor may carry a breaking change; pin accordingly.</li><li>It is pre-1.0",
    )
  })
  it("sends the reader on to the README and the examples", () => {
    expect(html).toContain('href="https://github.com/example/demo-pkg#readme"')
    expect(html).toContain('href="https://github.com/example/demo-pkg/tree/main/examples"')
  })
})

describe("renderIndex: legal considerations", () => {
  const legal = [
    {
      name: "readStorage",
      specifier: "demo-pkg",
      legalConsiderations: "- Data it touches: `localStorage` <keys>.\n- Default and why: off.",
      tradeoffs: "- More state, faster fixes.",
    },
    {
      name: "ReportProps.collect",
      specifier: "demo-pkg/react",
      legalConsiderations: "- Default and why: off.",
    },
  ]

  it("leaves the page as it was when no export carries a block", () => {
    expect(renderIndex(getValidSite(), PKG, [])).toBe(renderIndex(getValidSite(), PKG))
    expect(getPage()).not.toContain('id="legal"')
  })

  it("lists each export's blocks under their own heading, ending with the notice, and links the section", () => {
    const html = renderIndex(getValidSite(), PKG, legal)
    expect(count(html, 'href="#legal"')).toBe(2)
    expect(html).toContain('<section class="section" id="legal" aria-labelledby="legal-heading">')
    expect(html).toContain('<h2 id="legal-heading">Legal considerations</h2>')
    expect(html).toContain(
      "<h3><code>readStorage</code> from <code>demo-pkg</code></h3><ul><li>Data it touches: <code>localStorage</code> &lt;keys&gt;.</li><li>Default and why: off.</li></ul><p><strong>Trade-offs</strong></p><ul><li>More state, faster fixes.</li></ul>",
    )
    expect(html).toContain(
      "<h3><code>ReportProps.collect</code> from <code>demo-pkg/react</code></h3><ul><li>Default and why: off.</li></ul><p><strong>This is not legal advice.",
    )
    expect(html).toContain(
      "<p><strong>This is not legal advice. Check your obligations with a qualified adviser.</strong></p></div></section>",
    )
    expect(html.indexOf('id="legal"')).toBeLessThan(html.indexOf('id="proof"'))
    expect(html).toContain('<a href="#legal">Legal considerations</a>')
    expect(
      renderIndex(getValidSite(), PKG, [
        { name: "a", specifier: "p", tradeoffs: "Small - not fast.\n- Fast - not small." },
        { name: "b", specifier: "p" },
        { name: "c", specifier: "p" },
      ]),
    ).toContain(
      '<p class="section-lede">What each export below touches, the rules that commonly apply, its default and what changes if you change it, as its doc comment records them.</p><h3><code>a</code> from <code>p</code></h3><p><strong>Trade-offs</strong></p><ul><li>Small - not fast.</li><li>Fast - not small.</li></ul><h3><code>b</code> from <code>p</code></h3><h3><code>c</code> from <code>p</code></h3><p><strong>',
    )
  })
})

describe("what the rendered pages ask of a browser", () => {
  const getPages = () => {
    const site = getValidSite() as Parameters<typeof renderIndex>[0]
    const pkg = { name: "demo-pkg", version: "0.1.0" }
    return [renderIndex(site, pkg), renderBrief(site, pkg)]
  }

  it("sends no referrer from either page", () => {
    for (const html of getPages())
      expect(html).toContain('<meta name="referrer" content="no-referrer" />')
  })

  it("sets a Content-Security-Policy that allows the landing page's own files and its inline theme script by hash", () => {
    const [index, brief] = getPages()
    const getPolicy = (html: string) =>
      /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/u.exec(html)?.[1]
    const inline = index!.split("<script>")[1]?.split("</script>")[0] ?? ""
    const hash = createHash("sha256").update(inline).digest("base64")
    expect(getPolicy(index!)).toBe(
      `default-src 'none'; script-src 'self' 'sha256-${hash}'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`,
    )
    expect(getPolicy(brief!)).toBe(
      "default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'",
    )
    // The policy comes before anything it governs.
    for (const html of [index!, brief!])
      expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.search(/<script|<link/u))
  })

  it("uses no plugin element on either page", () => {
    for (const html of getPages()) expect(html).not.toMatch(/<(?:object|embed|applet)\b/iu)
  })

  it("loads every script, stylesheet and image from the page's own site", () => {
    for (const html of getPages()) {
      const assets = [
        ...html.matchAll(/<(?:script|img)\b[^>]*\bsrc="([^"]*)"|<link\b[^>]*\bhref="([^"]*)"/giu),
      ]
        .map((match) => match[1] ?? match[2] ?? "")
        .filter((url) => !url.startsWith("https://example.github.io/demo-pkg/"))
      expect(assets.length).toBeGreaterThan(0)
      expect(assets.filter((url) => /^(?:[a-z]+:)?\/\//iu.test(url))).toEqual([])
    }
  })
})

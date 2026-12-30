import { describe, expect, it } from "vitest"
import { getContentSecurityPolicy } from "../scripts/page-policy.mjs"
import { renderBrief, renderIndex, getSoftwareSourceCode } from "../scripts/site/render.mjs"
import { validateSite } from "../scripts/site/validate.mjs"
import { type Loose, getValidSite } from "./support-site.js"

const PKG = { name: "demo-pkg", version: "0.4.2", license: "MIT" }
const getSite = () => structuredClone(getValidSite()) as Loose
const getLd = (html: string) =>
  JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!) as Loose

describe("getSoftwareSourceCode", () => {
  it("describes the package as schema.org SoftwareSourceCode with the properties the type defines", () => {
    expect(
      JSON.parse(getSoftwareSourceCode(getSite(), { ...PKG, types: "dist/index.d.ts" })),
    ).toEqual({
      "@context": "https://schema.org",
      "@type": "SoftwareSourceCode",
      name: "demo-pkg",
      description: "Demo package that does one thing well.",
      url: "https://example.github.io/demo-pkg/",
      codeRepository: "https://github.com/example/demo-pkg",
      programmingLanguage: "TypeScript",
      license: "https://spdx.org/licenses/MIT.html",
      version: "0.4.2",
    })
  })
  it("reads the language from package.json, and lets site.json name it", () => {
    const getLanguage = (p: Loose, s = getSite()) =>
      getLd(
        `<script type="application/ld+json">${getSoftwareSourceCode(s, { ...PKG, ...p })}</script>`,
      )["programmingLanguage"]
    expect(getLanguage({})).toBe("JavaScript")
    expect(getLanguage({ typings: "a.d.ts" })).toBe("TypeScript")
    expect(getLanguage({ devDependencies: { typescript: "^6" } })).toBe("TypeScript")
    expect(getLanguage({ dependencies: { typescript: "^6" } })).toBe("TypeScript")
    expect(getLanguage({}, { ...getSite(), programmingLanguage: "Rust" })).toBe("Rust")
  })
  it("names a compound licence as written and omits a missing one", () => {
    for (const license of ["(MIT OR Apache-2.0)", "MIT OR Apache-2.0"])
      expect(JSON.parse(getSoftwareSourceCode(getSite(), { ...PKG, license }))["license"]).toBe(
        license,
      )
    const none = { name: PKG.name, version: PKG.version }
    expect(JSON.parse(getSoftwareSourceCode(getSite(), none))).not.toHaveProperty("license")
  })
  it("cannot end its own script element", () => {
    const text = getSoftwareSourceCode({ ...getSite(), description: "</script><b>x" }, PKG)
    expect(text).not.toContain("<")
    expect(JSON.parse(text)["description"]).toBe("</script><b>x")
  })
})

describe("renderIndex: head", () => {
  const html = renderIndex(getSite(), PKG)
  it("holds the JSON-LD in a data block in the head", () => {
    const head = html.slice(0, html.indexOf("</head>"))
    expect(head).toContain('<script type="application/ld+json">')
    expect(getLd(html)["@type"]).toBe("SoftwareSourceCode")
  })
  it("keeps the content security policy as it is, because a data block is never executed", () => {
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!
    expect(policy).toMatch(/^default-src 'none'; script-src 'self' 'sha256-[^']+';/)
    expect(policy).not.toContain("unsafe-inline")
    expect(policy.match(/'sha256-/g)).toHaveLength(1)
    expect(getContentSecurityPolicy({ scriptFiles: true, scripts: [] })).toContain(
      "script-src 'self';",
    )
  })
  it("gives each page a title, a description and a canonical link built from siteUrl", () => {
    expect(html).toContain("<title>demo-pkg: one clear idea</title>")
    expect(html).toContain(
      '<meta name="description" content="Demo package that does one thing well." />',
    )
    expect(html).toContain('<link rel="canonical" href="https://example.github.io/demo-pkg/" />')
    const brief = renderBrief(getSite(), PKG)
    expect(brief).toContain("<title>demo-pkg: a one-page brief</title>")
    expect(brief).toMatch(/<meta name="description" content="[^"]+" \/>/)
    expect(brief).toContain(
      '<link rel="canonical" href="https://example.github.io/demo-pkg/brief.html" />',
    )
  })
})

describe("validateSite: head fields", () => {
  const getErrors = (mutate: (s: Loose) => void) => {
    const s = getSite()
    mutate(s)
    return validateSite(s, PKG)
  }
  it("says what to set when the canonical base, title or description is missing", () => {
    expect(getErrors((s) => delete s["siteUrl"])).toContainEqual(
      expect.stringMatching(
        /^siteUrl is required\. Set it in docs\/site\.json to the https address the site is served from, ending in a slash/,
      ),
    )
    expect(getErrors((s) => delete s["title"])).toContainEqual(
      expect.stringMatching(/^title is required\. Set it in docs\/site\.json to the page title/),
    )
    expect(getErrors((s) => delete s["description"])).toContainEqual(
      expect.stringMatching(
        /^description is required\. Set it in docs\/site\.json to one or two sentences/,
      ),
    )
    expect(getErrors((s) => delete s["repoUrl"])).toContainEqual(
      expect.stringMatching(
        /^repoUrl is required\. Set it in docs\/site\.json to the https address of the repository/,
      ),
    )
  })
  it("refuses a canonical base with no trailing slash and says the fix", () => {
    expect(getErrors((s) => (s["siteUrl"] = "https://example.github.io/demo-pkg"))).toContain(
      'siteUrl must end with a slash, because each page\'s canonical link is built from it. Change it to "https://example.github.io/demo-pkg/".',
    )
    expect(getErrors(() => {})).toEqual([])
  })
  it("accepts an optional programmingLanguage and refuses an empty one", () => {
    expect(getErrors((s) => (s["programmingLanguage"] = "TypeScript"))).toEqual([])
    expect(getErrors((s) => (s["programmingLanguage"] = " "))).toContainEqual(
      expect.stringMatching(/^programmingLanguage must be text/),
    )
  })
})

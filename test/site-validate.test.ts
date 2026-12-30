import { describe, expect, it } from "vitest"
import { validateSite, getWordCount } from "../scripts/site/validate.mjs"
import { getValidSite, type Loose } from "./support-site.js"

const PKG = { name: "demo-pkg", version: "0.4.2" }
const getErrorsFor = (mutate: (site: Loose) => void, p = PKG) => {
  const site = structuredClone(getValidSite()) as Loose
  mutate(site)
  return validateSite(site, p)
}

describe("getWordCount", () => {
  it("counts whitespace-separated words, ignoring Markdown punctuation", () => {
    expect(getWordCount("one two  three")).toBe(3)
    expect(getWordCount("  ")).toBe(0)
    expect(getWordCount("Use `npm run x` now")).toBe(5)
  })
})

describe("validateSite", () => {
  it("accepts a complete site", () => {
    expect(validateSite(getValidSite(), PKG)).toEqual([])
  })

  it("says so, rather than crashing, when the content is not a JSON object", () => {
    for (const value of [null, [], "text", 7, true]) {
      // @ts-expect-error: the site content is JSON a package writes; each value here is one validateSite must refuse
      expect(validateSite(value, PKG)).toEqual(["The site content must be a JSON object."])
    }
  })

  it("asks for a slash at the end of siteUrl only when it is an https URL without one", () => {
    const getErrors = (siteUrl: unknown) =>
      getErrorsFor((site) => {
        site["siteUrl"] = siteUrl
      })
    const wrong = "siteUrl must be an https URL. Set an https URL."
    for (const url of ["see https://a.example", "https://a.example b", "http://a.example"])
      expect(getErrors(url), url).toEqual([wrong])
    expect(getErrors("https://a.example/")).toEqual([])
    expect(getErrors("https://a.example")).toEqual([
      'siteUrl must end with a slash, because each page\'s canonical link is built from it. Change it to "https://a.example/".',
    ])
  })

  it("reports every missing required section by name", () => {
    for (const key of [
      "hero",
      "install",
      "cta",
      "problem",
      "model",
      "guarantees",
      "comparison",
      "demo",
      "adoption",
      "resources",
      "brief",
      "fit",
      "footer",
    ]) {
      expect(
        getErrorsFor((s) => delete s[key]),
        key,
      ).toContain(`${key} is required. Add the section.`)
    }
  })

  it("requires the one-sentence organizational outcome, and keeps it to one sentence", () => {
    expect(getErrorsFor((s) => delete s["hero"].outcome)).toContain(
      "hero.outcome is required. Add it.",
    )
    expect(getErrorsFor((s) => (s["hero"].outcome = "One thing. Another thing."))).toContain(
      "hero.outcome must be a single sentence. Write one sentence.",
    )
    expect(getErrorsFor((s) => (s["hero"].outcome = "No terminal punctuation"))).toContain(
      "hero.outcome must be a single sentence. Write one sentence.",
    )
  })

  it("keeps the hero short enough to read in one glance", () => {
    const long = Array.from({ length: 75 }, () => "word").join(" ")
    expect(getErrorsFor((s) => (s["hero"].lede = long))).toContain(
      "hero.lede and hero.support together are 83 words; keep them to 80 or fewer.",
    )
  })

  it("limits the quick start to three commands, the first installing this package", () => {
    expect(getErrorsFor((s) => (s["install"].commands = ["a", "b", "c", "d"]))).toContain(
      "install.commands has 4 commands; a quick start is at most 3. Remove the extra ones.",
    )
    expect(getErrorsFor((s) => (s["install"].commands = []))).toContain(
      "install.commands needs at least one command. Add one.",
    )
    expect(getErrorsFor((s) => (s["install"].commands = ["npm install other-thing"]))).toContain(
      'install.commands[0] must install "demo-pkg". Fix the first command.',
    )
  })

  it("needs a primary and a secondary call to action with https or relative URLs", () => {
    expect(getErrorsFor((s) => delete s["cta"].primary)).toContain(
      "cta.primary is required. Add it.",
    )
    expect(getErrorsFor((s) => delete s["cta"].secondary)).toContain(
      "cta.secondary is required. Add it.",
    )
    expect(getErrorsFor((s) => (s["cta"].primary.url = "http://insecure.example"))).toContain(
      "cta.primary.url must be an https URL or a relative path. Set an https URL or a relative path.",
    )
    expect(getErrorsFor((s) => (s["cta"].secondary.url = "javascript:alert(1)"))).toContain(
      "cta.secondary.url must be an https URL or a relative path. Set an https URL or a relative path.",
    )
  })

  it("does not let a resource card repeat the primary call to action", () => {
    expect(getErrorsFor((s) => (s["resources"].items[0].url = s["cta"].primary.url))).toContain(
      "resources.items[0].url repeats the primary call to action; the README is linked from the hero and the close only. Remove the item or change its url.",
    )
  })

  it("requires every guarantee to state its scope, and a link to it", () => {
    expect(getErrorsFor((s) => (s["guarantees"].items[0].scope = "short"))).toContain(
      "guarantees.items[0].scope must say what the guarantee covers and what it does not (at least 20 characters). Write a fuller scope.",
    )
    expect(getErrorsFor((s) => delete s["guarantees"].items[0].url)).toContain(
      "guarantees.items[0].url is required. Add it.",
    )
    expect(getErrorsFor((s) => (s["guarantees"].items = []))).toContain(
      "guarantees.items needs at least one guarantee. Add one.",
    )
  })

  it("requires a visible maturity statement while the package is below 1.0.0, and not after", () => {
    expect(getErrorsFor((s) => delete s["maturity"])).toContain(
      "maturity is required while the package is below 1.0.0 (version 0.4.2). Add a maturity statement.",
    )
    expect(
      getErrorsFor((s) => delete s["maturity"], { name: "demo-pkg", version: "1.0.0" }),
    ).toEqual([])
    expect(
      getErrorsFor((s) => delete s["maturity"], { name: "demo-pkg", version: "not-a-version" }),
    ).toContain(
      "maturity is required while the package is below 1.0.0 (version not-a-version). Add a maturity statement.",
    )
  })

  it("keeps the manager's brief short and in short sentences", () => {
    expect(getErrorsFor((s) => delete s["brief"].whatItCosts)).toContain(
      "brief.whatItCosts is required. Add it.",
    )
    const longSentence = Array.from({ length: 31 }, () => "word").join(" ") + "."
    expect(getErrorsFor((s) => (s["brief"].problem = longSentence))).toContain(
      "brief.problem has a sentence of 31 words; keep each to 30 or fewer so a non-specialist can read it.",
    )
    expect(getErrorsFor((s) => (s["brief"].whyItMatters = []))).toContain(
      "brief.whyItMatters needs at least one item. Add one.",
    )
    expect(getErrorsFor((s) => (s["brief"].whatCouldGoWrong = [longSentence]))).toContain(
      "brief.whatCouldGoWrong[0] has a sentence of 31 words; keep each to 30 or fewer so a non-specialist can read it.",
    )
  })

  it("rejects placeholder text anywhere", () => {
    for (const word of ["TODO", "TBD", "lorem ipsum", "FIXME"]) {
      expect(
        getErrorsFor((s) => (s["problem"].lede = `Some ${word} text.`)),
        word,
      ).toContain(
        `problem.lede contains placeholder text ("${word}"). Replace it with the real text.`,
      )
    }
  })

  it("needs a comparison table whose rows all have one cell per column", () => {
    expect(getErrorsFor((s) => delete s["comparison"].columns)).toContain(
      "comparison.columns needs at least 2 columns. Add the columns.",
    )
    expect(getErrorsFor((s) => (s["comparison"].columns = ["Only"]))).toContain(
      "comparison.columns needs at least 2 columns. Add the columns.",
    )
    expect(getErrorsFor((s) => (s["comparison"].rows = [["a", "b", "c"]]))).toContain(
      "comparison.rows[0] has 3 cells; expected 2, one per column. Fix the row.",
    )
  })

  it("allows an honest 'not for you' note, but only whole", () => {
    expect(getErrorsFor((s) => delete s["adoption"].notFor)).toEqual([])
    expect(getErrorsFor((s) => delete s["adoption"].notFor.text)).toContain(
      "adoption.notFor.text is required. Add it.",
    )
    expect(getErrorsFor((s) => delete s["adoption"].notFor.title)).toContain(
      "adoption.notFor.title is required. Add it.",
    )
  })

  it("requires the demo to show real output from a named command", () => {
    expect(getErrorsFor((s) => delete s["demo"].command)).toContain(
      "demo.command is required. Add it.",
    )
    expect(getErrorsFor((s) => delete s["demo"].output)).toContain(
      "demo.output is required. Add it.",
    )
    expect(getErrorsFor((s) => delete s["demo"].source)).toContain(
      "demo.source is required. Add it.",
    )
  })

  it("rejects links that are neither https nor relative, wherever they appear", () => {
    expect(getErrorsFor((s) => (s["footer"].links[0].url = "ftp://x"))).toContain(
      "footer.links[0].url must be an https URL or a relative path. Set an https URL or a relative path.",
    )
    expect(getErrorsFor((s) => (s["resources"].items[1].url = "http://x"))).toContain(
      "resources.items[1].url must be an https URL or a relative path. Set an https URL or a relative path.",
    )
  })
})

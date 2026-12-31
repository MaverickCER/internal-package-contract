import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  MAX_FIRST_SENTENCE_WORDS,
  getBoldLeadOf,
  getFirstSentenceOf,
  getFirstSentenceProblems,
  getWordsIn,
} from "../scripts/first-sentence.mjs"
import { validateReadme, REQUIRED_SECTIONS } from "../scripts/readme/validate.mjs"
import { validateSite } from "../scripts/site/validate.mjs"
import { getValidSite, type Loose } from "./support-site.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const getWords = (count: number): string => Array.from({ length: count }, () => "word").join(" ")

describe("getFirstSentenceOf and getWordsIn", () => {
  it("ends at the first full stop, question mark or exclamation mark before a capital", () => {
    expect(getFirstSentenceOf("One two. Three four.")).toBe("One two.")
    expect(getFirstSentenceOf("Is it? Yes.")).toBe("Is it?")
    expect(getFirstSentenceOf("Go! Now")).toBe("Go!")
  })
  it("does not end at a dot inside a word or before a lower-case word", () => {
    expect(getFirstSentenceOf("Use e.g. this one. Next.")).toBe("Use e.g. this one.")
    expect(getFirstSentenceOf("Version v1.2 is out. Next.")).toBe("Version v1.2 is out.")
  })
  it("returns the whole text when no sentence ends", () => {
    expect(getFirstSentenceOf("  no end\nhere ")).toBe("no end here")
    expect(getFirstSentenceOf("wide \n\n  gap")).toBe("wide gap")
  })
  it("ends before an opening quote, bracket or emphasis, and not before other punctuation", () => {
    for (const open of ['"', "'", "`", "(", "[", "*", "**"])
      expect(getFirstSentenceOf(`One. ${open}Two`), open).toBe("One.")
    expect(getFirstSentenceOf("One. -Two")).toBe("One. -Two")
    expect(getFirstSentenceOf("One. 2 more")).toBe("One.")
  })
  it("does not end at a dotted abbreviation before a capital, only at a full stop after a whole word", () => {
    expect(getFirstSentenceOf("Use e.g. This one. Next.")).toBe("Use e.g. This one.")
    expect(getFirstSentenceOf("Take 1.a. Then go.")).toBe("Take 1.a.")
    expect(getFirstSentenceOf("Take a.1. Then go.")).toBe("Take a.1.")
  })
  it("counts words that hold a letter or a digit, not bare punctuation", () => {
    expect(getWordsIn("a - b, 3 ** c")).toBe(4)
  })
})

describe("getFirstSentenceProblems", () => {
  it("passes a sentence at the limit and fails one word over, naming where it is and what to do", () => {
    expect(
      getFirstSentenceProblems(
        "package.json description",
        `${getWords(MAX_FIRST_SENTENCE_WORDS)}.`,
      ),
    ).toEqual([])
    expect(
      getFirstSentenceProblems(
        "package.json description",
        `${getWords(MAX_FIRST_SENTENCE_WORDS + 1)}.`,
      ),
    ).toEqual([
      "package.json description: the first sentence is 26 words; keep it to 25 or fewer. Cut it to what the reader gets, and move the detail to the next sentence.",
    ])
  })
  it("judges only the first sentence", () => {
    // The second sentence opens with a capital, as firstSentenceOf requires to end the first.
    expect(getFirstSentenceProblems("x", `Short one. Then ${getWords(60)}.`)).toEqual([])
  })
  it("has nothing to judge in a missing or empty text", () => {
    expect(getFirstSentenceProblems("x", undefined)).toEqual([])
    expect(getFirstSentenceProblems("x", "  ")).toEqual([])
    expect(getFirstSentenceProblems("x", 7)).toEqual([])
  })
})

describe("getBoldLeadOf", () => {
  it("reads the first bold paragraph, wrapped lines included", () => {
    expect(getBoldLeadOf("# p\n\n**One two\nthree.**\n\nMore.")).toBe("One two three.")
  })
  it("ignores a bold line inside a code fence and returns undefined without a lead", () => {
    expect(getBoldLeadOf("```\n**fenced**\n```\ntext")).toBeUndefined()
    expect(getBoldLeadOf("# p\n\ntext")).toBeUndefined()
    expect(getBoldLeadOf("**unclosed")).toBeUndefined()
    expect(getBoldLeadOf("   ~~~\n**fenced**\n   ~~~\n")).toBeUndefined()
    expect(getBoldLeadOf("   ```\n**fenced**\n   ```\n")).toBeUndefined()
  })
  it("opens a fence only at three marks that start a line", () => {
    for (const before of ["a ```", "`code`", "~one", "    ```"])
      expect(getBoldLeadOf(`${before}\n**Lead**`), before).toBe("Lead")
  })
  it("reads the lead after a fence, and joins indented lines up to a blank one", () => {
    expect(getBoldLeadOf("```\ncode\n```\n**One\n  two**")).toBe("One   two")
    expect(getBoldLeadOf("**One\n  \ntwo**")).toBeUndefined()
    expect(getBoldLeadOf("**One** and **two**")).toBe("One")
    expect(getBoldLeadOf("text **bold**")).toBeUndefined()
  })
})

describe("the rule on each entry point", () => {
  const badges = [
    "[![CI](https://github.com/o/p/actions/workflows/ci.yml/badge.svg)](x)",
    "[![npm](https://img.shields.io/npm/v/p.svg)](x)",
    "[![Coverage](https://img.shields.io/endpoint?url=https://o.github.io/p/coverage-badge.json)](x)",
    "[![Mutation](https://img.shields.io/endpoint?url=https://o.github.io/p/mutation-badge.json)](x)",
    "[![Scorecard](https://api.scorecard.dev/projects/github.com/o/p/badge)](x)",
    "[![Socket Badge](https://badge.socket.dev/npm/package/p/latest)](x)",
    "[![License](https://img.shields.io/npm/l/p.svg)](LICENSE)",
  ]
  const getReadme = (lead: string): string =>
    [
      "# p",
      "",
      ...badges,
      "",
      lead,
      "",
      ...REQUIRED_SECTIONS.map((name) =>
        name === "What it does"
          ? `## ${name}\n\n### See it run\n\nout\n`
          : name === "Next steps"
            ? `## ${name}\n\n- **Evaluate:** a\n- **Integrate:** b\n- **Verify:** c\n`
            : `## ${name}\n\ntext\n`,
      ),
    ].join("\n")

  it("README: a bold lead of 25 words passes and one of 26 fails", () => {
    expect(validateReadme(getReadme(`**${getWords(25)}.**`))).toEqual([])
    expect(validateReadme(getReadme(`**${getWords(26)}.**`))).toEqual([
      "README.md bold lead: the first sentence is 26 words; keep it to 25 or fewer. Cut it to what the reader gets, and move the detail to the next sentence.",
    ])
  })
  it("README: a README with no bold lead is not held to the rule", () => {
    expect(validateReadme(getReadme("Plain tagline."))).toEqual([])
  })

  const pkg = { name: "demo-pkg", version: "0.4.2" }
  const getSiteWith = (mutate: (site: Loose) => void) => {
    const site = structuredClone(getValidSite()) as Loose
    mutate(site)
    return validateSite(site, pkg)
  }
  it("site: description and hero.heading over the limit fail, each by name", () => {
    expect(getSiteWith((site) => (site["description"] = `${getWords(25)}.`))).toEqual([])
    expect(getSiteWith((site) => (site["description"] = `${getWords(26)}.`))).toEqual([
      expect.stringMatching(/^description: the first sentence is 26 words;/),
    ])
    expect(getSiteWith((site) => (site["hero"].heading = `${getWords(26)}.`))).toEqual([
      expect.stringMatching(/^hero\.heading: the first sentence is 26 words;/),
    ])
  })

  describe("the check-readme script, for the npm description", () => {
    let dir: string
    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), "ipc-first-sentence-"))
    })
    afterEach(() => rmSync(dir, { recursive: true, force: true }))
    const run = (description: string) => {
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", description }))
      writeFileSync(path.join(dir, "README.md"), getReadme("Plain tagline."))
      return JSON.parse(
        spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", "check-readme.mjs")], {
          cwd: dir,
          encoding: "utf8",
        }).stdout,
      ) as { state: string; message?: string }
    }
    it("passes a short description and fails a long one with what to do", () => {
      expect(run(`${getWords(25)}.`)).toEqual({ ok: true, state: "current" })
      const long = run(`${getWords(26)}.`)
      expect(long.state).toBe("problem")
      expect(long.message).toBe(
        "package.json description: the first sentence is 26 words; keep it to 25 or fewer. Cut it to what the reader gets, and move the detail to the next sentence.",
      )
    })
  })
})

describe("this package's own entry points", () => {
  it("keeps the npm description and the README bold lead within the limit", () => {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      description: string
    }
    expect(getFirstSentenceProblems("package.json description", manifest.description)).toEqual([])
    expect(
      getFirstSentenceProblems(
        "README.md bold lead",
        getBoldLeadOf(readFileSync(path.join(REPO_ROOT, "README.md"), "utf8")),
      ),
    ).toEqual([])
  })
})

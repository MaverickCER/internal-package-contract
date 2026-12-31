import { describe, expect, it } from "vitest"
import {
  MAX_LINES,
  REQUIRED_BADGES,
  REQUIRED_SECTIONS,
  validateReadme,
} from "../scripts/readme/validate.mjs"

const BADGES = [
  "[![CI](https://github.com/o/p/actions/workflows/ci.yml/badge.svg)](x)",
  "[![npm](https://img.shields.io/npm/v/p.svg)](x)",
  "[![Coverage](https://img.shields.io/endpoint?url=https://o.github.io/p/coverage-badge.json)](x)",
  "[![Mutation](https://img.shields.io/endpoint?url=https://o.github.io/p/mutation-badge.json)](x)",
  "[![Scorecard](https://api.scorecard.dev/projects/github.com/o/p/badge)](x)",
  "[![Socket Badge](https://badge.socket.dev/npm/package/p/latest)](x)",
  "[![License](https://img.shields.io/npm/l/p.svg)](LICENSE)",
]

/** A README that meets the layout, assembled so each test can break one thing. */
function getReadme({
  sections = REQUIRED_SECTIONS,
  badges = BADGES,
  seeItRun = true,
  nextSteps = "- **Evaluate:** a\n- **Integrate:** b\n- **Verify:** c",
  title = "# p",
  extra = "",
}: {
  sections?: readonly string[]
  badges?: readonly string[]
  seeItRun?: boolean
  nextSteps?: string
  title?: string
  extra?: string
} = {}): string {
  const body = sections.map((name) => {
    if (name === "What it does")
      return `## ${name}\n\n${seeItRun ? "### See it run\n\nout\n" : "text\n"}`
    if (name === "Next steps") return `## ${name}\n\n${nextSteps}\n`
    return `## ${name}\n\ntext\n`
  })
  return [title, "", ...badges, "", "Tagline.", "", ...body, extra].join("\n")
}

describe("validateReadme", () => {
  it("reads a README with CRLF line endings as it reads the same README with LF", () => {
    expect(validateReadme(getReadme().replaceAll("\n", "\r\n"))).toStrictEqual([])
    const broken = getReadme({ sections: REQUIRED_SECTIONS.slice(1) })
    expect(validateReadme(broken.replaceAll("\n", "\r\n"))).toStrictEqual(validateReadme(broken))
  })

  it("accepts a README with every section, badge and next step", () => {
    expect(validateReadme(getReadme())).toEqual([])
  })
  it("names the layout, the badges and the limit it enforces", () => {
    expect(REQUIRED_SECTIONS).toHaveLength(10)
    expect(REQUIRED_BADGES.map((badge) => badge.label)).toEqual([
      "CI status",
      "npm version",
      "coverage",
      "mutation",
      "Scorecard",
      "Socket",
      "license",
    ])
    expect(MAX_LINES).toBe(400)
  })
  it("requires one title that comes first", () => {
    const message =
      'README.md must open with a single "# <package name>" title. Fix the first heading.'
    expect(validateReadme(getReadme({ title: "text" }))).toContain(message)
    expect(validateReadme(getReadme({ extra: "# second" }))).toContain(message)
    expect(validateReadme(getReadme({ title: "## p" }))).toContain(message)
  })
  it("names each missing section", () => {
    const sections = REQUIRED_SECTIONS.filter((name) => name !== "How it differs")
    expect(validateReadme(getReadme({ sections }))).toEqual([
      'README.md is missing the "How it differs" section. Add it.',
    ])
  })
  it("rejects a section outside the layout and says where its content goes", () => {
    expect(validateReadme(getReadme({ extra: "## Roadmap\n\ntext\n" }))).toEqual([
      'README.md has a section that is not part of the standard layout: "Roadmap". Move its content into the section it belongs to, or into a guide.',
    ])
  })
  it("rejects sections out of order, listing both orders", () => {
    const [first, second, ...rest] = REQUIRED_SECTIONS
    const swapped = [second as string, first as string, ...rest]
    expect(validateReadme(getReadme({ sections: swapped }))).toEqual([
      `README.md sections are out of order: expected ${REQUIRED_SECTIONS.join(", ")}; found ${swapped.join(", ")}. Fix the order.`,
    ])
  })
  it("ignores headings inside code fences", () => {
    const fenced = getReadme({ extra: "```md\n## Roadmap\n# another\n```\n~~~\n## More\n~~~\n" })
    expect(validateReadme(fenced)).toEqual([])
  })
  it("requires a See it run under What it does, not elsewhere", () => {
    const message =
      'README.md must have a "### See it run" under "What it does" that shows real output. Add it.'
    expect(validateReadme(getReadme({ seeItRun: false }))).toEqual([message])
    const elsewhere = getReadme({ seeItRun: false, extra: "### See it run\n" })
    expect(validateReadme(elsewhere)).toEqual([message])
    const before = getReadme({ seeItRun: false }).replace(
      "## Why it exists",
      "### See it run\n\n## Why it exists",
    )
    expect(validateReadme(before)).toEqual([message])
  })
  it("names each missing badge", () => {
    expect(validateReadme(getReadme({ badges: BADGES.slice(1) }))).toEqual([
      "README.md is missing the CI status badge above its first section. Add the badge.",
    ])
    expect(validateReadme(getReadme({ badges: BADGES.slice(0, 6) }))).toEqual([
      "README.md is missing the license badge above its first section. Add the badge.",
    ])
  })
  it("requires the mutation and Scorecard badges", () => {
    const getWithout = (needle: string) => BADGES.filter((badge) => !badge.includes(needle))
    expect(validateReadme(getReadme({ badges: getWithout("mutation-badge") }))).toEqual([
      "README.md is missing the mutation badge above its first section. Add the badge.",
    ])
    expect(validateReadme(getReadme({ badges: getWithout("scorecard.dev") }))).toEqual([
      "README.md is missing the Scorecard badge above its first section. Add the badge.",
    ])
  })
  it("counts only badges above the first section", () => {
    const late = getReadme({ badges: BADGES.slice(1) }) + `\n${BADGES[0]}\n`
    expect(validateReadme(late)).toEqual([
      "README.md is missing the CI status badge above its first section. Add the badge.",
    ])
  })
  it("requires each of the three next steps", () => {
    expect(validateReadme(getReadme({ nextSteps: "- **Evaluate:** a" }))).toEqual([
      'README.md "Next steps" must offer **Integrate:** as its own step. Add it.',
      'README.md "Next steps" must offer **Verify:** as its own step. Add it.',
    ])
  })
  it("reads the next steps only from that section", () => {
    const text = getReadme({ nextSteps: "- nothing" }) + "\n## Extra\n- **Evaluate:** a\n"
    expect(validateReadme(text)).toContain(
      'README.md "Next steps" must offer **Evaluate:** as its own step. Add it.',
    )
  })
  it("allows exactly the limit and rejects one line more", () => {
    const base = getReadme()
    const used = base.replace(/\n$/, "").split("\n").length
    const atLimit = base + "pad\n".repeat(MAX_LINES - used).replace(/\n$/, "")
    expect(atLimit.split("\n")).toHaveLength(MAX_LINES)
    expect(validateReadme(atLimit)).toEqual([])
    expect(validateReadme(`${atLimit}\npad`)).toHaveLength(1)
  })
  it("limits the length", () => {
    const long = getReadme({ extra: "line\n".repeat(MAX_LINES) })
    const problems = validateReadme(long)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(
      /^README\.md is \d+ lines, over the 400-line limit\. Move detail into the guides and link to it\.$/,
    )
    expect(validateReadme(getReadme({ extra: "line\n".repeat(150) }))).toEqual([])
  })
})

describe("validateReadme -- code fences and heading syntax", () => {
  const roadmap =
    'README.md has a section that is not part of the standard layout: "Roadmap". Move its content into the section it belongs to, or into a guide.'
  const wrapWithExtra = (extra: string) => validateReadme(getReadme({ extra }))

  it("sees a heading after a closed fence", () => {
    expect(wrapWithExtra("```md\n## Hidden\n```\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("~~~\n## Hidden\n~~~\n## Roadmap\n")).toEqual([roadmap])
  })
  it("closes a fence only with the same character", () => {
    expect(wrapWithExtra("```\n~~~\n## Hidden\n```\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("~~~\n```\n## Hidden\n~~~\n## Roadmap\n")).toEqual([roadmap])
  })
  it("allows up to three spaces before a fence", () => {
    expect(wrapWithExtra("   ```\n## Hidden\n   ```\n## Roadmap\n")).toEqual([roadmap])
  })
  it("does not treat text before backticks, one backtick or one tilde as a fence", () => {
    expect(wrapWithExtra("text ``` text\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("ab```\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("`code` and text\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("~not a fence\n## Roadmap\n")).toEqual([roadmap])
    expect(wrapWithExtra("    ```\n## Roadmap\n")).toEqual([roadmap])
  })
  it("reads a heading only at the start of a line, with spaces after the hashes", () => {
    expect(wrapWithExtra("see ## Roadmap\n")).toEqual([])
    expect(wrapWithExtra("##Roadmap\n")).toEqual([])
    expect(wrapWithExtra("####### seven\n")).toEqual([])
  })
  it("trims extra spaces and closing hashes from a heading's text", () => {
    const text = getReadme().replace("## Why it exists", "##   Why it exists   ##  ")
    expect(validateReadme(text)).toEqual([])
  })
  it("still sees a final heading when the file ends with a newline", () => {
    expect(validateReadme(`${getReadme()}## Roadmap\n`)).toEqual([roadmap])
    expect(validateReadme(`${getReadme()}## Roadmap`)).toEqual([roadmap])
  })
})

describe("validateReadme -- structure edge cases", () => {
  const seeItRun =
    'README.md must have a "### See it run" under "What it does" that shows real output. Add it.'
  it("requires the title to be the first heading, not merely present", () => {
    const message =
      'README.md must open with a single "# <package name>" title. Fix the first heading.'
    expect(validateReadme(getReadme({ title: "## Early\n\n# p" }))).toContain(message)
  })
  it("reports only the missing section when What it does or Next steps is absent", () => {
    const getWithout = (name: string) => REQUIRED_SECTIONS.filter((section) => section !== name)
    expect(validateReadme(getReadme({ sections: getWithout("What it does") }))).toEqual([
      'README.md is missing the "What it does" section. Add it.',
    ])
    expect(validateReadme(getReadme({ sections: getWithout("Next steps") }))).toEqual([
      'README.md is missing the "Next steps" section. Add it.',
    ])
  })
  it("does not fail when What it does or Next steps is the last section", () => {
    const only = validateReadme(getReadme({ sections: ["What it does"] }))
    expect(only).toContain('README.md is missing the "Why it exists" section. Add it.')
    expect(only).not.toContain(seeItRun)
    const last = validateReadme(getReadme({ sections: ["Next steps"] }))
    expect(last).not.toContain(
      'README.md "Next steps" must offer **Verify:** as its own step. Add it.',
    )
  })
  it("accepts See it run only as a level-3 heading with that text under What it does", () => {
    const getBase = (inner: string) => getReadme().replace("### See it run\n", inner)
    expect(validateReadme(getBase("#### See it run\n"))).toEqual([seeItRun])
    expect(validateReadme(getBase("### Something else\n"))).toEqual([seeItRun])
    expect(validateReadme(getBase("### See it run later\n"))).toEqual([seeItRun])
    expect(validateReadme(getBase("## See it run\n"))).toContain(seeItRun)
  })
  it("rejects a See it run under a different section", () => {
    const moved = getReadme()
      .replace("### See it run\n", "")
      .replace("## Install and verify\n", "## Install and verify\n\n### See it run\n")
    expect(validateReadme(moved)).toEqual([seeItRun])
  })
  it("finds the badges when there are no sections, and ignores a badge on the first section's lines", () => {
    const noSections = ["# p", ...BADGES].join("\n")
    expect(validateReadme(noSections)).not.toContain(
      "README.md is missing the license badge above its first section. Add the badge.",
    )
    const justAfter = getReadme({ badges: BADGES.slice(1) }).replace(
      "## Why it exists\n",
      `## Why it exists\n${BADGES[0]}\n`,
    )
    expect(validateReadme(justAfter)).toEqual([
      "README.md is missing the CI status badge above its first section. Add the badge.",
    ])
  })
  it("finds the next-step markers in any line of that section only", () => {
    const text = getReadme({
      nextSteps: "- a\n- **Evaluate:** x\n- b\n- **Integrate:** y\n- **Verify:** z",
    })
    expect(validateReadme(text)).toEqual([])
    const inEarlier = getReadme({ nextSteps: "- nothing" }).replace(
      "## Maturity, versioning and support\n",
      "## Maturity, versioning and support\n\n**Evaluate:** **Integrate:** **Verify:**\n",
    )
    expect(validateReadme(inEarlier)).toHaveLength(3)
  })
})

describe("validateReadme -- only images count as badges", () => {
  it("does not take a line of text that mentions a badge's subject for the badge", () => {
    const text = getReadme({ badges: BADGES.slice(0, 6) }).replace(
      "Tagline.",
      "Released under the MIT license.",
    )
    expect(validateReadme(text)).toEqual([
      "README.md is missing the license badge above its first section. Add the badge.",
    ])
  })
})

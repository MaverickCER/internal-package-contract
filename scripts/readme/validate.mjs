// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The README layout every published package shares, which `ReadmeStructure` enforces. A README exists to help a
// developer decide whether to install and adopt the package. So it answers the same questions in the same order
// everywhere and sends everything else to the guides. This module is the mechanical half of that bar:
//
//   - one `#` title, and the `REQUIRED_SECTIONS` as `##` headings in that order, with no other `##` heading;
//   - a `### See it run` under "What it does";
//   - the `REQUIRED_BADGES` above the first section;
//   - Evaluate, Integrate and Verify as their own steps under "Next steps";
//   - no more than `MAX_LINES` lines;
//   - a bold lead, when there is one, whose first sentence is within the first-sentence word limit.
//
// Headings inside code fences are ignored. Whether the prose is true and persuasive stays a review. A private
// package is exempt (scripts/check-readme.mjs).

import { getBoldLeadOf, getFirstSentenceProblems } from "../first-sentence.mjs"
import { getIsWhiteSpace, getWithoutClosingHashes } from "../markdown-heading.mjs"

/** The `##` sections, in the order a reader's questions arrive. */
export const REQUIRED_SECTIONS = [
  "Why it exists",
  "How it differs",
  "What it does",
  "Install and verify",
  "Fit and capabilities",
  "Limits and when not to use it",
  "Security and supply chain",
  "Maturity, versioning and support",
  "Documentation",
  "Next steps",
]

/**
 * A ceiling, not a target: longer than this and the README is doing a guide's job. The number is a judgement
 * (HOUSE-STYLE section 3), not a renderer limit; the section order and the badges are checked separately.
 */
export const MAX_LINES = 400

/** The trust signals a reader looks for before reading anything else. */
export const REQUIRED_BADGES = [
  { label: "CI status", pattern: /actions\/workflows|workflow\/status/ },
  { label: "npm version", pattern: /\/npm\/v\// },
  { label: "coverage", pattern: /coverage-badge/i },
  { label: "mutation", pattern: /mutation-badge/i },
  { label: "Scorecard", pattern: /api\.scorecard\.dev|securityscorecards\.dev/ },
  { label: "Socket", pattern: /badge\.socket\.dev/ },
  { label: "license", pattern: /license/i },
]

const NEXT_STEPS = ["Evaluate", "Integrate", "Verify"]

/** Headings outside code fences, with their level, text and 1-based line. */
function getHeadings(lines) {
  const found = []
  let fence
  lines.forEach((text, index) => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1]
    if (fence === undefined && marker !== undefined) fence = marker[0]
    else if (fence !== undefined && marker?.[0] === fence) fence = undefined
    else if (fence === undefined) {
      // The heading text starts on a non-space, and its closing `#`s are cut in code: linear time.
      const match = /^(#{1,6})\s+(\S.*)/.exec(text)
      if (match)
        found.push({
          level: match[1].length,
          text: getWithoutClosingHashes(match[2], getIsWhiteSpace),
          line: index + 1,
        })
    }
  })
  return found
}

/**
 * @param {string} markdown the README's text
 * @returns {string[]} one sentence per problem; empty when the README meets the layout
 */
export function validateReadme(markdown) {
  const problems = []
  // A README checked out on Windows without a .gitattributes rule has CRLF line endings: read it as LF.
  const text = markdown.replaceAll("\r\n", "\n")
  const lines = text.replace(/\n$/, "").split("\n")
  const found = getHeadings(lines)

  problems.push(...getFirstSentenceProblems("README.md bold lead", getBoldLeadOf(text)))

  const titles = found.filter((heading) => heading.level === 1)
  if (titles.length !== 1 || found[0].level !== 1) {
    problems.push(
      'README.md must open with a single "# <package name>" title. Fix the first heading.',
    )
  }

  const sections = found.filter((heading) => heading.level === 2)
  const names = sections.map((section) => section.text)
  for (const required of REQUIRED_SECTIONS) {
    if (!names.includes(required))
      problems.push(`README.md is missing the "${required}" section. Add it.`)
  }
  for (const name of names) {
    if (!REQUIRED_SECTIONS.includes(name)) {
      problems.push(
        `README.md has a section that is not part of the standard layout: "${name}". Move its content into the section it belongs to, or into a guide.`,
      )
    }
  }
  const present = names.filter((name) => REQUIRED_SECTIONS.includes(name))
  const expected = REQUIRED_SECTIONS.filter((name) => present.includes(name))
  if (present.join("\n") !== expected.join("\n")) {
    problems.push(
      `README.md sections are out of order: expected ${expected.join(", ")}; found ${present.join(", ")}. Fix the order.`,
    )
  }

  // `### See it run` must sit under `## What it does`: the nearest `##` above it names its section.
  if (names.includes("What it does")) {
    let current
    let seeItRun = false
    for (const heading of found) {
      if (heading.level === 2) current = heading.text
      else if (current === "What it does" && heading.level === 3 && heading.text === "See it run") {
        seeItRun = true
      }
    }
    if (!seeItRun) {
      problems.push(
        'README.md must have a "### See it run" under "What it does" that shows real output. Add it.',
      )
    }
  }

  const header = lines
    .slice(0, sections.length === 0 ? lines.length : sections[0].line - 1)
    .filter((text) => /!\[[^\]]*\]\(/.test(text))
  for (const badge of REQUIRED_BADGES) {
    if (!header.some((text) => badge.pattern.test(text))) {
      problems.push(
        `README.md is missing the ${badge.label} badge above its first section. Add the badge.`,
      )
    }
  }

  if (names.includes("Next steps")) {
    const start = sections.findIndex((section) => section.text === "Next steps")
    const end = sections[start + 1]?.line ?? lines.length + 1
    const body = lines.slice(sections[start].line, end - 1)
    for (const step of NEXT_STEPS) {
      if (!body.some((text) => text.includes(`**${step}:**`))) {
        problems.push(`README.md "Next steps" must offer **${step}:** as its own step. Add it.`)
      }
    }
  }

  if (lines.length > MAX_LINES) {
    problems.push(
      `README.md is ${lines.length} lines, over the ${MAX_LINES}-line limit. Move detail into the guides and link to it.`,
    )
  }
  return problems
}

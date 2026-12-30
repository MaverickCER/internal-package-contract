// The landing-page rules docs/landing-page.md lists hold the numbers the validator enforces.
import { readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  MAX_BRIEF_SENTENCE_WORDS,
  MAX_HERO_WORDS,
  MAX_INSTALL_COMMANDS,
  MIN_SCOPE_CHARS,
  validateSite,
} from "../scripts/site/validate.mjs"
import { getValidSite } from "./support-site.js"

const SECTION = readFileSync(
  path.resolve(import.meta.dirname, "..", "docs", "landing-page.md"),
  "utf8",
)

describe("the landing-page page's rules", () => {
  it("states the limits the site validator enforces", () => {
    expect(SECTION).toContain(`hold ${String(MAX_HERO_WORDS)} words or fewer together`)
    expect(SECTION).toContain(`at most ${String(MAX_INSTALL_COMMANDS)} commands`)
    expect(SECTION).toContain(`a \`scope\` of at least ${String(MIN_SCOPE_CHARS)} characters`)
    expect(SECTION).toContain(
      `each sentence of the brief holds ${String(MAX_BRIEF_SENTENCE_WORDS)} words or fewer`,
    )
  })

  it("lists every section the validator requires", () => {
    const site = getValidSite() as Record<string, unknown>
    const pkg = { name: "demo-pkg", version: "0.1.0" }
    for (const name of [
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
      expect(SECTION, name).toContain(`\`${name}\``)
      const without = { ...site }
      delete without[name]
      expect(validateSite(without, pkg).length, name).toBeGreaterThan(0)
    }
  })
})

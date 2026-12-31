import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { OPTIONAL_CHECKS } from "../checks/optional.js"

// The table lives on its own page, docs/optional-checks.md, which the README links.
const SECTION = readFileSync(
  path.resolve(import.meta.dirname, "..", "docs", "optional-checks.md"),
  "utf8",
)

describe("OPTIONAL_CHECKS: what turns each one on", () => {
  it.each(Object.entries(OPTIONAL_CHECKS))("%s has a one-line trigger", (name, entry) => {
    expect(entry.turnedOnBy).not.toBe("")
    expect(entry.turnedOnBy).not.toContain("\n")
    expect(entry.turnedOnBy).toContain(`add check ${name}`)
  })

  it.each(Object.entries(OPTIONAL_CHECKS))(
    "%s has the same trigger in the docs/optional-checks.md table",
    (name, entry) => {
      const row = SECTION.split("\n").find((line) => line.startsWith(`| ${name} `))
      const cells = (row ?? "").split("|").map((cell) => cell.trim())
      expect(cells[1], `add the row for ${name} to the Optional checks table`).toBe(name)
      expect(cells[2]).toBe(entry.turnedOnBy)
    },
  )
})

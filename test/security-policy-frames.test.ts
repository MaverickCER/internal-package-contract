import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { REMEDIATION_DAYS } from "../checks/security-deps.js"
import { UPDATE_DAYS } from "../scripts/update-frames.mjs"

// OWASP ASVS 5.0 15.1.1 and 15.2.1: the remediation time frames a SECURITY.md states are the ones `SecurityDeps`
// enforces. The template is what a scaffolded package starts from; SECURITY.md is this repository's own, and its
// contract runs `createSecurityDepsCheck()` with the defaults.

const ROOT = path.resolve(import.meta.dirname, "..")

/** The rows of the `| Severity | Time to remediate |` table of a file's remediation section, lower-cased severity first. */
function getFrames(file: string): Map<string, string> {
  const text = readFileSync(path.join(ROOT, file), "utf8")
  const section = text
    .split(/^## /m)
    .find((part) => part.startsWith("Dependency remediation time frames"))
  expect(section, `${file} has a "Dependency remediation time frames" section`).toBeDefined()
  const rows = new Map<string, string>()
  for (const line of (section ?? "").split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim())
    if (cells.length < 4 || cells[1] === "Severity" || /^-+$/.test(cells[1] ?? "")) continue
    rows.set((cells[1] ?? "").toLowerCase(), cells[2] ?? "")
  }
  return rows
}

describe.each(["template/security.md", "SECURITY.md"])(
  "the remediation time frames in %s",
  (file) => {
    it("state each waivable severity's frame as the days SecurityDeps enforces by default", () => {
      const rows = getFrames(file)
      for (const severity of ["high", "moderate", "low", "info"] as const)
        expect(rows.get(severity), severity).toBe(`${String(REMEDIATION_DAYS[severity])} days`)
    })

    it("say a critical advisory is fixed before the next merge, with no waiver", () => {
      expect(getFrames(file).get("critical")).toBe("Before the next merge; no waiver")
    })

    it("hold an advisory with no severity to the high frame, as SecurityDeps does", () => {
      expect(REMEDIATION_DAYS.unknown).toBe(REMEDIATION_DAYS.high)
      expect(readFileSync(path.join(ROOT, file), "utf8")).toContain(
        "An advisory whose severity is not given is held to the high time frame.",
      )
    })

    it("give a time frame for updating libraries that have no advisory", () => {
      const text = readFileSync(path.join(ROOT, file), "utf8")
      if (file === "template/security.md")
        expect(text).toMatch(/Libraries with no advisory are reviewed at least every \d+ days\./)
      else {
        // IPC's own frames are the ones UpdateFrames enforces.
        expect(text).toContain(
          `- a patch or minor release of the installed major: within ${String(UPDATE_DAYS.minor)} days;`,
        )
        expect(text).toContain(
          `- a new major, as npm's \`latest\` tag names it: within ${String(UPDATE_DAYS.major)} days`,
        )
      }
    })
  },
)

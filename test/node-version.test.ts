import { describe, expect, it } from "vitest"

import { getNodeProblem } from "../scripts/node-version.mjs"

const getMessage = (version: string, minimum: number): string =>
  `This package needs Node.js ${String(minimum)} or later, and this is Node.js ${version}. Run \`npx internal-package-contract doctor\` first, then install Node.js ${String(minimum)} (the .nvmrc names it) and run the command again.\n`

describe("getNodeProblem", () => {
  it("has nothing to say at the minimum or above it", () => {
    for (const version of ["24.0.0", "24.20.0", "25.1.0", "100.0.0"])
      expect(getNodeProblem(version, ">=24")).toBeUndefined()
  })

  it("names both versions and the next step below the minimum", () => {
    expect(getNodeProblem("22.12.0", ">=24")).toBe(getMessage("22.12.0", 24))
    expect(getNodeProblem("9.0.0", ">=24")).toBe(getMessage("9.0.0", 24))
  })

  it("reads the minimum with any space after the sign, and only its major", () => {
    expect(getNodeProblem("23.9.0", ">=  24.20.0")).toBe(getMessage("23.9.0", 24))
    expect(getNodeProblem("24.0.0", ">=24.20.0")).toBeUndefined()
  })

  it("has nothing to say about a range in another form, which names no minimum it can read", () => {
    for (const range of ["^24", "", "<25 >=24"])
      expect(getNodeProblem("20.0.0", range)).toBeUndefined()
  })
})

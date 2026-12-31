import { describe, expect, it } from "vitest"
import {
  CWE_UNTRUSTWORTHY_COMPONENT,
  CWE_VULNERABLE_COMPONENT,
  formatCweSuffix,
} from "../checks/cwe.js"
import { getCweFromTags } from "../scripts/cwe-tags.mjs"

describe("getCweFromTags", () => {
  it("reads GitHub's external/cwe tags, drops leading zeros and repeats, and keeps the order", () => {
    expect(
      getCweFromTags([
        "security",
        "external/cwe/cwe-079",
        "external/cwe/cwe-1395",
        "external/cwe/cwe-79",
      ]),
    ).toEqual(["CWE-79", "CWE-1395"])
  })
  it("reads the tag in any case", () => {
    expect(getCweFromTags(["External/CWE/CWE-20"])).toEqual(["CWE-20"])
  })
  it("ignores a tag that is not a CWE id, CWE-0 and a value that is not a list", () => {
    expect(getCweFromTags(["external/cwe/cwe-", "external/cwe/cwe-0", "cwe-79", 7, null])).toEqual(
      [],
    )
    expect(getCweFromTags(["xexternal/cwe/cwe-79", "external/cwe/cwe-79x"])).toEqual([])
    // A list of one tag reads as that tag once it is turned into text.
    expect(getCweFromTags([["external/cwe/cwe-79"]])).toEqual([])
    expect(getCweFromTags(undefined)).toEqual([])
    expect(getCweFromTags("external/cwe/cwe-79")).toEqual([])
  })
})

describe("formatCweSuffix", () => {
  it("writes ids in one pair of parentheses after a space, and nothing for none", () => {
    expect(formatCweSuffix(["CWE-79"])).toBe(" (CWE-79)")
    expect(formatCweSuffix(["CWE-79", "CWE-116"])).toBe(" (CWE-79, CWE-116)")
    expect(formatCweSuffix([])).toBe("")
    expect(formatCweSuffix(undefined)).toBe("")
  })
  it("leaves out a value that is not shaped CWE-<n>", () => {
    expect(formatCweSuffix(["CWE-79", "cwe-80", "CWE-0", "CWE-07", 5, "x"])).toBe(" (CWE-79)")
    expect(formatCweSuffix(["nope"])).toBe("")
    // A list of one id reads as that id once it is turned into text.
    expect(formatCweSuffix([["CWE-79"]])).toBe("")
  })
  it("names the two component weaknesses", () => {
    expect(CWE_VULNERABLE_COMPONENT).toBe("CWE-1395")
    expect(CWE_UNTRUSTWORTHY_COMPONENT).toBe("CWE-1357")
  })
})

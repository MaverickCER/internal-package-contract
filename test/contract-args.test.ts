import { describe, expect, it } from "vitest"
import { selectChecks } from "../scripts/contract-args.mjs"

const AVAILABLE = ["Lint", "Tests", "Coverage", "Mutation"]

describe("selectChecks()", () => {
  it("returns undefined (everything) when no selection flag is present", () => {
    expect(selectChecks(["node", "contract"], AVAILABLE)).toBeUndefined()
  })

  it("honours --checks and --only, in both `--flag value` and `--flag=value` forms", () => {
    expect(selectChecks(["--checks", "Lint,Tests"], AVAILABLE)).toEqual(["Lint", "Tests"])
    expect(selectChecks(["--checks=Lint"], AVAILABLE)).toEqual(["Lint"])
    expect(selectChecks(["--only", " Tests , "], AVAILABLE)).toEqual(["Tests"])
    expect(selectChecks(["--only=Tests"], AVAILABLE)).toEqual(["Tests"])
  })

  it("--skip removes checks from the full set, so a check added later is included by default", () => {
    expect(selectChecks(["--skip", "Coverage,Mutation"], AVAILABLE)).toEqual(["Lint", "Tests"])
    expect(selectChecks(["--skip=Mutation"], AVAILABLE)).toEqual(["Lint", "Tests", "Coverage"])
  })

  it("--skip applies on top of --checks", () => {
    expect(selectChecks(["--checks", "Lint,Tests", "--skip", "Tests"], AVAILABLE)).toEqual(["Lint"])
  })

  it("treats --skip with no value as skipping nothing", () => {
    expect(selectChecks(["--skip"], AVAILABLE)).toBeUndefined()
  })

  it("refuses a selection that leaves no check to run, so a run never passes by running nothing", () => {
    const getUsage = (argv: string[]) => {
      try {
        selectChecks(argv, AVAILABLE)
      } catch (error) {
        return [(error as Error).message, (error as { usage?: boolean }).usage]
      }
      return undefined
    }
    expect(getUsage(["--checks"])).toEqual([
      "--checks names no check. Name at least one, such as --checks Lint.",
      true,
    ])
    expect(getUsage(["--checks="])).toEqual([
      "--checks names no check. Name at least one, such as --checks Lint.",
      true,
    ])
    expect(getUsage(["--skip", "Lint,Tests,Coverage,Mutation"])).toEqual([
      "This selection leaves no check to run. Name fewer checks in --skip.",
      true,
    ])
    expect(getUsage(["--checks", "Lint", "--skip", "Lint"])).toEqual([
      "This selection leaves no check to run. Name fewer checks in --skip.",
      true,
    ])
  })

  it("names a real check in the hint: the first one declared, or Lint when none is", () => {
    expect(() => selectChecks(["--checks", ""], ["Tests", "Lint"])).toThrow(
      "--checks names no check. Name at least one, such as --checks Tests.",
    )
    expect(() => selectChecks(["--checks", ""], [])).toThrow(
      "--checks names no check. Name at least one, such as --checks Lint.",
    )
  })

  it("refuses --checks and --only together: they are one option", () => {
    let caught: unknown
    try {
      selectChecks(["--checks", "Lint", "--only", "Tests"], AVAILABLE)
    } catch (error) {
      caught = error
    }
    expect((caught as Error).message).toBe(
      "--checks and --only are the same option. Give one of them.",
    )
    expect((caught as { usage?: boolean }).usage).toBe(true)
  })

  it("rejects a check name the contract does not declare", () => {
    expect(() => selectChecks(["--skip", "Nope"], AVAILABLE)).toThrow(/Unknown check "Nope"/)
    expect(() => selectChecks(["--checks", "Lint,Nope"], AVAILABLE)).toThrow(/Unknown check/)
  })
})

describe("selectChecks on a mistyped id", () => {
  const declared = ["Lint", "Format", "Typecheck"]
  it("suggests the closest check first, before the long list, and marks the error as a usage error", () => {
    let caught: unknown
    try {
      selectChecks(["--checks", "Lnt"], declared)
    } catch (error) {
      caught = error
    }
    expect((caught as Error).message).toBe(
      'Unknown check "Lnt". Did you mean Lint? Declared checks: Lint, Format, Typecheck. Name one of them.',
    )
    expect((caught as { usage?: boolean }).usage).toBe(true)
  })
  it("makes no suggestion when nothing is close", () => {
    expect(() => selectChecks(["--checks", "Completely"], declared)).toThrow(
      'Unknown check "Completely". Declared checks: Lint, Format, Typecheck. Name one of them.',
    )
  })
})

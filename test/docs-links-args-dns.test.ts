import { describe, expect, it, vi } from "vitest"

const ASKED: unknown[][] = []
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>()
  return {
    ...actual,
    lookup: async (...args: unknown[]) => {
      ASKED.push(args)
      return [{ address: "140.82.112.3", family: 4 }]
    },
  }
})

const { getLinkinatorOptions } = await import("../scripts/docs-links-args.mjs")

describe("getLinkinatorOptions with no resolver given", () => {
  it("asks DNS for every address of the name, and requests a name whose addresses are all public", async () => {
    const skip = getLinkinatorOptions({ path: "README.md", recurse: true }, 4000, () => undefined)
      .linksToSkip as (href: string) => Promise<boolean>
    expect(await skip("https://github.com/o/r")).toBe(false)
    expect(ASKED).toStrictEqual([["github.com", { all: true }]])
  })
})

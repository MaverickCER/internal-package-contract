import { describe, expect, it, vi } from "vitest"

// The default writer goes to standard error with writeSync: recorded here, so the test writes nothing to the terminal.
const WRITTEN: unknown[][] = []
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return { ...actual, writeSync: (...args: unknown[]) => WRITTEN.push(args) }
})

const { installLastResort } = await import("../scripts/last-resort.mjs")

describe("installLastResort with no writer given", () => {
  it("writes the message to standard error, synchronously, before it exits", () => {
    const calls: string[] = []
    const handle = installLastResort({
      on: () => undefined,
      exit: (code) => calls.push(`exit ${String(code)} after ${String(WRITTEN.length)} write(s)`),
    })
    handle(new Error("late"))
    expect(WRITTEN).toHaveLength(1)
    expect(WRITTEN[0]?.[0]).toBe(2)
    expect(String(WRITTEN[0]?.[1])).toContain(
      "The internal-package-contract command stopped on an error no command handled:",
    )
    expect(calls).toStrictEqual(["exit 1 after 1 write(s)"])
  })
})

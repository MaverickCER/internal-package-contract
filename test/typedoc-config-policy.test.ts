import { describe, expect, it } from "vitest"
import { createTypedocConfigCheck } from "../checks/typedoc-config.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const judge = (value: unknown) =>
  createTypedocConfigCheck().policy(makeContext(makeJsonResult({ ok: true, ...(value as object) })))

describe("createTypedocConfigCheck (policy)", () => {
  it("counts the problems it lists", async () => {
    expect(await judge({ state: "problem", problems: ["one"] })).toEqual({
      outcome: "fail",
      rationale: "TypeDocConfig: 1 problem. Fix each one in typedoc.json:\n- one",
    })
    expect((await judge({ state: "problem", problems: ["one", "two"] })).rationale).toBe(
      "TypeDocConfig: 2 problems. Fix each one in typedoc.json:\n- one\n- two",
    )
  })

  it("passes only a current configuration with no problem", async () => {
    expect((await judge({ state: "current", file: "typedoc.json" })).outcome).toBe("pass")
    expect((await judge({ state: "current", problems: ["one"] })).outcome).toBe("fail")
    expect((await judge({ state: "problem" })).outcome).toBe("fail")
  })

  it("names itself when its script did not finish or printed no JSON", async () => {
    const policy = createTypedocConfigCheck().policy
    expect((await policy(makeContext(makeResult({ status: "timed_out" })))).rationale).toBe(
      "check-typedoc-config did not run to completion (status: timed_out).",
    )
    expect((await policy(makeContext(makeResult({ stdout: "oops" })))).rationale).toMatch(
      /^TypeDocConfig: output could not be parsed as JSON\./,
    )
  })
})

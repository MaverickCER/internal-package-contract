import { sync as spawnSync } from "cross-spawn"
import { describe, expect, it, vi } from "vitest"
import { getCodesignVerify } from "../scripts/chrome/fetch.mjs"

vi.mock("cross-spawn", () => ({ sync: vi.fn() }))

describe("getCodesignVerify", () => {
  const getAnswer = (result: object) => {
    // @ts-expect-error: the fake answers with the fields this script reads
    vi.mocked(spawnSync).mockReturnValueOnce(result)
    return getCodesignVerify("/a/Chrome.app")
  }

  it("asks codesign for a deep, strict check of the app", () => {
    expect(getAnswer({ status: 0, stderr: "" })).toEqual({ ok: true, detail: "" })
    expect(spawnSync).toHaveBeenCalledWith(
      "codesign",
      ["--verify", "--deep", "--strict", "/a/Chrome.app"],
      { encoding: "utf8" },
    )
  })

  it("gives what codesign printed, or why it could not start", () => {
    expect(getAnswer({ status: 1, stderr: "not signed at all\n" })).toEqual({
      ok: false,
      detail: "not signed at all",
    })
    const error = new Error("spawnSync codesign ENOENT")
    expect(getAnswer({ status: null, stderr: null, error })).toEqual({
      ok: false,
      detail: "spawnSync codesign ENOENT",
    })
  })
})

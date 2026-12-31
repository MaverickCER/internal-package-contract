import { describe, expect, it } from "vitest"
import { getSha256 } from "../scripts/api-contract/baseline-store.js"

describe("sha256 (baseline hashing)", () => {
  it("hashes the same text identically with LF and CRLF line endings", () => {
    expect(getSha256("a\r\nb\r\n")).toBe(getSha256("a\nb\n"))
  })

  it("still tells different content apart", () => {
    expect(getSha256("a\nb\n")).not.toBe(getSha256("a\nc\n"))
  })
})

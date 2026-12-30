import { describe, expect, it } from "vitest"
import { getPackageName } from "../src/index.js"

describe("getPackageName", () => {
  it("names the package", () => {
    expect(getPackageName()).toBe("{{name}}")
  })
})

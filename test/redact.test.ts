import { describe, expect, it } from "vitest"
import { MIN_SECRET_LENGTH, redact, getRedactorFor, getSecretValues } from "../scripts/redact.mjs"

describe("redacting secret values from run output", () => {
  const env = {
    GITHUB_TOKEN: "ghs_abcdefghijklmnop",
    SOCKET_SECURITY_API_KEY: "sktsec_0123456789",
    NPM_AUTH: "npm_short_but_ok",
    DB_PASSWORD: "short",
    PATH: "/usr/bin:/bin:/usr/local/bin",
    UNSET_TOKEN: undefined,
  }

  it("takes values whose variable name says secret and that are long enough, longest first", () => {
    expect(getSecretValues(env)).toEqual([
      ["GITHUB_TOKEN", "ghs_abcdefghijklmnop"],
      ["SOCKET_SECURITY_API_KEY", "sktsec_0123456789"],
      ["NPM_AUTH", "npm_short_but_ok"],
    ])
    expect(MIN_SECRET_LENGTH).toBe(8)
  })

  it("replaces each value in every string of a tree, keeping its shape and every key", () => {
    const out = getRedactorFor(env)({
      stdout: "fatal: https://x:ghs_abcdefghijklmnop@github.com failed",
      args: ["--key", "sktsec_0123456789"],
      nested: { exitCode: 1, ok: false, none: null, ["__proto__"]: "npm_short_but_ok" },
    })
    expect(out).toEqual({
      stdout: "fatal: https://x:[redacted GITHUB_TOKEN]@github.com failed",
      args: ["--key", "[redacted SOCKET_SECURITY_API_KEY]"],
      nested: { exitCode: 1, ok: false, none: null, ["__proto__"]: "[redacted NPM_AUTH]" },
    })
    expect(Object.getOwnPropertyDescriptor(out.nested, "__proto__")?.value).toBe(
      "[redacted NPM_AUTH]",
    )
    expect(Object.getPrototypeOf({})).toBe(Object.prototype)
  })

  it("replaces a value that holds another whole, and leaves everything alone when there is no secret", () => {
    const secrets = getSecretValues({ A_TOKEN: "abcdefgh", B_TOKEN: "abcdefgh-longer" })
    expect(redact("x abcdefgh-longer y abcdefgh", secrets)).toBe(
      "x [redacted B_TOKEN] y [redacted A_TOKEN]",
    )
    const value = { a: "abcdefgh" }
    expect(getRedactorFor({ PATH: "abcdefgh" })(value)).toBe(value)
  })
})

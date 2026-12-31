// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { probeTiming } from "../security/timing/probe.js"
import {
  findTimingCompares,
  findTimingComparesInSource,
  findSecretWord,
  scanTimingCompares,
} from "../security/timing/scan.js"

const getLines = async (source: string): Promise<number[]> =>
  (await findTimingComparesInSource("a.ts", source)).map((f) => f.line)

describe("findSecretWord", () => {
  it.each([
    ["token", "token"],
    ["sessionToken", "token"],
    ["api_token", "token"],
    ["HMACKey", "hmac"],
    ["expectedSignature", "signature"],
    ["sig", "sig"],
    ["otp", "otp"],
    ["codes", "code"],
    ["hashes", "hash"],
    ["passwordHash", "password"],
    ["apiKey", "api key"],
    ["digest", "digest"],
    ["mac", "mac"],
  ])("flags %s as %s", (name, word) => {
    expect(findSecretWord(name)).toBe(word)
  })

  it.each([
    "tokenType",
    "codeLength",
    "statusCode",
    "errorCode",
    "exitCode",
    "hashId",
    "name",
    "user",
    "decoder",
  ])("does not flag %s", (name) => {
    expect(findSecretWord(name)).toBeUndefined()
  })
})

describe("findTimingComparesInSource", () => {
  it("flags the four operators on secret-named values, with file, line, reason and fix", async () => {
    const found = await findTimingComparesInSource(
      "src/auth.ts",
      [
        "if (token === expected) {}",
        "if (a !== signature) {}",
        "if (req.otp == code2) {}",
        "if (hmac != other) {}",
      ].join("\n"),
    )
    expect(found.map((f) => f.line)).toEqual([1, 2, 3, 4])
    expect(found[0]).toMatchObject({ file: "src/auth.ts", line: 1, column: 5 })
    expect(found[0]?.reason).toContain("token")
    expect(found[0]?.fix).toContain("timingSafeEqual")
  })

  it("flags a value that is declared with a secret type but named plainly", async () => {
    const source =
      "type SecretString = string\nfunction f(value: SecretString, other: string) {\n  return value === other\n}\n"
    expect(await getLines(source)).toEqual([3])
    expect((await findTimingComparesInSource("a.ts", source))[0]?.reason).toContain("SecretString")
  })

  it("flags a call on a secret-named method and sees through toString and toLowerCase", async () => {
    expect(
      await getLines("const ok = createHmac('sha256', k).update(d).digest('hex') === given"),
    ).toEqual([1])
    expect(await getLines("const ok = signature.toLowerCase() === other")).toEqual([1])
  })

  it("skips length checks, null and undefined, numbers, booleans, typeof and the empty string", async () => {
    const source = [
      "token.length === 32",
      "token === null",
      "token !== undefined",
      "code === 200",
      "ok = password === ''",
      "typeof token === 'string'",
      "if (secret.byteLength !== expected.byteLength) {}",
      "flag = token === true",
    ].join("\n")
    expect(await getLines(source)).toEqual([])
  })

  it("skips names that only look secret: statusCode, tokenType, error codes", async () => {
    expect(
      await getLines(
        "a.statusCode === b\nx.tokenType === 'Bearer'\nerr.errorCode === 'E1'\nres.exitCode !== 0",
      ),
    ).toEqual([])
  })

  it("accepts a timing-ok comment with a reason on the line or the line above, and rejects a bare one", async () => {
    const source = [
      "// timing-ok: both sides are public identifiers",
      "if (token === other) {}",
      "if (token === other) {} // timing-ok: value is a public id",
      "if (token === other) {} // timing-ok:",
      "if (token === other) {} // timing-ok: x",
    ].join("\n")
    expect(await getLines(source)).toEqual([4, 5])
  })

  it("flags inside nested functions, classes and template-heavy code, and parses JS and TSX", async () => {
    expect(
      await getLines(
        "class A {\n  check(token: string) {\n    return () => token === this.expected\n  }\n}",
      ),
    ).toEqual([3])
    expect((await findTimingComparesInSource("a.js", "if (token === x) {}")).length).toBe(1)
    expect(
      (await findTimingComparesInSource("a.tsx", "const v = <div>{token === x ? 1 : 2}</div>"))
        .length,
    ).toBe(1)
  })

  it("does not flag text in comments or strings", async () => {
    expect(
      await getLines(
        "// token === expected\nconst s = 'token === expected'\nconst t = `${a} token === x`",
      ),
    ).toEqual([])
  })
})

describe("scanTimingCompares", () => {
  it("reports a case that fails with file:line and the fix for a flawed source tree, and passes a clean one", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "timing-scan-"))
    try {
      await mkdir(path.join(root, "bad", "node_modules", "x"), { recursive: true })
      await mkdir(path.join(root, "good"), { recursive: true })
      await writeFile(
        path.join(root, "bad", "check.ts"),
        "export const same = (token: string, expected: string) => token === expected\n",
      )
      await writeFile(path.join(root, "bad", "node_modules", "x", "skip.js"), "token === x\n")
      await writeFile(
        path.join(root, "bad", "types.d.ts"),
        "declare const t: boolean // token === x\n",
      )
      await writeFile(
        path.join(root, "good", "check.ts"),
        "import { timingSafeEqual } from 'node:crypto'\nexport const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)\n",
      )
      const [bad] = scanTimingCompares(path.join(root, "bad"))
      const [good] = scanTimingCompares(path.join(root, "good"))
      expect(bad?.id).toBe("timing-safe-compare/source-scan")
      expect(bad?.category).toBe("timing-safe-compare")
      const failed = await bad?.run()
      expect(failed?.ok).toBe(false)
      if (failed?.ok === false) {
        expect(failed.observed).toContain("check.ts:1")
        expect(failed.fix).toContain("timingSafeEqual")
      }
      expect(await good?.run()).toEqual({ ok: true })
      expect((await findTimingCompares(path.join(root, "bad"))).map((f) => f.file)).toEqual([
        "check.ts",
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it("reports a missing directory as a failure, not a throw", async () => {
    const result = await scanTimingCompares(
      path.join(tmpdir(), "no-such-dir-for-timing-scan"),
    )[0]?.run()
    expect(result?.ok).toBe(false)
  })
})

describe("probeTiming", () => {
  it("returns the method, the sample count, medians, spread and a plain verdict, without asserting a timing result", async () => {
    const secret = "correct-horse-battery"
    const seen: string[] = []
    const report = await probeTiming({
      compare: (candidate) => {
        seen.push(String(candidate))
        return candidate === secret
      },
      secret,
      samples: 300,
      callsPerSample: 2,
      warmup: 10,
    })
    expect(report.samples).toBe(300)
    expect(report.callsPerSample).toBe(2)
    expect(report.method).toContain("Interleaved")
    for (const group of [report.first, report.last]) {
      expect(group.iqr).toBeCloseTo(group.q3 - group.q1, 6)
      expect(group.q1).toBeLessThanOrEqual(group.median)
      expect(group.median).toBeLessThanOrEqual(group.q3)
    }
    expect(report.medianDifferenceNs).toBeCloseTo(report.last.median - report.first.median, 6)
    expect(report.lastSlowerFraction).toBeGreaterThanOrEqual(0)
    expect(report.lastSlowerFraction).toBeLessThanOrEqual(1)
    expect(["early-exit-likely", "no-difference-found", "inconclusive"]).toContain(report.verdict)
    expect(report.summary.length).toBeGreaterThan(20)
    // Two candidates per pair, each timed callsPerSample times, over warmup plus samples pairs.
    expect(seen.length).toBe(2 * 2 * 310)
    expect(new Set(seen).size).toBe(2)
    expect(seen.every((s) => s.length === secret.length && s !== secret)).toBe(true)
    expect(seen.some((s) => s[0] !== secret[0])).toBe(true)
    expect(seen.some((s) => s.slice(0, -1) === secret.slice(0, -1))).toBe(true)
  })

  it("says inconclusive for too few samples, and accepts byte secrets", async () => {
    const report = await probeTiming({
      compare: () => true,
      secret: new Uint8Array([1, 2, 3]),
      samples: 50,
      warmup: 0,
    })
    expect(report.verdict).toBe("inconclusive")
    expect(report.summary).toContain("50")
  })

  it("rejects a secret shorter than two bytes", async () => {
    await expect(probeTiming({ compare: () => true, secret: "a" })).rejects.toThrow(RangeError)
  })

  it("interleaves the two inputs and alternates which goes first", async () => {
    const order: string[] = []
    const secret = "abcd"
    await probeTiming({
      compare: (c) => {
        order.push(String(c)[0] === "a" ? "L" : "F")
      },
      secret,
      samples: 4,
      callsPerSample: 1,
      warmup: 0,
    })
    // first-byte candidate starts with "x" ("F"), last-byte candidate starts with "a" ("L"): F L, L F, F L, L F.
    expect(order.join("")).toBe("FLLFFLLF")
  })
})

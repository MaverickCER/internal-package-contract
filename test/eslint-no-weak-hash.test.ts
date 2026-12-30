import path from "node:path"
import { ESLint, type Linter } from "eslint"
import { describe, expect, it } from "vitest"
import baseline from "../eslint.config.mjs"
import {
  WEAK_ALGORITHMS,
  WEAK_PACKAGES,
  getIsWeakAlgorithm,
} from "../scripts/eslint/no-weak-hash.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const ESLINT = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: baseline as Linter.Config[],
})

/** The `ipc/no-weak-hash` findings for `code` linted as `file`, each as the line it is on. */
async function getLines(code: string, file = "src/a.ts"): Promise<number[]> {
  const [result] = await ESLINT.lintText(code, { filePath: path.join(ROOT, file) })
  const fatal = result?.messages.filter((m) => m.fatal) ?? []
  expect(fatal, JSON.stringify(fatal)).toEqual([])
  return (result?.messages ?? []).filter((m) => m.ruleId === "ipc/no-weak-hash").map((m) => m.line)
}

describe("getIsWeakAlgorithm()", () => {
  it.each([
    "md5",
    "MD5",
    "sha1",
    "SHA1",
    "sha-1",
    "SHA-1",
    "md4",
    "ripemd160",
    "RSA-SHA1",
    "rsa-md5",
  ])("refuses %s", (name) => expect(getIsWeakAlgorithm(name)).toBe(true))
  it.each([
    "notrsa-sha1",
    "sha256",
    "SHA-256",
    "sha384",
    "sha512",
    "sha3-256",
    "blake2b512",
    "sha224",
  ])("accepts %s", (name) => expect(getIsWeakAlgorithm(name)).toBe(false))
  it.each([...WEAK_ALGORITHMS])("refuses the listed %s", (name) => {
    expect(getIsWeakAlgorithm(name)).toBe(true)
  })
  it("lists what it refuses", () => {
    expect([...WEAK_ALGORITHMS]).toEqual([
      "md2",
      "md4",
      "md5",
      "md5sha1",
      "md5withrsaencryption",
      "ripemd",
      "ripemd160",
      "ripemd160withrsa",
      "rmd160",
      "rsamd5",
      "rsaripemd160",
      "rsasha1",
      "rsasha12",
      "sha1",
      "sha1withrsaencryption",
      "ssl3md5",
      "ssl3sha1",
    ])
    expect([...WEAK_PACKAGES]).toEqual([
      "blueimp-md5",
      "crypto-js/md5",
      "crypto-js/sha1",
      "js-md5",
      "js-sha1",
      "md5",
      "sha1",
      "spark-md5",
    ])
  })
})

describe("the baseline's ipc/no-weak-hash rule", () => {
  it("fails createHash and createHmac with MD5 or SHA-1, bare or through a namespace", async () => {
    const code = [
      'import { createHash, createHmac } from "node:crypto"',
      'import crypto from "node:crypto"',
      'createHash("md5")',
      'createHash("SHA-1")',
      'createHmac("sha1", key)',
      'crypto.createHash("sha1")',
    ].join("\n")
    expect(await getLines(code)).toEqual([3, 4, 5, 6])
  })

  it("fails subtle.digest with a SHA-1 string or an object naming it", async () => {
    const code = [
      'await crypto.subtle.digest("SHA-1", data)',
      'await crypto.subtle.digest({ name: "SHA-1" }, data)',
      'await subtle.digest("sha-1", data)',
    ].join("\n")
    expect(await getLines(code)).toEqual([1, 2, 3])
  })

  it("passes SHA-256 and stronger, and an algorithm it cannot read", async () => {
    const code = [
      'createHash("sha256")',
      'createHash("sha512")',
      'createHmac("sha384", key)',
      'await crypto.subtle.digest("SHA-256", data)',
      'await crypto.subtle.digest({ name: "SHA-512" }, data)',
      "createHash(algorithm)",
      "createHash(`${a}`)",
      'other.update("md5")',
      'digest("md5")',
      'importKey("md5")',
      'import md5 from "md5-hex"',
    ].join("\n")
    expect(await getLines(code)).toEqual([])
  })

  it("reads a quoted name key, and passes an object, a spread or a computed key that names no algorithm", async () => {
    const code = [
      'await subtle.digest({ "name": "SHA-1" }, data)',
      'await subtle.digest({ ...rest, name: "SHA-1" }, data)',
      'await subtle.digest({ label: "SHA-1" }, data)',
      'await subtle.digest({ [name]: "SHA-1" }, data)',
      "await subtle.digest({ ...rest }, data)",
      "await subtle.digest(algorithm, data)",
      "await subtle.digest()",
      'digest("SHA-1")',
      'x[createHash]("md5")',
      "createHash()",
      "createHash(5)",
    ].join("\n")
    expect(await getLines(code)).toEqual([1, 2])
  })

  it.each([
    'x["createHash"]("md5")',
    'crypto.hash("md5", "x")',
    'crypto.createSign("RSA-SHA1")',
    'crypto.createVerify("sha1")',
    'crypto.sign("sha1", data, key)',
    'crypto.verify("sha1", data, key, signature)',
    'crypto.pbkdf2("a", "b", 1, 2, "md5", done)',
    'crypto.pbkdf2Sync("a", "b", 1, 2, "sha1")',
    'crypto.hkdf("sha1", key, salt, info, 1, done)',
    'crypto.hkdfSync("sha1", key, salt, info, 1)',
    'new Bun.CryptoHasher("md5")',
    'subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-1" }, false, ["sign"])',
    'subtle.deriveBits({ name: "PBKDF2", hash: { name: "SHA-1" } }, key, 1)',
    'subtle.deriveKey({ name: "PBKDF2", hash: "SHA-1" }, key, type, false, [])',
    'subtle.generateKey({ name: "HMAC", hash: "SHA-1" }, false, ["sign"])',
    'subtle.unwrapKey("raw", key, other, "AES-KW", { name: "HMAC", hash: "SHA-1" }, false, [])',
    'import md5 from "md5"',
    'require("crypto-js/sha1")',
    'const name = "md5"; createHash(name)',
    "createHash(`md5`)",
    'createHash("m" + "d5")',
    'import { createHash as make } from "node:crypto"; make("md5")',
    'const make = createHash; make("md5")',
    'const make = crypto.createHash; make("md5")',
    'const make = crypto["createHash"]; make("md5")',
    'const { randomUUID, createHash: make } = crypto; make("md5")',
  ])("fails %s", async (code) => {
    expect(await getLines(code)).toEqual([1])
  })

  it.each([
    'import { randomUUID as createHash } from "node:crypto"; createHash("md5")',
    'const { randomUUID: createHash } = crypto; createHash("md5")',
    'const { createHash: make, randomUUID: other } = crypto; other("md5")',
    'const createHash = crypto.randomUUID; createHash("md5")',
    'let make; make("md5")',
    'function make(name) {} make("md5")',
  ])("passes a function that is not a digest where it comes from: %s", async (code) => {
    expect(await getLines(code)).toEqual([])
  })

  it("names the algorithm as the call wrote it, and what to use instead", async () => {
    const [result] = await ESLINT.lintText('createHash("MD5")\n', {
      filePath: path.join(ROOT, "src/a.ts"),
    })
    expect(
      result?.messages.filter((m) => m.ruleId === "ipc/no-weak-hash").map((m) => m.message),
    ).toEqual([
      "`MD5` is a weak hash: use SHA-256 or stronger (`sha256`, `sha384`, `sha512`). If a protocol you do not control requires it, say why in an `eslint-disable` comment.",
    ])
  })

  it("names the package a digest is imported from", async () => {
    const [result] = await ESLINT.lintText('import digest from "js-md5"\n', {
      filePath: path.join(ROOT, "src/a.ts"),
    })
    const messages = result?.messages.filter((m) => m.ruleId === "ipc/no-weak-hash")
    expect(messages?.map((m) => m.message)).toEqual([
      expect.stringMatching(/^`js-md5` is a weak hash/u),
    ])
  })

  it("applies to every file, not only src, and is not turned off by another block", async () => {
    expect(await getLines('createHash("md5")', "scripts/a.mjs")).toEqual([1])
    expect(await getLines('createHash("md5")', "test/a.test.ts")).toEqual([1])
  })

  it("keeps the network rule working beside it in src (one plugin, two rules)", async () => {
    const [result] = await ESLINT.lintText('import http from "node:http"\ncreateHash("md5")\n', {
      filePath: path.join(ROOT, "src/a.ts"),
    })
    expect(
      (result?.messages ?? [])
        .map((m) => String(m.ruleId))
        .filter((id) => id.startsWith("ipc/"))
        .sort(),
    ).toEqual(["ipc/no-network", "ipc/no-weak-hash"])
  })
})

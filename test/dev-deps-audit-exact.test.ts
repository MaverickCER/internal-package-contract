import { describe, expect, it } from "vitest"
import { audit, auditBothTrees } from "../scripts/dev-deps-audit.mjs"

const EMPTY = { auditReportVersion: 2, vulnerabilities: {} }
const DEV = { auditReportVersion: 2, vulnerabilities: { a: { severity: "low" } } }
const WHOLE = ["audit", "--include=dev", "--offline=false", "--json"]
const RUNTIME = ["audit", "--omit=dev", "--offline=false", "--json"]

type Reply = { error?: Error & { code?: string }; stdout?: string; stderr?: string }
const getRecorder = (reply: (args: string[]) => Reply) => {
  const calls: { command: string; args: string[]; options: unknown }[] = []
  return {
    calls,
    spawn: (command: string, args: string[], options: object) => {
      calls.push({ command, args, options })
      return reply(args)
    },
  }
}

describe("audit()", () => {
  it("runs npm with the arguments it is given, asking for text and a big buffer", () => {
    const r = getRecorder(() => ({ stdout: JSON.stringify(DEV) }))
    expect(audit(r.spawn, ["audit", "--x"])).toEqual({ value: DEV })
    expect(r.calls).toEqual([
      {
        command: "npm",
        args: ["audit", "--x"],
        options: { encoding: "utf8", maxBuffer: 67_108_864 },
      },
    ])
  })

  it("reports JSON of an audit that checked nothing as an error, never as an empty report", () => {
    const stdout = '{"message":"request failed","error":{"summary":"","detail":""}}'
    expect(audit(getRecorder(() => ({ stdout })).spawn, ["audit"])).toEqual({
      error:
        "`npm audit` could not check the dependencies: request failed. Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again.",
    })
  })

  it("reports a spawn failure with its code, or a generic one", () => {
    const withCode = Object.assign(new Error("not found"), { code: "ENOENT" })
    expect(audit(getRecorder(() => ({ error: withCode })).spawn, ["audit"])).toEqual({
      error: "ENOENT: not found",
    })
    expect(audit(getRecorder(() => ({ error: new Error("boom") })).spawn, ["audit"])).toEqual({
      error: "spawn error: boom",
    })
  })

  it("reports output that is not JSON, naming the command and showing what it printed", () => {
    expect(
      audit(getRecorder(() => ({ stdout: "oops", stderr: "npm ERR! x" })).spawn, ["audit"]),
    ).toEqual({
      error: "npm audit did not print JSON: npm ERR! x",
    })
    expect(
      audit(getRecorder(() => ({ stdout: "plain text", stderr: "" })).spawn, [
        "audit",
        "--omit=dev",
        "--json-extra",
      ]),
    ).toEqual({
      error: "npm audit --omit=dev --json-extra did not print JSON: plain text",
    })
    expect(audit(getRecorder(() => ({ stdout: "x" })).spawn, ["audit", "--omit=dev"])).toEqual({
      error: "npm audit --omit=dev did not print JSON: x",
    })
    expect(audit(getRecorder(() => ({})).spawn, ["audit"])).toEqual({
      error: "npm audit did not print JSON: ",
    })
    expect(audit(getRecorder(() => ({ stdout: "", stderr: "" })).spawn, ["audit"])).toEqual({
      error: "npm audit did not print JSON: ",
    })
  })

  it("shows at most 300 characters of what it printed", () => {
    const long = "e".repeat(400)
    expect(audit(getRecorder(() => ({ stdout: "x", stderr: long })).spawn, ["audit"])).toEqual({
      error: `npm audit did not print JSON: ${"e".repeat(300)}`,
    })
    expect(audit(getRecorder(() => ({ stdout: long })).spawn, ["audit"])).toEqual({
      error: `npm audit did not print JSON: ${"e".repeat(300)}`,
    })
  })
})

describe("auditBothTrees()", () => {
  it("audits the whole tree, then what users install, and returns both", () => {
    const r = getRecorder((args) => ({
      stdout: JSON.stringify(args.includes("--omit=dev") ? EMPTY : DEV),
    }))
    expect(auditBothTrees(r.spawn)).toEqual({ ok: true, all: DEV, production: EMPTY })
    expect(r.calls.map((c) => c.args)).toEqual([WHOLE, RUNTIME])
  })

  it("fails with the first error, whichever audit it came from", () => {
    const getError = (isBad: (args: string[]) => boolean) =>
      auditBothTrees(
        getRecorder((args) => ({ stdout: isBad(args) ? "nope" : JSON.stringify(EMPTY) })).spawn,
      )
    const whole = `npm ${WHOLE.join(" ")} did not print JSON: nope`
    expect(getError(() => true)).toEqual({ ok: false, error: whole })
    expect(getError((args) => !args.includes("--omit=dev"))).toEqual({ ok: false, error: whole })
    expect(getError((args) => args.includes("--omit=dev"))).toEqual({
      ok: false,
      error: `npm ${RUNTIME.join(" ")} did not print JSON: nope`,
    })
  })
})

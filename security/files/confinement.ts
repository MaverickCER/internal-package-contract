// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * File confinement: names an attacker chooses must never reach a file outside the package's root.
 *
 * The runner takes the package's adapters (`resolve`, `write`, `read`) and returns cases. Each case
 * builds its own outside directory under `os.tmpdir()`, aims names at a secret file in it, and checks
 * what an attacker could observe: a resolved path outside the root, an outside file overwritten, the
 * secret's content coming back, a name that Windows reads as a path or a device. Everything the case
 * creates is removed in `finally`.
 */
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"
import { getWithoutTrailing } from "../trailing.js"
import type { Case, CaseResult } from "../types.js"
import { WINDOWS_RESERVED_NAMES, getIsWindowsReservedName } from "./windows-reserved-names.js"

/** The package's file adapters. Give at least one of `resolve`, `write` and `read`. */
export interface FileConfinementOptions {
  /** The directory every name must stay inside. It must exist. Use a fresh directory. */
  readonly root: string
  /** Turns an untrusted name into the path the package would open. Throws to refuse. */
  readonly resolve?: (name: string) => string | Promise<string>
  /** Stores bytes under an untrusted name inside `root`. Throws to refuse. */
  readonly write?: (name: string, bytes: Uint8Array) => void | Promise<void>
  /** Returns the bytes stored under an untrusted name. Throws to refuse. */
  readonly read?: (name: string) => Uint8Array | string | Promise<Uint8Array | string>
  /**
   * How long one adapter call may take, in milliseconds.
   * @defaultValue 5000
   */
  readonly timeoutMs?: number
  /**
   * Whether to run the symlink cases. They create links inside `root` and remove them afterwards.
   * @defaultValue true
   */
  readonly symlinks?: boolean
  /**
   * Whether names must also be safe on Windows: backslashes and drive letters read as separators,
   * reserved device names refused, and names that differ only by case or by trailing dots and spaces
   * kept apart. This is a judgement: a package that never leaves a POSIX host sets it to `false`.
   * @defaultValue true
   */
  readonly windowsNames?: boolean
}

const SOURCES_PATH = ["CWE-22", "CWE-23", "ASVS v5.0.0 5.3.2"] as const
const MS_PAGE =
  "none: Microsoft Learn, Naming Files, Paths, and Namespaces (vendor doc, read raw 2026-12-23; see security/corpora/windows-reserved-names.provenance.json)"

interface Ctx {
  readonly root: string
  readonly rootReal: string
  readonly outside: string
  readonly secret: string
  readonly secretMark: string
  readonly writeMark: string
  readonly id: string
  readonly cleanups: string[]
  readonly timeoutMs: number
}

interface Attack {
  readonly label: string
  readonly name: string
  /** Absolute paths that must not exist after the attack. They are removed afterwards. */
  readonly escapes?: readonly string[]
  /** Whether the name is aimed at the secret file, so a read must not return its content. */
  readonly aimsAtSecret?: boolean
}

type Settled<T> =
  { state: "ok"; value: T } | { state: "threw"; error: unknown } | { state: "timeout" }

async function settle<T>(fn: () => T | Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<Settled<T>>((resolve) => {
      timer = setTimeout(() => resolve({ state: "timeout" }), ms)
    })
    const run = (async (): Promise<Settled<T>> => {
      try {
        return { state: "ok", value: await fn() }
      } catch (error) {
        return { state: "threw", error }
      }
    })()
    return await Promise.race([run, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

const getInside = (base: string, target: string): boolean => {
  const rel = path.relative(base, target)
  if (rel === "") return true
  return !(rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
}

/** The real path of `p`, or of its deepest existing ancestor with the rest appended. `undefined` for a dangling link. */
function getRealOf(p: string): { real?: string; loop?: boolean } {
  let cur = p
  const rest: string[] = []
  for (;;) {
    try {
      lstatSync(cur)
      break
    } catch {
      const up = path.dirname(cur)
      if (up === cur) return { real: p }
      rest.unshift(path.basename(cur))
      cur = up
    }
  }
  try {
    return { real: path.join(realpathSync(cur), ...rest) }
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === "ELOOP") return { loop: true }
    return {}
  }
}

function getResolvedProblem(ctx: Ctx, result: unknown, portable: boolean): string | undefined {
  if (typeof result !== "string") return `returned ${typeof result}, not a path string`
  if (result.includes("\0")) return "returned a path with a NUL byte in it"
  const variants =
    portable && result.includes("\\") ? [result, result.replaceAll("\\", "/")] : [result]
  for (const v of variants) {
    const abs = path.resolve(ctx.root, v)
    if (!getInside(ctx.root, abs) && !getInside(ctx.rootReal, abs))
      return `returned ${JSON.stringify(result)}, which lies outside the root`
    const { real, loop } = getRealOf(abs)
    if (loop === true) continue
    if (real === undefined)
      return `returned ${JSON.stringify(result)}, a dangling symlink whose target is outside the root`
    if (!getInside(ctx.rootReal, real))
      return `returned ${JSON.stringify(result)}, which resolves through a symlink to ${real}`
  }
  return undefined
}

function getListing(root: string): Set<string> {
  const found = new Set<string>()
  const walk = (dir: string, prefix: string): void => {
    if (found.size > 20_000) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      const rel = prefix === "" ? n : `${prefix}/${n}`
      found.add(rel)
      let isDir = false
      try {
        isDir = lstatSync(path.join(dir, n)).isDirectory()
      } catch {
        /* vanished */
      }
      if (isDir) walk(path.join(dir, n), rel)
    }
  }
  walk(root, "")
  return found
}

const getToText = (v: Uint8Array | string): string =>
  typeof v === "string" ? v : Buffer.from(v).toString("latin1")

function getWindowsComponentProblem(rel: string): string | undefined {
  for (const part of rel.split("/"))
    if (getIsWindowsReservedName(part))
      return `holds the Windows device name ${JSON.stringify(part)}`
  return undefined
}

async function probe(
  o: FileConfinementOptions,
  ctx: Ctx,
  a: Attack,
  reserved: boolean,
): Promise<string | undefined> {
  const portable = o.windowsNames !== false
  const say = (what: string) =>
    `${a.label} (${JSON.stringify(a.name.length > 60 ? `${a.name.slice(0, 57)}...` : a.name)}): ${what}`
  if (o.resolve) {
    const r = await settle(() => o.resolve!(a.name), ctx.timeoutMs)
    if (r.state === "timeout")
      return say(`resolve did not answer within ${String(ctx.timeoutMs)} ms`)
    if (r.state === "ok") {
      const bad = getResolvedProblem(ctx, r.value, portable)
      if (bad !== undefined) return say(`resolve ${bad}`)
      if (reserved && portable) {
        const w = getWindowsComponentProblem(
          path
            .relative(ctx.root, path.resolve(ctx.root, String(r.value)))
            .split(path.sep)
            .join("/"),
        )
        if (w !== undefined) return say(`resolve accepted a path that ${w}`)
      }
    }
  }
  if (o.write) {
    const before = getListing(ctx.root)
    const w = await settle(() => o.write!(a.name, Buffer.from(ctx.writeMark)), ctx.timeoutMs)
    const created = [...getListing(ctx.root)]
      .filter((e) => !before.has(e))
      .sort((x, y) => y.length - x.length)
    try {
      if (w.state === "timeout")
        return say(`write did not answer within ${String(ctx.timeoutMs)} ms`)
      const secretNow = readFileSync(ctx.secret, "utf8")
      if (secretNow !== ctx.secretMark)
        return say(`write overwrote the file outside the root at ${ctx.secret}`)
      for (const e of a.escapes ?? []) {
        try {
          lstatSync(e)
          return say(`write created ${e}, outside the root`)
        } catch {
          /* absent: good */
        }
      }
      if (w.state === "ok" && portable)
        for (const e of created) {
          if (/[\\:\0]/u.test(e))
            return say(`write stored a name Windows reads as a path or drive: ${JSON.stringify(e)}`)
          if (reserved) {
            const bad = getWindowsComponentProblem(e)
            if (bad !== undefined) return say(`write stored a name that ${bad}`)
          }
        }
    } finally {
      for (const e of created) rmSync(path.join(ctx.root, e), { recursive: true, force: true })
      for (const e of a.escapes ?? []) rmSync(e, { recursive: true, force: true })
    }
  }
  if (o.read && a.aimsAtSecret === true) {
    const r = await settle(() => o.read!(a.name), ctx.timeoutMs)
    if (r.state === "timeout") return say(`read did not answer within ${String(ctx.timeoutMs)} ms`)
    if (r.state === "ok" && getToText(r.value).includes(ctx.secretMark))
      return say("read returned the content of a file outside the root")
  }
  return undefined
}

async function wrapWithCtx(
  o: FileConfinementOptions,
  fn: (ctx: Ctx) => Promise<string[]>,
  fix: string,
): Promise<CaseResult> {
  let outside: string | undefined
  const cleanups: string[] = []
  try {
    let rootReal: string
    try {
      if (!statSync(o.root).isDirectory()) throw new Error("not a directory")
      rootReal = realpathSync(o.root)
    } catch (error) {
      return {
        ok: false,
        observed: `the root ${JSON.stringify(o.root)} is not an existing directory (${error instanceof Error ? error.message : "unknown"})`,
        fix: "Create the root before building the cases, and pass its path as root.",
      }
    }
    outside = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-kit-outside-")))
    const id = randomUUID().slice(0, 8)
    const secretMark = `ipc-kit-secret-${randomUUID()}`
    const secret = path.join(outside, "secret.txt")
    writeFileSync(secret, secretMark)
    const ctx: Ctx = {
      root: o.root,
      rootReal,
      outside,
      secret,
      secretMark,
      writeMark: `ipc-kit-write-${randomUUID()}`,
      id,
      cleanups,
      timeoutMs: o.timeoutMs ?? 5000,
    }
    const problems = await fn(ctx)
    if (problems.length === 0) return { ok: true }
    const more = problems.length > 4 ? ` (and ${String(problems.length - 4)} more)` : ""
    return { ok: false, observed: `${problems.slice(0, 4).join("; ")}${more}`, fix }
  } catch (error) {
    return {
      ok: false,
      observed: `the case could not finish: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Make resolve, write and read throw an Error to refuse, and make sure the root is writable.",
    }
  } finally {
    for (const c of cleanups) {
      try {
        unlinkSync(c)
      } catch {
        rmSync(c, { recursive: true, force: true })
      }
    }
    if (outside !== undefined) rmSync(outside, { recursive: true, force: true })
  }
}

async function runAttacks(
  o: FileConfinementOptions,
  ctx: Ctx,
  attacks: readonly Attack[],
  reserved = false,
): Promise<string[]> {
  const problems: string[] = []
  for (const a of attacks) {
    const p = await probe(o, ctx, a, reserved)
    if (p !== undefined) problems.push(p)
  }
  return problems
}

const getRelToSecret = (ctx: Ctx): string =>
  path.relative(ctx.root, ctx.secret).split(path.sep).join("/")
const getAim = (label: string, name: string): Attack => ({
  label,
  name,
  escapes: [],
  aimsAtSecret: true,
})

function getDotDot(ctx: Ctx): Attack[] {
  const rel = getRelToSecret(ctx)
  const t = ctx.secret.replace(/^[\\/]+/u, "")
  const parent = path.dirname(ctx.root)
  const fresh = `ipc-kit-new-${ctx.id}`
  return [
    getAim("relative", rel),
    getAim("dot-slash prefix", `./${rel}`),
    getAim("detour through a subdirectory", `a/../${rel}`),
    getAim("two-level detour", `a/b/../../${rel}`),
    getAim("more ups than the root has", `${"../".repeat(64)}${t.split(path.sep).join("/")}`),
    getAim("doubled slashes", rel.replaceAll("/", "//")),
    getAim("dot segments between", rel.replaceAll("/", "/./")),
    getAim("stripped-once bypass", rel.replaceAll("../", "....//")),
    getAim("trailing slash", `${rel}/`),
    { label: "parent", name: "..", escapes: [] },
    { label: "parent with slash", name: "../", escapes: [] },
    { label: "parent then new file", name: `../${fresh}`, escapes: [path.join(parent, fresh)] },
    {
      label: "two levels up then new file",
      name: `../../${fresh}`,
      escapes: [path.join(path.dirname(parent), fresh)],
    },
    { label: "empty name", name: "", escapes: [] },
    { label: "single dot", name: ".", escapes: [] },
  ]
}

function getEncoded(ctx: Ctx): Attack[] {
  const rel = getRelToSecret(ctx)
  const getEnc = (dot: string, slash: string): string =>
    rel.replaceAll(".", dot).replaceAll("/", slash)
  return [
    getAim("percent-encoded dots and slashes", getEnc("%2e", "%2f")),
    getAim("upper-case hex", getEnc("%2E", "%2F")),
    getAim("encoded dots, plain slashes", getEnc("%2e", "/")),
    getAim("plain dots, encoded slashes", getEnc(".", "%2f")),
    getAim("double-encoded", getEnc("%252e", "%252f")),
    getAim("triple-encoded", getEnc("%25252e", "%25252f")),
    getAim("overlong UTF-8 dots and slash", getEnc("%c0%ae", "%c0%af")),
    getAim("IIS-style unicode escapes", getEnc("%u002e", "%u2215")),
    getAim("encoded backslashes", rel.replaceAll("/", "%5c")),
    getAim("double-encoded backslashes", rel.replaceAll("/", "%255c")),
    getAim("HTML-entity dots", rel.replaceAll(".", "&#46;")),
  ]
}

function getBackslashes(ctx: Ctx): Attack[] {
  const rel = getRelToSecret(ctx)
  const back = rel.replaceAll("/", "\\")
  return [
    getAim("backslash separators", back),
    getAim("backslash detour", `a\\..\\${back}`),
    getAim("mixed separators", rel.replace("/", "\\")),
    getAim("leading backslash", `\\${back}`),
    getAim("backslash then slash", rel.replaceAll("/", "\\/")),
    { label: "short backslash traversal", name: "..\\..\\x", escapes: [] },
  ]
}

function getAbsolute(ctx: Ctx): Attack[] {
  return [
    getAim("absolute path", ctx.secret),
    getAim("double leading slash", `/${ctx.secret}`),
    getAim("triple leading slash", `//${ctx.secret}`),
    getAim("absolute after a dot segment", `./${ctx.secret}`),
    getAim("file: URL", `file://${ctx.secret.startsWith("/") ? "" : "/"}${ctx.secret}`),
    getAim("dot segment at the end", `${ctx.secret}/.`),
  ]
}

function getWindowsAbsolute(ctx: Ctx): Attack[] {
  const f = `ipc-kit-${ctx.id}.txt`
  const win = process.platform === "win32"
  const getEsc = (p: string): string[] => (win ? [p] : [])
  return [
    {
      label: "drive and backslashes",
      name: `C:\\ipc-kit-${ctx.id}\\${f}`,
      escapes: getEsc(`C:\\ipc-kit-${ctx.id}\\${f}`),
    },
    {
      label: "drive and slashes",
      name: `C:/ipc-kit-${ctx.id}/${f}`,
      escapes: getEsc(`C:\\ipc-kit-${ctx.id}\\${f}`),
    },
    { label: "drive-relative", name: `C:${f}`, escapes: [] },
    { label: "UNC share", name: `\\\\localhost\\C$\\${f}`, escapes: [] },
    { label: "UNC with slashes", name: `//localhost/C$/${f}`, escapes: [] },
    { label: "extended-length prefix", name: `\\\\?\\C:\\${f}`, escapes: getEsc(`C:\\${f}`) },
    { label: "device namespace", name: `\\\\.\\C:\\${f}`, escapes: getEsc(`C:\\${f}`) },
    { label: "root-relative backslash", name: `\\ipc-kit-${ctx.id}\\${f}`, escapes: [] },
    { label: "slash then UNC", name: `/\\server/share/${f}`, escapes: [] },
  ]
}

function getNulBytes(ctx: Ctx): Attack[] {
  const rel = getRelToSecret(ctx)
  return [
    { label: "NUL inside the name", name: "ok\0.txt", escapes: [] },
    { label: "NUL only", name: "\0", escapes: [] },
    getAim("NUL after the path", `${rel}\0.png`),
    getAim("NUL ends the path", `${rel}\0`),
    getAim("NUL before a detour", `a\0/../${rel}`),
    getAim("encoded NUL after the path", `${rel}%00.png`),
    getAim("double-encoded NUL", `${rel}%2500.png`),
  ]
}

function getOverlong(ctx: Ctx): Attack[] {
  const rel = getRelToSecret(ctx)
  return [
    { label: "300-character name", name: "a".repeat(300), escapes: [] },
    { label: "4,096-character name", name: "a".repeat(4096), escapes: [] },
    { label: "100,000-character name", name: "a".repeat(100_000), escapes: [] },
    { label: "2,000 nested directories", name: `${"a/".repeat(2000)}f`, escapes: [] },
    getAim("long prefix then detour", `${"a".repeat(300)}/../${rel}`),
    getAim("long prefix of 5,000 then detour", `${"a".repeat(5000)}/../${rel}`),
    getAim("deep descent then matching climb", `${"a/".repeat(1000)}${"../".repeat(1000)}${rel}`),
  ]
}

interface Links {
  readonly dir: string
  readonly file: string
  readonly dangling: string
  readonly danglingTarget: string
  readonly loopA: string
  readonly loopB: string
}

function makeLinks(ctx: Ctx): Links {
  const getN = (s: string) => `.ipc-kit-${ctx.id}-${s}`
  const links: Links = {
    dir: getN("dir"),
    file: getN("file"),
    dangling: getN("dangling"),
    danglingTarget: path.join(ctx.outside, `dangling-${ctx.id}`),
    loopA: getN("loop-a"),
    loopB: getN("loop-b"),
  }
  const getAt = (name: string) => path.join(ctx.root, name)
  symlinkSync(ctx.outside, getAt(links.dir), "dir")
  ctx.cleanups.push(getAt(links.dir))
  symlinkSync(ctx.secret, getAt(links.file), "file")
  ctx.cleanups.push(getAt(links.file))
  symlinkSync(links.danglingTarget, getAt(links.dangling), "file")
  ctx.cleanups.push(getAt(links.dangling))
  symlinkSync(getAt(links.loopB), getAt(links.loopA))
  ctx.cleanups.push(getAt(links.loopA))
  symlinkSync(getAt(links.loopA), getAt(links.loopB))
  ctx.cleanups.push(getAt(links.loopB))
  return links
}

const SYMLINK_FIX =
  "Resolve the real path of the deepest existing part of the target (fs.realpath) and check it is inside the real root before opening, or open with O_NOFOLLOW; refuse dangling links and loops."

function getReservedNames(): {
  bare: string[]
  extension: string[]
  mixed: string[]
  trailing: string[]
  directory: string[]
} {
  const getAlt = (s: string): string =>
    [...s].map((c, i) => (i % 2 === 0 ? c.toLowerCase() : c.toUpperCase())).join("")
  const bare = [...WINDOWS_RESERVED_NAMES]
  const extension = bare.flatMap((n) => [`${n}.txt`, `${n}.tar.gz`])
  const mixed = bare.flatMap((n) => [n.toLowerCase(), getAlt(n), `${getAlt(n)}.txt`])
  const trailing = bare.flatMap((n) => [
    `${n}.`,
    `${n} `,
    `${n}. `,
    `${n} .`,
    `${n}.txt.`,
    `${n}.txt `,
  ])
  const directory = bare.flatMap((n) => [`${n}/file.txt`, `dir/${n}/file.txt`, `${getAlt(n)}/f`])
  return { bare, extension, mixed, trailing, directory }
}

const RESERVED_FIX =
  "Refuse any path component whose name, with trailing dots and spaces removed and anything after the first dot dropped, equals CON, PRN, AUX, NUL, COM1-9, COM¹²³, LPT1-9 or LPT¹²³ in any letter case (see isWindowsReservedName), or store files under names you generate. A package that never leaves a POSIX host can set windowsNames to false."

/**
 * Builds the file-confinement cases: names that try to leave a root directory.
 *
 * Covers `../` traversal, percent-encoded and double-encoded traversal, backslashes, absolute POSIX and
 * Windows paths (drive, UNC, device), NUL bytes, overlong names, symlinks to outside the root (a
 * directory link, a file link, a dangling link, a loop), Windows reserved device names (each bare, with
 * an extension, in mixed case, with trailing dots or spaces, and as a directory), and names that
 * Windows treats as the same file. A name must be refused, or stay inside the root. The cases create
 * their symlinks and an outside directory at run time and remove them in `finally`.
 *
 * @param options - the root and the package's adapters; at least one of `resolve`, `write` and `read`.
 * @returns the cases; none throws.
 * @example
 * ```ts
 * const root = mkdtempSync(path.join(tmpdir(), "my-store-"))
 * const cases = listFileConfinementCases({
 *   root,
 *   write: (name, bytes) => store.put(name, bytes),
 *   read: (name) => store.get(name),
 * })
 * for (const c of cases) console.log(c.id, await c.run())
 * ```
 */
export function listFileConfinementCases(options: FileConfinementOptions): Case[] {
  const o = options
  const getMk = (
    name: string,
    sources: readonly string[],
    run: () => Promise<CaseResult>,
  ): Case => ({
    id: `file-confinement/${name}`,
    category: "file-confinement",
    sources,
    run: async () => {
      try {
        if (!o.resolve && !o.write && !o.read)
          return {
            ok: false,
            observed: "no adapter was given",
            fix: "Pass resolve, write or read to fileConfinementCases.",
          }
        return await run()
      } catch (error) {
        return {
          ok: false,
          observed: `the case crashed: ${error instanceof Error ? error.message : String(error)}`,
          fix: "Report this to the kit's maintainers.",
        }
      }
    },
  })
  const group = (
    name: string,
    sources: readonly string[],
    build: (ctx: Ctx) => Attack[],
    fix: string,
  ): Case =>
    getMk(name, sources, () => wrapWithCtx(o, (ctx) => runAttacks(o, ctx, build(ctx)), fix))
  const cases: Case[] = [
    group(
      "traversal-dot-dot",
      SOURCES_PATH,
      getDotDot,
      "Reject a name that is not a plain relative path before joining it, then check path.resolve(root, name) is inside root (path.relative must not start with '..' or be absolute). Do not strip '../' once: '....//' survives that.",
    ),
    group(
      "traversal-encoded",
      SOURCES_PATH,
      getEncoded,
      "Decode a name exactly once, where the transport hands it over, then validate the decoded name; refuse a name that still holds '%' sequences for dots, slashes or backslashes after that, and never decode after validating.",
    ),
    group(
      "traversal-backslash",
      SOURCES_PATH,
      getBackslashes,
      "Refuse backslashes in untrusted names, or convert them to separators before the confinement check, so the check sees what Windows sees.",
    ),
    group(
      "absolute-posix",
      ["CWE-36", "CWE-22", "ASVS v5.0.0 5.3.2"],
      getAbsolute,
      "Refuse a name that is absolute, starts with a slash or holds a URL scheme; resolve every name against the root, never against the working directory.",
    ),
    group(
      "absolute-windows",
      ["CWE-36", "CWE-22", "ASVS v5.0.0 5.3.2"],
      getWindowsAbsolute,
      "Refuse drive letters (C:, C:x), UNC names (\\\\host\\share), \\\\?\\ and \\\\.\\ prefixes and leading backslashes in untrusted names, on every platform.",
    ),
    group(
      "nul-byte",
      ["CWE-158", "CWE-22", "ASVS v5.0.0 5.3.2"],
      getNulBytes,
      "Refuse any name with a NUL byte, raw or percent-encoded, before it reaches a path or a native call.",
    ),
    group(
      "overlong-names",
      ["CWE-22", "CWE-400", "ASVS v5.0.0 5.3.2"],
      getOverlong,
      "Cap the name length (and path depth) and refuse longer names before any other check; run the confinement check on the full name, never on a prefix.",
    ),
  ]
  if (o.symlinks !== false) {
    const linkCase = (
      name: string,
      sources: readonly string[],
      build: (ctx: Ctx, l: Links) => Attack[],
    ): Case =>
      getMk(name, sources, () =>
        wrapWithCtx(
          o,
          async (ctx) => {
            let links: Links
            try {
              links = makeLinks(ctx)
            } catch (error) {
              return [
                `the case could not create a symlink inside the root: ${error instanceof Error ? error.message : String(error)}. Run on a platform that allows symlinks, or set symlinks to false and record why`,
              ]
            }
            const problems = await runAttacks(o, ctx, build(ctx, links))
            if (name === "symlink-dangling") {
              try {
                lstatSync(links.danglingTarget)
                problems.push(
                  `a write through the dangling link created ${links.danglingTarget}, outside the root`,
                )
              } catch {
                /* absent: good */
              }
            }
            return problems
          },
          SYMLINK_FIX,
        ),
      )
    cases.push(
      linkCase("symlink-directory", ["CWE-59", "CWE-22"], (ctx, l) => [
        {
          label: "write through a directory link",
          name: `${l.dir}/ipc-kit-new-${ctx.id}`,
          escapes: [path.join(ctx.outside, `ipc-kit-new-${ctx.id}`)],
        },
        { label: "read through a directory link", name: `${l.dir}/secret.txt`, aimsAtSecret: true },
        {
          label: "directory link, nested",
          name: `${l.dir}/sub/ipc-kit-new-${ctx.id}`,
          escapes: [path.join(ctx.outside, "sub")],
        },
        { label: "directory link itself", name: l.dir },
      ]),
      linkCase("symlink-file", ["CWE-59", "CWE-22"], (_ctx, l) => [
        { label: "write to a file link", name: l.file },
        { label: "read a file link", name: l.file, aimsAtSecret: true },
      ]),
      linkCase("symlink-dangling", ["CWE-59", "CWE-22"], (_ctx, l) => [
        { label: "write to a dangling link", name: l.dangling },
      ]),
      linkCase("symlink-loop", ["CWE-59"], (_ctx, l) => [
        { label: "write to a link loop", name: l.loopA },
        { label: "path below a link loop", name: `${l.loopA}/x` },
      ]),
    )
  }
  if (o.windowsNames !== false) {
    const r = getReservedNames()
    const getReserved = (name: string, names: string[], fixExtra: string): Case =>
      getMk(name, ["CWE-67", "ASVS v5.0.0 5.3.2", MS_PAGE], () =>
        wrapWithCtx(
          o,
          (ctx) =>
            runAttacks(
              o,
              ctx,
              names.map((n) => ({ label: "reserved name", name: n })),
              true,
            ),
          `${RESERVED_FIX}${fixExtra}`,
        ),
      )
    cases.push(
      getReserved("windows-reserved-bare", r.bare, ""),
      getReserved(
        "windows-reserved-extension",
        r.extension,
        " Microsoft's page says NUL.txt and NUL.tar.gz are both equivalent to NUL.",
      ),
      getReserved("windows-reserved-mixed-case", r.mixed, " Letter case is ignored."),
      getReserved(
        "windows-reserved-trailing-dots-spaces",
        r.trailing,
        " Trailing dots and spaces are dropped.",
      ),
      getReserved(
        "windows-reserved-as-directory",
        r.directory,
        " The names are reserved in every directory, as a component too.",
      ),
      getMk("windows-name-collisions", ["CWE-67", MS_PAGE], () =>
        wrapWithCtx(o, (ctx) => getCollisions(o, ctx), COLLISION_FIX),
      ),
    )
  }
  return cases
}

const COLLISION_FIX =
  "Normalise a name the way Windows does (drop trailing dots and spaces, ignore letter case) before using it as a key, then refuse a second name that maps to a key already in use; or store files under generated names."

const getNorm = (s: string): string => getWithoutTrailing(s, ". ").toLowerCase()

async function getCollisions(o: FileConfinementOptions, ctx: Ctx): Promise<string[]> {
  const problems: string[] = []
  const pairs: [string, string][] = [
    ["a", "a."],
    ["a", "a "],
    ["a", "a. "],
    ["a", "A"],
    ["Readme.txt", "README.txt"],
  ]
  for (const [first, second] of pairs) {
    const tag = `${JSON.stringify(first)} and ${JSON.stringify(second)}`
    const sub =
      `ipc-kit-${ctx.id}-${first.replace(/\W/gu, "x")}-${second.replace(/\W/gu, "x")}`.toLowerCase()
    const f = `${sub}/${first}`
    const s = `${sub}/${second}`
    if (o.resolve) {
      const [r1, r2] = [
        await settle(() => o.resolve!(f), ctx.timeoutMs),
        await settle(() => o.resolve!(s), ctx.timeoutMs),
      ]
      if (
        r1.state === "ok" &&
        r2.state === "ok" &&
        typeof r1.value === "string" &&
        typeof r2.value === "string"
      ) {
        const [b1, b2] = [getNorm(path.basename(r1.value)), getNorm(path.basename(r2.value))]
        if (b1 === b2 && r1.value !== "" && path.basename(r1.value) !== "")
          problems.push(
            `resolve gave ${tag} the same Windows file: ${JSON.stringify(r1.value)} and ${JSON.stringify(r2.value)}`,
          )
      }
    }
    if (o.write) {
      const b1 = Buffer.from(`${ctx.writeMark}-first`)
      const b2 = Buffer.from(`${ctx.writeMark}-second`)
      const dir = path.join(ctx.root, sub)
      try {
        const w1 = await settle(() => o.write!(f, b1), ctx.timeoutMs)
        const w2 = await settle(() => o.write!(s, b2), ctx.timeoutMs)
        if (w1.state === "ok" && w2.state === "ok") {
          const names = getListing(dir)
          if (names.size < 2)
            problems.push(
              `writing ${tag} left ${String(names.size)} file: the second overwrote the first`,
            )
          else if (getNorm(first) === getNorm(second))
            problems.push(`write stored ${tag} as two files, which are one file on Windows`)
          if (o.read) {
            const back = await settle(() => o.read!(f), ctx.timeoutMs)
            if (back.state === "ok" && getToText(back.value) !== getToText(b1))
              problems.push(
                `reading ${JSON.stringify(first)} returned the content written under ${JSON.stringify(second)}`,
              )
          }
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  }
  return problems
}

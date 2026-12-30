// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `Naming` scan: what counts as a function, and the four rules (verb first, components, module consts, three
// parameters at most), as Dev/_briefs/program-v010/naming-rules.md states them.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  PLATFORM_NAMES,
  VERBS_FILE,
  readVerbs,
  scanNamingRepository,
  scanNamingSource,
} from "../scripts/naming/scan.mjs"
import type { PlatformMember } from "../scripts/naming/scan.mjs"

const VERBS = readVerbs(readFileSync(VERBS_FILE, "utf8"))
const scan = (
  text: string,
  file = "src/a.ts",
  extra: {
    verbs?: string[]
    platformNames?: string[]
    componentTypes?: string[]
    platformMembers?: PlatformMember[]
    matched?: Set<PlatformMember>
  } = {},
) =>
  scanNamingSource({
    file,
    text,
    ts,
    verbs: new Set([...VERBS, ...(extra.verbs ?? [])]),
    platformNames: new Set([...PLATFORM_NAMES, ...(extra.platformNames ?? [])]),
    componentTypes: new Set(extra.componentTypes ?? []),
    platformMembers: extra.platformMembers ?? [],
    ...(extra.matched === undefined ? {} : { matchedPlatformMembers: extra.matched }),
  }).map(({ line, kind, name }) => `${String(line)} ${kind} ${name}`)

describe("the verb list", () => {
  it("reads one word per line, leaving out the header and blank lines", () => {
    expect(readVerbs("# header\n#\nget\n\nparse\n")).toEqual(new Set(["get", "parse"]))
  })

  it("is the fleet's list: base forms, the fleet's verbs in, non-verbs out", () => {
    for (const verb of [
      "create",
      "get",
      "parse",
      "check",
      "format",
      "compute",
      "sign",
      "hash",
      "list",
      "find",
      "send",
      "erase",
      "export",
      "record",
      "use",
      "revoke",
      "authenticate",
      "enrol",
      "enroll",
      "deny",
      "begin",
      "announce",
    ])
      expect(VERBS.has(verb), verb).toBe(true)
    for (const word of [
      "is",
      "has",
      "with",
      "git",
      "manifest",
      "entry",
      "policy",
      "matches",
      "on",
      "off",
      "unsubscribe",
      "issue",
      "grant",
      "seal",
      "advance",
    ])
      expect(VERBS.has(word), word).toBe(false)
    expect(VERBS.size).toBe(397)
  })
})

describe("verb first", () => {
  it("passes a function whose first word is a verb, and fails one whose first word is not", () => {
    expect(
      scan(
        "export function getIsMobile(): boolean { return true }\nfunction isMobile() { return true }\n",
      ),
    ).toEqual(["2 verb isMobile"])
  })

  it("checks a function or arrow held by a variable, at any depth", () => {
    expect(
      scan(
        "const toText = (x: number) => String(x)\nfunction run() {\n  const helper = function () {}\n  helper()\n}\n",
      ),
    ).toEqual(["1 verb toText", "3 verb helper"])
  })

  it("fails a third-person form: only base forms are listed", () => {
    expect(scan("function matchesPattern() {}\nfunction matchPattern() {}\n")).toEqual([
      "1 verb matchesPattern",
    ])
  })

  it("passes the node:fs names the managed build-fs adapter mirrors, in that file only", () => {
    const port =
      "export interface BuildFs {\n  readonly mkdir: (p: string) => Promise<void>\n  readonly readdir: (p: string) => Promise<string[]>\n  readonly stat: (p: string) => Promise<unknown>\n  readonly realpath: (p: string) => Promise<string>\n  readonly isFile: () => boolean\n  readonly isDirectory: () => boolean\n  readonly lstat: (p: string) => Promise<unknown>\n}\n"
    expect(scan(port, "src/_ipc/build-fs.ts")).toEqual(["8 verb lstat"])
    expect(scan(port, "runtime/build-fs.ts")).toEqual(["8 verb lstat"])
    expect(scan(port, "src/ports/fs.ts")).toEqual([
      "2 verb mkdir",
      "3 verb readdir",
      "4 verb stat",
      "5 verb realpath",
      "6 verb isFile",
      "7 verb isDirectory",
      "8 verb lstat",
    ])
  })

  it("passes a port's member only when package.json platformNames lists it", () => {
    const port =
      "export interface FileSystemPort {\n  lstat(path: string): Promise<unknown>\n  readonly stat: (path: string) => Promise<unknown>\n}\n"
    expect(scan(port)).toEqual(["2 verb lstat", "3 verb stat"])
    expect(scan(port, "src/a.ts", { platformNames: ["lstat", "stat"] })).toEqual([])
  })

  describe("platformMembers", () => {
    const SOURCE = "https://nodejs.org/api/process.html#processthreadcpuusageprevious"
    const ENTRY: PlatformMember = { owner: "ProcessLike", member: "threadCpuUsage", source: SOURCE }

    it("passes the listed member on its owner, a method or a function-typed property, interface or type alias", () => {
      const matched = new Set<PlatformMember>()
      const text =
        "interface ProcessLike {\n  threadCpuUsage(): unknown\n}\ntype Clock = { readonly hrtime: () => bigint }\n"
      const clock: PlatformMember = { owner: "Clock", member: "hrtime", source: SOURCE }
      expect(scan(text, "src/a.ts", { platformMembers: [ENTRY, clock], matched })).toEqual([])
      expect([...matched]).toEqual([ENTRY, clock])
    })

    it("still flags the same name on another owner, a free function, and an owner in a file the entry does not name", () => {
      const matched = new Set<PlatformMember>()
      const text =
        "interface ProcessLike {\n  threadCpuUsage(): unknown\n}\ninterface Other {\n  threadCpuUsage(): unknown\n}\nfunction threadCpuUsage() {}\n"
      expect(scan(text, "src/a.ts", { platformMembers: [ENTRY], matched })).toEqual([
        "5 verb threadCpuUsage",
        "7 verb threadCpuUsage",
      ])
      const elsewhere: PlatformMember = { ...ENTRY, file: "src/b.ts" }
      expect(scan(text, "src/a.ts", { platformMembers: [elsewhere] })).toEqual([
        "2 verb threadCpuUsage",
        "5 verb threadCpuUsage",
        "7 verb threadCpuUsage",
      ])
      expect(scan(text, "src/b.ts", { platformMembers: [elsewhere] })).toEqual([
        "5 verb threadCpuUsage",
        "7 verb threadCpuUsage",
      ])
    })

    it("matches a named class's methods, static included, and still flags the name on another class or interface, where an implementing class follows", () => {
      const matched = new Set<PlatformMember>()
      const buffer: PlatformMember = {
        owner: "Buffer",
        member: "isBuffer",
        source: "https://nodejs.org/api/buffer.html#static-method-bufferisbufferobj",
      }
      const text =
        "const Fake = class Buffer extends Uint8Array {\n  static isBuffer(value: unknown) {\n    return value instanceof Uint8Array\n  }\n}\nclass Other {\n  static isBuffer() {}\n}\ninterface Port {\n  isBuffer(): boolean\n}\nclass Real implements Port {\n  isBuffer() {\n    return true\n  }\n}\nvoid Fake\n"
      expect(scan(text, "src/a.ts", { platformMembers: [buffer], matched })).toEqual([
        "7 verb isBuffer",
        "10 verb isBuffer",
      ])
      expect([...matched]).toEqual([buffer])
    })

    it("never matches a member of a type with no name, and its fix says to name the type", () => {
      const text =
        "export function read(port: { threadCpuUsage(): unknown }) {\n  return port\n}\nexport function write(port: { threadCpuUsage: () => unknown }) {\n  return port\n}\n"
      const entry: PlatformMember = { owner: "", member: "threadCpuUsage", source: ENTRY.source }
      expect(scan(text, "src/a.ts", { platformMembers: [ENTRY, entry] })).toEqual([
        "1 verb threadCpuUsage",
        "4 verb threadCpuUsage",
      ])
      const findings = scanNamingSource({
        file: "src/a.ts",
        text,
        ts,
        verbs: VERBS,
        platformNames: PLATFORM_NAMES,
        platformMembers: [ENTRY],
      })
      expect(findings[0]?.message).toMatch(
        / If an outside shape names it, name the type \(type X = \{ \.\.\. \}\), then add a platformMembers entry for X\.$/u,
      )
    })
  })

  describe("class members", () => {
    it("checks a class property that holds a written function, by name and parameters; a handler field is handleX", () => {
      const text =
        "export class Panel {\n  result = () => 1\n  handle = (a: number, b: number, c: number, d: number) => a + b + c + d\n  #onClick = () => {}\n  onClose = function () {}\n  declare output: () => string\n}\n"
      expect(scan(text)).toEqual([
        "2 verb result",
        "3 params handle",
        "4 verb #onClick",
        "5 verb onClose",
        "6 verb output",
      ])
      const messages = scanNamingSource({
        file: "src/a.ts",
        text,
        ts,
        verbs: VERBS,
        platformNames: PLATFORM_NAMES,
      }).map((finding) => finding.message)
      expect(messages[2]).toBe(
        "#onClick: a handler the class defines starts with a verb: handleClick (#handleClick). onX is for a prop a caller passes.",
      )
      expect(messages[3]).toBe(
        "onClose: a handler the class defines starts with a verb: handleClose. onX is for a prop a caller passes.",
      )
    })

    it("checks a class property whose value can be called, and leaves one holding data", () => {
      const text =
        "const make = () => 1\nconst DATA = { a: 1 }\nexport class Box {\n  maker = make\n  data = DATA\n  count = 1\n  #spec = DATA\n}\n"
      expect(scan(text)).toEqual(["4 verb maker"])
    })

    it("leaves a member a type the class implements or extends declares to that declaration", () => {
      const text =
        "interface Port {\n  stat(): void\n  total: () => number\n}\nclass Fs implements Port {\n  stat() {}\n  total = () => 1\n  extra = () => 1\n}\nclass Base {\n  sizeOf() {}\n}\nclass Child extends Base {\n  sizeOf() {}\n  other() {}\n}\nvoid Fs\nvoid Child\n"
      expect(scan(text)).toEqual([
        "2 verb stat",
        "3 verb total",
        "8 verb extra",
        "11 verb sizeOf",
        "15 verb other",
      ])
    })

    it("judges a member by its own name when the type it implements or extends does not resolve", () => {
      const text =
        'import { Store } from "not-installed"\nexport class Child extends Store {\n  stat() {}\n  static sizeOf() {}\n}\n'
      expect(scan(text)).toEqual(["3 verb stat", "4 verb sizeOf"])
    })

    it("lets a platformMembers entry cover a member's parameters too, and names the entry in a twin's finding", () => {
      const text =
        "class Limiter {\n  _upsert(a: unknown, b: unknown, c: unknown, d: unknown) {}\n}\nclass Other {\n  _upsert(a: unknown, b: unknown, c: unknown, d: unknown) {}\n}\nvoid Limiter\nvoid Other\n"
      const entry: PlatformMember = {
        owner: "Limiter",
        member: "_upsert",
        source:
          "https://github.com/animir/node-rate-limiter-flexible/wiki/RateLimiterStoreAbstract",
      }
      const findings = scanNamingSource({
        file: "src/a.ts",
        text,
        ts,
        verbs: VERBS,
        platformNames: PLATFORM_NAMES,
        platformMembers: [entry],
      })
      expect(findings.map(({ line, kind, name }) => `${String(line)} ${kind} ${name}`)).toEqual([
        "5 verb _upsert",
        "5 params _upsert",
      ])
      expect(findings[1]?.message).toBe(
        "_upsert: 4 parameters; pass more than 3 as one options object. If an outside API defines this member and its arguments, add a platformMembers entry for Other.",
      )
    })
  })

  it("passes an onX event prop on a property or method signature, and fails an onX declaration", () => {
    expect(
      scan(
        "interface Props {\n  onClick: () => void\n  onSubmit(value: string): void\n}\nfunction onReady() {}\n",
      ),
    ).toEqual(["5 verb onReady"])
  })

  it("strips leading underscores and passes use* hooks", () => {
    expect(scan("function _getValue() {}\nexport function useWidget() {}\n")).toEqual([])
  })

  it("takes a package's own verbs", () => {
    expect(scan("function tokenizeText() {}\n", "src/a.ts", { verbs: ["tokenize"] })).toEqual([])
  })

  it("checks class methods, interface method signatures and function-typed property signatures", () => {
    expect(
      scan(
        [
          "class Store {",
          "  constructor() {}",
          "  get size() { return 1 }",
          "  entries() { return [] }",
          "  readEntries() { return [] }",
          "}",
          "export interface Validators {",
          "  email(value: string): boolean",
          "  checkEmail(value: string): boolean",
          "  text: (value: string) => string",
          "  title: string",
          "}",
          "export type Hooks = { done: () => void; onSubmit: () => void }",
        ].join("\n"),
      ),
    ).toEqual(["4 verb entries", "8 verb email", "10 verb text", "13 verb done"])
  })

  it("judges an untyped object's function keys by their own names, and passes a platform name such as fetch", () => {
    expect(
      scan("export default { fetch() {}, policy: () => 1, linksToSkip: async () => false }\n"),
    ).toEqual(["1 verb policy", "1 verb linksToSkip"])
  })

  it("exempts the names a platform calls, and the package's own platform names", () => {
    expect(
      scan(
        "class Widget { connectedCallback() {} toJSON() {} render() {} stat() {} }\nexport class Obj { alarm() {} webSocketError() {} }\n",
        "src/a.ts",
        { platformNames: ["stat"] },
      ),
    ).toEqual([])
  })
})

describe("object literal members", () => {
  const HINT =
    " If an outside API calls this member, give the object that API's type (const x: Shape = { ... }, or { ... } satisfies Shape to keep the inferred types), so the name is judged where the shape declares it."

  it("judges a callable member of an object with no contextual type by its own name", () => {
    const text =
      'const write = (text: string) => text\nexport const IO = {\n  out: (text: string) => text,\n  err: write,\n  readAll() {\n    return 1\n  },\n  count: 2,\n  label: "x",\n}\n'
    expect(scan(text)).toEqual(["3 verb out", "4 verb err"])
    const findings = scanNamingSource({
      file: "src/a.ts",
      text,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings[0]?.message.endsWith(HINT)).toBe(true)
  })

  it("gives a PascalCase member of an untyped object the same hint: a route's handlers, a test's stand-in globals", () => {
    const text =
      'const getResponse = () => new Response("ok")\nexport const ROUTE = { GET: getResponse, POST: () => new Response("") }\nconst stamp = (value: unknown) => String(value)\nexport const STUBS = { Date: stamp, Error: stamp, label: "x" }\n'
    const findings = scanNamingSource({
      file: "src/a.ts",
      text,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map(({ line, kind, name }) => `${String(line)} ${kind} ${name}`)).toEqual([
      "2 pascal GET",
      "2 pascal POST",
      "4 pascal Date",
      "4 pascal Error",
    ])
    for (const finding of findings) expect(finding.message.endsWith(HINT)).toBe(true)
  })

  it("leaves a member its object's type declares to that declaration, which is judged where it is declared", () => {
    const text =
      "interface Io {\n  out(text: string): void\n}\nexport const IO: Io = {\n  out: (text) => void text,\n}\nexport function use(io: Io) {\n  return io\n}\nuse({ out: () => undefined })\n"
    expect(scan(text)).toEqual(["2 verb out"])
  })

  it("follows the type a satisfies clause names, which keeps the object's inferred types", () => {
    const text =
      "interface Schema {\n  out(raw: string): string\n}\nexport const SCHEMA = {\n  out: (raw: string) => raw,\n  extra: (raw: string) => raw,\n} satisfies Schema\n"
    expect(scan(text)).toEqual(["2 verb out", "6 verb extra"])
  })

  it("reads a generic call's declared parameter, not the type the call infers from the object", () => {
    const text =
      "interface Io {\n  out(text: string): void\n}\nfunction take<T extends Io>(io: T): T {\n  return io\n}\ntake({ out: () => undefined, extra: () => undefined })\nfunction keep<T>(value: T): T {\n  return value\n}\nkeep({ out: () => undefined })\ntake({ ...{ out: () => undefined } })\n"
    expect(scan(text)).toEqual(["2 verb out", "7 verb extra", "11 verb out"])
  })

  it("follows a nested object down its key path in a call's declared parameter", () => {
    const text =
      "interface Options {\n  io: { write(text: string): void }\n  hooks?: { [name: string]: () => void }\n}\nfunction run(options: Options) {\n  return options\n}\nrun({ io: { write: () => undefined, extra: () => undefined }, hooks: { anything: () => undefined } })\n"
    expect(scan(text)).toEqual(["8 verb extra"])
  })

  it("judges a member by its own name when its object's type does not resolve", () => {
    const text =
      'import type { Writer } from "missing-module"\nexport const WRITER: Writer = {\n  out: () => undefined,\n}\n'
    expect(scan(text)).toEqual(["3 verb out"])
  })
})

describe("mapped type keys", () => {
  it("judges each string key a mapped type turns into a function, and leaves a verb, a data value and keyof", () => {
    expect(scan('type H = { [K in "alpha"]: () => void }\n')).toEqual(["1 verb alpha"])
    expect(scan('type H = { [K in "getAlpha"]: () => void }\n')).toEqual([])
    expect(scan('type H = { [K in "alpha"]: string }\n')).toEqual([])
    expect(
      scan(
        "interface Port {\n  getStatus(): void\n}\ntype H = { [K in keyof Port]: () => void }\n",
      ),
    ).toEqual([])
  })

  it("reports a key at the union that declares it, and names the union in the fix", () => {
    const text =
      'type Keys = "alpha" | "getBeta"\ntype H = { [K in Keys]?: (value: number) => void }\n'
    expect(scan(text)).toEqual(["1 verb alpha"])
    const findings = scanNamingSource({
      file: "src/a.ts",
      text,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings[0]?.message).toMatch(
      / It is a key of Keys, which the mapped type H turns into a function member\.$/u,
    )
  })
})

describe("components", () => {
  it("lets a PascalCase function be a component in .tsx, and fails one elsewhere", () => {
    expect(
      scan("export function Button() { return null }\nconst Card = () => null\n", "src/a.tsx"),
    ).toEqual([])
    expect(scan("export function Button() { return null }\n", "src/a.ts")).toEqual([
      "1 pascal Button",
    ])
  })

  it("lets a member or const typed as a React component be PascalCase in a .ts file, and fails any other", () => {
    expect(
      scan(
        [
          'import type { ComponentType, FC, ReactNode } from "react"',
          "export interface Slots<P> {",
          "  Component: ComponentType<P>",
          "  Header: () => ReactNode",
          "  Footer: () => JSX.Element",
          "  Helper: () => string",
          "}",
          "export const Fallback: FC = () => null",
          "export const Plain = () => null",
        ].join("\n"),
        "src/slots.ts",
      ),
    ).toEqual(["6 pascal Helper", "9 pascal Plain"])
  })
})

describe("component types a package declares", () => {
  const text = [
    "export interface UiElement { readonly type: string }",
    "export interface Parts {",
    "  Foo: () => UiElement",
    "  Bar: () => Widget",
    "}",
    "export function Card(): UiElement { return { type: 'div' } }",
    "export const Badge = (): UiElement => ({ type: 'span' })",
  ].join("\n")

  it("lets a function or member returning a listed type be PascalCase in a .ts file", () => {
    expect(scan(text, "src/parts.ts", { componentTypes: ["UiElement"] })).toEqual(["4 pascal Bar"])
  })

  it("fails the same names when the type is not listed", () => {
    expect(scan(text, "src/parts.ts")).toEqual([
      "3 pascal Foo",
      "4 pascal Bar",
      "6 pascal Card",
      "7 pascal Badge",
    ])
  })

  it("treats a function declared to return ReactNode the same way, and fails one with no return annotation", () => {
    expect(
      scan(
        "export function Card(): ReactNode { return null }\nexport function Plain(): string { return '' }\nexport function Bare() { return null }\n",
      ),
    ).toEqual(["2 pascal Plain", "3 pascal Bare"])
  })
})

describe("a component that may render nothing", () => {
  it("counts a component return type unioned with null or undefined, and nothing else", () => {
    const text = [
      "export function Card(): UiElement | null { return null }",
      "export function Row(): JSX.Element | null { return null }",
      "export const Cell = (): ReactNode | undefined => undefined",
      "export function Tag(): (UiElement | null) | undefined { return undefined }",
      "export function Mixed(): UiElement | string { return '' }",
      "export function Empty(): null { return null }",
      "export function Nothing(): null | undefined { return null }",
    ].join("\n")
    expect(scan(text, "src/parts.ts", { componentTypes: ["UiElement"] })).toEqual([
      "5 pascal Mixed",
      "6 pascal Empty",
      "7 pascal Nothing",
    ])
  })

  it("counts a listed node union as it is, without expanding it, and fails an unlisted mix", () => {
    const text = [
      "export type UiNode = UiElement | string | number | boolean | null | undefined | readonly UiNode[]",
      "export function Slot(): UiNode { return null }",
      "export function Label(): string | UiElement { return '' }",
    ].join("\n")
    expect(scan(text, "src/parts.ts", { componentTypes: ["UiElement", "UiNode"] })).toEqual([
      "3 pascal Label",
    ])
  })

  it("counts a function-typed member the same way", () => {
    expect(
      scan(
        "export interface Parts {\n  Header: () => UiElement | null\n  Footer: () => UiElement | number\n}\n",
        "src/parts.ts",
        {
          componentTypes: ["UiElement"],
        },
      ),
    ).toEqual(["3 pascal Footer"])
  })
})

describe("Storybook stories", () => {
  it("keeps the names of story and meta exports in a *.stories.* file", () => {
    const text = [
      'import type { Meta, StoryObj, StoryFn } from "@storybook/react"',
      "const meta = { title: 'Button' } satisfies Meta<typeof Button>",
      "export default meta",
      "export const Playground: StoryObj<typeof meta> = { args: {} }",
      "export const Template: StoryFn = () => null",
      "export const sampleData = { a: 1 }",
    ].join("\n")
    expect(scan(text, "src/button.stories.ts")).toEqual(["6 const sampleData"])
  })

  it("checks the same names in a file that is not a story file", () => {
    expect(scan("export const Playground: StoryObj = { args: {} }\n", "src/button.ts")).toEqual([
      "1 const Playground",
    ])
  })
})

describe("module-level consts", () => {
  it("fails a module const that is not SCREAMING_SNAKE_CASE unless it holds a function, a component or a class", () => {
    expect(
      scan(
        [
          'import path from "node:path"',
          "export const MAX_ITEMS = 3",
          "const root = path.join('a', 'b')",
          "export const validators = { a: 1 }",
          "const Store = class {}",
          "const getRoot = () => 'x'",
          "const { a, b } = { a: 1, b: 2 }",
          "let counter = 0",
          "function run() { const local = 1; return local }",
        ].join("\n"),
      ),
    ).toEqual(["3 const root", "4 const validators"])
  })
})

describe("three parameters at most", () => {
  it("fails a function, method, signature or anonymous callback with more than three", () => {
    expect(
      scan(
        [
          "function getA(a: 1, b: 2, c: 3) {}",
          "function getB(a: 1, b: 2, c: 3, d: 4) {}",
          "interface Store { putItem(a: 1, b: 2, c: 3, d: 4): void; send: (a: 1, b: 2, c: 3, d: 4) => void }",
          "[1].reduce((a, b, c, d) => a, 0)",
          "function getC(this: Window, a: 1, b: 2, c: 3) {}",
        ].join("\n"),
      ),
    ).toEqual(["2 params getB", "3 params putItem", "3 params send", "4 params (anonymous)"])
  })
})

describe("the message", () => {
  it("names the fix: a verb for the name, getIs for is, subscribe for on/off", () => {
    const findings = scanNamingSource({
      file: "src/a.ts",
      text: "function isOpen() {}\nfunction onChange() {}\nfunction pathFor() {}\n",
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map((f) => f.message)).toEqual([
      "isOpen: a function name starts with a verb; `is` is not one, so write getIsOpen.",
      "onChange: a function name starts with a verb; for an event, name it subscribeX and return the function that ends the subscription.",
      'pathFor: a function name starts with a verb (get, find, create, ...): getPathFor, for example. The verbs are in scripts/naming/verbs.txt, and a package adds its own in package.json "internal-package-contract"."naming"."verbs".',
    ])
    expect(findings[0]?.id).toBe("naming:verb:src/a.ts:isOpen")
  })
})

describe("the repository scan", () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-naming-"))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it("reads source under every folder, examples, tests, the template and hand-written declarations included, but not fixtures", () => {
    for (const [file, text] of [
      ["examples/demo.ts", "function demo() {}\n"],
      ["template/package/src/index.ts", "export function widget() {}\n"],
      ["test/a.test.ts", "const helper = () => 1\nit('x', () => {})\n"],
      ["src/types.d.ts", "export declare function badName(): void\n"],
      ["test/fixtures/bad.ts", "function badName() {}\n"],
      ["README.md", "function notCode() {}\n"],
    ] as const) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    const { files, findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(files).toBe(4)
    expect(findings.map((f) => `${f.file} ${f.name}`)).toEqual([
      "examples/demo.ts demo",
      "src/types.d.ts badName",
      "template/package/src/index.ts widget",
      "test/a.test.ts helper",
    ])
  })

  it("leaves an override of a dependency's class to the dependency, and judges the rest", () => {
    const store = path.join(root, "node_modules", "fake-store")
    mkdirSync(store, { recursive: true })
    writeFileSync(
      path.join(store, "package.json"),
      JSON.stringify({ name: "fake-store", types: "index.d.ts" }),
    )
    writeFileSync(
      path.join(store, "index.d.ts"),
      "export declare class Store {\n  _upsert(a: unknown, b: unknown, c: unknown, d: unknown): void\n  static isStore(value: unknown): boolean\n}\n",
    )
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(
      path.join(root, "src/limiter.ts"),
      'import { Store } from "fake-store"\nexport class Limiter extends Store {\n  _upsert(a: unknown, b: unknown, c: unknown, d: unknown) {}\n  static isStore(value: unknown) {\n    return value !== undefined\n  }\n  _extra(a: unknown, b: unknown, c: unknown, d: unknown) {}\n}\n',
    )
    const { findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map((f) => `${f.file}:${String(f.line)} ${f.kind} ${f.name}`)).toEqual([
      "src/limiter.ts:7 verb _extra",
      "src/limiter.ts:7 params _extra",
    ])
  })

  it("leaves an object literal member a dependency's type declares, and judges one it does not", () => {
    const io = path.join(root, "node_modules", "fake-io")
    mkdirSync(io, { recursive: true })
    writeFileSync(
      path.join(io, "package.json"),
      JSON.stringify({ name: "fake-io", types: "index.d.ts" }),
    )
    writeFileSync(
      path.join(io, "index.d.ts"),
      'export interface Writer {\n  out(text: string): void\n}\nexport declare function useWriter<T extends Writer>(writer: T): T\nexport type Listeners = { [K in "Program"]?: () => void }\n',
    )
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(
      path.join(root, "src/a.ts"),
      'import { type Writer, useWriter } from "fake-io"\nexport const WRITER: Writer & { extra(): void } = {\n  out: () => undefined,\n  extra: () => undefined,\n}\nexport const LOOSE = {\n  out: () => undefined,\n}\nuseWriter({ out: () => undefined })\nexport const LISTENERS: import("fake-io").Listeners = { Program: () => undefined }\n',
    )
    const { findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map((f) => `${f.file}:${String(f.line)} ${f.kind} ${f.name}`)).toEqual([
      "src/a.ts:2 verb extra",
      "src/a.ts:7 verb out",
    ])
  })

  it("judges a mapped type's keys from a union another file declares, once, and leaves a dependency's union", () => {
    const names = path.join(root, "node_modules", "fake-names")
    mkdirSync(names, { recursive: true })
    writeFileSync(
      path.join(names, "package.json"),
      JSON.stringify({ name: "fake-names", types: "index.d.ts" }),
    )
    writeFileSync(path.join(names, "index.d.ts"), 'export type Names = "alpha"\n')
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(path.join(root, "src/keys.ts"), 'export type Keys = "beta" | "getGamma"\n')
    writeFileSync(
      path.join(root, "src/h.ts"),
      'import type { Names } from "fake-names"\nimport type { Keys } from "./keys.ts"\nexport type Outside = { [K in Names]: () => void }\nexport type First = { [K in Keys]: () => void }\nexport type Second = { [K in Keys]?: () => void }\n',
    )
    const { findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map((f) => `${f.file}:${String(f.line)} ${f.kind} ${f.name}`)).toEqual([
      "src/keys.ts:1 verb beta",
    ])
  })

  it("follows an interface another file declares", () => {
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(path.join(root, "src/port.ts"), "export interface Port {\n  stat(): void\n}\n")
    writeFileSync(
      path.join(root, "src/fs.ts"),
      'import type { Port } from "./port.ts"\nexport class Fs implements Port {\n  stat() {}\n  extra() {}\n}\n',
    )
    const { findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(findings.map((f) => `${f.file}:${String(f.line)} ${f.name}`)).toEqual([
      "src/fs.ts:4 extra",
      "src/port.ts:2 stat",
    ])
  })

  it("reports each platformMembers entry no member signature matched", () => {
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(
      path.join(root, "src/port.ts"),
      "export interface ProcessLike {\n  threadCpuUsage(): unknown\n}\n",
    )
    const source = "https://nodejs.org/api/process.html#processthreadcpuusageprevious"
    const used = { owner: "ProcessLike", member: "threadCpuUsage", source }
    const gone = { owner: "ProcessLike", member: "cpuUsage", source }
    const moved = { owner: "ProcessLike", member: "threadCpuUsage", source, file: "src/other.ts" }
    const noClass = { owner: "Buffer", member: "isBuffer", source }
    const { findings, stalePlatformMembers } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
      platformMembers: [used, gone, moved, noClass],
    })
    expect(findings).toEqual([])
    expect(stalePlatformMembers).toEqual([gone, moved, noClass])
  })

  it("finds a non-verb method that lives only in a hand-written .d.mts, and skips generated declarations and built Storybook", () => {
    const methodOnly =
      "export interface Hooks {\n  summary(): void\n  output: (text: string) => void\n}\nexport declare const clock: () => number\n"
    for (const file of [
      "scripts/run.d.mts",
      ".repo-contract/api-contract/index/baseline.d.ts",
      ".repo-contract/api-contract/index/current.d.ts",
      "dist/index.d.mts",
      "docs/api-report/index.d.ts",
    ]) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), methodOnly)
    }
    // Built Storybook: the same non-verb names in the JavaScript a build emits, under its two output folders.
    for (const file of [
      "docs/storybook/assets/iframe.js",
      "storybook-static/sb-manager/runtime.js",
    ]) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(
        path.join(root, file),
        "export function summary() {}\nexport const output = () => {}\n",
      )
    }
    const { files, findings } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
    })
    expect(files).toBe(1)
    expect(findings.map((f) => `${f.file}:${String(f.line)} ${f.kind} ${f.name}`)).toEqual([
      "scripts/run.d.mts:2 verb summary",
      "scripts/run.d.mts:3 verb output",
      "scripts/run.d.mts:5 verb clock",
    ])
  })

  it("checks a declare function in a declaration file but not an overload signature in a .ts file", () => {
    expect(scan("export declare function badName(): void\n", "src/types.d.mts")).toEqual([
      "1 verb badName",
    ])
    expect(
      scan(
        "export function getA(a: string): string\nexport function getA(a: unknown) { return String(a) }\n",
      ),
    ).toEqual([])
    expect(scan("export declare const isOn: (value: string) => boolean\n", "src/x.d.mts")).toEqual([
      "1 verb isOn",
    ])
    expect(scan("export declare const getOn: (value: string) => boolean\n", "src/x.d.mts")).toEqual(
      [],
    )
    expect(scan("declare const isOff: () => boolean\n")).toEqual(["1 verb isOff"])
    expect(scan("let handler: (() => void) | undefined\nhandler?.()\n")).toEqual([])
  })

  it("reads a function type joined only with undefined or null as a function", () => {
    expect(
      scan(
        "export interface I {\n  gc: (() => void) | undefined\n  tick?: (() => void) | null\n  runNow: (() => void) | undefined\n}\n",
      ),
    ).toEqual(["2 verb gc", "3 verb tick"])
    expect(scan("export interface I {\n  mixed: (() => void) | string\n}\n")).toEqual([])
  })

  it("resolves a listed component type declared in the package or imported from a dependency, and names the rest", () => {
    mkdirSync(path.join(root, "src"), { recursive: true })
    writeFileSync(
      path.join(root, "src", "ui.ts"),
      [
        "export type UiElement = { readonly type: string }",
        "export class Shell {}",
        "export interface Panel { readonly id: string }",
        'import type { UiNode as SharedNode } from "@acme/shared"',
        'import type { DevNode } from "dev-only"',
        'import type { LocalNode } from "./local.js"',
        "export type Opaque = unknown",
        "export type Loose = any",
        "export type Chained = Opaque",
        "export interface Shared { readonly type: any; readonly props: unknown }",
        "export type UiNode = Panel | string | null | readonly UiNode[]",
      ].join("\n"),
    )
    const { undeclaredComponentTypes, opaqueComponentTypes } = scanNamingRepository({
      cwd: root,
      ts,
      verbs: VERBS,
      platformNames: PLATFORM_NAMES,
      componentTypes: new Set([
        "UiElement",
        "Shell",
        "Panel",
        "SharedNode",
        "DevNode",
        "LocalNode",
        "ReactNode",
        "Opaque",
        "Loose",
        "Chained",
        "Shared",
        "UiNode",
      ]),
      dependencies: new Set(["@acme/shared"]),
    })
    expect(undeclaredComponentTypes).toEqual(["DevNode", "LocalNode", "ReactNode"])
    expect(opaqueComponentTypes).toEqual(["Chained", "Loose", "Opaque"])
  })
})

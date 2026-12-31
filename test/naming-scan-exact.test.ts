// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `Naming` scan case by case: the whole message a reader gets, each form of syntax a rule reads, each wrong entry of
// the settings, and which files a repository scan lists.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  listNamingFiles,
  readNamingConfig,
  readVerbs,
  resolveComponentType,
  scanNamingRepository,
  scanNamingSource,
} from "../scripts/naming/scan.mjs"
import type { TypeFacts } from "../scripts/naming/scan.mjs"
import { getEmptyHooksPath } from "./support.js"

const VERBS = new Set(["get", "make", "render", "use"])
type Extra = Partial<Parameters<typeof scanNamingSource>[0]>
const scan = (text: string, file = "src/a.ts", extra: Extra = {}) =>
  scanNamingSource({ file, text, ts, verbs: VERBS, platformNames: new Set(["fetch"]), ...extra })
const list = (text: string, file?: string, extra?: Extra) =>
  scan(text, file, extra).map(({ line, kind, name }) => `${String(line)} ${kind} ${name}`)
const getMessages = (text: string, file?: string, extra?: Extra) =>
  scan(text, file, extra).map(({ message }) => message)

const SETTINGS = 'package.json "internal-package-contract"."naming"'
const ADD_VERB = `The verbs are in scripts/naming/verbs.txt, and a package adds its own in ${SETTINGS}."verbs".`
const describeNoVerb = (name: string, fix: string) =>
  `${name}: a function name starts with a verb (get, find, create, ...): ${fix}, for example. ${ADD_VERB}`
const OUTSIDE_HINT =
  " If an outside API calls this member, give the object that API's type (const x: Shape = { ... }, or { ... } satisfies Shape to keep the inferred types), so the name is judged where the shape declares it."
const UNNAMED_HINT =
  " If an outside shape names it, name the type (type X = { ... }), then add a platformMembers entry for X."

describe("the verb list file", () => {
  it("ignores the space around a word", () => {
    expect(readVerbs("  # header\n  get \n\tparse\n   \n")).toEqual(new Set(["get", "parse"]))
  })
})

describe("the naming settings", () => {
  const read = (naming: unknown) =>
    readNamingConfig({ "internal-package-contract": { naming } }, new Set(["dial"]))
  const NONE = { verbs: [], platformNames: [], componentTypes: [], platformMembers: [] }
  const LINK = "https://example.com/docs"

  it("adds nothing for a manifest without the setting", () => {
    expect(readNamingConfig({}, new Set())).toEqual({ ...NONE, errors: [] })
    expect(read(undefined)).toEqual({ ...NONE, errors: [] })
    expect(read({})).toEqual({ ...NONE, errors: [] })
  })

  it("says what to write when the setting is not an object", () => {
    for (const naming of [null, "verbs", 1, []])
      expect(read(naming)).toEqual({
        ...NONE,
        errors: [`${SETTINGS} is not an object. Write { "verbs": [...], "platformNames": [...] }.`],
      })
  })

  it("names a key that is no setting", () => {
    expect(read({ verb: [] })).toEqual({
      ...NONE,
      errors: [
        `${SETTINGS}.verb is not a setting. Use verbs, platformNames, componentTypes or platformMembers, or remove it.`,
      ],
    })
  })

  it("names each setting that is not a list, with the entry it takes", () => {
    expect(
      read({ verbs: "dial", platformNames: {}, componentTypes: null, platformMembers: 1 }),
    ).toEqual({
      ...NONE,
      errors: [
        `${SETTINGS}.verbs is not a list. Write a list of { "name", "reason" } entries.`,
        `${SETTINGS}.platformNames is not a list. Write a list of { "name", "source" } entries.`,
        `${SETTINGS}.componentTypes is not a list. Write a list of { "name", "reason" } entries.`,
        `${SETTINGS}.platformMembers is not a list. Write a list of { "owner", "member", "source", "file"? } entries.`,
      ],
    })
  })

  it("keeps the good verbs and quotes each entry that is not one", () => {
    const text = `needs a "name" (the verb) and a "reason" (why the package's names start with it). Fix the entry or remove it.`
    const wrong = [
      null,
      3,
      "dial",
      {},
      { name: "dial" },
      { name: "dial", reason: "  " },
      { name: "dial", reason: ["a phone"] },
      { name: ["dial"], reason: "a phone" },
    ]
    expect(
      read({
        verbs: [...wrong, { name: "dialer", reason: "x" }, { name: "dial", reason: "a phone" }],
      }),
    ).toEqual({
      ...NONE,
      verbs: ["dial"],
      errors: [
        ...wrong.map((entry) => `${SETTINGS}.verbs: ${JSON.stringify(entry)} ${text}`),
        `${SETTINGS}.verbs: "dialer" is not the base form of a verb in WordNet 3.1 (scripts/naming/wordnet-verbs.txt), so no function name may start with it. Fix the entry or remove it.`,
      ],
    })
  })

  it("keeps the good platform names and quotes each entry that is not one", () => {
    const text = `needs a "name" (an identifier) and a "source" (the https link to the platform's docs that name it). Fix the entry or remove it.`
    const wrong = [
      null,
      { name: "onFoo" },
      { source: LINK },
      { name: "on-foo", source: LINK },
      { name: "foo bar", source: LINK },
      { name: "1foo", source: LINK },
      { name: ["foo"], source: LINK },
      { name: "foo", source: [LINK] },
      { name: "foo", source: "http://example.com" },
      { name: "foo", source: "https://" },
      { name: "foo", source: `see ${LINK}` },
      { name: "foo", source: `${LINK} page 2` },
    ]
    expect(read({ platformNames: [...wrong, { name: "$foo_1", source: LINK }] })).toEqual({
      ...NONE,
      platformNames: ["$foo_1"],
      errors: wrong.map((entry) => `${SETTINGS}.platformNames: ${JSON.stringify(entry)} ${text}`),
    })
  })

  it("keeps the good component types and quotes each entry that is not one", () => {
    const text = `needs a "name" (a type the package declares) and a "reason" (why its functions are components). Fix the entry or remove it.`
    const wrong = [{ name: "Node" }, { reason: "x" }, { name: "a.b", reason: "x" }]
    expect(read({ componentTypes: [...wrong, { name: "Node", reason: "no React here" }] })).toEqual(
      {
        ...NONE,
        componentTypes: ["Node"],
        errors: wrong.map(
          (entry) => `${SETTINGS}.componentTypes: ${JSON.stringify(entry)} ${text}`,
        ),
      },
    )
  })

  it("keeps the good platform members, without what they do not state, and quotes the rest", () => {
    const text = `needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.`
    const good = { owner: "Env", member: "waitUntil", source: LINK }
    const wrong = [
      { ...good, owner: "a b" },
      { ...good, member: "a b" },
      { ...good, source: "docs" },
      { ...good, file: " " },
      { ...good, file: 1 },
    ]
    const read3 = read({
      platformMembers: [...wrong, { ...good, note: "x" }, { ...good, file: "src/a.ts" }],
    })
    expect(read3).toStrictEqual({
      ...NONE,
      platformMembers: [good, { ...good, file: "src/a.ts" }],
      errors: wrong.map((entry) => `${SETTINGS}.platformMembers: ${JSON.stringify(entry)} ${text}`),
    })
  })
})

describe("the message", () => {
  it("states the finding in full, with the id a record carries", () => {
    expect(scan("\n  function total() {}\n")).toEqual([
      {
        id: "naming:verb:src/a.ts:total",
        kind: "verb",
        file: "src/a.ts",
        line: 2,
        name: "total",
        message: describeNoVerb("total", "getTotal"),
      },
    ])
  })

  it("gives is and has the get form, and an event the subscribe form", () => {
    const getEvent = (name: string) =>
      `${name}: a function name starts with a verb; for an event, name it subscribeX and return the function that ends the subscription.`
    expect(
      getMessages(
        "function isReady() {}\nfunction _hasRoom() {}\nfunction onReady() {}\nfunction offReady() {}\nfunction unsubscribe() {}\n",
      ),
    ).toEqual([
      "isReady: a function name starts with a verb; `is` is not one, so write getIsReady.",
      "_hasRoom: a function name starts with a verb; `has` is not one, so write getHasRoom.",
      getEvent("onReady"),
      getEvent("offReady"),
      getEvent("unsubscribe"),
    ])
  })

  it("drops the marks in front of a name from the fix, and copes with a name that has no lowercase word", () => {
    expect(getMessages("class Box { #total() {} }\nfunction $_sum() {}\nfunction __A_B() {}\n"))
      // A private method is not read; only a private property that holds a function is.
      .toEqual([describeNoVerb("$_sum", "getSum"), describeNoVerb("__A_B", "getA_B")])
    expect(getMessages("class Box { #total = () => 1 }\n")).toEqual([
      describeNoVerb("#total", "getTotal"),
    ])
  })

  it("asks a handler a class defines for the handle form", () => {
    expect(
      getMessages("class Box { onOpen = () => {}; #onClose = () => {}; once = () => {} }\n"),
    ).toEqual([
      "onOpen: a handler the class defines starts with a verb: handleOpen. onX is for a prop a caller passes.",
      "#onClose: a handler the class defines starts with a verb: handleClose (#handleClose). onX is for a prop a caller passes.",
      describeNoVerb("once", "getOnce"),
    ])
  })

  it("says where a PascalCase function belongs", () => {
    const message =
      "Card: PascalCase is for a React component, which lives in a .tsx or .jsx file; start the name with a verb."
    expect(getMessages("function Card() {}\n")).toEqual([message])
    for (const file of ["src/a.tsx", "src/a.jsx"])
      expect(getMessages("function Card() {}\n", file)).toEqual([])
    for (const file of ["src/a.tsx.ts", "src/a.js", "src/a.mts"])
      expect(getMessages("function Card() {}\n", file)).toEqual([message])
  })

  it("writes a module constant in the case it should have", () => {
    const getConst = (name: string, fix: string) =>
      `${name}: a module-level constant is SCREAMING_SNAKE_CASE (${fix}).`
    expect(getMessages("const fooBar = 1\nconst v2Total = 2\nconst Foo = 3\n")).toEqual([
      getConst("fooBar", "FOO_BAR"),
      getConst("v2Total", "V2_TOTAL"),
      getConst("Foo", "FOO"),
    ])
    expect(
      list("const A_ = 4, _A = 5, A__B = 6, A_1B = 7, Z = 8, A1_B2_C3 = 9, ABc = 10\n"),
    ).toEqual(["1 const A_", "1 const _A", "1 const A__B", "1 const ABc"])
  })

  it("counts the parameters, and says how an outside member is recorded when it has an owner", () => {
    const many = "a: 1, b: 1, c: 1, d: 1"
    const getParams = (name: string, count = 4) =>
      `${name}: ${String(count)} parameters; pass more than 3 as one options object.`
    const getOwned = (owner: string) =>
      `${getParams("getAll")} If an outside API defines this member and its arguments, add a platformMembers entry for ${owner}.`
    expect(
      getMessages(
        [
          `function getAll(${many}, e: 1) {}`,
          `function getThis(this: 1, a: 1, b: 1, c: 1) {}`,
          `function getOwn({ this: x }: any, a: 1, b: 1, c: 1) {}`,
          `interface Port { getAll(${many}): void }`,
          `type Shape = { getAll: (${many}) => void }`,
          `class Box { getAll(${many}) {} }`,
          `const makeBox = () => class Inner { getAll(${many}) {} }`,
          `const makeAnonymous = () => class { getAll(${many}) {} }`,
          `export default class { getAll(${many}) {} }`,
          `function getOne(box: { getAll(${many}): void }) {}`,
        ].join("\n"),
      ),
    ).toEqual([
      getParams("getAll", 5),
      getParams("getOwn"),
      getOwned("Port"),
      getOwned("Shape"),
      getOwned("Box"),
      getOwned("Inner"),
      getParams("getAll"),
      getParams("getAll"),
      getParams("getAll"),
    ])
  })

  it("tells the reader to name a type that has no name before recording its member", () => {
    expect(
      getMessages(
        "function getOne(box: { total(): void; sum: () => void }) {}\ninterface Named { total(): void }\n",
      ),
    ).toEqual([
      `${describeNoVerb("total", "getTotal")}${UNNAMED_HINT}`,
      `${describeNoVerb("sum", "getSum")}${UNNAMED_HINT}`,
      describeNoVerb("total", "getTotal"),
    ])
  })

  it("tells the reader to type an object whose member an outside API calls", () => {
    expect(getMessages("const A = { total() {}, Card() {} }\n")).toEqual([
      `${describeNoVerb("total", "getTotal")}${OUTSIDE_HINT}`,
      `Card: PascalCase is for a React component, which lives in a .tsx or .jsx file; start the name with a verb.${OUTSIDE_HINT}`,
    ])
  })

  it("names the union a mapped type's key comes from", () => {
    const getKey = (from: string, owner: string) =>
      `${describeNoVerb("total", "getTotal")} It is a key of ${from}, which the mapped type${owner} turns into a function member.`
    expect(
      getMessages(
        [
          'type Inline = { [K in "total"]: () => void }',
          'type Keys = "total"',
          "type Named = { [K in Keys]: () => void }",
          "function getOne(box: { [K in Keys]: () => void }) {}",
        ].join("\n"),
      ),
    ).toEqual([
      getKey("the union written in the mapped type", " Inline"),
      getKey("Keys", " Named"),
      getKey("Keys", ""),
    ])
  })
})

describe("what counts as a function", () => {
  it("reads a function through the parentheses and types around it", () => {
    expect(
      list(
        [
          "const a = (() => 1)",
          "const b = (() => 1) as any",
          "const c = (() => 1) satisfies unknown",
          "const d = <any>(() => 1)",
          "const e = function () {}",
          "const f = !(() => 1)",
        ].join("\n"),
      ),
    ).toEqual(["1 verb a", "2 verb b", "3 verb c", "4 verb d", "5 verb e", "6 const f"])
  })

  it("checks a module-level const only: not a let, a const in a function or a class", () => {
    expect(
      list(
        [
          "export const total = 1",
          "let sum = 1",
          "var all = 1",
          "const { x, y: [z] } = { x: 1, y: [2] }",
          "const Box = class {}",
          "const Boxed = (class {}) as any",
          "function getOne() { const inner = 1; return inner }",
          "{ const block = 1 }",
          "for (const item of []) item",
          "declare const given: number",
        ].join("\n"),
      ),
    ).toEqual(["1 const total", "10 const given"])
  })

  it("reads a declared const or a declaration file's const that holds a function type as a function", () => {
    expect(
      list("declare const total: () => void\ndeclare const sum: (() => void) | undefined\n"),
    ).toEqual(["1 verb total", "2 verb sum"])
    expect(
      list(
        "export const total: () => void\nexport const getOne: (a: 1, b: 1, c: 1, d: 1) => void\n",
        "a.d.ts",
      ),
    ).toEqual(["1 verb total", "2 params getOne"])
    // With a value elsewhere it is a constant, not a function written here.
    expect(list("const total: () => void = GIVEN\n")).toEqual(["1 const total"])
  })

  it("reads a function type inside parentheses, or joined with null or undefined alone", () => {
    const listNames = (type: string) => list(`interface Port { total: ${type} }\n`)
    for (const type of [
      "() => void",
      "((() => void))",
      "(() => void) | null",
      "undefined | (() => void) | null",
      "(undefined | (() => void))",
    ])
      expect(listNames(type), type).toEqual(["1 verb total"])
    for (const type of [
      "number",
      "(() => void) | 1",
      "(() => void) | (() => 1)",
      "null",
      "Given",
      "(1)",
    ])
      expect(listNames(type), type).toEqual([])
    expect(list("interface Port { total }\n")).toEqual([])
  })

  it("checks an overload in a declaration file, and through its implementation elsewhere", () => {
    const text = "function total(a: 1): void\nfunction total(): void {}\n"
    expect(list(text)).toEqual(["2 verb total"])
    expect(list("declare function total(): void\n", "a.d.mts")).toEqual(["1 verb total"])
    for (const file of ["a.d.ts", "a.d.cts"])
      expect(list("declare function total(): void\n", file)).toEqual(["1 verb total"])
    for (const file of ["a.ts", "a.d.ts.ts", "a.d.tsx"])
      expect(list("declare function total(): void\n", file), file).toEqual([])
  })

  it("gives a function with no name only the parameter rule", () => {
    const many = "a, b, c, d"
    expect(
      list(
        [
          `export default function (${many}) {}`,
          `getOne((${many}) => 1)`,
          `getOne({ total: (${many}) => 1 } as any)`,
          `getOne({ "total sum": (${many}) => 1 })`,
          "getOne((a, b, c) => 1)",
          `getOne([function named(${many}) {}])`,
        ].join("\n"),
        "a.js",
      ),
    ).toEqual([
      "1 params (anonymous)",
      "2 params (anonymous)",
      "3 verb total",
      "3 params total",
      "4 params (anonymous)",
      "6 params (anonymous)",
    ])
    expect(list("export default function () {}\n")).toEqual([])
  })

  it("leaves getters, setters, constructors and computed or quoted names alone", () => {
    expect(
      list(
        [
          "class Box {",
          "  constructor() {}",
          "  get total() { return 1 }",
          "  set total(value) {}",
          '  "sum"() {}',
          "  [KEY]() {}",
          '  "all" = () => 1',
          "}",
          'interface Port { "sum"(): void; "all": () => void; [KEY](): void }',
        ].join("\n"),
      ),
    ).toEqual([])
  })
})

describe("platform names", () => {
  it("passes a platform's name, an event prop on a signature, and the managed adapter's names in its file", () => {
    expect(
      list(
        "function fetch() {}\ninterface P { onOpen(): void; onShut: () => void; once(): void }\n",
      ),
    ).toEqual(["2 verb once"])
    const names =
      "interface Port { mkdir(): void; readdir(): void; stat(): void; realpath(): void; isFile(): void; isDirectory(): void; total(): void }\n"
    for (const file of ["runtime/build-fs.ts", "src/_ipc/build-fs.ts"])
      expect(list(names, file)).toEqual(["1 verb total"])
    expect(list(names, "src/build-fs.ts")).toHaveLength(7)
  })

  it("matches a platform member by its owner, its name and its file, and records which entry matched", () => {
    const source = "https://example.com"
    const owned = { owner: "Port", member: "total", source, file: "src/a.ts" }
    const elsewhere = { ...owned, file: "src/b.ts" }
    const other = { owner: "Other", member: "total", source }
    const matched = new Set<typeof other>()
    const text =
      "interface Port { total(): void; sum(): void }\ninterface Third { total(): void }\nfunction total() {}\n"
    expect(
      list(text, "src/a.ts", {
        platformMembers: [elsewhere, other, owned],
        matchedPlatformMembers: matched,
      }),
    ).toEqual(["1 verb sum", "2 verb total", "3 verb total"])
    expect([...matched]).toEqual([owned])
    // Without a set to record in, the entry still matches.
    expect(list(text, "src/a.ts", { platformMembers: [owned] })).toHaveLength(3)
  })
})

describe("components", () => {
  const CARD = "Card"
  it("lets a function returning an element type be PascalCase, whatever form it takes", () => {
    for (const type of [
      "ReactNode",
      "JSX.Element",
      "React.JSX.Element",
      "(ReactNode)",
      "((JSX.Element) | null)",
      "ReactNode | undefined",
      "null | JSX.Element | undefined",
    ])
      expect(
        list(
          `function Card(): ${type} {}\nconst Card2 = function (): ${type} {}\ninterface P { Card: () => ${type} }\n`,
        ),
        type,
      ).toEqual([])
    for (const type of [
      "string",
      "null",
      "undefined",
      "null | undefined",
      "ReactNode | string",
      "ReactNode | 1",
      "1",
      "Element[]",
    ])
      expect(list(`function Card(): ${type} {}\n`), type).toEqual([`1 pascal ${CARD}`])
  })

  it("lets a binding typed as a component be PascalCase", () => {
    for (const type of [
      "FC",
      "React.FC<Props>",
      "FunctionComponent",
      "ComponentType",
      "ExoticComponent",
      "() => ReactNode",
    ])
      expect(list(`const Card: ${type} = GIVEN\n`), type).toEqual([])
    expect(list("const Card: Given = GIVEN\n")).toEqual(["1 const Card"])
    expect(list("const Card: () => string = GIVEN\n")).toEqual(["1 const Card"])
  })

  it("still checks a component's parameters, and the name of one that is not PascalCase", () => {
    expect(
      list(
        [
          "function Card(a, b, c, d): ReactNode {}",
          "const Card2 = (a, b, c, d): ReactNode => 1",
          "interface P { Card: (a, b, c, d) => ReactNode }",
          "function card(): ReactNode {}",
          "const card2 = (): ReactNode => 1",
          "interface Q { card: () => ReactNode }",
          "const card3: FC = GIVEN",
        ].join("\n"),
      ),
    ).toEqual([
      "1 params Card",
      "2 params Card2",
      "3 params Card",
      "4 verb card",
      "5 verb card2",
      "6 verb card",
      "7 const card3",
    ])
  })

  it("keeps a story's name only in a story file", () => {
    const text = [
      "const meta: Meta<Props> = {}",
      "const Basic: StoryObj = {}",
      "const Old: Story = (a, b, c, d) => 1",
      "const Cast = {} as StoryFn",
      "const Checked = {} satisfies Meta",
      "const other: Given = {}",
      "const plain = {}",
      "declare const given: number",
    ].join("\n")
    for (const file of [
      "a.stories.ts",
      "a.stories.tsx",
      "a.stories.js",
      "a.stories.mts",
      "a.stories.jsx",
    ])
      expect(list(text, file), file).toEqual([
        "3 params Old",
        "6 const other",
        "7 const plain",
        "8 const given",
      ])
    for (const file of ["a.stories.ts.ts", "stories.ts"]) expect(list(text, file)).toHaveLength(9)
  })
})

describe("class members", () => {
  it("checks a property that holds a function, a function type or a callable value", () => {
    expect(
      list(
        [
          "declare function getMade(): () => void; declare const makeGiven: (() => void) | undefined",
          "class Box {",
          "  a = () => 1",
          "  b = (function () {}) as any",
          "  c: () => void",
          "  d = getMade()",
          "  e: number",
          "  f = 1",
          "  g",
          "  #h = () => 1",
          "  i = makeGiven",
          "  static j = () => 1",
          "}",
        ].join("\n"),
      ),
    ).toEqual([
      "3 verb a",
      "4 verb b",
      "5 verb c",
      "6 verb d",
      "10 verb #h",
      "11 verb i",
      "12 verb j",
    ])
  })

  it("judges an interface's member where it stands, and a static member by the class it extends alone", () => {
    expect(
      list(
        [
          "interface Port { total(): void }",
          "interface More extends Port { total(): void }",
          "declare const Port: { total(): void }",
          "class Box implements Port { static total() {} }",
        ].join("\n"),
      ),
    ).toEqual(["1 verb total", "2 verb total", "3 const Port", "3 verb total", "4 verb total"])
  })

  it("leaves a member the class inherits to the type that declares it", () => {
    expect(
      list(
        [
          "interface Port { /* judged here */ total(): void }",
          "class Base { static sum() {} all() {} }",
          "class A implements Port { total() {} }",
          "class B extends Base { static sum() {} all() {} }",
          "class C extends Base { sum() {} static all() {} }",
          "class D implements Port { static total() {} }",
          "class E extends Base implements Port { total = () => {}; all = () => {} }",
          "const makeBox = () => class extends Base { all() {}; sum() {} }",
        ].join("\n"),
      ),
    ).toEqual([
      "1 verb total",
      "2 verb sum",
      "2 verb all",
      "5 verb sum",
      "5 verb all",
      "6 verb total",
      "8 verb sum",
    ])
  })
})

describe("object literals", () => {
  const PORT = "interface Port { getAll(): void; total: () => void }\n"
  const check = (text: string) => list(PORT + text).filter((found) => found !== "1 verb total")

  it("judges each form of callable member by its own name", () => {
    expect(
      check(
        [
          "function getOne() { const sum = () => 1; return {",
          "  sum,",
          "  a() {},",
          "  b: () => 1,",
          "  c: (function () {}),",
          "  d: getOne,",
          '  "e": () => 1,',
          '  "f g": () => 1,',
          "  [KEY]: () => 1,",
          "  h: 1,",
          "  get i() { return () => 1 },",
          "  ...{ j: () => 1 },",
          "} }",
        ].join("\n"),
      ),
    ).toEqual([
      "2 verb sum",
      "3 verb sum",
      "4 verb a",
      "5 verb b",
      "6 verb c",
      "7 verb d",
      "8 verb e",
      "13 verb j",
    ])
  })

  it("counts the parameters of a method, in a JavaScript file too", () => {
    const text = "const A = { getAll(a, b, c, d, e, f, g, h) {} }"
    expect(list(text)).toEqual(["1 params getAll"])
    expect(list(text, "src/a.mjs")).toEqual(["1 params getAll"])
  })

  it("leaves a member a declared type names to that type", () => {
    for (const text of [
      "const A: Port = { total() {} }",
      "const A: Port | undefined = { total() {} }",
      "const A = { total() {} } satisfies Port",
      "const A: Record = { total() {} }\ntype Record = { [key: string]: () => void }",
      "const A: Mapped = { total() {} }\ntype Mapped = { [K in keyof Port]: Port[K] }",
      'const A: Mapped = { getAll() {} }\ntype Mapped = { [K in Keys]: () => void }\ntype Keys = "getAll"',
    ])
      expect(check(text), text).toEqual([])
    expect(check("const A: Port = { sum() {} }\n")).toEqual(["2 verb sum"])
    expect(check("const A: { [key: number]: () => void } = { sum() {} }\n")).toEqual(["2 verb sum"])
  })

  it("reads the parameter a call declares, down the literals inside the argument", () => {
    const generic = "declare function getOne<T extends Port>(first: number, port: T): T\n"
    expect(check(`${generic}getOne(1, { total() {} })`)).toEqual([])
    expect(check(`${generic}getOne(1, ({ total() {} } as any))`)).toEqual([])
    expect(check(`${generic}getOne(1, { sum() {} })`)).toEqual(["3 verb sum"])
    expect(check(`${generic}getOne(1, { ...{ total() {}, sum() {} } })`)).toEqual(["3 verb sum"])

    const nested = "declare function getOne<T>(options: { ports: Port & { all(): void } } & T): T\n"
    expect(check(`${nested}getOne({ ports: { total() {}, all() {}, sum() {} } })`)).toEqual([
      "2 verb all",
      "3 verb sum",
    ])
    expect(check(`${nested}getOne({ other: { total() {} } })`)).toEqual([
      "2 verb all",
      "3 verb total",
    ])
    expect(check(`${nested}getOne({ [KEY]: { total() {} } })`)).toEqual([
      "2 verb all",
      "3 verb total",
    ])
  })

  // One file is read without TypeScript's own library, so the array type is declared beside the call.
  it("reads a rest parameter's element, a constructor's parameter and an index signature", () => {
    const rest =
      "interface Array<T> { [index: number]: T }\ndeclare function getAny<T extends Port>(name: string, ...ports: T[]): T\n"
    expect(check(`${rest}getAny("a", { total() {} }, { total() {}, sum() {} })`)).toEqual([
      "4 verb sum",
    ])
    const pair =
      "interface Array<T> { [index: number]: T }\ndeclare function getPair<A, T extends Port>(name: string, size: number, ...pair: [A, T]): T\n"
    expect(check(`${pair}getPair("a", 1, "b", { getAll() {}, total() {}, sum() {} })`)).toEqual([
      "4 verb sum",
    ])
    const made = "declare class Box<T extends Port> { constructor(port: T) }\n"
    expect(check(`${made}new Box({ total() {}, sum() {} })`)).toEqual(["3 verb sum"])
    const indexed =
      "declare function getAny<T extends { [key: string]: { [key: string]: () => void } }>(all: T): T\n"
    expect(check(`${indexed}getAny({ any: { total() {} } })`)).toEqual([])
  })

  it("reads an index signature in any part of the declared type", () => {
    const before =
      "declare function getAny<T>(all: T & { size: number } & { [key: string]: Port | number }): T\n"
    expect(check(`${before}getAny({ size: 1, any: { total() {}, sum() {} } })`)).toEqual([
      "3 verb sum",
    ])
  })

  it("judges a member by its own name when the place declares nothing", () => {
    expect(check("getUnknown({ total() {} })")).toEqual(["2 verb total"])
    expect(check("declare function getNone(): void\ngetNone({ total() {} })")).toEqual([
      "3 verb total",
    ])
    expect(check("export default { total() {} }")).toEqual(["2 verb total"])
    expect(check("const A = [{ total() {} }]")).toEqual(["2 verb total"])
    expect(check("const A = { inner: { total() {} } }")).toEqual(["2 verb total"])
  })
})

describe("mapped types", () => {
  const check = (constraint: string, before = "", value = "() => void") =>
    list(`type All = { [K in ${constraint}]: ${value} }\n${before}`)

  it("reads the keys written inline and through aliases, in any mix", () => {
    expect(check('"total" | ("sum" | "getAll") | "a b"')).toEqual(["1 verb total", "1 verb sum"])
    expect(check("Keys", 'type Keys = "total" | More\ntype More = ("sum")')).toEqual([
      "2 verb total",
      "3 verb sum",
    ])
  })

  it("ends at an alias that names itself, and reads one alias once", () => {
    expect(check("Keys | Keys", 'type Keys = "total" | Keys')).toEqual(["2 verb total"])
  })

  it("reads no key from keyof, a template, a missing name or a number", () => {
    for (const constraint of ["keyof Port", "`a${string}`", "Missing", "1", "string", "Port"])
      expect(check(constraint, "interface Port { getAll(): void }"), constraint).toEqual([])
  })

  it("reads no key from a name whose module is not here", () => {
    expect(
      list('import type { Keys } from "./gone.js"\ntype All = { [K in Keys]: () => void }\n'),
    ).toEqual([])
  })

  it("leaves a mapped type whose values cannot be called, or that states no value", () => {
    expect(check('"total"', "", "number")).toEqual([])
    expect(list('type All = { [K in "total"] }\n')).toEqual([])
    expect(check('"total"', "", "(() => void) | undefined")).toEqual(["1 verb total"])
  })
})

describe("type facts", () => {
  it("records what each file says about a type name", () => {
    const typeFacts: TypeFacts = { declared: new Map(), imported: new Map() }
    scan(
      [
        "interface A {}",
        "class B {}",
        "type C = unknown",
        "type D = any",
        "type E = A",
        "type F = NS.A",
        "type G = string",
        'import type { H, I as J } from "react"',
        'import K, * as L from "vue"',
        'import O from "vue"',
        'import "side"',
        "export default class {}",
        "function getOne() { type M = A }",
        "type N = Array<A>",
      ].join("\n"),
      "src/a.ts",
      { typeFacts },
    )
    expect([...typeFacts.declared]).toEqual([
      ["A", "resolved"],
      ["B", "resolved"],
      ["C", "opaque"],
      ["D", "opaque"],
      ["E", { alias: "A" }],
      ["F", { alias: "A" }],
      ["G", { alias: "" }],
      ["M", { alias: "A" }],
      ["N", "resolved"],
    ])
    expect([...typeFacts.imported]).toEqual([
      ["H", "react"],
      ["J", "react"],
    ])
  })

  it("follows an alias to what it names, and ends a circle", () => {
    const facts: TypeFacts = {
      declared: new Map<string, "resolved" | "opaque" | { alias: string }>([
        ["Plain", "resolved"],
        ["Any", "opaque"],
        ["ToPlain", { alias: "Plain" }],
        ["ToAny", { alias: "ToAny2" }],
        ["ToAny2", { alias: "Any" }],
        ["ToOutside", { alias: "Unlisted" }],
        ["ToNothing", { alias: "Missing" }],
        ["Self", { alias: "Self" }],
        ["One", { alias: "Two" }],
        ["Two", { alias: "One" }],
      ]),
      imported: new Map([
        ["Listed", "react"],
        ["Deep", "react/jsx-runtime"],
        ["Scoped", "@scope/ui/types"],
        ["ScopeOnly", "@other/ui"],
        ["Unlisted", "vue"],
        ["Local", "./types.js"],
      ]),
    }
    const dependencies = new Set(["react", "@scope/ui", "@other"])
    const found = Object.fromEntries(
      [...facts.declared.keys(), ...facts.imported.keys(), "Missing"].map((name) => [
        name,
        resolveComponentType(name, facts, dependencies),
      ]),
    )
    expect(found).toEqual({
      Plain: "resolved",
      Any: "opaque",
      ToPlain: "resolved",
      ToAny: "opaque",
      ToAny2: "opaque",
      ToOutside: "undeclared",
      ToNothing: "resolved",
      Self: "resolved",
      One: "resolved",
      Two: "resolved",
      Listed: "resolved",
      Deep: "resolved",
      Scoped: "resolved",
      ScopeOnly: "undeclared",
      Unlisted: "undeclared",
      Local: "undeclared",
      Missing: "undeclared",
    })
  })
})

describe("a scan given no repository", () => {
  it("reads the one file it is given, and none that file refers to", () => {
    const createSourceFile = vi.fn(ts.createSourceFile)
    const text = '/// <reference path="./b.ts" />\nfunction total() {}'
    expect(list(text, "src/a.ts", { ts: { ...ts, createSourceFile } })).toEqual(["2 verb total"])
    expect(createSourceFile.mock.calls.map(([name]) => name)).toEqual(["/src/a.ts"])
  })
})

describe("the files a repository scan reads", () => {
  let cwd = ""
  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-naming-exact-")))
  })
  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true })
  })
  const put = (file: string, text = "") => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    writeFileSync(path.join(cwd, file), text)
  }
  const runGit = (...args: string[]) => {
    expect(spawnSync("git", args, { cwd }).status).toBe(0)
  }
  const startGit = () => {
    runGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
  }
  const EXTENSIONS = ["cjs", "cts", "js", "jsx", "mjs", "mts", "ts", "tsx"]

  it("reads each source extension, and leaves out what is generated", () => {
    for (const extension of EXTENSIONS) put(`src/a.${extension}`)
    for (const file of ["README.md", "src/a.json", "src/ts", "src/a.vue"]) put(file)
    for (const folder of [
      "build",
      "coverage",
      "dist",
      "docs/api",
      "docs/api-report",
      "docs/storybook",
      "node_modules/x",
      "reports",
      "storybook-static",
      ".repo-contract/api-contract",
    ])
      put(`${folder}/a.ts`)
    put("src/build/a.ts")
    put("docs/a.ts")
    const expected = [
      "docs/a.ts",
      ...EXTENSIONS.map((extension) => `src/a.${extension}`),
      "src/build/a.ts",
    ]
    expect(listNamingFiles(cwd)).toEqual(expected)
    startGit()
    expect(listNamingFiles(cwd)).toEqual(expected)
  })

  it("asks git for what is tracked or would be, and leaves out what is ignored or gone", () => {
    startGit()
    put(".gitignore", "ignored.ts\n")
    put("ignored.ts")
    put("gone.ts")
    put("tracked.ts")
    runGit("add", "-A")
    put("untracked.ts")
    rmSync(path.join(cwd, "gone.ts"))
    expect(listNamingFiles(cwd)).toEqual(["tracked.ts", "untracked.ts"])
  })

  it("reads the whole of a long listing", () => {
    startGit()
    put(".gitignore", "ignored.ts\n")
    put("ignored.ts")
    const files = Array.from({ length: 40 }, (_, index) => `src/file-${String(index + 10)}.ts`)
    for (const file of files) put(file)
    expect(listNamingFiles(cwd)).toEqual(files)
  })

  it("walks a folder that is no git repository without entering node_modules or .git at any depth", () => {
    // A link to nothing cannot be read, so entering either folder fails the walk.
    for (const folder of ["node_modules", ".git", "app/node_modules"]) {
      mkdirSync(path.join(cwd, folder), { recursive: true })
      symlinkSync(path.join(cwd, "nowhere"), path.join(cwd, folder, "link.ts"))
    }
    put("app/src/b.ts")
    put("a.ts")
    expect(listNamingFiles(cwd)).toEqual(["a.ts", "app/src/b.ts"])
  })

  it("orders findings by file and then by line, once each, and lists what is left over", () => {
    const source = "https://example.com"
    put("src/a.ts", "function first() {}\n")
    put(
      "src/b.ts",
      [
        'import type { Keys } from "./c.js"',
        'import type { Far } from "../test/fixtures/far.js"',
        "export type A = { [K in Keys]: () => void }",
        "export type B = { [K in Far]: () => void }",
        "function second() {}",
      ].join("\n"),
    )
    put(
      "src/c.ts",
      [
        "export type Mine = { [K in Keys]: () => void }",
        "function third() {}",
        'export type Keys = "total"',
        "export interface Port { sum(): void }",
        "export type Loose = unknown",
        "export type Tight = Port",
      ].join("\n"),
    )
    // Not scanned itself, so a key read from it comes after every file that is.
    put("test/fixtures/far.ts", 'export type Far = "distance"\n')
    put(
      "src/d.js",
      "export const A = { fourth() {} }\nexport class Box extends Set { add() {} fifth() {} }\n",
    )
    const used = { owner: "Port", member: "sum", source }
    const unused = { owner: "Port", member: "all", source }
    const result = scanNamingRepository({
      cwd,
      ts,
      verbs: VERBS,
      platformNames: new Set(),
      componentTypes: new Set(["Zed", "Tight", "Loose", "Absent"]),
      platformMembers: [used, unused],
    })
    expect(result.findings.map(({ id, line }) => `${String(line)} ${id}`)).toEqual([
      "1 naming:verb:src/a.ts:first",
      "5 naming:verb:src/b.ts:second",
      "2 naming:verb:src/c.ts:third",
      "3 naming:verb:src/c.ts:total",
      "1 naming:verb:src/d.js:fourth",
      "2 naming:verb:src/d.js:fifth",
      "1 naming:verb:test/fixtures/far.ts:distance",
    ])
    expect({ ...result, findings: [] }).toEqual({
      files: 4,
      findings: [],
      undeclaredComponentTypes: ["Absent", "Zed"],
      opaqueComponentTypes: ["Loose"],
      stalePlatformMembers: [unused],
    })
  })

  it("reports nothing left over when nothing is listed", () => {
    put("a.ts", "function getOne() {}\n")
    expect(scanNamingRepository({ cwd, ts, verbs: VERBS, platformNames: new Set() })).toEqual({
      files: 1,
      findings: [],
      undeclaredComponentTypes: [],
      opaqueComponentTypes: [],
      stalePlatformMembers: [],
    })
  })
})

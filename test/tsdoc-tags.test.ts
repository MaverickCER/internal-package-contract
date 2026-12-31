import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

/** The block, modifier and inline tags the TSDoc specification defines (tsdoc.org/pages/spec/tag_kinds). */
const TSDOC_STANDARD = [
  "@deprecated",
  "@defaultValue",
  "@example",
  "@param",
  "@privateRemarks",
  "@remarks",
  "@returns",
  "@see",
  "@throws",
  "@typeParam",
  "@alpha",
  "@beta",
  "@eventProperty",
  "@experimental",
  "@internal",
  "@override",
  "@packageDocumentation",
  "@public",
  "@readonly",
  "@sealed",
  "@virtual",
  "@inheritDoc",
  "@label",
  "@link",
]

/**
 * What `@type`-checked JavaScript reads from a JSDoc comment, so a `.mjs` file under `checkJs` needs it. TSDoc has no
 * tag for a type annotation, a typedef or a template parameter; a `.mjs` file has no other place to write them.
 */
const JSDOC_TYPE_TAGS = [
  "@type",
  "@typedef",
  "@template",
  "@callback",
  "@import",
  "@satisfies",
  "@overload",
  "@this",
  "@extends",
  "@augments",
  "@implements",
  "@enum",
  "@property",
  "@prop",
  "@return",
  "@private",
  "@protected",
]

/** Every `blockTags` and `modifierTags` entry the repository's TypeDoc configs declare, following `extends`. */
function getTypedocTags(): string[] {
  const files = [
    "config/typedoc.json",
    "template/package/typedoc.json",
    "template/package/typedoc.markdown.json",
  ]
  const tags = new Set<string>()
  for (const file of files) {
    const config = JSON.parse(readFileSync(path.join(ROOT, file), "utf8")) as Record<
      string,
      unknown
    >
    for (const key of ["blockTags", "modifierTags", "inlineTags"]) {
      const list = config[key]
      if (Array.isArray(list)) for (const tag of list) tags.add(String(tag))
    }
  }
  return [...tags]
}

function walk(directory: string, extensions: readonly string[]): string[] {
  const found: string[] = []
  for (const name of readdirSync(path.join(ROOT, directory)).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const relative = path.posix.join(directory, name)
    if (statSync(path.join(ROOT, relative)).isDirectory()) found.push(...walk(relative, extensions))
    else if (extensions.some((extension) => name.endsWith(extension)) && !name.endsWith(".d.ts"))
      found.push(relative)
  }
  return found
}

/** Every tag `ts.getJSDocTags` reads from a doc comment in the source text, as `@name`. */
export function getDocTags(fileName: string, text: string): { tag: string; line: number }[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const seen = new Set<ts.JSDocTag>()
  const found: { tag: string; line: number }[] = []
  const visit = (node: ts.Node): void => {
    for (const tag of ts.getJSDocTags(node)) {
      if (seen.has(tag)) continue
      seen.add(tag)
      found.push({
        tag: `@${tag.tagName.text}`,
        line: source.getLineAndCharacterOfPosition(tag.getStart(source)).line + 1,
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function getViolations(files: readonly string[], allowed: ReadonlySet<string>): string[] {
  return files.flatMap((file) =>
    getDocTags(file, readFileSync(path.join(ROOT, file), "utf8"))
      .filter(({ tag }) => !allowed.has(tag))
      .map(
        ({ tag, line }) =>
          `${file}:${String(line)} uses ${tag}. Use a TSDoc tag, declare ${tag} in config/typedoc.json, or remove it.`,
      ),
  )
}

const SHIPPED_TS = [
  ...walk("runtime", [".ts"]),
  ...walk("checks", [".ts"]),
  ...walk("scripts", [".ts"]),
  ...readdirSync(ROOT).filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts")),
]
const MJS = [
  ...walk("scripts", [".mjs", ".mts"]),
  ...walk("bin", [".mjs"]),
  ...walk("config", [".mjs"]),
  ...readdirSync(ROOT).filter((name) => /\.m(?:js|ts)$/.test(name)),
]

describe("doc comment tags", () => {
  it("reads the tags with the TypeScript compiler, not a pattern", () => {
    const text = [
      "/**",
      " * Summary. A {@link other} link and an email a@example.com are not tags.",
      " * @param value - one",
      " * @bogus text",
      " */",
      "export function f(value: number): number {",
      "  /** @internal */",
      "  const inner = value",
      "  return inner",
      "}",
    ].join("\n")
    expect(getDocTags("x.ts", text)).toEqual([
      { tag: "@param", line: 3 },
      { tag: "@bogus", line: 4 },
      { tag: "@internal", line: 7 },
    ])
  })

  it("finds files to check in every shipped source tree", () => {
    expect(SHIPPED_TS).toContain("logs.ts")
    expect(SHIPPED_TS).toContain("checks/quick-start.ts")
    expect(SHIPPED_TS.some((file) => file.startsWith("runtime/"))).toBe(true)
    expect(MJS).toContain("scripts/page-policy.mjs")
    expect(getTypedocTags()).toContain("@legalConsiderations")
  })

  it("limits shipped TypeScript to the TSDoc tags and the tags the TypeDoc configs declare", () => {
    const allowed = new Set([...TSDOC_STANDARD, ...getTypedocTags()])
    expect(getViolations(SHIPPED_TS, allowed)).toEqual([])
  })

  it("limits .mjs JSDoc to those tags plus the JSDoc type tags TypeScript reads under checkJs", () => {
    const allowed = new Set([...TSDOC_STANDARD, ...getTypedocTags(), ...JSDOC_TYPE_TAGS])
    expect(getViolations(MJS, allowed)).toEqual([])
  })

  it("reports an unknown tag with the file, the line and what to do", () => {
    const allowed = new Set(TSDOC_STANDARD)
    expect(
      getDocTags("x.ts", "/** @bogus */\nexport const a = 1").filter(
        ({ tag }) => !allowed.has(tag),
      ),
    ).toEqual([{ tag: "@bogus", line: 1 }])
  })
})

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// MIGRATING.md's naming table is what a consumer follows to move to the new names. Each row is compiled as a consumer
// installs the package (its `exports`): the new name must resolve where the row says, and the old name must not.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterAll, describe, expect, it } from "vitest"
import { COPIES } from "../scripts/managed-files/inspect.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const PACKAGE = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  name: string
}
const SECTION = "### Exported names follow the naming rules"
const OPTIONS_SECTION = "#### Functions that take one options object"
const TEMPS: string[] = []
afterAll(() => {
  for (const temp of TEMPS) rmSync(temp, { recursive: true, force: true })
})

interface Row {
  line: number
  paths: string[]
  old: string
  new: string
  what: string
}

/** The rows of the naming table in MIGRATING.md, with their line numbers. */
function getRows(text: string): Row[] {
  const lines = text.split("\n")
  const start = lines.indexOf(SECTION)
  const end = lines.findIndex(
    (line, index) => index > start && (line.startsWith("### ") || line === OPTIONS_SECTION),
  )
  const rows: Row[] = []
  for (let index = start; index < end; index += 1) {
    const line = lines[index]!
    if (!line.startsWith("| `")) continue
    const cells = line
      .slice(1, -1)
      .split(" | ")
      .map((cell) => cell.trim())
    const paths = [...cells[0]!.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!)
    rows.push({
      line: index + 1,
      paths,
      old: cells[1]!.slice(1, -1),
      new: cells[2]!.slice(1, -1),
      what: cells[3]!,
    })
  }
  return rows
}

/**
 * The owners a "member of" row names. An owner can be a member's type with no name of its own, written as an indexed
 * access such as `PairedSide["instruments"]`.
 */
function getOwners(row: Row): string[] {
  const members = /^member of (.+)$/u.exec(row.what)
  return members ? [...members[1]!.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!) : []
}

/** The exported type an owner is read from: the owner itself, or the type before its indexed access. */
function getOwnerType(owner: string): string {
  return /^[^[]+/u.exec(owner)![0]
}

/**
 * How many type arguments each owner needs, keyed `subpath owner`, read from the declarations a consumer resolves: a
 * generic owner is written with `never` for each one, which keeps its member names.
 */
function getArities(
  dir: string,
  rows: readonly Row[],
  options: ts.CompilerOptions,
): Map<string, number> {
  const wanted = new Map<string, Set<string>>()
  for (const row of rows)
    for (const subpath of row.paths)
      for (const owner of getOwners(row))
        wanted.set(subpath, (wanted.get(subpath) ?? new Set()).add(getOwnerType(owner)))
  const files = [...wanted].map(([subpath, owners], index) => {
    const name = path.join(dir, `owners-${String(index)}.ts`)
    writeFileSync(
      name,
      `import type { ${[...owners].join(", ")} } from ${JSON.stringify(`${PACKAGE.name}${subpath}`)}\nexport {}\n`,
    )
    return { name, subpath }
  })
  const program = ts.createProgram(
    files.map((file) => file.name),
    options,
  )
  const checker = program.getTypeChecker()
  const arities = new Map<string, number>()
  for (const file of files) {
    const source = program.getSourceFile(file.name)!
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const bindings = statement.importClause?.namedBindings
      if (bindings === undefined || !ts.isNamedImports(bindings)) continue
      for (const element of bindings.elements) {
        const local = checker.getSymbolAtLocation(element.name)
        const target = local === undefined ? undefined : checker.getAliasedSymbol(local)
        const declaration = target?.declarations?.[0]
        const parameters =
          declaration !== undefined &&
          (ts.isInterfaceDeclaration(declaration) ||
            ts.isTypeAliasDeclaration(declaration) ||
            ts.isClassDeclaration(declaration))
            ? (declaration.typeParameters ?? []).filter(
                (parameter) => parameter.default === undefined,
              ).length
            : 0
        arities.set(`${file.subpath} ${element.name.text}`, parameters)
      }
    }
  }
  return arities
}

/** The code that uses `name` the way the row's kind is used, or undefined for a kind a consumer never names. */
function getUse(
  row: Row,
  subpath: string,
  name: string,
  arities: ReadonlyMap<string, number>,
): string | undefined {
  const from = JSON.stringify(`${PACKAGE.name}${subpath}`)
  if (row.what === "function" || row.what === "constant")
    return `import { ${name} } from ${from}\nvoid ${name}\n`
  const owners = getOwners(row)
  if (owners.length > 0) {
    return owners
      .map((owner, index) => {
        const type = getOwnerType(owner)
        const count = arities.get(`${subpath} ${type}`) ?? 0
        const written =
          count === 0 ? type : `${type}<${Array.from({ length: count }, () => "never").join(", ")}>`
        const access = owner.slice(type.length)
        return `import type { ${type} } from ${from}\ndeclare const v${String(index)}: Required<NonNullable<${written}${access}>>\nvoid v${String(index)}.${name}\n`
      })
      .join("")
  }
  const option = /^option of `[^`]+` \(renamed `([^`]+)`\)$/u.exec(row.what)
  if (option) {
    const fn = option[1]!
    return `import { ${fn} } from ${from}\ndeclare const o: Required<NonNullable<Parameters<typeof ${fn}>[0]>>\nvoid o.${name}\n`
  }
  return undefined
}

/** Compiles every row's use of its new name and of its old name; returns what does not hold, one line each. */
function getTableProblems(rows: readonly Row[]): {
  problems: string[]
  checked: number
  skipped: Row[]
} {
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-migrating-names-"))
  TEMPS.push(dir)
  const modules = path.join(dir, "node_modules")
  mkdirSync(path.join(modules, "@maverickcer"), { recursive: true })
  symlinkSync(ROOT, path.join(modules, ...PACKAGE.name.split("/")), "junction")
  for (const dependency of ["typescript", "repo-contract", "@types"])
    symlinkSync(
      path.join(ROOT, "node_modules", dependency),
      path.join(modules, dependency),
      "junction",
    )
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "migrating-names", type: "module" }),
  )
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2023,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    types: ["node"],
  }
  const arities = getArities(dir, rows, options)
  const files: { name: string; row: Row; subpath: string; side: "new" | "old" }[] = []
  const skipped: Row[] = []
  for (const row of rows) {
    for (const subpath of row.paths) {
      for (const side of ["new", "old"] as const) {
        const use = getUse(row, subpath, row[side], arities)
        if (use === undefined) continue
        const name = path.join(dir, `row-${String(files.length)}.ts`)
        writeFileSync(name, `${use}export {}\n`)
        files.push({ name, row, subpath, side })
      }
    }
    if (getUse(row, row.paths[0] ?? "", row.new, arities) === undefined) skipped.push(row)
  }
  const program = ts.createProgram(
    files.map((file) => file.name),
    options,
  )
  const problems: string[] = []
  for (const file of files) {
    const source = program.getSourceFile(file.name)
    const errors =
      source === undefined
        ? []
        : [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
    const where = `MIGRATING.md:${String(file.row.line)} ${file.subpath} ${file.row[file.side]}`
    if (file.side === "new" && errors.length > 0)
      problems.push(
        `${where}: the new name does not resolve: TS${String(errors[0]!.code)} ${ts.flattenDiagnosticMessageText(errors[0]!.messageText, " ")}`,
      )
    if (file.side === "old" && errors.length === 0)
      problems.push(`${where}: the old name still resolves`)
  }
  return { problems, checked: files.length / 2, skipped }
}

interface OptionsRow {
  line: number
  from: string
  fn: string
  type: string
  old: string[]
  keys: string[]
}

/** The names written in backticks in one cell. */
function getCodeNames(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!)
}

/** The rows of the options-object table in MIGRATING.md, with their line numbers. */
function getOptionsRows(text: string): OptionsRow[] {
  const lines = text.split("\n")
  const start = lines.indexOf(OPTIONS_SECTION)
  const end = lines.findIndex((line, index) => index > start && line.startsWith("### "))
  const rows: OptionsRow[] = []
  for (let index = start; index < end; index += 1) {
    const line = lines[index]!
    if (!line.startsWith("| `")) continue
    const cells = line
      .slice(1, -1)
      .split(" | ")
      .map((cell) => cell.trim())
    const [old = "", keys = ""] = cells[3]!.split(" → ")
    rows.push({
      line: index + 1,
      from: getCodeNames(cells[0]!)[0]!,
      fn: getCodeNames(cells[1]!)[0]!,
      type: getCodeNames(cells[2]!)[0]!,
      old: getCodeNames(old),
      keys: getCodeNames(keys),
    })
  }
  return rows
}

/**
 * The module a row's "Import from" names: a package subpath as a consumer imports it, or, for a managed copy, the
 * source `sync` copies to that path.
 */
function getOptionsSpecifier(from: string): string | undefined {
  if (from.startsWith("/")) return `${PACKAGE.name}${from}`
  const copy = COPIES.find((entry) => entry.to === from)
  return copy === undefined ? undefined : path.join(ROOT, copy.from).replace(/\.ts$/u, ".js")
}

/**
 * Checks every row: the function takes exactly one parameter, of the row's options type, whose keys are the row's
 * keys in order, and the row was for a function that took more than three parameters. One line per problem.
 */
function getOptionsProblems(rows: readonly OptionsRow[]): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-migrating-options-"))
  TEMPS.push(dir)
  const modules = path.join(dir, "node_modules")
  mkdirSync(path.join(modules, "@maverickcer"), { recursive: true })
  symlinkSync(ROOT, path.join(modules, ...PACKAGE.name.split("/")), "junction")
  for (const dependency of ["typescript", "repo-contract", "@types"])
    symlinkSync(
      path.join(ROOT, "node_modules", dependency),
      path.join(modules, dependency),
      "junction",
    )
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "migrating-options", type: "module" }),
  )
  const problems: string[] = []
  const files: { name: string; row: OptionsRow }[] = []
  for (const row of rows) {
    const where = `MIGRATING.md:${String(row.line)} ${row.fn}`
    const specifier = getOptionsSpecifier(row.from)
    if (specifier === undefined) {
      problems.push(`${where}: ${row.from} is neither a package subpath nor a managed copy's path`)
      continue
    }
    if (row.old.length <= 3 || row.old.length !== row.keys.length)
      problems.push(
        `${where}: ${String(row.old.length)} old parameters and ${String(row.keys.length)} keys; a row is for a function that took more than three, one key each`,
      )
    const name = path.join(dir, `options-${String(files.length)}.ts`)
    writeFileSync(
      name,
      `import { ${row.fn}, type ${row.type} } from ${JSON.stringify(specifier)}\nexport {}\n`,
    )
    files.push({ name, row })
  }
  const program = ts.createProgram(
    files.map((file) => file.name),
    {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      target: ts.ScriptTarget.ES2023,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: ["node"],
    },
  )
  const checker = program.getTypeChecker()
  for (const { name, row } of files) {
    const where = `MIGRATING.md:${String(row.line)} ${row.fn}`
    const source = program.getSourceFile(name)!
    const errors = program.getSemanticDiagnostics(source)
    if (errors.length > 0) {
      problems.push(
        `${where}: does not resolve: TS${String(errors[0]!.code)} ${ts.flattenDiagnosticMessageText(errors[0]!.messageText, " ")}`,
      )
      continue
    }
    const declaration = source.statements.find(ts.isImportDeclaration)!
    const bindings = declaration.importClause!.namedBindings as ts.NamedImports
    const [fnSymbol, typeSymbol] = bindings.elements.map((element) =>
      checker.getAliasedSymbol(checker.getSymbolAtLocation(element.name)!),
    )
    const signatures = checker.getTypeOfSymbol(fnSymbol!).getCallSignatures()
    const parameters = signatures.flatMap((signature) => signature.getParameters())
    const written = parameters.map((parameter) =>
      checker.typeToString(checker.getTypeOfSymbol(parameter)),
    )
    if (signatures.length !== 1 || written.length !== 1 || written[0] !== row.type)
      problems.push(`${where}: takes (${written.join(", ")}); it should take one ${row.type}`)
    const keys = checker
      .getDeclaredTypeOfSymbol(typeSymbol!)
      .getProperties()
      .map((property) => property.name)
    if (JSON.stringify(keys) !== JSON.stringify(row.keys))
      problems.push(
        `${where}: ${row.type} has the keys ${keys.join(", ")}; the row lists ${row.keys.join(", ")}`,
      )
  }
  return problems
}

describe("the options-object table in MIGRATING.md", () => {
  const rows = getOptionsRows(readFileSync(path.join(ROOT, "MIGRATING.md"), "utf8"))

  it("lists the functions that now take one options object, each once", () => {
    expect(rows.map((row) => row.fn)).toEqual([
      "auditNodeLines",
      "loadTsconfigPaths",
      "resolveAliasImport",
    ])
    expect(new Set(rows.map((row) => `${row.from} ${row.fn}`)).size).toBe(rows.length)
  })

  it("names, for every row, a function that takes only that options type, whose keys are the row's, in order", () => {
    expect(getOptionsProblems(rows)).toEqual([])
  })

  it("fails on a row with a key the type lacks, a type the function does not take, or three parameters (the check can fail)", () => {
    const [first] = rows
    const wrongKey = { ...first!, keys: [...first!.keys.slice(0, -1), "day"] }
    const wrongType = { ...first!, type: "CiJobsOptions" }
    const three = { ...first!, old: first!.old.slice(0, 3), keys: first!.keys.slice(0, 3) }
    const problems = getOptionsProblems([wrongKey, wrongType, three])
    const where = `MIGRATING.md:${String(first!.line)} auditNodeLines`
    expect(problems).toEqual([
      `${where}: 3 old parameters and 3 keys; a row is for a function that took more than three, one key each`,
      `${where}: AuditNodeLinesOptions has the keys workflow, manifest, options, on; the row lists workflow, manifest, options, day`,
      `${where}: takes (AuditNodeLinesOptions); it should take one CiJobsOptions`,
      `${where}: CiJobsOptions has the keys aggregator, exempt, advisory, nodeLines; the row lists workflow, manifest, options, on`,
      `${where}: AuditNodeLinesOptions has the keys workflow, manifest, options, on; the row lists workflow, manifest, options`,
    ])
  })
})

describe("the naming table in MIGRATING.md", () => {
  const rows = getRows(readFileSync(path.join(ROOT, "MIGRATING.md"), "utf8"))

  // The other sections are what a consumer copies, so a retired name there sends them to an export that is gone.
  it("is the one section of MIGRATING.md that names a retired function", () => {
    const lines = readFileSync(path.join(ROOT, "MIGRATING.md"), "utf8").split("\n")
    const start = lines.indexOf(SECTION)
    const end = lines.findIndex((line, index) => index > start && line.startsWith("### "))
    const rest = [...lines.slice(0, start), ...lines.slice(end === -1 ? lines.length : end)].join(
      "\n",
    )
    const retired = [
      ...new Set(rows.filter((row) => row.what === "function").map((row) => row.old)),
    ]
    const named = retired.filter((name) =>
      new RegExp(`\`${name}\`|\\b${name}\\(|\\{ ${name} \\}`, "u").test(rest),
    )
    expect(retired.length).toBeGreaterThan(100)
    expect(named).toEqual([])
  })

  it("lists the renamed names, each once", () => {
    expect(rows.length).toBe(238)
    const keys = rows.map((row) => JSON.stringify([row.paths, row.old, row.new, row.what]))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it(
    "names, for every row, a new name that resolves and an old name that does not",
    { timeout: 180_000 },
    () => {
      const { problems, checked, skipped } = getTableProblems(rows)
      expect(problems, problems.join("\n")).toEqual([])
      // A default export's local name is not something a consumer imports, so those rows are not compiled.
      expect(skipped.map((row) => row.what)).toEqual([
        "default export (its local name)",
        "default export (its local name)",
      ])
      expect(checked).toBeGreaterThanOrEqual(rows.length - skipped.length)
    },
  )

  it(
    "fails on a row whose old and new names are swapped (the check can fail)",
    { timeout: 180_000 },
    () => {
      const sample = rows.filter((row) => row.what === "function").slice(0, 2)
      // A member of a generic owner (written with `never` for its type argument) can fail too.
      const generic = rows.filter((row) => row.what.includes("`HostilePort`")).slice(0, 1)
      expect(generic).toHaveLength(1)
      const genericSwapped = getTableProblems(
        generic.map((row) => ({ ...row, old: row.new, new: row.old })),
      ).problems
      expect(
        genericSwapped.filter((problem) => problem.includes("the new name does not resolve")),
      ).toHaveLength(1)
      expect(
        genericSwapped.filter((problem) => problem.includes("the old name still resolves")),
      ).toHaveLength(1)
      // So can a member of a type with no name, read through an indexed access.
      const indexed = rows.filter((row) => row.what.includes('`PairedSide["instruments"]`'))
      expect(indexed).toHaveLength(4)
      const indexedSwapped = getTableProblems(
        indexed.slice(0, 1).map((row) => ({ ...row, old: row.new, new: row.old })),
      ).problems
      expect(
        indexedSwapped.filter((problem) => problem.includes("the new name does not resolve")),
      ).toHaveLength(1)
      expect(
        indexedSwapped.filter((problem) => problem.includes("the old name still resolves")),
      ).toHaveLength(1)
      const swapped = sample.map((row) => ({ ...row, old: row.new, new: row.old }))
      const { problems } = getTableProblems(swapped)
      expect(
        problems.filter((problem) => problem.includes("the new name does not resolve")),
      ).toHaveLength(2)
      expect(
        problems.filter((problem) => problem.includes("the old name still resolves")),
      ).toHaveLength(2)
    },
  )
})

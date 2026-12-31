// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What a package's public functions accept, read from the API models ApiContract writes (see scan.mjs), so no
// build and no TypeScript is needed.

import { getExportedNames } from "../../skill/facts.mjs"
//
// A function that takes several parameters, or an object with several keys, has several things that can
// change its cost. Each is a path a benchmark must account for. Only `Public` and `Beta` members count, and
// overloads are merged. A function held by a public object (`validators: { range: typeof range }`) is missing
// from the model. It is read from the target's rolled-up `.d.ts` instead. Wrapped (`Readonly<...>`),
// aliased and inherited object types are followed. A scalar, union, function or foreign type has no keys.
//
// A model is what api-extractor writes from code that compiled, so its shape is trusted as it is. Nothing
// here guards against a file that is not one.

const WRAPPERS = /^(?:Readonly|Partial|Required)<([\s\S]*)>$/
const GENERIC = /^([A-Za-z_$][\w$]*)<[\s\S]*>$/
const LITERAL = /^\{[\s\S]*\}$/
const MEMBER_KEY = /^\s*(?:readonly\s+)?["']?([\w$-]+)/
/** A reference into a package (`repo-contract!Cache_2:interface`): the package and the local name. A global has none. */
const PACKAGE_REFERENCE = /^([^!]+)!([\w$]+)(?::|$)/

/**
 * @param {{ excerptTokens: { kind?: string, text: string, canonicalReference?: string }[] }} member
 * @param {{ startIndex: number, endIndex: number }} range
 * @param {Set<string>} [owners] - the packages whose references are rewritten; every package when left out.
 * @returns {string} the text of a token range with each reference into an owner written as the local name it
 *   resolves to. The model's text keeps the source name (`Cache`), while API Extractor declares a local that collides
 *   with a global under another (`Cache_2`), so only the reference finds its declaration. A reference into another
 *   package keeps its text, so it never reads as a local of the same name.
 */
function getLocalTextOf(member, range, owners) {
  return member.excerptTokens
    .slice(range.startIndex, range.endIndex)
    .map((token) => {
      // Only a token that is a reference has one.
      const reference = PACKAGE_REFERENCE.exec(String(token.canonicalReference))
      return reference !== null && (owners === undefined || owners.has(String(reference[1])))
        ? String(reference[2])
        : token.text
    })
    .join("")
}

/**
 * @param {string} literal - the text of an object type, braces included.
 * @returns {string[]} its top-level keys, in order. A member that is not a named one (an index or call signature) has none.
 */
export function getLiteralKeys(literal) {
  const body = literal
    .trim()
    .slice(1, -1)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
  const keys = []
  let depth = 0
  let start = 0
  const take = (end) => {
    const key = MEMBER_KEY.exec(body.slice(start, end))
    if (key !== null) keys.push(key[1])
    start = end + 1
  }
  for (const [index, char] of [...body].entries()) {
    if ("{[(<".includes(char)) depth += 1
    else if ("}])".includes(char)) depth -= 1
    else if (char === ">" && body[index - 1] !== "=") depth -= 1
    else if (depth === 0 && ";,\n".includes(char)) take(index)
  }
  take(body.length)
  return keys
}

/**
 * @param {string} type - a parameter's type text.
 * @param {Map<string, object>} declared - the package's interfaces and type aliases, by the name they are declared under.
 * @param {Set<string>} [owners] - the packages `declared` comes from, whose references resolve to it.
 * @returns {string[]} the keys of an object type, or none for anything else (a scalar, a union, a function, a type from elsewhere).
 */
export function getKeysOf(type, declared, owners) {
  const text = type.trim()
  const wrapped = WRAPPERS.exec(text)
  if (wrapped !== null) return getKeysOf(wrapped[1], declared, owners)
  if (LITERAL.test(text)) return getLiteralKeys(text)
  // A generic type is followed by its own name: its arguments are what it is applied to, not its keys.
  const found = declared.get(GENERIC.exec(text)?.[1] ?? text)
  if (found === undefined) return []
  if (found.kind === "TypeAlias") {
    return getKeysOf(
      found.typeText ?? getLocalTextOf(found, found.typeTokenRange, owners),
      declared,
      owners,
    )
  }
  // Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder string has no name, so it adds no key.
  const own = (found.members ?? [])
    .filter((member) => member.name !== undefined)
    .map((member) => member.name)
  // Stryker disable ArrayDeclaration: equivalent -- a placeholder string has no token range, so it reads as an empty type with no keys.
  const bases =
    found.extendsTexts ??
    (found.extendsTokenRanges ?? []).map((range) => getLocalTextOf(found, range, owners))
  // Stryker restore ArrayDeclaration
  const inherited = bases.flatMap((base) => getKeysOf(base, declared, owners))
  return [...new Set([...inherited, ...own])]
}

/**
 * @param {string} text - source text.
 * @param {number} open - the index of an opening bracket in it.
 * @returns {number} the index of its closing bracket.
 */
function getClosingOf(text, open) {
  let depth = 0
  for (const [offset, char] of [...text.slice(open)].entries()) {
    if ("([{<".includes(char)) depth += 1
    else if (")]}".includes(char)) depth -= 1
    else if (char === ">" && text[open + offset - 1] !== "=") depth -= 1
    if (depth === 0) return open + offset
  }
  return text.length
}

/**
 * @param {string} list - the text between a function's parentheses.
 * @returns {{ name: string, type: string }[]} its parameters, a rest parameter by its own name.
 */
export function getParametersOf(list) {
  const parameters = []
  let depth = 0
  let start = 0
  const take = (end) => {
    const parameter = /^\s*(?:\.\.\.)?([\w$]+)\??\s*:\s*([\s\S]*)/.exec(list.slice(start, end))
    if (parameter !== null) parameters.push({ name: parameter[1], type: parameter[2] })
    start = end + 1
  }
  for (const [index, char] of [...list].entries()) {
    if ("([{<".includes(char)) depth += 1
    else if (")]}".includes(char)) depth -= 1
    else if (char === ">" && list[index - 1] !== "=") depth -= 1
    else if (char === "," && depth === 0) take(index)
  }
  take(list.length)
  return parameters
}

/**
 * @param {string[]} declarations - the text of each entry point's rolled-up `.d.ts`.
 * @returns {Map<string, { name: string, type: string }[]>} the parameters of every function it declares, exported or
 *   not, by the name it is declared under.
 */
function getDeclaredFunctions(declarations) {
  const functions = new Map()
  for (const text of declarations) {
    for (const match of text.matchAll(/^(?:export )?declare function ([\w$]+)\s*(?=[<(])/gm)) {
      const start = match.index + match[0].length
      const open = text[start] === "<" ? text.indexOf("(", getClosingOf(text, start)) : start
      functions.set(match[1], getParametersOf(text.slice(open + 1, getClosingOf(text, open))))
    }
  }
  return functions
}

/**
 * @param {string[]} declarations - each entry point's rolled-up `.d.ts`.
 * @returns {Map<string, object>} every interface and type alias it declares, exported or not (a function's options
 *   type often is not), in the shape {@link getKeysOf} reads.
 */
function getDeclaredTypes(declarations) {
  const types = new Map()
  for (const text of declarations) {
    for (const match of text.matchAll(
      /^(?:export )?declare (interface|type) ([\w$]+)\s*(?=[<={]|extends\b)/gm,
    )) {
      const [, kind, name] = match
      let at = match.index + match[0].length
      if (text[at] === "<") at = getClosingOf(text, at) + 1
      if (kind === "type") {
        const end = text.indexOf(";\n", at)
        types.set(name, {
          kind: "TypeAlias",
          name,
          typeText: text.slice(text.indexOf("=", at) + 1, end),
        })
        continue
      }
      const open = text.indexOf("{", at)
      const head = text.slice(at, open).trim()
      // Stryker disable next-line StringLiteral,ArrayDeclaration: equivalent -- with no `extends` the text is empty, and a placeholder base names no declared type.
      const bases = head.startsWith("extends") ? head.slice("extends".length).split(",") : []
      const keys = getLiteralKeys(text.slice(open, getClosingOf(text, open) + 1))
      types.set(name, {
        name,
        members: keys.map((key) => ({ name: key })),
        extendsTexts: bases,
      })
    }
  }
  return types
}

/**
 * @param {object[]} packages - parsed API models (`current.api.json` or `baseline.api.json`) whose types resolve
 *   against each other; {@link getSignaturesOfTargets} passes one target's.
 * @param {string[]} [declarations] - the matching rolled-up `.d.ts` (`current.d.ts` or `baseline.d.ts`). It also
 *   declares the functions a public object holds (`export const validators: { range: typeof range }`), which the
 *   model leaves out.
 * @returns {Map<string, { paths: string[], multiInput: boolean }>} every public function by name (a function held by
 *   a public object is `object.member`): the things that have to be accounted for (a parameter, or each key of an
 *   object parameter that has several), and whether there is more than one of them. Overloads are merged.
 */
// Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder string declares no function and no type.
export function getSignaturesOf(packages, declarations = []) {
  const members = packages.flatMap((pkg) => pkg.members.flatMap((entry) => entry.members))
  const owners = new Set(packages.map((pkg) => String(pkg.name)))
  const declared = new Map([
    ...getDeclaredTypes(declarations),
    ...members
      .filter((member) => ["Interface", "TypeAlias"].includes(member.kind))
      .map((member) => [member.name, member]),
  ])
  const signatures = new Map()
  /** Every thing to account for in a function's parameters: each parameter, or each key of an object that has several. */
  const getPathsOf = (parameters) => [
    ...new Set(
      parameters.flatMap((parameter) => {
        const keys = getKeysOf(parameter.type, declared, owners)
        return keys.length > 1 ? keys.map((key) => `${parameter.name}.${key}`) : [parameter.name]
      }),
    ),
  ]
  const getIsPublic = (member) => ["Public", "Beta"].includes(member.releaseTag)
  // A renamed local (`fetch_2`) is listed under the name it is exported as, which a benchmark's accounting uses.
  const exported = new Map(declarations.flatMap((text) => [...getExportedNames(text)]))
  const getNameOf = (member) => exported.get(member.name) ?? member.name
  for (const member of members) {
    if (member.kind !== "Function" || !getIsPublic(member)) continue
    const overload = getPathsOf(
      member.parameters.map((parameter) => ({
        name: parameter.parameterName,
        type: getLocalTextOf(member, parameter.parameterTypeTokenRange, owners),
      })),
    )
    const name = getNameOf(member)
    const paths = [...new Set([...(signatures.get(name)?.paths ?? []), ...overload])]
    signatures.set(name, { paths, multiInput: paths.length > 1 })
  }
  const functions = getDeclaredFunctions(declarations)
  for (const member of members) {
    if (member.kind !== "Variable" || !getIsPublic(member)) continue
    const type = getLocalTextOf(member, member.variableTypeTokenRange, owners)
    for (const [, key, name] of type.matchAll(/([\w$]+):\s*typeof\s+([\w$]+)/g)) {
      const parameters = functions.get(name)
      if (parameters === undefined) continue
      const paths = getPathsOf(parameters)
      signatures.set(`${getNameOf(member)}.${key}`, { paths, multiInput: paths.length > 1 })
    }
  }
  return signatures
}

/**
 * @param {{ model: object, declaration?: string }[]} targets - each target's API model and rolled-up `.d.ts`.
 * @returns {Map<string, { paths: string[], multiInput: boolean }>} what {@link getSignaturesOf} returns, over every
 *   target. A function's types are resolved in its own target only, since two targets may each declare an `Options`.
 *   A function two targets both export is merged, as overloads are.
 */
export function getSignaturesOfTargets(targets) {
  const merged = new Map()
  for (const { model, declaration } of targets) {
    const own = getSignaturesOf([model], declaration === undefined ? undefined : [declaration])
    for (const [name, { paths }] of own) {
      const all = [...new Set([...(merged.get(name)?.paths ?? []), ...paths])]
      merged.set(name, { paths: all, multiInput: all.length > 1 })
    }
  }
  return merged
}

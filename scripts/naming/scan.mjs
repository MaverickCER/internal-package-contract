// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `Naming` scan (checks/naming.ts): every function's name starts with a verb, a PascalCase function is a React
// component in a .tsx or .jsx file, a module-level const is SCREAMING_SNAKE_CASE, and no function takes more than
// three parameters. The rules and the names a platform calls are in docs/naming.md; the verbs in ./verbs.txt.
//
// A function is a function declaration, a function or arrow held by a variable, a class method, and a method
// signature or a function-typed property signature on an interface or a type literal. Object-literal keys are not
// checked, since an outside schema may expect them; getters, setters and constructors neither. An anonymous function
// gets only the parameter rule. A Storybook story or meta in a *.stories.* file, and a binding typed as a React
// component, keep their PascalCase names. Each file is parsed with the package's own TypeScript, so a name in a string or a
// comment is never read. The files are the TypeScript and JavaScript files git tracks or would track, examples, tests,
// scripts, the template and hand-written declaration files (.d.ts, .d.mts, .d.cts) included; fixtures, node_modules,
// dist, coverage, reports, generated docs and the API baselines under .repo-contract/api-contract/ are left out.

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { getIsExcludedSourcePath } from "../source-exclusions.mjs"

/** The verb list, one word per line after a `#` header. */
export const VERBS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "verbs.txt")

/**
 * Names a platform or standard calls by name, so they keep that name. docs/naming.md gives each its source.
 * `on` + an uppercase letter is exempt by shape on a property or method signature (an event prop), not listed here.
 */
export const PLATFORM_NAMES = new Set([
  // Cloudflare Workers handlers and Durable Object callbacks.
  "fetch",
  "scheduled",
  "queue",
  "alarm",
  "webSocketMessage",
  "webSocketClose",
  "webSocketError",
  // Custom elements.
  "connectedCallback",
  "disconnectedCallback",
  "adoptedCallback",
  "attributeChangedCallback",
  "observedAttributes",
  // ECMAScript: JSON.stringify, thenables and conversion.
  "toJSON",
  "then",
  "toString",
  "valueOf",
  // React class components.
  "render",
  "componentDidMount",
  "componentDidUpdate",
  "componentWillUnmount",
  "componentDidCatch",
  "getDerivedStateFromError",
  "shouldComponentUpdate",
  // Vitest global setup files.
  "setup",
  "teardown",
])

/**
 * node:fs names (https://nodejs.org/api/fs.html) IPC's managed build-fs adapter mirrors, built in for that file only:
 * its source in IPC and its managed copy in a package (scripts/managed-files/inspect.mjs). A package's own port that
 * mirrors node:fs lists the names in package.json `"internal-package-contract"."naming"."platformNames"`.
 */
export const MANAGED_FS_NAMES = new Set([
  "mkdir",
  "readdir",
  "stat",
  "realpath",
  "isDirectory",
  "isFile",
])
export const MANAGED_FS_FILES = new Set(["runtime/build-fs.ts", "src/_ipc/build-fs.ts"])

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"])
// Generated output, declarations included: build folders, generated docs, built Storybook (its default output folder,
// `outputDir || "./storybook-static"` in storybook's dist/bin/core.js, and the docs/storybook/ a package publishes),
// and the API baselines ApiContract writes. Fixed here, never configurable, so no package can hide its own source.
const EXCLUDED_PREFIXES = [
  "node_modules/",
  "dist/",
  "build/",
  "coverage/",
  "reports/",
  "docs/api/",
  "docs/api-report/",
  "docs/storybook/",
  "storybook-static/",
  ".repo-contract/api-contract/",
]
const SCREAMING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u
const PASCAL = /^[A-Z][A-Za-z0-9]*$/u
const EVENT_PROP = /^on[A-Z]/u
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u
const FIRST_WORD = /^[#_$]*([a-z]+)/u
const LEADING_MARKS = /^[#_$]*/u
const HTTPS_LINK = /^https:\/\/\S+$/u
/** Folders the walk of a folder that is not a git repository does not enter. */
const SKIPPED_FOLDERS = new Set(["node_modules", ".git"])
const COMPONENT_FILE = /\.[jt]sx$/u
const DECLARATION_FILE = /\.d\.[cm]?ts$/u
const STORY_FILE = /\.stories\.[cm]?[jt]sx?$/u
/** Storybook CSF types: https://storybook.js.org/docs/api/csf */
const STORY_TYPES = new Set(["Meta", "StoryObj", "Story", "StoryFn"])
/** React component types: JSX renders only capitalised names, https://react.dev/learn/your-first-component */
const COMPONENT_TYPES = new Set(["ComponentType", "FC", "FunctionComponent", "ExoticComponent"])
const ELEMENT_TYPES = new Set(["ReactNode", "Element"])
export const MAX_PARAMETERS = 3

/**
 * @param {string} text - the verb list file.
 * @returns {Set<string>} its words.
 */
export function readVerbs(text) {
  return new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#")),
  )
}

/** The WordNet verb lemmas a package's own verb must be one of. */
export const DICTIONARY_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "wordnet-verbs.txt",
)

/** The settings of package.json `"internal-package-contract"."naming"`. */
const NAMING_SETTINGS = new Set(["verbs", "platformNames", "componentTypes", "platformMembers"])

/** @param {unknown} value @returns {boolean} whether it is a name JavaScript can declare. */
const getIsIdentifier = (value) => typeof value === "string" && IDENTIFIER.test(value)
/** @param {unknown} value @returns {boolean} whether it is an https link. */
const getIsLink = (value) => typeof value === "string" && HTTPS_LINK.test(value)
/** @param {unknown} value @returns {boolean} whether it is text that is not blank. */
const getIsReason = (value) => typeof value === "string" && value.trim() !== ""

/**
 * Reads package.json `"internal-package-contract"."naming"`: `verbs`, more words a name may start with, each
 * `{ name, reason }` with a verb in the dictionary; and `platformNames`, names a platform calls that the package mirrors, each `{ name, source }` with
 * the platform's https doc link; and `componentTypes`, element types a package's components return when React comes
 * from the app, each `{ name, reason }`, a type the package itself declares; and `platformMembers`, members an
 * outside shape names, each `{ owner, member, source, file? }`, matched only on that owner's own members (an
 * interface's or type alias's signatures, or a named class's methods, static included).
 * @param {Record<string, unknown>} manifest - package.json.
 * @param {ReadonlySet<string>} dictionary - from {@link DICTIONARY_FILE}.
 * @returns {{ verbs: string[], platformNames: string[], componentTypes: string[], platformMembers: PlatformMember[], errors: string[] }} the additions,
 *   and what is wrong with them.
 */
export function readNamingConfig(manifest, dictionary) {
  const where = 'package.json "internal-package-contract"."naming"'
  // The options block itself is checked first, by scripts/contract-options.mjs.
  const naming = /** @type {any} */ (manifest)["internal-package-contract"]?.["naming"]
  /** @type {string[]} */
  const errors = []
  if (naming === undefined)
    return { verbs: [], platformNames: [], componentTypes: [], platformMembers: [], errors }
  if (naming === null || typeof naming !== "object" || Array.isArray(naming))
    return {
      verbs: [],
      platformNames: [],
      componentTypes: [],
      platformMembers: [],
      errors: [`${where} is not an object. Write { "verbs": [...], "platformNames": [...] }.`],
    }
  for (const key of Object.keys(naming))
    if (!NAMING_SETTINGS.has(key))
      errors.push(
        `${where}.${key} is not a setting. Use verbs, platformNames, componentTypes or platformMembers, or remove it.`,
      )
  /**
   * @param {string} setting - the setting's name.
   * @param {string} shape - what one entry holds, for the message.
   * @param {(entry: any) => { text: string, about?: string } | undefined} findProblem - what is wrong with an entry, read
   *   as an object, and the part of it the message names when that is not the whole entry.
   * @returns {any[]} the setting's entries that have no problem; each problem is added to `errors`.
   */
  const readEntries = (setting, shape, findProblem) => {
    const list = naming[setting] === undefined ? [] : naming[setting]
    if (!Array.isArray(list)) {
      errors.push(`${where}.${setting} is not a list. Write a list of ${shape} entries.`)
      return []
    }
    return list.filter((entry) => {
      // Object() gives an entry that is null, a number or text no fields, so it fails as one that names nothing.
      const problem = findProblem(Object(entry))
      if (problem !== undefined)
        errors.push(
          `${where}.${setting}: ${JSON.stringify(problem.about ?? entry)} ${problem.text} Fix the entry or remove it.`,
        )
      return problem === undefined
    })
  }
  const verbList = readEntries("verbs", '{ "name", "reason" }', ({ name, reason }) => {
    if (typeof name !== "string" || !getIsReason(reason))
      return {
        text: 'needs a "name" (the verb) and a "reason" (why the package\'s names start with it).',
      }
    return dictionary.has(name)
      ? undefined
      : {
          about: name,
          text: "is not the base form of a verb in WordNet 3.1 (scripts/naming/wordnet-verbs.txt), so no function name may start with it.",
        }
  })
  const nameList = readEntries("platformNames", '{ "name", "source" }', ({ name, source }) =>
    getIsIdentifier(name) && getIsLink(source)
      ? undefined
      : {
          text: 'needs a "name" (an identifier) and a "source" (the https link to the platform\'s docs that name it).',
        },
  )
  const typeList = readEntries("componentTypes", '{ "name", "reason" }', ({ name, reason }) =>
    getIsIdentifier(name) && getIsReason(reason)
      ? undefined
      : {
          text: 'needs a "name" (a type the package declares) and a "reason" (why its functions are components).',
        },
  )
  const memberList = readEntries(
    "platformMembers",
    '{ "owner", "member", "source", "file"? }',
    ({ owner, member, source, file }) =>
      getIsIdentifier(owner) &&
      getIsIdentifier(member) &&
      getIsLink(source) &&
      (file === undefined || getIsReason(file))
        ? undefined
        : {
            text: 'needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file".',
          },
  )
  return {
    verbs: verbList.map(({ name }) => name),
    platformNames: nameList.map(({ name }) => name),
    componentTypes: typeList.map(({ name }) => name),
    platformMembers: memberList.map(({ owner, member, source, file }) =>
      file === undefined ? { owner, member, source } : { owner, member, source, file },
    ),
    errors,
  }
}

/**
 * @typedef {object} PlatformMember - a member a package names as an outside shape names it, so the rules skip it.
 * @property {string} owner - the interface, type alias or class (a declaration or a named class expression) that
 *   declares the member.
 * @property {string} member - the member's name.
 * @property {string} source - the https link to the docs that name the member.
 * @property {string} [file] - when given, the entry matches the owner in this repository-relative file only.
 */

/**
 * @typedef {object} NamingFinding
 * @property {string} id - `naming:<kind>:<file>:<name>`, the id a record for it carries.
 * @property {"verb" | "pascal" | "const" | "params"} kind - the rule it breaks.
 * @property {string} file - repository-relative, with `/`.
 * @property {number} line - 1-based.
 * @property {string} name - the name, or `(anonymous)`.
 * @property {string} message - what is wrong and what to write instead.
 */

/**
 * @param {string} name - a camelCase name.
 * @returns {string} its first word: the leading lowercase run after any `#`, `_` or `$`; `undefined`, which is no
 *   verb, when it has none.
 */
function getFirstWord(name) {
  return String(FIRST_WORD.exec(name)?.[1])
}

/**
 * @param {string} name - a name whose first word is not a verb.
 * @returns {string} the message, with the fix.
 */
function describeVerbProblem(name) {
  const first = getFirstWord(name)
  const rest = name.replace(LEADING_MARKS, "")
  if (first === "is" || first === "has")
    return `${name}: a function name starts with a verb; \`${first}\` is not one, so write get${rest.charAt(0).toUpperCase()}${rest.slice(1)}.`
  if (first === "on" || first === "off" || first === "unsubscribe")
    return `${name}: a function name starts with a verb; for an event, name it subscribeX and return the function that ends the subscription.`
  return `${name}: a function name starts with a verb (get, find, create, ...): get${rest.charAt(0).toUpperCase()}${rest.slice(1)}, for example. The verbs are in scripts/naming/verbs.txt, and a package adds its own in package.json "internal-package-contract"."naming"."verbs".`
}

/**
 * @param {typeof import("typescript")} ts - the package's TypeScript.
 * @param {import("typescript").ObjectLiteralElementLike} member - one member of an object literal.
 * @returns {string | undefined} its name, for a method, a property or a shorthand property named by an identifier or
 *   by a string that is one; otherwise undefined.
 */
function getLiteralMemberName(ts, member) {
  if (
    !ts.isMethodDeclaration(member) &&
    !ts.isPropertyAssignment(member) &&
    !ts.isShorthandPropertyAssignment(member)
  )
    return undefined
  const name = member.name
  if (ts.isIdentifier(name)) return name.text
  return ts.isStringLiteral(name) && IDENTIFIER.test(name.text) ? name.text : undefined
}

/**
 * One file read through a program of its own, for a scan given no repository: only what the file declares
 * resolves, so a member of an imported type is judged by its own name.
 * @param {typeof import("typescript")} ts - the package's TypeScript.
 * @param {string} file - repository-relative.
 * @param {string} text - its source.
 * @returns {{ source: import("typescript").SourceFile, checker: import("typescript").TypeChecker }} the file and a checker.
 */
function createSingleFileSource(ts, file, text) {
  const name = `/${file}`
  const options = {
    allowJs: true,
    target: ts.ScriptTarget.Latest,
    // With these two the program asks for no other file, neither TypeScript's library nor an import.
    noLib: true,
    noResolve: true,
  }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = (fileName, version) => ts.createSourceFile(fileName, text, version)
  const program = ts.createProgram([name], options, host)
  return {
    source: /** @type {import("typescript").SourceFile} */ (program.getSourceFile(name)),
    checker: program.getTypeChecker(),
  }
}

/**
 * The repository's files as one program, so a class member resolves on a type imported from another file or a
 * dependency. Nothing is type-checked: the checker answers only what the scan asks.
 * @param {typeof import("typescript")} ts - the package's TypeScript.
 * @param {string} cwd - the repository.
 * @param {readonly string[]} files - repository-relative.
 * @returns {import("typescript").Program} the program.
 */
function createRepositoryProgram(ts, cwd, files) {
  const options = {
    allowJs: true,
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
  }
  return ts.createProgram(
    files.map((file) => path.join(cwd, file)),
    options,
  )
}

/**
 * @typedef {object} TypeFacts - what the scanned files say about type names, to resolve `componentTypes`.
 * @property {Map<string, "resolved" | "opaque" | { alias: string }>} declared - each interface, type or class the files
 *   declare: `"opaque"` for `unknown` or `any`, the other name for an alias of one, else `"resolved"`.
 * @property {Map<string, string>} imported - each name a file imports, with the module it comes from.
 */

/**
 * @param {{ file: string, text?: string, ts: typeof import("typescript"), verbs: ReadonlySet<string>, platformNames: ReadonlySet<string>, componentTypes?: ReadonlySet<string>, typeFacts?: TypeFacts, platformMembers?: readonly PlatformMember[], matchedPlatformMembers?: Set<PlatformMember>, getTypedSource?: () => { source: import("typescript").SourceFile, checker: import("typescript").TypeChecker } }} input -
 *   one file, the package's TypeScript, the verbs, the names a platform calls, the package's own component types,
 *   the facts to collect about type names, the members an outside shape names, the set each entry that matched is
 *   added to, and the file read through the repository's program (without it, `text` is read through a program of
 *   its own).
 * @returns {NamingFinding[]} every rule the file breaks, in source order.
 */
export function scanNamingSource({
  file,
  text,
  ts,
  verbs,
  platformNames,
  componentTypes = new Set(),
  typeFacts,
  platformMembers,
  matchedPlatformMembers,
  getTypedSource = () => createSingleFileSource(ts, file, text),
}) {
  // Members need types: whether a value can be called, and whether another type declares the member.
  const { source, checker } = getTypedSource()
  const isComponentFile = COMPONENT_FILE.test(file)
  const isStoryFile = STORY_FILE.test(file)
  const isDeclarationFile = DECLARATION_FILE.test(file)
  const isManagedFs = MANAGED_FS_FILES.has(file)
  /** @param {import("typescript").TypeNode | undefined} type @returns {string} the referenced type's last name. */
  const getReferenceName = (type) => {
    if (type === undefined || !ts.isTypeReferenceNode(type)) return ""
    return ts.isIdentifier(type.typeName) ? type.typeName.text : type.typeName.right.text
  }
  /**
   * An element type (`ReactNode`, `JSX.Element`, or one the package lists), or a union of them with `null` and
   * `undefined`: a component may render nothing (https://react.dev/learn/conditional-rendering).
   * @param {import("typescript").TypeNode} type - a declared return type.
   * @returns {boolean} whether a function returning it is a component.
   */
  const getIsElementType = (type) => {
    let current = type
    while (ts.isParenthesizedTypeNode(current)) current = current.type
    if (ts.isUnionTypeNode(current)) {
      const rest = current.types.filter(
        (member) =>
          !(ts.isLiteralTypeNode(member) && member.literal.kind === ts.SyntaxKind.NullKeyword) &&
          member.kind !== ts.SyntaxKind.UndefinedKeyword,
      )
      return rest.length > 0 && rest.every((member) => getIsElementType(member))
    }
    const name = getReferenceName(current)
    return ELEMENT_TYPES.has(name) || componentTypes.has(name)
  }
  /** @param {import("typescript").TypeNode | undefined} type @returns {boolean} whether it is a React component type. */
  const getIsComponentType = (type) =>
    type !== undefined &&
    (COMPONENT_TYPES.has(getReferenceName(type)) ||
      (ts.isFunctionTypeNode(type) && getIsElementType(type.type)))
  /** A function whose declared return type is an element type is a component. */
  const getReturnsElement = (fn) => fn.type !== undefined && getIsElementType(fn.type)
  /** @param {import("typescript").VariableDeclaration} node @returns {boolean} whether it is a CSF story or meta. */
  const getIsStory = (node) => {
    if (!isStoryFile) return false
    return [node.type, node.initializer?.type].some((type) =>
      STORY_TYPES.has(getReferenceName(type)),
    )
  }
  /** @type {NamingFinding[]} */
  const findings = []
  // The repository's root, read off the program's name for this file, so a finding can name another file.
  const programRoot = source.fileName.slice(0, -file.length)
  const report = (node, ruleKind, name, message) => {
    const at = node.getSourceFile()
    const where = path.relative(programRoot, at.fileName).split(path.sep).join("/")
    const line = at.getLineAndCharacterOfPosition(node.getStart(at)).line + 1
    findings.push({
      id: `naming:${ruleKind}:${where}:${name}`,
      kind: ruleKind,
      file: where,
      line,
      name,
      message,
    })
  }
  const countParameters = (fn) =>
    fn.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this")).length
  const checkParameters = (node, name, fn) => {
    const count = countParameters(fn)
    if (count <= MAX_PARAMETERS) return
    const owner = getOwnerName(node)
    const outside =
      owner === ""
        ? ""
        : ` If an outside API defines this member and its arguments, add a platformMembers entry for ${owner}.`
    report(
      node,
      "params",
      name,
      `${name}: ${String(count)} parameters; pass more than ${String(MAX_PARAMETERS)} as one options object.${outside}`,
    )
  }
  /**
   * @param {import("typescript").Node} node - where a function is named.
   * @returns {string} the interface, type alias or class that declares it as a member (a class declaration or a named
   *   class expression), or "" for a type literal or class with no name of its own, and for a function that is no member.
   */
  const getOwnerName = (node) => {
    const owner = ts.isTypeLiteralNode(node.parent) ? node.parent.parent : node.parent
    return ts.isInterfaceDeclaration(owner) || ts.isTypeAliasDeclaration(owner) || getIsClass(owner)
      ? (owner.name?.text ?? "")
      : ""
  }
  /** @returns {boolean} whether a platformMembers entry names this member of its owner; a match is recorded. */
  const getIsPlatformMember = (node, name) => {
    const owner = getOwnerName(node)
    if (owner === "") return false
    const entry = platformMembers?.find(
      (candidate) =>
        candidate.owner === owner &&
        candidate.member === name &&
        (candidate.file === undefined || candidate.file === file),
    )
    if (entry === undefined) return false
    matchedPlatformMembers?.add(entry)
    return true
  }
  const checkName = (node, name, suffix = "") => {
    const isSignature = ts.isPropertySignature(node) || ts.isMethodSignature(node)
    const isPrivate = name.startsWith("#")
    const bare = isPrivate ? name.slice(1) : name
    if (ts.isPropertyDeclaration(node) && EVENT_PROP.test(bare)) {
      report(
        node,
        "verb",
        name,
        `${name}: a handler the class defines starts with a verb: handle${bare.slice(2)}${isPrivate ? ` (#handle${bare.slice(2)})` : ""}. onX is for a prop a caller passes.`,
      )
      return
    }
    if (
      platformNames.has(name) ||
      (isSignature && EVENT_PROP.test(name)) ||
      (isManagedFs && MANAGED_FS_NAMES.has(name))
    )
      return
    if (PASCAL.test(name)) {
      if (!isComponentFile)
        report(
          node,
          "pascal",
          name,
          `${name}: PascalCase is for a React component, which lives in a .tsx or .jsx file; start the name with a verb.${suffix}`,
        )
      return
    }
    if (verbs.has(getFirstWord(name))) return
    // A member of a type with no name (in a cast, an inline parameter type or a nested property type) never matches
    // a platformMembers entry: naming the type first gives the entry an owner and the reviewer a shape to read.
    const unnamed =
      isSignature && getOwnerName(node) === ""
        ? " If an outside shape names it, name the type (type X = { ... }), then add a platformMembers entry for X."
        : ""
    report(node, "verb", name, `${describeVerbProblem(name)}${unnamed}${suffix}`)
  }
  /**
   * @param {import("typescript").Node} node - a class member.
   * @param {string} name - its name.
   * @returns {boolean} whether a type the class implements or extends declares a member of that name; that
   *   declaration carries the verdict: judged where it is declared in the package, or fixed by the outside code.
   */
  const getIsInheritedMember = (node, name) => {
    const owner = node.parent
    if (!getIsClass(owner)) return false
    const isStatic = (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0
    for (const clause of owner.heritageClauses ?? []) {
      const isExtends = clause.token === ts.SyntaxKind.ExtendsKeyword
      if (isStatic && !isExtends) continue
      for (const heritage of clause.types) {
        const type = isStatic
          ? checker.getTypeAtLocation(heritage.expression)
          : checker.getTypeAtLocation(heritage)
        if (type.getProperty(name) !== undefined) return true
      }
    }
    return false
  }
  const getIsClass = (node) => ts.isClassDeclaration(node) || ts.isClassExpression(node)
  /**
   * @param {import("typescript").Node} node - where the function is named.
   * @param {string} name - its name.
   * @param {import("typescript").SignatureDeclarationBase | undefined} fn - its parameters, when written here.
   */
  const checkFunction = (node, name, fn) => {
    if (getIsInheritedMember(node, name) || getIsPlatformMember(node, name)) return
    checkName(node, name)
    if (fn !== undefined) checkParameters(node, name, fn)
  }
  /** @param {import("typescript").PropertyDeclaration} node - a class property: checked when it holds a function. */
  const checkClassProperty = (node) => {
    const name = node.name.text
    const value = unwrap(node.initializer)
    if (getIsFunctionValue(value)) return checkFunction(node, name, value)
    if (value === undefined) {
      const type = getFunctionType(node.type)
      if (type !== undefined) checkFunction(node, name, type)
      return
    }
    if (getIsCallable(checker.getTypeAtLocation(value))) checkFunction(node, name, undefined)
  }
  /** @param {import("typescript").Type} type @returns {boolean} whether it can be called, once it is not null or undefined. */
  const getIsCallable = (type) => checker.getNonNullableType(type).getCallSignatures().length > 0
  /** @param {import("typescript").Node} node @returns {boolean} whether it only wraps an expression: parentheses or a type. */
  const getIsWrapper = (node) =>
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  const unwrap = (expression) => {
    let current = expression
    while (current !== undefined && getIsWrapper(current)) current = current.expression
    return current
  }
  /**
   * @param {import("typescript").TypeNode | undefined} type - a declared type.
   * @returns {import("typescript").FunctionTypeNode | undefined} the function type it is, also inside parentheses or
   *   joined only with `undefined` or `null` (`(() => void) | undefined`).
   */
  const getFunctionType = (type) => {
    let current = type
    while (current !== undefined && ts.isParenthesizedTypeNode(current)) current = current.type
    if (current === undefined) return undefined
    if (ts.isFunctionTypeNode(current)) return current
    if (!ts.isUnionTypeNode(current)) return undefined
    const rest = current.types.filter(
      (member) =>
        member.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isLiteralTypeNode(member) && member.literal.kind === ts.SyntaxKind.NullKeyword),
    )
    return rest.length === 1 ? getFunctionType(rest[0]) : undefined
  }
  const getIsFunctionValue = (expression) =>
    expression !== undefined &&
    (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression))
  /**
   * @param {import("typescript").Type} type - a declared type.
   * @returns {import("typescript").Type[]} the types it is made of: a type parameter read through its constraint, and a
   *   union or an intersection split.
   */
  const listDeclaredParts = (type) => {
    const read = checker.getBaseConstraintOfType(type) ?? type
    return read.isUnionOrIntersection() ? read.types.flatMap(listDeclaredParts) : [read]
  }
  /**
   * @param {import("typescript").Type} type - a declared type.
   * @param {string} name - a member name.
   * @returns {import("typescript").Type | undefined} the declared type of that member in the first part that
   *   declares it, by name or else by a string index signature.
   */
  const getMemberType = (type, name) => {
    const parts = listDeclaredParts(type)
    const property = parts
      .map((part) => checker.getPropertyOfType(part, name))
      .find((found) => found !== undefined)
    if (property !== undefined) return checker.getTypeOfSymbol(property)
    return parts
      .map((part) => checker.getIndexTypeOfType(part, ts.IndexKind.String))
      .find((found) => found !== undefined)
  }
  /**
   * The type an object literal's place declares, read from the declaration and not from what a generic call infers
   * from the literal: a call's resolved signature's declared parameter, followed down the key path of literals inside
   * it (and through a spread).
   * @param {import("typescript").Expression} expression - an object literal, or an expression holding one.
   * @returns {import("typescript").Type | undefined} that type, or undefined when the place is not a call argument.
   */
  const getDeclaredPlaceType = (expression) => {
    let node = expression
    while (getIsWrapper(node.parent)) node = node.parent
    const parent = node.parent
    if (ts.isSpreadAssignment(parent)) return getDeclaredPlaceType(parent.parent)
    if (ts.isPropertyAssignment(parent)) {
      const key = getLiteralMemberName(ts, parent)
      const outer = getDeclaredPlaceType(parent.parent)
      return key === undefined || outer === undefined ? undefined : getMemberType(outer, key)
    }
    const index = parent.arguments?.indexOf(node) ?? -1
    if (index < 0) return undefined
    const parameters = checker.getResolvedSignature(parent).getDeclaration()?.parameters ?? []
    const parameter = parameters[index] ?? parameters.at(-1)
    if (parameter === undefined) return undefined
    const type = checker.getTypeAtLocation(parameter)
    return parameter.dotDotDotToken === undefined
      ? type
      : checker.getIndexTypeOfType(type, ts.IndexKind.Number)
  }
  /**
   * @param {import("typescript").ObjectLiteralExpression} literal - the object.
   * @param {string} name - one of its member names.
   * @returns {boolean} whether a type outside the literal declares the member: its contextual type, when the member's
   *   declaration there is not the literal's own (a generic call infers its type from the literal), or the declared
   *   parameter of the call it is passed to.
   */
  const getIsDeclaredMember = (literal, name) => {
    const contextual = checker.getContextualType(literal)
    if (contextual !== undefined) {
      const type = checker.getNonNullableType(contextual)
      const property = checker.getPropertyOfType(type, name)
      // The literal's own member, when a generic call inferred the type from the literal: its declaration lies inside
      // it. A property with no declaration of its own (a mapped type's) is the outside type's.
      const isDeclared =
        property === undefined
          ? checker.getIndexTypeOfType(type, ts.IndexKind.String) !== undefined
          : ts.findAncestor(property.valueDeclaration, (node) => node === literal) === undefined
      if (isDeclared) return true
    }
    const place = getDeclaredPlaceType(literal)
    return place !== undefined && getMemberType(place, name) !== undefined
  }
  /**
   * @param {import("typescript").SourceFile} at - a file of the program.
   * @returns {boolean} whether a dependency declares what is in it, TypeScript's own library included: the package's
   *   TypeScript is a dependency too.
   */
  const getIsOutsideFile = (at) => at.fileName.split("/").includes("node_modules")
  /**
   * The string literals a mapped type's key constraint is written with in the package: inline, or through a type alias
   * (imported or not) and the unions it is made of. A union a dependency or TypeScript's library declares, `keyof` and
   * anything else adds nothing: an interface's members are judged where they are declared.
   * @param {import("typescript").TypeNode} constraint - the constraint.
   * @returns {{ literal: import("typescript").StringLiteral, union: string }[]} each key, with the alias
   *   it is read through, for the message: "" when written inline.
   */
  const listMappedKeys = (constraint) => {
    const keys = []
    // Each part once, with its alias: the loop also reads the parts added while it runs, and ends at an alias that
    // names itself, because its part is already here.
    const parts = new Map([[constraint, ""]])
    for (const [type, union] of parts) {
      if (ts.isParenthesizedTypeNode(type)) parts.set(type.type, union)
      else if (ts.isUnionTypeNode(type)) for (const part of type.types) parts.set(part, union)
      else if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal))
        keys.push({ literal: type.literal, union })
      else {
        // Only a type reference has a `typeName`; anything else names no symbol.
        let symbol = checker.getSymbolAtLocation(type.typeName)
        if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0)
          symbol = checker.getAliasedSymbol(symbol)
        const declaration = symbol?.declarations?.find((candidate) =>
          ts.isTypeAliasDeclaration(candidate),
        )
        if (declaration !== undefined && !getIsOutsideFile(declaration.getSourceFile()))
          parts.set(declaration.type, declaration.name.text)
      }
    }
    return keys
  }
  /** @param {import("typescript").MappedTypeNode} node - judges each key it turns into a function member. */
  const checkMappedType = (node) => {
    const constraint = node.typeParameter.constraint
    // With no value written, the checker answers with its error type, which cannot be called.
    if (!getIsCallable(checker.getTypeFromTypeNode(node.type))) return
    const owner = ts.isTypeAliasDeclaration(node.parent) ? node.parent.name.text : ""
    for (const { literal, union } of listMappedKeys(constraint)) {
      if (!IDENTIFIER.test(literal.text)) continue
      checkName(
        literal,
        literal.text,
        ` It is a key of ${union === "" ? "the union written in the mapped type" : union}, which the mapped type${owner === "" ? "" : ` ${owner}`} turns into a function member.`,
      )
    }
  }
  /** @param {import("typescript").ObjectLiteralExpression} literal - checks each member that can be called. */
  const checkObjectLiteral = (literal) => {
    for (const member of literal.properties) {
      const name = getLiteralMemberName(ts, member)
      if (name === undefined) continue
      const callable =
        getIsFunctionValue(unwrap(member.initializer)) ||
        getIsCallable(checker.getTypeAtLocation(member.name))
      if (!callable || getIsDeclaredMember(literal, name)) continue
      checkName(
        member,
        name,
        " If an outside API calls this member, give the object that API's type (const x: Shape = { ... }, or { ... } satisfies Shape to keep the inferred types), so the name is judged where the shape declares it.",
      )
    }
  }
  /** @param {import("typescript").Node} node - records what it says about a type name, if anything. */
  const collectTypeFact = (node) => {
    if ((ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined)
      typeFacts.declared.set(node.name.text, "resolved")
    else if (ts.isTypeAliasDeclaration(node)) {
      const { kind, typeArguments } = node.type
      const isOpaque = kind === ts.SyntaxKind.UnknownKeyword || kind === ts.SyntaxKind.AnyKeyword
      const alias = getReferenceName(node.type)
      typeFacts.declared.set(
        node.name.text,
        isOpaque ? "opaque" : typeArguments === undefined ? { alias } : "resolved",
      )
    } else
      // Only an import declaration has an `importClause`.
      for (const element of node.importClause?.namedBindings?.elements ?? [])
        typeFacts.imported.set(element.name.text, node.moduleSpecifier.text)
  }
  const visit = (node, moduleLevel) => {
    if (typeFacts !== undefined) collectTypeFact(node)
    // A function with no body is an overload signature in a .ts file, checked through its implementation, or a
    // `declare function` in a declaration file, which has no implementation here and is checked as it stands.
    if (ts.isFunctionDeclaration(node) && (node.body !== undefined || isDeclarationFile)) {
      const name = node.name?.text ?? "(anonymous)"
      if (node.name === undefined || (getReturnsElement(node) && PASCAL.test(name)))
        checkParameters(node, name, node)
      else checkFunction(node, name, node)
    } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      if (ts.isObjectLiteralExpression(node.parent)) checkParameters(node, node.name.text, node)
      else checkFunction(node, node.name.text, node)
    } else if (ts.isMethodSignature(node) && ts.isIdentifier(node.name)) {
      checkFunction(node, node.name.text, node)
    } else if (
      ts.isPropertySignature(node) &&
      ts.isIdentifier(node.name) &&
      getFunctionType(node.type) !== undefined
    ) {
      const type = /** @type {import("typescript").FunctionTypeNode} */ (getFunctionType(node.type))
      if (getIsComponentType(type) && PASCAL.test(node.name.text))
        checkParameters(node, node.name.text, type)
      else checkFunction(node, node.name.text, type)
    } else if (
      ts.isPropertyDeclaration(node) &&
      (ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name))
    ) {
      checkClassProperty(node)
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const value = unwrap(node.initializer)
      const name = node.name.text
      const isComponent =
        getIsComponentType(node.type) || (getIsFunctionValue(value) && getReturnsElement(value))
      if (getIsStory(node) || (isComponent && PASCAL.test(name))) {
        if (getIsFunctionValue(value)) checkParameters(node, name, value)
      } else if (getIsFunctionValue(value)) {
        checkFunction(node, name, value)
      } else if (
        (isDeclarationFile ||
          (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Ambient) !== 0) &&
        getFunctionType(node.type) !== undefined
      ) {
        // `declare const name: (input) => output`: a function with no body here, named as one.
        checkFunction(
          node,
          name,
          /** @type {import("typescript").FunctionTypeNode} */ (getFunctionType(node.type)),
        )
      } else if (
        moduleLevel &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0 &&
        !(value !== undefined && ts.isClassExpression(value)) &&
        !SCREAMING.test(name)
      ) {
        report(
          node,
          "const",
          name,
          `${name}: a module-level constant is SCREAMING_SNAKE_CASE (${name.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").toUpperCase()}).`,
        )
      }
    } else if (ts.isObjectLiteralExpression(node)) {
      checkObjectLiteral(node)
    } else if (ts.isMappedTypeNode(node)) {
      checkMappedType(node)
    } else if (
      getIsFunctionValue(node) &&
      !ts.isVariableDeclaration(node.parent) &&
      !ts.isPropertyDeclaration(node.parent)
    ) {
      const { parent } = node
      const isNamed = ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)
      checkParameters(node, isNamed ? parent.name.text : "(anonymous)", node)
    }
    const nextModuleLevel =
      moduleLevel &&
      (ts.isSourceFile(node) || ts.isVariableStatement(node) || ts.isVariableDeclarationList(node))
    ts.forEachChild(node, (child) => visit(child, nextModuleLevel))
  }
  visit(source, true)
  return findings
}

/**
 * @param {string} cwd - the repository.
 * @returns {string[]} the files the scan reads, repository-relative with `/`, sorted.
 */
export function listNamingFiles(cwd) {
  const listing = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd,
    maxBuffer: Infinity,
  })
  const files = listing.status === 0 ? String(listing.stdout).split("\n") : walk(cwd, "")
  return files
    .map((file) => file.split(path.sep).join("/"))
    .filter(
      (file) =>
        SOURCE_EXTENSIONS.has(path.extname(file)) &&
        !EXCLUDED_PREFIXES.some((prefix) => file.startsWith(prefix)) &&
        !getIsExcludedSourcePath(file) &&
        existsSync(path.join(cwd, file)),
    )
    .sort()
}

/** @param {string} root @param {string} rel @returns {string[]} */
function walk(root, rel) {
  return readdirSync(path.join(root, rel))
    .filter((entry) => !SKIPPED_FOLDERS.has(entry))
    .flatMap((entry) => {
      const next = path.posix.join(rel, entry)
      return statSync(path.join(root, next)).isDirectory() ? walk(root, next) : [next]
    })
}

/**
 * @param {string} specifier - an import's module specifier.
 * @returns {string} the package it names; for a relative or absolute path, a text no package has as its name.
 */
function getPackageName(specifier) {
  return specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/")
}

/**
 * @param {string} name - a listed component type.
 * @param {TypeFacts} facts - from the scanned files.
 * @param {ReadonlySet<string>} dependencies - the packages package.json lists as dependencies or peer dependencies.
 * @returns {"resolved" | "undeclared" | "opaque"} whether the package declares it, or imports it from a dependency;
 *   `opaque` when it is, or aliases, `unknown` or `any`.
 */
export function resolveComponentType(name, facts, dependencies) {
  // The aliases followed, each once: a circle of them ends at the first one met again.
  const chain = new Set([name])
  for (const current of chain) {
    const declared = facts.declared.get(current)
    if (declared === undefined) {
      const from = facts.imported.get(current)
      return from !== undefined && dependencies.has(getPackageName(from))
        ? "resolved"
        : "undeclared"
    }
    if (typeof declared === "string") return declared
    const { alias } = declared
    if (!facts.declared.has(alias) && !facts.imported.has(alias)) return "resolved"
    chain.add(alias)
  }
  return "resolved"
}

/**
 * @param {{ cwd: string, ts: typeof import("typescript"), verbs: ReadonlySet<string>, platformNames: ReadonlySet<string>, componentTypes?: ReadonlySet<string>, dependencies?: ReadonlySet<string>, platformMembers?: readonly PlatformMember[] }} input -
 *   the repository, its TypeScript, the verbs, the names a platform calls, the package's own component types, the
 *   packages it depends on, and the members an outside shape names.
 * @returns {{ files: number, findings: NamingFinding[], undeclaredComponentTypes: string[], opaqueComponentTypes: string[], stalePlatformMembers: PlatformMember[] }}
 *   how many files were read, every finding, each component type neither declared nor imported from a dependency,
 *   each that is `unknown` or `any`, and each platformMembers entry no member matched.
 */
export function scanNamingRepository({
  cwd,
  ts,
  verbs,
  platformNames,
  componentTypes = new Set(),
  dependencies = new Set(),
  platformMembers = [],
}) {
  const files = listNamingFiles(cwd)
  /** @type {Set<PlatformMember>} */
  const matchedPlatformMembers = new Set()
  /** @type {import("typescript").Program | undefined} */
  let program
  /** @type {TypeFacts} */
  const typeFacts = { declared: new Map(), imported: new Map() }
  const findings = files.flatMap((file) =>
    scanNamingSource({
      file,
      ts,
      verbs,
      platformNames,
      componentTypes,
      typeFacts,
      platformMembers,
      matchedPlatformMembers,
      getTypedSource: () => {
        program ??= createRepositoryProgram(ts, cwd, files)
        return {
          source: program.getSourceFile(path.join(cwd, file)),
          checker: program.getTypeChecker(),
        }
      },
    }),
  )
  // A key a mapped type turns into a member is reported at the union, which may be another file, and the same union
  // can be read by more than one mapped type: findings go in file order, then line order, once each.
  const order = new Map(files.map((file, index) => [file, index]))
  const places = new Set()
  const ordered = findings
    .filter((finding) => {
      const place = `${finding.file}:${String(finding.line)}:${finding.kind}:${finding.name}`
      if (places.has(place)) return false
      places.add(place)
      return true
    })
    .sort(
      (a, b) =>
        (order.get(a.file) ?? files.length) - (order.get(b.file) ?? files.length) ||
        a.line - b.line,
    )
  const listed = [...componentTypes].sort()
  const undeclaredComponentTypes = listed.filter(
    (name) => resolveComponentType(name, typeFacts, dependencies) === "undeclared",
  )
  const opaqueComponentTypes = listed.filter(
    (name) => resolveComponentType(name, typeFacts, dependencies) === "opaque",
  )
  const stalePlatformMembers = platformMembers.filter((entry) => !matchedPlatformMembers.has(entry))
  return {
    files: files.length,
    findings: ordered,
    undeclaredComponentTypes,
    opaqueComponentTypes,
    stalePlatformMembers,
  }
}

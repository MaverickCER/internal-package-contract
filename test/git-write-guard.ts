// A test that runs `git` or writes a `.git` folder must do it in a scratch folder: one under the system temporary
// folder that is not this repository and does not hold it. Get the folder wrong (an unset variable, a `cwd` left
// out, a GIT_DIR inherited from a hook) and the test changes this repository instead. This module guards the call
// itself, so a test cannot forget it: test/setup-git-write-guard.ts installs it before every test file (vitest.config.ts
// `setupFiles`), and NODE_OPTIONS carries test/setup-git-write-guard-child.mjs, which does the same, into every Node
// process a test starts. The child's preload is plain JavaScript: on Node.js 26 a TypeScript file given to `--import`,
// followed by tsx's `register()` in the child (scripts/run-contract.mjs, the benchmark suites), prints a DEP0205
// warning on stderr, which the tests that read a child's stderr would take for the child's own output.
//
// Outside a scratch folder only git commands that read are let through (READ_ONLY below); every other command is
// refused, including ones this list does not know, so a new or rare writer fails closed. Node strips this file's
// types itself when a child process imports it, so it uses only erasable TypeScript and imports nothing relative.
import { createRequire, syncBuiltinESMExports } from "node:module"
import * as os from "node:os"
import * as path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

/** This repository's root folder: the folder above `test/`. */
export const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// The CommonJS objects, not ESM namespaces: a namespace cannot be changed, and syncBuiltinESMExports copies these
// objects' functions into the named imports every test file uses.
const REQUIRE = createRequire(import.meta.url)
const CHILD_PROCESS = REQUIRE("node:child_process") as typeof import("node:child_process")
const FS = REQUIRE("node:fs") as typeof import("node:fs")

const SETUP_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "setup-git-write-guard-child.mjs",
)
const GUARD_IMPORT = `--import=${pathToFileURL(SETUP_FILE).href}`
const INSTALLED = Symbol.for("internal-package-contract.git-write-guard")

/** Thrown when a test runs a writing git command, or writes a `.git` folder, outside a scratch folder. */
export class GitWriteGuardError extends Error {
  override name = "GitWriteGuardError"
}

// The nearest folder that exists, resolved through links, with the rest of the path put back: a folder that git is
// about to create (`git init <dir>`) has no real path of its own yet.
function getRealPath(target: string): string {
  const missing: string[] = []
  let current = path.resolve(target)
  for (;;) {
    try {
      return path.join(FS.realpathSync.native(current), ...missing.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target)
      missing.push(path.basename(current))
      current = parent
    }
  }
}

function getIsInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

/** Why `dir` is not a scratch folder, or undefined when it is one. */
export function getScratchProblem(dir: string): string | undefined {
  if (typeof dir !== "string" || dir.trim() === "") return "the folder is empty"
  const real = getRealPath(dir)
  const temporary = getRealPath(os.tmpdir())
  const root = getRealPath(REPOSITORY_ROOT)
  if (real === root) return `${real} is this repository`
  if (getIsInside(root, real)) return `${real} holds this repository`
  if (getIsInside(real, root)) return `${real} is inside this repository`
  if (!getIsInside(real, temporary)) return `${real} is not under the temporary folder ${temporary}`
  return undefined
}

/** Throws unless `dir` is a scratch folder: under `os.tmpdir()`, not this repository, not inside it, not holding it. */
export function assertScratchDir(dir: string): void {
  const problem = getScratchProblem(dir)
  if (problem !== undefined) throw new GitWriteGuardError(`Not a scratch folder: ${problem}`)
}

// git subcommands that only read. Some read only with certain arguments; READS_WHEN says which.
const READ_ONLY = new Set([
  "blame",
  "cat-file",
  "check-attr",
  "check-ignore",
  "check-ref-format",
  "cherry",
  "count-objects",
  "describe",
  "diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "for-each-ref",
  "grep",
  "help",
  "log",
  "ls-files",
  "ls-remote",
  "ls-tree",
  "merge-base",
  "name-rev",
  "rev-list",
  "rev-parse",
  "shortlog",
  "show",
  "show-ref",
  "status",
  "var",
  "version",
])

const READS_WHEN: Record<string, (rest: readonly string[]) => boolean> = {
  config: (rest) =>
    rest[0] === "get" ||
    rest[0] === "list" ||
    rest.some((arg) =>
      ["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"].includes(arg),
    ),
  remote: (rest) =>
    rest.length === 0 || ["-v", "--verbose", "get-url", "show"].includes(rest[0] ?? ""),
  "symbolic-ref": (rest) => rest.filter((arg) => !arg.startsWith("-")).length === 1,
  branch: (rest) => rest.some((arg) => ["--show-current", "--list", "-l"].includes(arg)),
  tag: (rest) => rest.length === 0 || rest.some((arg) => ["--list", "-l"].includes(arg)),
  worktree: (rest) => rest[0] === "list",
  stash: (rest) => rest[0] === "list" || rest[0] === "show",
  notes: (rest) => rest[0] === "list" || rest[0] === "show",
  "hash-object": (rest) => !rest.includes("-w"),
}

// git's options that come before the subcommand and take the next argument as their value.
const GLOBAL_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--super-prefix",
  "--exec-path",
  "--attr-source",
])
// git's options that come before the subcommand and take no value.
const GLOBAL_FLAGS = new Set([
  "-p",
  "-P",
  "--paginate",
  "--no-pager",
  "--bare",
  "--no-replace-objects",
  "--no-lazy-fetch",
  "--no-optional-locks",
  "--no-advice",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
])

type Environment = Readonly<Record<string, string | undefined>>

/** A git command line read up to its subcommand. */
interface GitCommand {
  dir: string
  gitDir: string | undefined
  workTree: string | undefined
  subcommand: string | undefined
  rest: string[]
  unknownOption: string | undefined
}

function readGitCommand(args: readonly string[], cwd: string, env: Environment): GitCommand {
  let dir = cwd
  let gitDir = env["GIT_DIR"]
  let workTree = env["GIT_WORK_TREE"]
  let index = 0
  while (index < args.length) {
    const arg = String(args[index])
    if (!arg.startsWith("-")) break
    const equals = arg.indexOf("=")
    const name = arg.startsWith("--") && equals > 0 ? arg.slice(0, equals) : arg
    if (GLOBAL_FLAGS.has(name)) {
      index += 1
      continue
    }
    if (arg === "--version" || arg === "-v" || arg === "--help" || arg === "-h") {
      return { dir, gitDir, workTree, subcommand: "version", rest: [], unknownOption: undefined }
    }
    if (!GLOBAL_WITH_VALUE.has(name)) {
      return { dir, gitDir, workTree, subcommand: undefined, rest: [], unknownOption: arg }
    }
    const inline = name !== arg
    const value = inline ? arg.slice(equals + 1) : String(args[index + 1] ?? "")
    if (name === "-C") dir = path.resolve(dir, value)
    if (name === "--git-dir") gitDir = path.resolve(dir, value)
    if (name === "--work-tree") workTree = path.resolve(dir, value)
    index += inline ? 1 : 2
  }
  const subcommand = index < args.length ? String(args[index]) : undefined
  return {
    dir,
    gitDir: gitDir === undefined ? undefined : path.resolve(dir, gitDir),
    workTree: workTree === undefined ? undefined : path.resolve(dir, workTree),
    subcommand,
    rest: args.slice(index + 1).map(String),
    unknownOption: undefined,
  }
}

function getIsReadOnly(command: GitCommand): boolean {
  if (command.unknownOption !== undefined || command.subcommand === undefined) return false
  if (READ_ONLY.has(command.subcommand)) return true
  return READS_WHEN[command.subcommand]?.(command.rest) ?? false
}

// Folders a writing command writes besides the one it runs in: the folder `init` and `clone` create, the folder
// `worktree add` makes, the file `config --file` names, and the user's settings for `config --global`.
function getExtraTargets(command: GitCommand, env: Environment): string[] {
  const positional = command.rest.filter((arg) => !arg.startsWith("-"))
  const resolveFromDir = (value: string): string => path.resolve(command.dir, value)
  const targets: string[] = []
  if (command.subcommand === "init" && positional[0] !== undefined)
    targets.push(resolveFromDir(positional[0]))
  if (command.subcommand === "clone" && positional.length >= 2)
    targets.push(resolveFromDir(positional.at(-1) ?? ""))
  if (
    command.subcommand === "worktree" &&
    command.rest[0] === "add" &&
    positional[1] !== undefined
  ) {
    targets.push(resolveFromDir(positional[1]))
  }
  if (command.subcommand === "config") {
    const file = command.rest.findIndex((arg) => arg === "--file" || arg === "-f")
    if (file !== -1) targets.push(resolveFromDir(command.rest[file + 1] ?? ""))
    const inline = command.rest.find((arg) => arg.startsWith("--file="))
    if (inline !== undefined) targets.push(resolveFromDir(inline.slice("--file=".length)))
    if (command.rest.includes("--system")) targets.push("/")
    if (command.rest.includes("--global")) targets.push(env["XDG_CONFIG_HOME"] ?? env["HOME"] ?? "")
  }
  return targets
}

/** Why running git with `args` would be refused, or undefined when it may run. */
export function getGitCallProblem(
  args: readonly string[],
  cwd: string,
  env: Environment,
): string | undefined {
  const command = readGitCommand(args, cwd, env)
  if (getIsReadOnly(command)) return undefined
  const what = command.unknownOption ?? command.subcommand ?? "(no subcommand)"
  const places: [string, string | undefined][] = [
    ["runs in", command.dir],
    ["uses the repository", command.gitDir],
    ["uses the work tree", command.workTree],
    ...getExtraTargets(command, env).map((target): [string, string] => ["writes", target]),
  ]
  for (const [role, place] of places) {
    if (place === undefined) continue
    const problem = getScratchProblem(place)
    if (problem !== undefined)
      return `git ${what} ${role} ${place}, which is not a scratch folder (${problem})`
  }
  return undefined
}

const SHELL_GIT = /(?:^|[\s;&|`(])(?:\S*\/)?git(?:\s|$)/
// Looking git up is not running it: `command -v git`, `which git`, `type git`, `hash git`.
const SHELL_LOOKUP = /(?:^|[\s;&|`(])(?:command\s+-v|which|type|hash)\s+git(?=\s|$|[;&|)])/g
const SHELL_SPECIAL = /[;&|`$()<>\n\\'"*?{}[\]~!#]/
const SHELL_ESCAPES = /(?:^|\s)(?:cd|pushd|-C|--git-dir|--work-tree|GIT_[A-Z_]+=)/

/**
 * Why running the shell `command` would be refused, or undefined when it may run. A shell string is not parsed: one
 * that runs git may run only when it is a single plain git command that reads, or when it runs in a scratch folder
 * and changes neither its folder nor git's repository.
 */
export function getShellCallProblem(
  command: string,
  cwd: string,
  env: Environment,
): string | undefined {
  if (!SHELL_GIT.test(command.replace(SHELL_LOOKUP, " "))) return undefined
  const words = command.trim().split(/\s+/)
  const plain = !SHELL_SPECIAL.test(command) && /^(?:\S*\/)?git$/.test(words[0] ?? "")
  if (plain && getIsReadOnly(readGitCommand(words.slice(1), cwd, env))) return undefined
  const problem = getScratchProblem(cwd)
  if (problem !== undefined)
    return `the shell command \`${command}\` runs git outside a scratch folder (${problem})`
  if (SHELL_ESCAPES.test(command))
    return `the shell command \`${command}\` changes git's folder or repository`
  return undefined
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"])

function getIsGit(file: string): boolean {
  const base = path.basename(file).toLowerCase()
  return base === "git" || base === "git.exe"
}

interface CallOptions {
  cwd?: string | URL
  env?: Environment
  shell?: boolean | string
}

function getCwd(options: CallOptions | undefined): string {
  const cwd = options?.cwd
  if (cwd === undefined) return process.cwd()
  return path.resolve(cwd instanceof URL ? fileURLToPath(cwd) : String(cwd))
}

/** Why the child process call would be refused, or undefined when it may run. */
export function getSpawnProblem(
  file: string,
  args: readonly string[],
  options?: CallOptions,
): string | undefined {
  const cwd = getCwd(options)
  const env = options?.env ?? process.env
  const shell = options?.shell
  if (shell !== undefined && shell !== false)
    return getShellCallProblem([file, ...args].join(" "), cwd, env)
  if (getIsGit(file)) return getGitCallProblem(args, cwd, env)
  const flag = args.findIndex((arg) => arg === "-c" || arg === "-lc")
  if (SHELLS.has(path.basename(file)) && flag !== -1)
    return getShellCallProblem(String(args[flag + 1] ?? ""), cwd, env)
  return undefined
}

/** Why writing `target` would be refused: a path inside a `.git` folder that is not in a scratch folder. */
export function getGitFolderWriteProblem(target: unknown): string | undefined {
  let file: string
  if (typeof target === "string") file = target
  else if (target instanceof URL && target.protocol === "file:") file = fileURLToPath(target)
  else return undefined
  const parts = path.resolve(file).split(path.sep)
  const at = parts.indexOf(".git")
  if (at === -1) return undefined
  const owner = parts.slice(0, at).join(path.sep) || path.sep
  const problem = getScratchProblem(owner)
  return problem === undefined
    ? undefined
    : `writing ${file} changes the .git folder of ${owner} (${problem})`
}

function refuse(problem: string | undefined): void {
  if (problem !== undefined)
    throw new GitWriteGuardError(`Refused by test/git-write-guard.ts: ${problem}`)
}

function addGuardImport(env: Environment | undefined): Environment | undefined {
  if (env === undefined) return undefined
  const current = env["NODE_OPTIONS"] ?? ""
  return current.includes(GUARD_IMPORT)
    ? env
    : { ...env, NODE_OPTIONS: `${current} ${GUARD_IMPORT}`.trim() }
}

// child_process functions take (file, args?, options?, callback?) or, for exec/execSync, (command, options?,
// callback?). Each wrapper reads the call, refuses it when it must, and passes the guard on to the child.
type Callable = (...args: unknown[]) => unknown

function splitFileCall(args: unknown[]): {
  file: string
  list: string[]
  options: CallOptions | undefined
  at: number
} {
  const file = String(args[0])
  const list = Array.isArray(args[1]) ? args[1].map(String) : []
  const at = Array.isArray(args[1]) ? 2 : 1
  const candidate = args[at]
  const options =
    candidate !== null && typeof candidate === "object" ? (candidate as CallOptions) : undefined
  return { file, list, options, at }
}

function guardFileCall(original: Callable): Callable {
  return function guarded(this: unknown, ...args: unknown[]) {
    const { file, list, options, at } = splitFileCall(args)
    refuse(getSpawnProblem(file, list, options))
    const next = [...args]
    if (options === undefined) {
      if (!Array.isArray(next[1])) next.splice(1, 0, [])
      next.splice(2, 0, { env: addGuardImport(process.env) })
    } else next[at] = { ...options, env: addGuardImport(options.env ?? process.env) }
    return original.apply(this, next)
  }
}

function guardShellCall(original: Callable): Callable {
  return function guarded(this: unknown, ...args: unknown[]) {
    const command = String(args[0])
    const candidate = args[1]
    const options =
      candidate !== null && typeof candidate === "object" ? (candidate as CallOptions) : undefined
    refuse(getShellCallProblem(command, getCwd(options), options?.env ?? process.env))
    const next = [...args]
    if (options === undefined) next.splice(1, 0, { env: addGuardImport(process.env) })
    else next[1] = { ...options, env: addGuardImport(options.env ?? process.env) }
    return original.apply(this, next)
  }
}

function keepPromisified(
  original: Callable,
  guarded: Callable,
  guard: (custom: Callable) => Callable,
): void {
  const custom = (original as unknown as Record<symbol, Callable | undefined>)[promisify.custom]
  if (custom === undefined) return
  const inner = guard(custom)
  // A promise-returning function refuses by rejecting, as it reports every other failure.
  const rejectOnRefusal = function rejectOnRefusal(this: unknown, ...args: unknown[]): unknown {
    try {
      return inner.apply(this, args)
    } catch (error) {
      return Promise.reject(error)
    }
  }
  Object.defineProperty(guarded, promisify.custom, { value: rejectOnRefusal })
}

// fs functions whose first argument is the path written, and those that also write a second path.
const FIRST_PATH = [
  "writeFile",
  "appendFile",
  "mkdir",
  "rm",
  "rmdir",
  "unlink",
  "truncate",
  "utimes",
  "chmod",
]
const BOTH_PATHS = ["rename", "copyFile", "cp", "symlink", "link"]

function guardPathCall(original: Callable, second: boolean): Callable {
  return function guarded(this: unknown, ...args: unknown[]) {
    refuse(getGitFolderWriteProblem(args[0]))
    if (second) refuse(getGitFolderWriteProblem(args[1]))
    return original.apply(this, args)
  }
}

function guardOpen(original: Callable): Callable {
  return function guarded(this: unknown, ...args: unknown[]) {
    const flags = args[1]
    const writes =
      (typeof flags === "string" && /[wa+]/.test(flags)) ||
      (typeof flags === "number" &&
        (flags & (FS.constants.O_WRONLY | FS.constants.O_RDWR | FS.constants.O_CREAT)) !== 0)
    if (writes) refuse(getGitFolderWriteProblem(args[0]))
    return original.apply(this, args)
  }
}

function replace(target: object, name: string, wrap: (original: Callable) => Callable): void {
  const record = target as Record<string, unknown>
  const original = record[name]
  if (typeof original !== "function") return
  record[name] = wrap(original as Callable)
}

/** Installs the guard once per process: child_process and fs are wrapped, and children inherit it. */
export function installGitWriteGuard(): void {
  const store = globalThis as Record<symbol, unknown>
  if (store[INSTALLED] === true) return
  store[INSTALLED] = true

  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "fork"]) {
    replace(CHILD_PROCESS, name, (original) => {
      const guarded = guardFileCall(original)
      keepPromisified(original, guarded, guardFileCall)
      return guarded
    })
  }
  for (const name of ["exec", "execSync"]) {
    replace(CHILD_PROCESS, name, (original) => {
      const guarded = guardShellCall(original)
      keepPromisified(original, guarded, guardShellCall)
      return guarded
    })
  }
  for (const name of FIRST_PATH) {
    replace(FS, name, (original) => guardPathCall(original, false))
    replace(FS, `${name}Sync`, (original) => guardPathCall(original, false))
    replace(FS.promises, name, (original) => guardPathCall(original, false))
  }
  for (const name of BOTH_PATHS) {
    replace(FS, name, (original) => guardPathCall(original, true))
    replace(FS, `${name}Sync`, (original) => guardPathCall(original, true))
    replace(FS.promises, name, (original) => guardPathCall(original, true))
  }
  replace(FS, "open", guardOpen)
  replace(FS, "openSync", guardOpen)
  replace(FS.promises, "open", guardOpen)
  replace(FS, "createWriteStream", (original) => guardPathCall(original, false))
  syncBuiltinESMExports()
  process.env["NODE_OPTIONS"] = addGuardImport(process.env)?.["NODE_OPTIONS"]
}

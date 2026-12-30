// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Checks on the values that reach a spawned process's arguments. Names, refs and paths come from the
// repository the check runs in, which on a pull request is the author's tree, so none of them is trusted.
//
// `cross-spawn` escapes an argument for the Windows `.cmd` shims (`npm`, `npx`, `stryker`, `attw`), and the
// floor in package.json keeps the escaping current. These checks come first: a value that is not a plain
// name never reaches a command line, so a wrong escape elsewhere has nothing to act on. Every refusal says
// what to change.

/** An npm script name: letters, digits, `:`, `_`, `.` and `-`, not starting with `-`. */
const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,213}$/u
/** A GitHub owner and repository: `owner/name`, as GitHub spells them. */
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u
const REPOSITORY = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/u
/** A git ref given to `--base`: no leading `-`, no `..`, no characters a shell reads. */
const GIT_REF = /^[A-Za-z0-9_@][A-Za-z0-9._/@{}~^-]{0,254}$/u
/** The file `npm pack` prints: a plain name ending in `.tgz`. */
const TARBALL = /^[A-Za-z0-9@][A-Za-z0-9._+-]{0,250}\.tgz$/u
/** A pattern for an attw entry point to skip: path characters and `*`. */
const ENTRY_POINT = /^[A-Za-z0-9@_*][A-Za-z0-9@_*./-]{0,200}$/u
/** What `cmd.exe` reads as a command separator, redirect, expansion or quote, plus control characters. */
// eslint-disable-next-line no-control-regex -- the control characters are what is refused.
const COMMAND_LINE_METACHARACTERS = /[&|<>^%!"`\u0000-\u001f\u007f]/u

/** What to do about a `--base` that is refused. */
export const BASE_NEXT =
  "Give a branch, tag or commit such as origin/main, v1.2.0 or a commit hash; it must not start with `-` or contain `..`."

/** What to do about a file name that is refused. */
export const FILE_NEXT =
  'Rename the file so its name does not start with `-` and holds none of & | < > ^ % ! " or a backtick.'

/**
 * @param {unknown} value
 * @returns {boolean} whether it is a name `npm run` can be given without being read as an option or a command line.
 */
export function getIsScriptName(value) {
  return typeof value === "string" && SCRIPT_NAME.test(value)
}

/**
 * @param {unknown} owner
 * @param {unknown} repository
 * @returns {boolean} whether the pair names a GitHub repository, spelled the way GitHub allows.
 */
export function getIsRepository(owner, repository) {
  return (
    typeof owner === "string" &&
    typeof repository === "string" &&
    OWNER.test(owner) &&
    REPOSITORY.test(repository)
  )
}

/**
 * @param {unknown} slug - `owner/name`.
 * @returns {boolean} whether it names a GitHub repository.
 */
export function getIsRepositorySlug(slug) {
  if (typeof slug !== "string") return false
  const parts = slug.split("/")
  return parts.length === 2 && getIsRepository(parts[0], parts[1])
}

/**
 * @param {unknown} value
 * @returns {boolean} whether it is a ref git can be given as a revision: not an option, not a range, no shell characters.
 */
export function getIsGitRef(value) {
  return typeof value === "string" && GIT_REF.test(value) && !value.includes("..")
}

/**
 * @param {unknown} value
 * @returns {boolean} whether it is a tarball file name as `npm pack` prints it.
 */
export function getIsTarballName(value) {
  return typeof value === "string" && TARBALL.test(value)
}

/**
 * @param {unknown} value
 * @returns {boolean} whether it is an attw entry point name.
 */
export function getIsEntryPointName(value) {
  return typeof value === "string" && ENTRY_POINT.test(value) && !value.includes("..")
}

/**
 * @param {unknown} name - a file name from the tree.
 * @returns {boolean} whether it can stand as one argument without being read as an option or as part of a command line.
 */
export function getIsPlainFileArgument(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    !name.startsWith("-") &&
    !COMMAND_LINE_METACHARACTERS.test(name)
  )
}

/**
 * @param {string} problem - what was refused, such as `--base "--output=x"`.
 * @param {string} next - what to do about it.
 * @returns {string} the sentence to print.
 */
export function getRefusal(problem, next) {
  return `${problem} is not accepted. ${next}`
}

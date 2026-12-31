import path from "node:path"

/** The start of every temp folder name the git isolation and its tests make. */
export const GIT_ISOLATION_PREFIX = "git-isolation-"

/**
 * A value for a git config file: double-quoted, with each backslash and quote escaped, so a Windows path such as
 * `C:\Users\me` reads back unchanged.
 * @param value - The raw value.
 * @returns The quoted value.
 */
export function quoteGitConfigValue(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
}

/**
 * The global config files git would read without an override, in git's own order. GIT_CONFIG_GLOBAL, when set, replaces
 * both the XDG file and `~/.gitconfig`, so an inherited value is the only file.
 * @param env - The environment the tests inherit.
 * @param home - The home folder.
 * @returns The files to include, in order.
 */
export function listInheritedGlobalConfigs(env: NodeJS.ProcessEnv, home: string): string[] {
  const { GIT_CONFIG_GLOBAL: inherited, XDG_CONFIG_HOME: xdg } = env
  if (inherited !== undefined && inherited !== "") return [inherited]
  const xdgHome = xdg !== undefined && xdg !== "" ? xdg : path.join(home, ".config")
  return [path.join(xdgHome, "git", "config"), path.join(home, ".gitconfig")]
}

/**
 * A global git config that keeps every setting of the included files and then points core.hooksPath at an empty
 * folder, so no hook of the machine runs while the tests use git. A repository's own config still wins over it.
 * @param includes - The config files to include first (git skips a missing one).
 * @param emptyHooks - An empty folder.
 * @returns The config file's text.
 */
export function formatIsolatedGlobalConfig(
  includes: readonly string[],
  emptyHooks: string,
): string {
  const included = includes
    .map((file) => `[include]\n\tpath = ${quoteGitConfigValue(file)}\n`)
    .join("")
  return `${included}[core]\n\thooksPath = ${quoteGitConfigValue(emptyHooks)}\n`
}

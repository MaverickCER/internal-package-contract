// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Whether git in this clone is using the bundled internal-package-contract hooks. The hooks run the
// contract before a commit and a push, so a clone without them finds its failures in CI instead.
// The answer is `ci` under CI: the `CI` variable set to anything but `false` or `0`, or GitHub
// Actions. It is `not-a-repo` outside a repository. It is `installed` only when `core.hooksPath`
// resolves to the bundled hooks/ directory itself. Anything else, including a path that cannot be
// resolved, is `missing`. When `contract-queue.hooksPath` is set, git's hooks hand each hook to that path
// (the machine queue's link), so it is judged instead: the bundled hooks/ directory is `installed`, a path
// that does not exist is `queue-path-missing`, and any other folder is `queue-path-other`. Both mean a
// configured gate that cannot run, which the check fails.

/**
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {boolean} whether this is a CI run (`CI` set to a truthy value, or GitHub Actions).
 */
export function getIsCi(env) {
  const ci = env["CI"]
  return (
    (ci !== undefined && ci !== "" && ci !== "false" && ci !== "0") ||
    env["GITHUB_ACTIONS"] === "true"
  )
}

/**
 * @param {{ ci: boolean, inRepo: boolean, configured: string | undefined, queued?: string | undefined, bundled: string, realpath: (p: string) => string }} input
 *   `configured` is `core.hooksPath` as git reports it; `queued` is `contract-queue.hooksPath`; `bundled` is the
 *   hooks directory shipped here.
 * @returns {"ci" | "not-a-repo" | "installed" | "missing" | "queue-path-missing" | "queue-path-other"}
 */
export function getHooksStatus({ ci, inRepo, configured, queued, bundled, realpath }) {
  if (ci) return "ci"
  if (!inRepo) return "not-a-repo"
  if (queued !== undefined && queued !== "") {
    let real
    try {
      real = realpath(queued)
    } catch {
      return "queue-path-missing"
    }
    return real === realpath(bundled) ? "installed" : "queue-path-other"
  }
  if (configured === undefined || configured === "") return "missing"
  try {
    return realpath(configured) === realpath(bundled) ? "installed" : "missing"
  } catch {
    return "missing"
  }
}

// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What a checkout holds that is not ignored: the files a copy, a hash or a comparison of it has to
// consider. Git answers when the directory is a repository; otherwise everything but node_modules and
// .git is walked. The mutation memo and `verify-consumers` both read checkouts through this, so they agree
// on what a checkout is.

import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import path from "node:path"

/**
 * @param {string} dir - a checkout.
 * @returns {string[]} what is in it that is not ignored, relative to it: git's answer when it is a repository, else
 *   everything but node_modules and .git.
 */
export function getFilesOf(dir) {
  const listed = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
    cwd: dir,
    encoding: "utf8",
    maxBuffer: Infinity,
  })
  if (listed.status === 0) return listed.stdout.split("\0").filter((name) => name !== "")
  /** @param {string} at @returns {string[]} */
  const walk = (at) =>
    readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((entry) => {
      const relative = path.join(at, entry.name)
      if (entry.name === "node_modules" || entry.name === ".git") return []
      return entry.isDirectory() ? walk(relative) : [relative]
    })
  return walk("")
}

import { existsSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const REPO_ROOT = path.resolve(import.meta.dirname, "../..")

/** True when `child` is strictly inside `parent`; both are real paths. */
function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
}

/**
 * Returns the real path of `dir`, or throws unless it is a folder strictly inside the OS temp folder that neither is,
 * holds nor sits in the repository. A fixture that writes git state or deletes files calls it before its first write,
 * so a wrong or empty path never reaches the real tree.
 */
export function assertScratchDir(dir: string): string {
  const refuse = (why: string): Error =>
    new Error(`${JSON.stringify(dir)} is not a scratch folder: ${why}`)
  if (dir.trim() === "")
    throw refuse("the path is empty or only spaces, so it would resolve to the working folder")
  if (!existsSync(dir)) throw refuse("it does not exist, so it was not made under the temp folder")
  const real = realpathSync(dir)
  const repo = realpathSync(REPO_ROOT)
  if (!isInside(realpathSync(os.tmpdir()), real)) throw refuse("it is not inside the temp folder")
  if (real === repo || isInside(real, repo) || isInside(repo, real))
    throw refuse("it overlaps the repository")
  return real
}

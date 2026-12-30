import path from "node:path"

const REPO_ROOT = path.resolve(import.meta.dirname, "../..")

/**
 * The tree a source text was written in. Mutation testing runs the tests from a `.stryker-tmp*` copy at the root of the
 * repository, and the sources in that copy are instrumented, which rewrites their layout. A test that reads a source as
 * text reads it from the original tree instead. A path outside such a copy is returned as it is.
 */
export function getSourceRoot(root: string = REPO_ROOT): string {
  const parts = root.split(path.sep)
  const copy = parts.findIndex((part) => part.startsWith(".stryker-tmp"))
  return copy === -1 ? root : parts.slice(0, copy).join(path.sep)
}

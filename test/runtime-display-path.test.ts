import path from "node:path"
import { describe, expect, it } from "vitest"
import { resolveAbsolutePath, formatDisplayPath } from "../runtime/display-path.js"

describe("formatDisplayPath", () => {
  it("renders a nested path under root as root-relative, POSIX-separated", () => {
    expect(formatDisplayPath("/a/b", "/a/b/features/payments/env.schema.ts")).toBe(
      "features/payments/env.schema.ts",
    )
    expect(formatDisplayPath("/project", "/project/src/user.ts")).toBe("src/user.ts")
  })

  it("renders a file directly under root as a bare name", () => {
    expect(formatDisplayPath("/project/src", "/project/src/user.ts")).toBe("user.ts")
  })

  it("returns root itself as an empty string, not the absolute path", () => {
    expect(formatDisplayPath("/a/b", "/a/b")).toBe("")
  })

  it("returns an already-relative path as given, never resolving it against the process cwd", () => {
    // With the cwd below `root`, resolving "src/user.ts" against the cwd would yield "<cwd-name>/src/user.ts".
    const root = path.dirname(process.cwd())
    expect(formatDisplayPath(root, "src/user.ts")).toBe("src/user.ts")
    expect(formatDisplayPath("/project", "src/user.ts")).toBe("src/user.ts")
    expect(formatDisplayPath("/project", "./src/user.ts")).toBe("./src/user.ts")
  })

  it("normalizes the separators of an already-relative path", () => {
    expect(formatDisplayPath("/project", ["src", "user.ts"].join(path.sep))).toBe("src/user.ts")
  })

  it("falls back to the absolute path, unchanged, for a path outside root", () => {
    expect(formatDisplayPath("/project", "/elsewhere/user.ts")).toBe("/elsewhere/user.ts")
    expect(formatDisplayPath("/a", "/b/user.ts")).toBe("/b/user.ts")
  })

  it("never manufactures a '../' escape, even when the escape does not end in '..'", () => {
    // path.relative("/a/b/c", "/a/x") is "../../x": it starts with ".." but ends with "x".
    expect(formatDisplayPath("/a/b/c", "/a/x")).toBe("/a/x")
    const result = formatDisplayPath("/project/nested", "/project/user.ts")
    expect(result).toBe("/project/user.ts")
    expect(result.startsWith("..")).toBe(false)
  })

  it("keeps a file inside root whose folder name starts with two dots inside root", () => {
    expect(formatDisplayPath("/project", "/project/..cache/x.ts")).toBe("..cache/x.ts")
    expect(formatDisplayPath("/project", "/project/..x")).toBe("..x")
  })

  it("treats root's own parent as outside root", () => {
    expect(formatDisplayPath("/a/b", "/a")).toBe("/a")
  })

  it("keeps a sibling whose name merely starts with the root's name outside root", () => {
    expect(formatDisplayPath("/work/app", "/work/app-two/a.ts")).toBe("/work/app-two/a.ts")
  })
})

describe("resolveAbsolutePath", () => {
  it("resolves a published path against root", () => {
    expect(resolveAbsolutePath("/project", "src/user.ts")).toBe(
      path.resolve("/project", "src/user.ts"),
    )
  })

  it("leaves an absolute path untouched, since formatDisplayPath leaves an out-of-root one unchanged", () => {
    expect(resolveAbsolutePath("/project", "/elsewhere/user.ts")).toBe(
      path.resolve("/elsewhere/user.ts"),
    )
  })

  it("is the inverse of formatDisplayPath for a file under root", () => {
    const file = path.resolve("/project", "a/b.ts")
    expect(resolveAbsolutePath("/project", formatDisplayPath("/project", file))).toBe(file)
  })
})

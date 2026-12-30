import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// The Release workflow creates the git tag itself and publishes with `npm publish`, so Changesets only versions.
// A scoped package publishes as restricted unless access is public, in the manifest and in the changesets config.
describe("this package's release configuration", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
    private?: boolean
    description: string
    publishConfig?: Record<string, unknown>
  }
  const config = JSON.parse(readFileSync(".changeset/config.json", "utf8")) as {
    access?: string
    privatePackages?: unknown
  }

  it("is publishable to npm publicly, by the workflow and by hand", () => {
    expect(manifest.private).toBeUndefined()
    // npm makes provenance only inside a supported CI and refuses a publish that asks for it anywhere else
    // (libnpmpublish ensureProvenanceGeneration). The workflow passes --provenance itself, so the manifest
    // leaves it out and a hand `npm publish` still works.
    expect(manifest.publishConfig).toEqual({ access: "public" })
    expect(manifest.description).not.toMatch(/not on npm/iu)
  })

  it("sets changesets access to public whenever the package is not private", () => {
    if (manifest.private !== true) {
      expect(
        config.access,
        'Set "access": "public" in .changeset/config.json; a scoped package otherwise publishes as restricted.',
      ).toBe("public")
    }
  })

  it("has no private-package settings, because the package is not private", () => {
    expect(config.privatePackages).toBeUndefined()
  })

  it("publishes only once the owner sets the NPM_PUBLISH repository variable", () => {
    const release = readFileSync(".github/workflows/release.yml", "utf8")
    expect(release).toContain(
      "if: needs.release.outputs.new-tag != '' && vars.NPM_PUBLISH == 'true'",
    )
    expect(release).toContain("npm publish --provenance --access public")
  })
})

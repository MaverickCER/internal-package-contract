import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8")

describe("the pin-sync workflow", () => {
  const text = read(".github/workflows/dependency-pin-sync.yml")
  it("accepts an optional token that can push workflow files, and falls back to the default one", () => {
    expect(text).toMatch(/secrets:\n {6}PIN_SYNC_TOKEN:[\s\S]*?required: false/)
    expect(text).toContain("token: ${{ secrets.PIN_SYNC_TOKEN || github.token }}")
    expect(
      text.match(/GH_TOKEN: \$\{\{ secrets\.PIN_SYNC_TOKEN \|\| github\.token \}\}/g),
    ).toHaveLength(2)
    expect(text).not.toContain("GH_TOKEN: ${{ github.token }}")
  })
  it("uses PIN_SYNC_TOKEN only with the run's own token behind it, so a blank secret means the default token, never a shared one", () => {
    const uses = [...text.matchAll(/\$\{\{\s*secrets\.PIN_SYNC_TOKEN([^}]*)\}\}/gu)].map((match) =>
      match[1]!.trim(),
    )
    expect(uses.length).toBe(3)
    expect(new Set(uses)).toEqual(new Set(["|| github.token"]))
    // The secret is declared optional and with no default value of its own.
    const declaration = /secrets:\n {6}PIN_SYNC_TOKEN:\n((?: {8}.*\n)+)/u.exec(text)?.[1] ?? ""
    expect(declaration).toContain("required: false")
    expect(declaration).not.toMatch(/default:/u)
    // The consumer's template passes its own secret through and sets nothing in its place.
    const template = read("template/package/.github/workflows/sync-internal-package-contract.yml")
    expect(template).toContain("PIN_SYNC_TOKEN: ${{ secrets.PIN_SYNC_TOKEN }}")
    expect(template.match(/PIN_SYNC_TOKEN:/gu)).toHaveLength(1)
  })
  it("moves a git dependency with `upgrade` when the installed release has it, and by hand when it does not", () => {
    expect(text).toContain("npm ci --ignore-scripts")
    expect(text).toContain('[ -f "node_modules/${DEP}/scripts/upgrade/run.mjs" ]')
    expect(text).toContain('node "node_modules/${DEP}/bin/contract.mjs" upgrade "${LATEST_TAG}"')
    expect(text).toContain(
      'npm install --save-dev --ignore-scripts "${DEP}@github:${REPO_SLUG}#${LATEST_TAG}"',
    )
  })
  it("names the changeset file with no slash, so a scoped dependency does not point at a missing folder", () => {
    expect(text).toContain('cat > ".changeset/sync-${DEP//\\//-}-${TARGET}.md" <<EOF')
    expect(text).not.toContain("sync-${DEP}-")
  })
  it("commits everything the upgrade changed, not only the pin", () => {
    expect(text).toContain('if [ -z "$(git status --porcelain)" ]; then')
    expect(text).toMatch(/\n {10}git add -A\n/)
  })
  it("names the same token permissions everywhere a person reads them", () => {
    // ci/env.schema.ts is the source: docs/ENVIRONMENT.md is generated from it, and doctor repeats it offline.
    const getListed = (prose: string): string[] => {
      const list =
        /((?:"?[A-Z][a-z]+(?: [a-z]+)?"?, )+"?[A-Z][a-z]+(?: [a-z]+)?"? and "?[A-Z][a-z]+"?) write access/.exec(
          prose.replace(/\s+/g, " "),
        )?.[1]
      return (list ?? "").split(/, | and /).map((name) => name.replaceAll('"', ""))
    }
    const permissions = getListed(read("ci/env.schema.ts"))
    expect(permissions).toEqual(["Contents", "Pull requests", "Workflows", "Actions"])
    for (const file of ["docs/ENVIRONMENT.md", "scripts/doctor/run.mjs"])
      expect(getListed(read(file)), file).toEqual(permissions)
  })
  it("points the workflow's secret description at the caller's generated catalog instead of listing permissions", () => {
    const description = /PIN_SYNC_TOKEN:\n\s+description: >-\n([\s\S]*?)\n\s+required:/.exec(
      text,
    )?.[1]
    // The caller's catalog is generated from the release it pins. This repository's `main` can be newer.
    expect(description).toContain(
      "calling repository's `docs/ENVIRONMENT.md#ci-secrets-pin_sync_token`",
    )
    expect(description).toContain("`internal-package-contract env`")
    expect(description).not.toMatch(/https?:\/\//)
    expect(description).not.toMatch(/write access/)
  })
  it("leaves the permission list out of the release page and links to the generated catalog instead", () => {
    const readme = read("docs/release.md")
    expect(readme).toContain("(ENVIRONMENT.md#ci-secrets-pin_sync_token)")
    expect(read("docs/ENVIRONMENT.md")).toContain('<a id="ci-secrets-pin_sync_token"></a>')
    expect(readme).not.toMatch(/[A-Z][a-z]+(?: [a-z]+)?"?,? and "?[A-Z][a-z]+"? write access/)
  })
  it("is called with the token by the scaffolded consumer workflow", () => {
    const consumer = read("template/package/.github/workflows/sync-internal-package-contract.yml")
    expect(consumer).toContain("PIN_SYNC_TOKEN: ${{ secrets.PIN_SYNC_TOKEN }}")
  })
})

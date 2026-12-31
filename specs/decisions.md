# Researched decisions

Each record follows the research standard: the question, how it was searched, the sources for and against, the
source relied on and why, the confidence, the date read, and what would change the decision. Each quote was
checked word for word in the raw page, whose SHA-256 is given. A record marked
**judgement** rests on reasoning, not on a source that settles it.

## Turning a CI test service off without a second job

- **Question:** can a GitHub Actions job declare a service container that starts only when a package asks for it?
- **Searched:** the workflow syntax reference, sections `jobs.<job_id>.services` and `jobs.<job_id>.container`, for
  any rule about an empty or conditional image.
- **For:** "If `jobs.<job_id>.services.<service_id>.image` is assigned an empty string, the service will not start."
  ([Workflow syntax for GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax),
  read 2026-12-23, raw HTML SHA-256 `133117138841012e77a96c3b5ea4f7a4d5d1f0e6ff9d9eda657d4bb977f6b3ba`).
- **Against:** none found. The same page says nothing about an empty `container.image`, so that form is not used.
- **Relied on:** the vendor's reference, which is normative for its own runner.
- **Confidence:** high. `test/contract-workflow-services.test.ts` pins the wiring; a run on GitHub would show a
  regression.
- **Would change it:** the sentence leaving the reference, or a run that starts a container for an empty image.

## Reading a job output in the service image

- **Question:** which contexts can `jobs.<job_id>.services` read?
- **Searched:** the contexts reference, its context availability table.
- **For:** the row "`jobs.<job_id>.services` | `github, needs, strategy, matrix, vars, inputs`"
  ([Contexts reference](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts), read
  2026-12-23, raw HTML SHA-256 `b88a899962436d74b1af2cb14a938d504c8e6ed7c230f761d68e58426654efb0`). `needs` is listed, so `needs.ci-options.outputs.postgres-image` is allowed.
- **Against:** the table names the `services` key, not `services.<id>.image` itself.
- **Relied on:** the vendor's table, read as covering every field under the key.
- **Confidence:** medium until the first run on GitHub confirms it.
- **Would change it:** a workflow validation error on `image: ${{ needs... }}`.

## jq on the Windows runners

- **Question:** do the GitHub-hosted Windows images include jq, which a workflow test runs?
- **Searched:** the image manifests in `actions/runner-images`, `images/windows/*-Readme.md`.
- **For:** "jq 1.8.2" in `Windows2025-Readme.md` and `Windows2022-Readme.md` (git blob `6cd650c` of the 2025 file, read
  raw 2026-12-23).
- **Against:** none found. A self-hosted Windows runner may lack it.
- **Relied on:** the image maintainers' own manifest.
- **Confidence:** high for GitHub-hosted runners. On another machine the test fails and says to install jq.
- **Would change it:** jq leaving the manifest.

## The npm package name

- **Question:** under which name does this package publish to npm?
- **Searched:** `npm view internal-package-contract` and `npm view @maverickcer/internal-package-contract`
  (registry.npmjs.org, 2026-12-23): both not found, so both are free.
- **For the unscoped name:** consumers already import `internal-package-contract/...`, so no import changes.
  repo-contract and data-cap publish unscoped.
- **For the scope:** env-cap and shared publish as `@maverickcer/*`, and a scope cannot be squatted by others.
- **Chosen:** `@maverickcer/internal-package-contract`. **Owner decision** (2026-12-23): the package is internal, so
  it sits under the owner's scope, with no placeholder under the unscoped name. The `internal-package-contract`
  command and the `"internal-package-contract"` settings key in package.json keep the unscoped name.
- **What follows from it:** consumers rename the dependency and their import specifiers, which `upgrade` does
  (MIGRATING.md). Every first-install line names the scope, because an uninstalled `npx internal-package-contract`
  asks the registry for a name this package does not own; `test/package-name.test.ts` holds that line.
- **Would change it:** a new owner decision.

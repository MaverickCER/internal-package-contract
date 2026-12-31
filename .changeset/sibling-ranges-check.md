---

    "@maverickcer/internal-package-contract": minor
    ---

    New standard check, `SiblingRanges`: every range a package declares on a sibling package (by default every
    `@maverickcer/` package, `repo-contract`, `data-cap` and `internal-package-contract`) must admit that sibling's
    latest published version. A stale range fails with the range to write. When the registry does not answer, the result
    is "not verified", a new result class: the summary line counts it as "N not verified", `report.json` gives it the
    class `unverified`, and it does not fail the run. In a release run (`IPC_RELEASE=1`, which the shared release workflow
    sets) the same answer fails. Replace the check to change the siblings or the registry:
    `checks.SiblingRanges = createSiblingRangesCheck(env, { siblings: ["@acme/*"] })`.

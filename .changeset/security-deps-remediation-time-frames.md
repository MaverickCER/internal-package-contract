---
"@maverickcer/internal-package-contract": minor
---

`SecurityDeps` enforces dependency remediation time frames. An exception record names the day its advisory was
`published` (`YYYY-MM-DD`). The check accepts the finding only until that day plus the frame of its severity: 14 days
for `high` and `unknown`, 30 for `moderate`, 90 for `low` and `info`. After that the contract fails until the
component is updated, replaced or removed. A `published` day after today fails too, since it would stretch the frame.
No record can accept a critical advisory. `createSecurityDepsCheck({ remediationDays })` takes a repo's own frames.

`upgrade` adds `.github/workflows/dependency-advisories.yml`, which runs `SecurityDeps` every day. So a frame that
ends between pull requests fails that day's run.

The template SECURITY.md lists the frames, and targets for libraries with no advisory: reviewed at least every 90
days, with a major update taken or declined in writing within 180 days. No check enforces those targets. A test holds
the table to `REMEDIATION_DAYS`, so a changed default fails until the text follows.

To move:

- Add `"published": "YYYY-MM-DD"`, the advisory's publication day from its advisory page, to each record in
  `.repo-contract/exceptions/security-deps.json`. A record without it fails as incomplete.
- A record whose advisory is older than its frame fails at once: update, replace or remove the component.
- Run `upgrade` to add the daily workflow, and copy the template's time-frame section into your SECURITY.md.

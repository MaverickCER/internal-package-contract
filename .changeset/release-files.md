---
"@maverickcer/internal-package-contract": minor
---

`internal-package-contract release-files` writes every file that carries the version after `changeset version`:
`update-baseline`, then `generate`, then `skill` and `site` when the package has their JSON, stopping at the first
that fails. The template's `version` script runs it. In a release run, a package with `docs/skill.json` fails until
`AgentSkill` is on.

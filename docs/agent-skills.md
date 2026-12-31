# Agent skills

For a maintainer who ships a manual for agents with the package.

`internal-package-contract skill` writes `skills/<name>/SKILL.md`, a manual short enough to load every time (600
words by default, 1000 at most), and `skills/<name>/references/api.md`, the signatures. `skill --check` writes
nothing and fails when the output is stale. Nearly all of it is read from `package.json`, `docs/surface.json` and
the committed API baselines; the rest lives in `docs/skill.json`:

```json
{
  "when": "Load when a task calls widget(). Skip it for anything else.",
  "purpose": "One sentence: what a reader gets from it.",
  "notFor": "What it is not for.",
  "example": { "file": "examples/basic.ts", "lines": [3, 20] },
  "rules": ["What an agent must do, or must never do, that its types do not say."],
  "behavior": ["What happens that would surprise a reader."],
  "mistakes": [{ "wrong": "what an agent writes", "right": "what to write instead" }],
  "verify": ["How to tell it worked."],
  "references": [{ "when": "When to read more", "path": "GUIDE.md" }],
  "next": [{ "skill": "error-cap", "when": "a failure needs a coded error." }]
}
```

`next` is optional: up to five skills to load after this one, each by its `skills/<name>/` folder name, listed in
the skill's "Next" section.

The example is taken from a real file, at most `LONGEST_EXAMPLE` long in `scripts/skill/inspect.mjs`. `when`
is at most 300 characters. `add check AgentSkill` turns on `AgentSkill`, which fails on a stale, invalid or
over-budget skill. It judges shape and size, never whether the advice is good; nothing measures whether a skill
makes an agent more accurate.

**Next:** [Customizing](customizing.md).

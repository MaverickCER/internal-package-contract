<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# AgentSkill

For a maintainer whose `contract` run reports `AgentSkill` and wants to know what it reads and why it fails.

The skill files an AI agent loads for this package are what `internal-package-contract skill` would write now.

It is off until the package names it: `internal-package-contract add check AgentSkill`.

## Reads

`docs/skill.json` and the files under `skills/<name>/`, through `scripts/check-agent-skill.mjs` and `scripts/skill/inspect.mjs`. The rest comes from what the package already says about itself: name, version, exports, API.

## Fails when

Fails when `docs/skill.json` is missing or invalid. Fails when the manual is over its word budget. Fails when a written file differs from what would be written now. Never warns. It judges shape and size, never whether the advice is good.

## Passes when

None of the conditions above holds.

## Exceptions

None. Run `npx internal-package-contract skill` and commit the result.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

Not in the standard set: a package turns it on by name in package.json (`add check AgentSkill`). It then runs wherever that package's contract runs, waiting on nothing, since it reads source files only.

## Run it alone

```sh
npx internal-package-contract --checks AgentSkill
```

**Next:** [Customizing](../customizing.md).

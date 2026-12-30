# Optional checks

For a maintainer who turns on a check that not every package needs.

A check that not every package needs is off until the package names it. There are four: `AmbientCapabilities`,
`QuickStart`, `UpdateFrames` and `AgentSkill` ([Agent skills](agent-skills.md#agent-skills)). `internal-package-contract add check <Name>` writes
the name under `"internal-package-contract"."checks"` in `package.json`, with its settings beside it. `init` never
turns one on.

Each check is named under `"internal-package-contract"."checks"` in `package.json`. One line says what turns it on
and what it needs (`OPTIONAL_CHECKS` in `checks/optional.ts`); `test/optional-checks.test.ts` keeps this table and
the code the same:

| Check               | Turned on by                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| AgentSkill          | Run `add check AgentSkill`; it reads `docs/skill.json`.                                                                   |
| AmbientCapabilities | Run `add check AmbientCapabilities`; the `ambientCapabilities` block of package.json lists what each entry point may use. |
| QuickStart          | Run `add check QuickStart`; the README marks the commands to run.                                                         |
| UpdateFrames        | Run `add check UpdateFrames`; it needs no setting.                                                                        |

`AmbientCapabilities` reads the tarball npm would publish. It fails if a shipped file reaches `node:fs`,
`node:child_process` or `process.env` outside the entry points listed for that capability. It also fails if a
shipped file declares a forbidden dependency. Each capability lists its allowed entry points (`"bin"`, or an
export such as `"./node"`); a capability that is not listed is not checked. Bundled code under `node_modules/`
is not read: npm packs it only for bundled packages and their own dependencies.

```json
"internal-package-contract": {
  "checks": ["AmbientCapabilities"],
  "ambientCapabilities": {
    "child_process": [],
    "env": [],
    "fs": ["bin", "./eslint-plugin"],
    "forbiddenDependencies": ["cross-spawn"]
  }
}
```

It is a textual defense, not a proof. It reads a name built from literal pieces as the name: `"process" + ".env"`,
template parts, `String.fromCharCode(...)`, `process["en" + "v"]`, `{ ["en" + "v"]: x } = process` and
`["e", "nv"].join("")` all fail like `process.env`. A name that comes from a variable, a call or another file is out
of reach.

Some packages ship text that a child process runs: a `node -e` script handed to `spawn`, a CI runner template that
reads `GITHUB_ACTIONS`. That text reads the environment for the process it is handed to, not for the package. List
each span under `"governedText"`, with the file as the tarball lists it, the lines (`"lines": [12, 20]`) or a pair
of comments in the file (`"marker": "runner"`, between `ipc-governed:begin runner` and `ipc-governed:end runner`),
the capability, the target process and the reason:

```json
"ambientCapabilities": {
  "env": [],
  "governedText": [
    {
      "file": "dist/run.js",
      "marker": "runner",
      "capability": "env",
      "target": "the node -e child started by runChild()",
      "reason": "The script is a string handed to the spawned node child; it reads CI there, not in the package."
    }
  ]
}
```

The reason holds at least 40 characters and does not put the span off: a reason with `later`, `todo` or `for now` fails. The check
never hides a governed span. Its result lists each one as `governed: child-process text` with the file, the lines
and the reason, and does not count those lines as scanned clean. A read outside the span fails as any other read does. An entry that
matches no file, a marker pair that is missing or unpaired, a span that holds no read of its capability, a
capability the package does not forbid, and a file that is already an allowed entry point all fail as stale, with
the fix on the same line.

`UpdateFrames` fails when a dependency the package ships is behind an update for longer than its time frame: 90 days
for a patch or minor of the installed major, 180 days for a new major (`scripts/update-frames.mjs`). It asks the
npm registry when each release came out, and degrades as `UpdateFrames:lookup` when it cannot. A dependency
installed from git, a file or another registry has no release dates there; the result names it and does not judge it.
A major the package will not take is declined with a reason in `.repo-contract/declined-updates.json`:

```json
[{ "name": "@types/node", "major": 26, "reason": "The types follow engines.node, which is >=24." }]
```

The same frames cover the GitHub Actions the workflows pin. `UpdateFrames` reads each `uses: owner/repo@<commit> # vX.Y.Z`
line, asks GitHub (`gh api`) when that action's releases came out, and reports a pin that is behind. An action pinned
without a release comment, or one that publishes no releases, is named and not judged. Decline a major of an action by
`owner/repo` in the same file.

`internal-package-contract tool ambient` gives the same answer without running the contract. A package with its
own contract file imports `createAmbientCapabilitiesCheck` from `@maverickcer/internal-package-contract/checks/ambient-capabilities`.

`QuickStart` runs the README's first commands against the tarball npm would publish. Mark them by putting
`<!-- quick-start:begin -->` on the line before a fenced `sh` block and `<!-- quick-start:end -->` on the line
after it. The block holds one command per line, and one of them installs the package.
`repo-contract quick-start` packs the package and makes an empty project: a directory holding only a
`package.json`. The command that installs the package installs the tarball instead. Each line then runs in a
shell, in order, within five minutes in total. The check fails on a command that exits non-zero, with its last
output. It also fails on a README with no marked block, and on a block that never installs the package.

`add check QuickStart` writes only the name; the check reads no settings. Its commands reach the registry. A
command that fails with a network error code (`ENOTFOUND`, `EAI_AGAIN`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`)
is the `QuickStart:network` degradation. Any other failed install is a finding.

**Next:** [Customizing](customizing.md).

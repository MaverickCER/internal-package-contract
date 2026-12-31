// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The GitHub Actions a package's workflows use, judged against the same update time frames as its dependencies
// (scripts/update-frames.mjs). An action is pinned to a commit with its release in a trailing comment:
//
//   - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
//
// `getActionPins` reads those lines. `getLookupReleases` asks GitHub when each action's releases came out, through a
// client the caller passes in, so nothing here opens a connection by itself. `getActionProblems` hands the answers to
// `getFrameProblems`. A pin whose release is not a stable x.y.z version, and an action that publishes no releases, are
// named and not judged: there is no date to measure.

import { getFrameProblems } from "./update-frames.mjs"

const USES = /^[ \t]*(?:-[ \t]+)?uses:[ \t]*([^\s#]+)[ \t]*(?:#[ \t]*(\S+))?/gmu
const STABLE = /^v?(\d+\.\d+\.\d+)$/u
const FULL_SHA = /^[0-9a-f]{40}$/u

/**
 * @param {readonly { file: string, text: string }[]} workflows - each workflow file's path and text.
 * @returns {{ name: string, ref: string, version: string | undefined, file: string }[]} every use of an action from
 *   another repository, in file order. A local action (`./`) and a Docker image are not an action to judge. `version`
 *   is the stable release the pin's comment names, or the tag when the action is pinned by tag; else undefined.
 */
export function getActionPins(workflows) {
  const pins = []
  for (const { file, text } of workflows) {
    for (const match of text.matchAll(USES)) {
      const target = match[1]
      if (target.startsWith("./") || target.startsWith("docker://")) continue
      const at = target.lastIndexOf("@")
      if (at === -1) continue
      const segments = target.slice(0, at).split("/")
      if (segments.length < 2) continue
      const ref = target.slice(at + 1)
      // A pin by commit says its release in the comment, when it has one; a pin by tag is the release.
      const named = FULL_SHA.test(ref) ? String(match[2]) : ref
      pins.push({
        name: `${segments[0]}/${segments[1]}`,
        ref,
        version: STABLE.exec(named)?.[1],
        file,
      })
    }
  }
  return pins
}

/** @param {string} text - what `gh` printed. @returns {any[] | undefined} the releases, or undefined when it is not a list. */
function readReleases(text) {
  try {
    const releases = JSON.parse(text)
    if (Array.isArray(releases)) return releases
  } catch {
    // Not JSON: no list either.
  }
  return undefined
}

/**
 * Asks GitHub when each action's releases came out.
 * @param {readonly string[]} names - the actions, as `owner/repo`.
 * @param {(args: string[]) => { status: number | null, stdout: string, stderr: string }} gh - runs `gh`.
 * @returns {{ registry: Record<string, { latest: string, time: Record<string, string> }>, none: string[], failed: string[] }}
 *   what the registry holds for each action that publishes releases, the actions that publish none, and the ones
 *   GitHub could not answer for.
 */
export function getLookupReleases(names, gh) {
  const registry = Object.create(null)
  const none = []
  const failed = []
  for (const name of names) {
    const list = gh([
      "api",
      `repos/${name}/releases?per_page=100`,
      "--jq",
      "[.[] | select(.draft | not) | select(.prerelease | not) | {tag: .tag_name, at: .published_at}]",
    ])
    const latest = gh(["api", `repos/${name}/releases/latest`, "--jq", ".tag_name"])
    const releases = list.status === 0 ? readReleases(list.stdout) : undefined
    if (releases === undefined) {
      failed.push(name)
      continue
    }
    const time = Object.create(null)
    for (const { tag, at } of releases) {
      const version = STABLE.exec(String(tag))?.[1]
      if (version !== undefined && typeof at === "string") time[version] = at
    }
    const newest = latest.status === 0 ? STABLE.exec(latest.stdout.trim())?.[1] : undefined
    if (newest === undefined || Object.keys(time).length === 0) none.push(name)
    else registry[name] = { latest: newest, time }
  }
  return { registry, none, failed }
}

/**
 * @param {object} input
 * @param {ReturnType<typeof getActionPins>} input.pins
 * @param {Record<string, { latest: string, time: Record<string, string> }>} input.registry - from {@link getLookupReleases}.
 * @param {readonly { name: string, major: number }[]} input.declined - the majors declined in writing, by `owner/repo`.
 * @param {number} input.now - the clock, in milliseconds.
 * @returns {string[]} one problem per action release past a frame, each naming the workflows and what to do.
 */
export function getActionProblems({ pins, registry, declined, now }) {
  /** @type {Map<string, { name: string, version: string, files: Set<string> }>} */
  const distinct = new Map()
  for (const { name, version, file } of pins) {
    if (version === undefined) continue
    const key = `${name}\0${version}`
    const entry = distinct.get(key) ?? { name, version, files: new Set() }
    entry.files.add(file)
    distinct.set(key, entry)
  }
  return [...distinct.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    .flatMap(({ name, version, files }) =>
      getFrameProblems({
        installed: { [name]: version },
        registry: { [name]: registry[name] },
        declined,
        now,
        update: (action, release) =>
          `Pin ${action} to the commit of v${release} in ${[...files].sort().join(", ")} (\`uses: ${action}@<commit> # v${release}\`), then run the workflows.`,
      }).map((problem) => `GitHub Action ${problem}`),
    )
}

/**
 * @param {ReturnType<typeof getActionPins>} pins
 * @param {readonly string[]} none - the actions that publish no release to measure.
 * @returns {string[]} the actions that cannot be judged, each with the reason: no release named in the pin's
 *   comment, or no release on GitHub.
 */
export function getUnjudgedActions(pins, none) {
  const names = new Set()
  for (const { name, version } of pins) {
    if (version === undefined)
      names.add(`${name} (the pin names no release; add \`# vX.Y.Z\` after the commit)`)
    else if (none.includes(name)) names.add(`${name} (GitHub lists no release of it)`)
  }
  return [...names].sort()
}

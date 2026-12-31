// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The sibling packages a package's "works-with" README region can name. One list, shared by every package, so a
// package's README says the same thing about a sibling as the sibling's own README does.
//
// `id` is the repository name and the link's text. `npm` is the name to install, or null for a package that is not
// published to npm. `aliases` are the other words a bridge path uses for the package (`./env` names env-cap).
// `label` and `summary` complete the sentence "**<label>:** <summary> with [<id>](<repository>) (...)".

const OWNER_URL = "https://github.com/MaverickCER"

/**
 * @typedef {object} Sibling
 * @property {string} id
 * @property {string | null} npm
 * @property {string} repository
 * @property {string} label
 * @property {string} summary
 * @property {readonly string[]} aliases
 */

/** @type {readonly Sibling[]} */
export const ECOSYSTEM_CATALOG = [
  {
    id: "internal-package-contract",
    npm: null,
    repository: `${OWNER_URL}/internal-package-contract`,
    label: "Engineering standard",
    summary: "hold a package to one set of CI checks, workflows and generated documents",
    aliases: ["ipc", "contract"],
  },
  {
    id: "repo-contract",
    npm: "repo-contract",
    repository: `${OWNER_URL}/repo-contract`,
    label: "Check results",
    summary: "report every CI tool as pass, warn or fail, with a reason and reviewable exceptions",
    aliases: [],
  },
  {
    id: "error-cap",
    npm: "@maverickcer/error-cap",
    repository: `${OWNER_URL}/error-cap`,
    label: "Errors",
    summary: "normalize errors and show a client only what a default-deny policy allows",
    aliases: ["error", "errors"],
  },
  {
    id: "env-cap",
    npm: "@maverickcer/env-cap",
    repository: `${OWNER_URL}/env-cap`,
    label: "Environment",
    summary: "validate environment variables against typed contracts",
    aliases: ["env"],
  },
  {
    id: "data-cap",
    npm: "data-cap",
    repository: `${OWNER_URL}/data-cap`,
    label: "Data",
    summary: "declare the fields a capability owns and the getters and mutators that reach them",
    aliases: ["data"],
  },
]

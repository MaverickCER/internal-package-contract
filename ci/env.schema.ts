// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What this repository's workflows and scripts read from the environment, written down once. None of it is required:
// every variable has a default, a missing credential is a warning, and a missing setting takes its default.
// `internal-package-contract env` reads this file (it never runs it) and writes docs/ENVIRONMENT.md.
import { createEnv, documentEnv } from "../reexports/env-cap/index.ts"

// Anything is accepted: none of these is required, and a missing one is not an error.
const accept = (): true => true

const CI_SECRETS = {
  PIN_SYNC_TOKEN: { default: "", validator: accept },
  SOCKET_SECURITY_API_KEY: { default: "", validator: accept },
}

const TOOL_SETTINGS = {
  IPC_RELEASE: { default: "", validator: accept },
  IPC_LOGS: { default: "failing", validator: accept },
  CODE_SCANNING_MAX_PAGES: { default: "20", validator: accept },
  SOCKET_SCORE_RETRY_WAIT_MS: { default: "5000", validator: accept },
  CHROME_PATH: { default: "", validator: accept },
  PUPPETEER_EXECUTABLE_PATH: { default: "", validator: accept },
  IPC_CHROME_FETCH: { default: "1", validator: accept },
}

export const CI_SECRETS_ENV = createEnv(CI_SECRETS, { name: "ci-secrets" })
export const TOOL_SETTINGS_ENV = createEnv(TOOL_SETTINGS, { name: "tool-settings" })

documentEnv(CI_SECRETS, {
  category: "CI secrets",
  variables: {
    PIN_SYNC_TOKEN: {
      description:
        "Optional. Lets the pin-sync workflow change workflow files and start CI on its pull request; without it the workflow cannot push workflow-file changes, and `internal-package-contract upgrade <tag>` does the same by hand.",
      refreshInstructions:
        "Create a fine-grained personal access token for this repository with Contents, Pull requests, Workflows and Actions write access, then replace the repository secret PIN_SYNC_TOKEN (Settings > Secrets and variables > Actions). Then set its `expiresAt` in `ci/env.schema.ts` to the token's expiry, so a weekly check can warn before it lapses.",
      sensitivity: "secret",
    },
    SOCKET_SECURITY_API_KEY: {
      description:
        "Optional. Read by the `socket` CLI while the contract runs, for the SecuritySocket check. Without it that check warns; under CI the warning fails unless `.repo-contract/exceptions/environment.json` records `environment:SecuritySocket:no-key`.",
      refreshInstructions:
        "Create an API token at socket.dev (Settings > API Tokens) with the `packages:list` permission, then replace the repository secret SOCKET_SECURITY_API_KEY.",
      sensitivity: "secret",
    },
  },
})

documentEnv(TOOL_SETTINGS, {
  category: "Tool settings",
  variables: {
    IPC_RELEASE: {
      description:
        "Set to 1 while a release is verified, so a prompt a maintainer left unanswered fails the run (PromptBlocks).",
    },
    IPC_LOGS: {
      description:
        "Which per-check logs the contract keeps: all, failing (the default) or off. The --logs flag wins.",
    },
    CODE_SCANNING_MAX_PAGES: {
      description: "How many pages of code-scanning alerts to read before stopping.",
    },
    SOCKET_SCORE_RETRY_WAIT_MS: {
      description:
        "How long to wait, in milliseconds, before asking Socket for a package score again.",
    },
    CHROME_PATH: {
      description:
        "A Chrome or Chromium to use for the accessibility scan, read when PUPPETEER_EXECUTABLE_PATH is not set.",
    },
    PUPPETEER_EXECUTABLE_PATH: {
      description:
        "A Chrome or Chromium to use for the accessibility scan, under the name Puppeteer uses. It wins over CHROME_PATH.",
    },
    IPC_CHROME_FETCH: {
      description:
        "0 stops the accessibility scan fetching the pinned Chrome for Testing build when no Chrome is found; it then degrades as Accessibility:no-chrome.",
    },
  },
})

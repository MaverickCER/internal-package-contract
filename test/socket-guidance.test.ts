import { beforeEach, describe, expect, it, vi } from "vitest"
import { resolveOwnerRepo } from "../scripts/github-repo.mjs"
import { getIsCiEnvironment, formatSocketGuidance } from "../checks/socket-guidance.js"
import type { SocketProblem } from "../checks/socket-guidance.js"

vi.mock("../scripts/github-repo.mjs", () => ({ resolveOwnerRepo: vi.fn() }))

const REPO = { owner: "MaverickCER", repo: "data-cap" }
const SECRETS = "https://github.com/MaverickCER/data-cap/settings/secrets/actions"

describe("getIsCiEnvironment()", () => {
  it("is true for a truthy CI value or GitHub Actions", () => {
    expect(getIsCiEnvironment({ CI: "true" })).toBe(true)
    expect(getIsCiEnvironment({ CI: "1" })).toBe(true)
    expect(getIsCiEnvironment({ GITHUB_ACTIONS: "true" })).toBe(true)
    expect(getIsCiEnvironment({ CI: "false", GITHUB_ACTIONS: "true" })).toBe(true)
  })
  it("is false for empty, false, 0, unset or non-true GITHUB_ACTIONS", () => {
    expect(getIsCiEnvironment({})).toBe(false)
    expect(getIsCiEnvironment({ CI: "" })).toBe(false)
    expect(getIsCiEnvironment({ CI: "false" })).toBe(false)
    expect(getIsCiEnvironment({ CI: "0" })).toBe(false)
    expect(getIsCiEnvironment({ GITHUB_ACTIONS: "false" })).toBe(false)
  })
})

const MOCKED_RESOLVE = vi.mocked(resolveOwnerRepo)

describe("formatSocketGuidance()", () => {
  beforeEach(() => MOCKED_RESOLVE.mockReset())

  const getLocal = (problem: SocketProblem) => formatSocketGuidance(problem, {}, REPO)
  const getCi = (problem: SocketProblem) => formatSocketGuidance(problem, { CI: "true" }, REPO)

  it("local, not signed in: exact sign-in steps", () => {
    expect(getLocal("not-authenticated")).toBe(
      [
        "Socket scan could not run: you are not signed in to Socket on this machine.",
        "  1. Run `npx internal-package-contract doctor`: its output lists the Socket token and CLI steps with the values to enter.",
        "  2. Sign in: `socket login` (opens your browser).",
        "  3. Confirm with `socket config list` that `apiToken` is set and `defaultOrg` is your organization.",
        "  4. Re-run `npm run contract`.",
        "This check never passes without a scan.",
      ].join("\n"),
    )
  })

  it("CI, no token: exact secret setup steps with a direct link to this repo's secrets page", () => {
    expect(getCi("not-authenticated")).toBe(
      [
        "Socket scan could not run: no Socket API token is available to this CI run.",
        "  1. Run `npx internal-package-contract doctor`: its output lists the Socket token and CLI steps with the values to enter.",
        "  2. Create a Socket API token at socket.dev (Settings > API Tokens) with the `packages:list` permission.",
        `  3. Add it to GitHub as a repository secret named SOCKET_SECURITY_API_KEY: ${SECRETS} (Settings > Secrets and variables > Actions > New repository secret). For several repositories, add it once as an organization secret instead.`,
        "  4. Make sure the workflow step that runs the contract maps it: `env:` / `SOCKET_SECURITY_API_KEY: ${{ secrets.SOCKET_SECURITY_API_KEY }}`.",
        "This check never passes without a scan.",
      ].join("\n"),
    )
  })

  it("local, CLI missing: install then sign in", () => {
    const text = getLocal("cli-not-installed")
    expect(text).toContain("the `socket` CLI is not installed")
    expect(text).toContain("2. Install it: `npm install --global @socketsecurity/cli`.")
    expect(text).toContain("3. Sign in: `socket login`")
    expect(text).not.toContain("SOCKET_SECURITY_API_KEY")
  })

  it("CI, CLI missing: install in the workflow, then the secret steps", () => {
    const text = getCi("cli-not-installed")
    expect(text).toContain("2. Install it in the workflow before the contract step:")
    expect(text).toContain(SECRETS)
    expect(text).not.toContain("socket login")
  })

  it("token rejected differs between CI and local", () => {
    expect(getLocal("token-rejected")).toContain(
      "2. Sign in again: `socket logout` then `socket login`.",
    )
    expect(getLocal("token-rejected")).toContain("SOCKET_CLI_API_TOKEN")
    expect(getCi("token-rejected")).toContain("Replace the SOCKET_SECURITY_API_KEY secret")
    expect(getCi("token-rejected")).toContain(SECRETS)
    expect(getCi("token-rejected")).not.toContain("socket logout")
  })

  it("network and rate limiting give environment-appropriate hints", () => {
    expect(getLocal("network-unreachable")).toContain("this check has no offline mode")
    expect(getCi("network-unreachable")).toContain("api.socket.dev")
    expect(getLocal("rate-limited")).toContain("Wait a few minutes")
    expect(getCi("rate-limited")).toContain("quota units")
  })

  it("resolves the repository from origin when none is passed, and falls back to a placeholder", () => {
    MOCKED_RESOLVE.mockReturnValue({ owner: "o", repo: "r" })
    expect(formatSocketGuidance("not-authenticated", { CI: "true" })).toContain(
      "https://github.com/o/r/settings/secrets/actions",
    )
    MOCKED_RESOLVE.mockReturnValue(undefined)
    expect(formatSocketGuidance("not-authenticated", { CI: "true" })).toContain(
      "https://github.com/<owner>/<repo>/settings/secrets/actions",
    )
  })

  it("always ends the local fix with a re-run, and tells CI how to replace a rejected token", () => {
    expect(getLocal("cli-not-installed")).toContain("Re-run `npm run contract`.")
    expect(getLocal("token-rejected")).toContain("Re-run `npm run contract`.")
    expect(getCi("token-rejected")).toContain(
      "Create a new Socket API token (socket.dev > Settings > API Tokens, `packages:list` permission).",
    )
  })
  it("links doctor as the first step of every failure the environment causes, and of no other", () => {
    for (const problem of ["cli-not-installed", "not-authenticated", "token-rejected"] as const) {
      for (const render of [getLocal, getCi]) {
        expect(render(problem), problem).toMatch(
          /\n {2}1\. Run `npx internal-package-contract doctor`/,
        )
      }
    }
    expect(getLocal("network-unreachable")).not.toContain("doctor")
    expect(getCi("rate-limited")).not.toContain("doctor")
  })
  it("tells a network failure to check the connection first", () => {
    expect(getLocal("network-unreachable")).toContain(
      "Check your network connection, proxy and VPN, then re-run the contract.",
    )
  })
})

import { spawnSync } from "node:child_process"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { spawnContract } from "../scripts/contract-workspaces.mjs"

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawnSync: vi.fn(),
}))

const spawned = vi.mocked(spawnSync)
const end = (status: number | null) =>
  spawned.mockReturnValue({ status } as ReturnType<typeof spawnSync>)
const INPUT = {
  cwd: "/repo/packages/alpha",
  args: ["--strict", "--checks", "Lint"],
  env: { CI: "1" },
  json: false,
  executable: "/ipc/bin/contract.mjs",
}

describe("spawnContract()", () => {
  beforeEach(() => spawned.mockReset())

  it("starts this Node on the command, in the package's folder, sharing the terminal", () => {
    end(0)
    expect(spawnContract(INPUT)).toBe(0)
    expect(spawned.mock.calls).toEqual([
      [
        process.execPath,
        ["/ipc/bin/contract.mjs", "--strict", "--checks", "Lint"],
        {
          cwd: "/repo/packages/alpha",
          env: { CI: "1" },
          stdio: ["inherit", "inherit", "inherit"],
        },
      ],
    ])
  })

  it("sends the child's stdout to stderr when stdout is the merged JSON document", () => {
    end(0)
    spawnContract({ ...INPUT, json: true })
    expect(spawned.mock.calls[0]?.[2]).toMatchObject({ stdio: ["inherit", 2, "inherit"] })
  })

  it("returns the exit code, and 1 for a process that did not end normally", () => {
    end(3)
    expect(spawnContract(INPUT)).toBe(3)
    end(null)
    expect(spawnContract(INPUT)).toBe(1)
  })
})

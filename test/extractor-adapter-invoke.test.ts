// The options runApiExtractorForTarget hands to API Extractor, read without running it. The suites that run the real
// extractor take seconds a test; these take milliseconds, so a change to the options fails here first.
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Extractor, ExtractorConfig } from "@microsoft/api-extractor"
import type {
  ExtractorConfig as Config,
  ExtractorMessage,
  ExtractorResult,
} from "@microsoft/api-extractor"
import { runApiExtractorForTarget } from "../scripts/api-contract/extractor-adapter.js"

afterEach(() => vi.restoreAllMocks())

const ROOT = path.join(path.sep, "no-such-root")
const TARGET = { name: "index", mainEntryPointFilePath: path.join(ROOT, "dist", "index.d.ts") }

/** Runs the adapter against stand-ins for API Extractor and returns the options it passed to `invoke`. */
function invokeOptions() {
  vi.spyOn(ExtractorConfig, "prepare").mockReturnValue({} as Config)
  const invoke = vi
    .spyOn(Extractor, "invoke")
    .mockReturnValue({ succeeded: true, errorCount: 0, warningCount: 0 } as ExtractorResult)
  runApiExtractorForTarget(ROOT, TARGET as Parameters<typeof runApiExtractorForTarget>[1])
  return invoke.mock.calls[0]?.[1]
}

describe("runApiExtractorForTarget() options for API Extractor", () => {
  it("runs as a local build", () => {
    expect(invokeOptions()?.localBuild).toBe(true)
  })

  it("writes each message to stderr with the [api-extractor] prefix and marks it handled", () => {
    const options = invokeOptions()
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
    const message = { text: 'Missing documentation for "f".', handled: false } as ExtractorMessage
    options?.messageCallback?.(message)
    expect(stderr.mock.calls.map(([chunk]) => String(chunk))).toEqual([
      '[api-extractor] Missing documentation for "f".\n',
    ])
    expect(message.handled).toBe(true)
  })
})

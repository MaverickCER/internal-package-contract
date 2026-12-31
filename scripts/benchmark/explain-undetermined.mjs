// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Why a group's big-O could not be determined, in terms of what the run measured.
//
// Reads one `analysis.complexity` entry of a results.json and names what to change. The reasons are too few
// usable sizes (and which were lost, and why), no size variation, or a fit too poor to trust. A failure's
// message goes through `getPublicMessage`, so a stack trace or a machine's paths is never published. Pure; no
// file is read.

import { getPublicMessage } from "./public-message.mjs"

/** @param {number} count @param {string} noun @returns {string} `1 size`, `3 sizes`. */
function getCounted(count, noun) {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`
}

/**
 * @param {{ reason?: string, points?: number, size?: number, rSquared?: number | null, exponent?: number | null, minRSquared?: number, discarded?: readonly { tier: string, why: string }[], unmeasured?: readonly { tier: string, status: string, message?: string }[], variable?: string }} value - one group's complexity entry.
 * @returns {string} the reason, in one or more sentences, without a final full stop.
 */
export function explainUndetermined(value) {
  // A variable named for a size already says "size": `size` reads "1 size", never "1 size size".
  const unit =
    value.variable === undefined || /size$/iu.test(value.variable)
      ? (value.variable ?? "size")
      : `${value.variable} size`
  switch (value.reason) {
    case "insufficient-data": {
      const lost = [
        ...(value.unmeasured ?? []).map(
          ({ tier, status, message }) =>
            `${tier} ${status}${message === undefined ? "" : ` (${getPublicMessage(message)})`}`,
        ),
        ...(value.discarded ?? []).map(({ tier, why }) => `${tier} was unusable: ${why}`),
      ]
      return `only ${getCounted(value.points ?? 0, unit)} gave a usable measurement, and a growth rate needs at least 2${lost.length === 0 ? "" : `. Lost: ${lost.join("; ")}`}`
    }
    case "no-size-variation":
      return `every usable measurement is at the same ${unit} (${String(value.size)}), so there is no growth to measure`
    case "poor-fit":
      return `over the largest ${getCounted(value.points ?? 0, unit)} the timings do not follow one growth rate. The fit has R² ${value.rSquared?.toFixed(2) ?? "n/a"}, and one below ${String(value.minRSquared ?? 0.8)} is not trusted; its exponent is ${value.exponent?.toFixed(2) ?? "n/a"}. The cost probably changes regime between sizes (a cache, a threshold, a batch size), or run-to-run noise outweighs the growth`
    default:
      return "the results record no reason, because they were written before reasons were recorded. Run the benchmark again to get one"
  }
}

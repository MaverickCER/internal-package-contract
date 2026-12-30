// Prints, as shell, the MongoDB start step of template/contract.yml with the image its ci-options job pins, so
// this repository's CI runs the exact step a consumer opts into. Run: eval "$(node .github/scripts/template-mongodb-step.mjs)".
import { readFileSync } from "node:fs"
import { parse } from "yaml"

const STEP = "Start MongoDB as a one-member replica set"
const WORKFLOW = parse(
  readFileSync(new URL("../../template/contract.yml", import.meta.url), "utf8"),
)
const READ_RUN = WORKFLOW.jobs["ci-options"].steps.find((step) => step.id === "read")?.run ?? ""
const IMAGE = /mongodb8: '([^']+)'/u.exec(READ_RUN)?.[1]
const START_STEP = WORKFLOW.jobs.contract.steps.find((candidate) => candidate.name === STEP)
const MONGODB_URL = /'(mongodb:\/\/[^']+)'/u.exec(
  WORKFLOW.jobs.contract.env.CONTRACT_TEST_MONGODB_URL ?? "",
)?.[1]
if (IMAGE === undefined || START_STEP?.run === undefined || MONGODB_URL === undefined) {
  console.error(
    `template/contract.yml has no mongodb8 image, no "${STEP}" step or no CONTRACT_TEST_MONGODB_URL. Restore them from git history or update this script to the new names.`,
  )
  process.exit(1)
}
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`
process.stdout.write(
  `export MONGODB_IMAGE=${quote(IMAGE)}\nexport CONTRACT_TEST_MONGODB_URL=${quote(MONGODB_URL)}\n(\n${START_STEP.run}\n)\n`,
)

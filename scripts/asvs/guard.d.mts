// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** A test or a document that backs a row: a test file with the exact title of one of its tests, or a document with a heading. */
export type AsvsEvidence = { test: string; title: string } | { doc: string; heading: string }

/** One requirement of the map. */
export interface AsvsRow {
  id: string
  level: 1 | 2 | 3
  chapter: string
  text: string
  applicability: "applies" | "consumer" | "not applicable"
  status: "met" | "partial" | "planned" | "consumer" | "not applicable"
  evidence?: AsvsEvidence[] | undefined
  pointer?: string | undefined
  reason?: string | undefined
  /** For `not applicable`: `host` when the application meets it itself, `none` when no application of the package has it. */
  scope?: "host" | "none" | undefined
  /** For a `host` row: the four statements that must all be true. */
  answers?: { thing: string; option: string; listener: string; value: string } | undefined
  gap?: string | undefined
  next?: string | undefined
  note?: string | undefined
}

/** The map file: the standard, where and when it was read, the ids it holds per level, and the rows. */
export interface AsvsMap {
  /** Where the README links the generated map: an absolute URL when the map file is not published; default `specs/asvs.md`. */
  mapUrl?: string | undefined
  /** Where the README links the generated host list; default: beside the map file, as `asvs-host.md`. */
  hostUrl?: string | undefined
  /** The ids this package has a hook or a flow for; none of them may be a `host` row. */
  seams?: string[] | undefined
  standard: string
  version: string
  source: string
  read: string
  expected: Record<string, number>
  idsByLevel: Record<string, string[]>
  rows: AsvsRow[]
}

/** Counts of one level: rows by status, and how many applies rows are met. */
export interface AsvsLevelCounts {
  total: number
  byStatus: Record<string, number>
  applies: number
  appliesMet: number
}

/** The statuses a row may hold. */
export declare const STATUSES: readonly string[]
/** The applicability values a row may hold. */
export declare const APPLICABILITIES: readonly string[]
/** The levels of the standard. */
export declare const LEVELS: readonly number[]
/** Words a README or site must not use about the standard. */
export declare const CLAIM_WORDS: readonly string[]

/** The scopes of a not applicable row. */
export declare const SCOPES: readonly string[]
/** The names of the four statements a host row carries. */
export declare const ANSWERS: readonly string[]

/** The slug a Markdown renderer gives a heading. */
export declare function getSlug(heading: string): string
/** The problems of one row, as plain sentences. */
export declare function getRowProblems(row: AsvsRow, root: string): string[]
/** The problems of the map as a whole: the header, every id once, and the ids against the lists the map keeps. */
export declare function mapProblems(map: AsvsMap): string[]
/** Every problem of every row and of the map. */
export declare function getAllProblems(map: AsvsMap, root: string): string[]
/** Everything that stops the public Level 1 line. */
export declare function getLevel1Failures(map: AsvsMap, root: string): string[]
/** The claim words a text uses. */
export declare function claimWordsIn(text: string): string[]
/** Counts per level. */
export declare function getCounts(map: AsvsMap): Record<number, AsvsLevelCounts>
/** The figures of each level: covered is met plus assisted; `host` and `none` are outside the applicable rows. */
export declare function getPercentages(map: AsvsMap): Record<
  number,
  {
    applicable: number
    met: number
    assisted: number
    open: number
    host: number
    none: number
    covered: number
    coveredPercent: number
  }
>
/** Whether a consumer row has a named test and a line in the README, the guide or docs/. */
export declare function getIsAssisted(row: AsvsRow): boolean

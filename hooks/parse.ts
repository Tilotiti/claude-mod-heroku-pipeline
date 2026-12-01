// Pure readers of what GitHub and `gh` commands say: the tests run them on samples.
import type { PullRequest } from '../types'

/** A check as GitHub lists it: a check run (`name`, `conclusion`) or a status (`context`, `state`). */
type Rollup = {
  name?: string
  context?: string
  status?: string
  conclusion?: string
  state?: string
  detailsUrl?: string
  targetUrl?: string
}

const FAILED = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT']

const resultOf = (check: Rollup) =>
  // A check run says `conclusion` once `status` is COMPLETED; a status says `state`.
  check.state ?? (check.status === 'COMPLETED' ? (check.conclusion ?? '') : 'PENDING')

export const failingOf = (checks: Rollup[]): PullRequest['failing'] =>
  checks
    .filter(check => FAILED.includes(resultOf(check)))
    .map(check => ({ name: check.name ?? check.context ?? 'check', url: check.detailsUrl ?? check.targetUrl ?? '' }))

/** One verdict for the checks GitHub lists on a pull request. */
export function ciOf(checks: Rollup[]): PullRequest['ci'] {
  if (checks.length === 0) return null
  const results = checks.map(resultOf)
  if (results.some(one => FAILED.includes(one))) return 'failed'

  return results.some(one => ['PENDING', 'EXPECTED'].includes(one)) ? 'running' : 'ok'
}

const VERBS = /\bgh\s+pr\s+(create|checkout|checks|review|merge|comment|edit|ready)\b([^;&|\n]*)/g

/**
 * The pull requests of `repo` a shell command acts on (reading one is not acting): the number or address a
 * `gh pr` command names, or the address `gh pr create` prints.
 */
export function prNumbersIn(command: string, output: string, repo: string): number[] {
  // Titles and bodies quote other numbers: heredocs and quoted text go first.
  const bare = command
    .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?^\s*\1\b/gm, '')
    .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""')
  const urls = (text: string) =>
    [...text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/gi)]
      .filter(found => found[1]!.toLowerCase() === repo)
      .map(found => Number(found[2]))
  const numbers = [...bare.matchAll(VERBS)].flatMap(([, verb, rest = '']) => {
    if (verb === 'create') return urls(output)
    const other = /(?:--repo|-R)[\s=]+(\S+)/.exec(rest)?.[1]
    if (other !== undefined && other.toLowerCase() !== repo) return []
    const words = rest.replace(/(?:--interval|-i|--repo|-R|--match-head-commit)[\s=]+\S+/g, '').split(/\s+/)
    const number = words.map(word => /^#?(\d+)$/.exec(word)?.[1]).find(Boolean)

    return number ? [Number(number)] : urls(rest)
  })

  return [...new Set(numbers)]
}


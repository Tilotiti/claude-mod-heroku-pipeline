import type { App, Card, Change, Check, Deploy, Main, PullRequest, Run, Stage, Verdict, View } from '../types'
import { plural } from './style'
import type { Step } from './style'

export const STAGES: Stage[] = ['review', 'development', 'staging', 'production']

export const STAGE_LABELS: Record<Stage, string> = {
  review: 'Review apps',
  development: 'Development',
  staging: 'Staging',
  production: 'Production',
}

export const compareUrl = (repo: string, base: string, head: string) =>
  `https://github.com/${repo}/compare/${base}...${head}`

export type Commit = { sha: string; message: string; at: string | null; parent: string | null }

/**
 * What a promotion ships, newest first: along the branch's own line from `head`,
 * the pull requests merged or squashed into it, and what was pushed straight to it.
 */
export function changesOf(commits: Commit[], head: string): Change[] {
  const bySha = new Map(commits.map(one => [one.sha, one]))
  const own: Commit[] = []
  for (let one = bySha.get(head); one; one = bySha.get(one.parent ?? '')) own.push(one)

  // GitHub cuts a long comparison before its head: show what it sent.
  return (own.length ? own : commits.toReversed()).map(({ message, at }) => {
    const [first = '', ...rest] = message.split('\n')
    const merged = /^Merge pull request #(\d+)\b/.exec(first)
    if (merged) return { number: Number(merged[1]), title: rest.find(text => text.trim()) ?? first, at }
    const squashed = /^(.*?)\s*\(#(\d+)\)$/.exec(first)

    return squashed ? { number: Number(squashed[2]), title: squashed[1]!, at } : { number: null, title: first, at }
  })
}

export type Release = {
  id: string
  version: number
  status: string
  current: boolean
  created_at: string
  slug: { id: string } | null
}

export type Build = {
  id: string
  status: string
  created_at: string
  source_blob?: { version: string | null }
  /** The slug it made, once it succeeded. */
  slug?: { id: string } | null
}

/**
 * Whether the release under way is the newest build's own: the first one to carry
 * the slug that build made. A config change releases the slug in place once more,
 * a promotion or a rollback another slug: no build runs for them.
 */
export function isReleaseOf(build: Build | undefined, releases: Release[]): boolean {
  const latest = releases[0]
  const carriers = releases.filter(one => one.slug && one.slug.id === build?.slug?.id)

  return latest?.status === 'pending' && carriers.length === 1 && carriers[0] === latest
}

export type TestRun = { number: number; status: string; commit_sha: string }

/** `owner/name`, lower case, from a git remote URL (ssh or https). */
export function repoSlug(remote: string | null): string | null {
  const found = remote?.trim().match(/github\.com[:/]+([^/]+\/[^/]+?)(?:\.git)?\/?$/i)

  return found?.[1]?.toLowerCase() ?? null
}

/** `releases` newest first, `build` the newest one. */
export function deployState(releases: Release[], build: Build | undefined): Deploy {
  const latest = releases[0]
  const current = releases.find(one => one.current)
  if (build?.status === 'pending') return 'building'
  if (latest?.status === 'pending') return 'releasing'
  if (latest?.status === 'failed') return 'failed'
  if (build?.status === 'failed' && (!current || build.created_at > current.created_at))
    return 'failed'

  return current ? 'ok' : 'none'
}

export function checkOf(runs: TestRun[], commit: string | null): Check | null {
  const run = runs
    .filter(one => one.commit_sha === commit)
    .sort((a, b) => b.number - a.number)[0]
  if (!run) return null
  const state =
    run.status === 'succeeded'
      ? 'ok'
      : ['failed', 'errored', 'cancelled'].includes(run.status)
        ? 'failed'
        : 'running'

  return { state, number: run.number }
}

/** One verdict out of several voices: a failure outweighs a run, which outweighs a pass. */
const ciAmong = (states: (Check['state'] | null | undefined)[]) =>
  (['failed', 'running', 'ok'] as const).find(state => states.includes(state)) ?? null

/** The last run of each commit Heroku CI tested. */
export const lastRuns = (runs: TestRun[]): Run[] =>
  [...new Set(runs.map(run => run.commit_sha))].map(commit => ({ commit, ...checkOf(runs, commit)! }))

export const runUrl = (pipelineId: string, number: number) =>
  `https://dashboard.heroku.com/pipelines/${pipelineId}/tests/${number}`

/**
 * The head of the default branch with the verdict of GitHub and of Heroku CI:
 * GitHub may hear of a Heroku run only once it ended.
 */
export function mainWith(main: Main | null, runs: Run[]): Main | null {
  if (!main) return null
  const run = runs.find(one => one.commit === main.commit)

  return { ...main, ci: ciAmong([main.ci, run?.state]), ...(run ? { run: run.number } : {}) }
}

/** A pull request with what Heroku CI says of its head. */
export function withRun(pull: PullRequest, runs: Run[], pipelineId: string): PullRequest {
  const run = runs.find(one => one.commit === pull.head)
  if (!run) return pull
  const isListed = pull.failing.some(one => /heroku/i.test(one.name))
  const failing =
    run.state === 'failed' && !isListed
      ? [...pull.failing, { name: `Heroku CI #${run.number}`, url: runUrl(pipelineId, run.number) }]
      : pull.failing

  return { ...pull, ci: ciAmong([pull.ci, run.state]), failing }
}

export const isMoving = (app: App) =>
  app.deploy === 'building' || app.deploy === 'releasing'

export const hasCrashed = (card: Card) => card.dynos.some(one => one.crashed > 0)

/** Where `commit` stands on its app; null once a newer deployment replaced it. */
export function stepsOf(card: Card, commit: string): { build: Step; release: Step } | null {
  if (card.commit === commit) return { build: 'ok', release: 'ok' }
  if (card.build?.commit !== commit) return null
  if (card.build.status === 'pending') return { build: 'running', release: 'waiting' }
  if (card.build.status === 'failed') return { build: 'failed', release: 'waiting' }
  const release =
    card.deploy === 'failed' ? 'failed' : card.deploy === 'releasing' ? 'running' : 'waiting'

  return { build: 'ok', release }
}

/** The apps of the next stage `source` can be promoted to now. */
export function targetsOf(source: App, apps: App[]): App[] {
  if (source.stage !== 'development' && source.stage !== 'staging') return []
  // A moving source still holds its current release: the verdict warns, the person decides.
  if (!source.releaseId || !source.commit) return []
  const next = STAGES.slice(STAGES.indexOf(source.stage) + 1).find(stage =>
    apps.some(app => app.stage === stage),
  )

  return apps.filter(
    app => app.stage === next && app.commit !== source.commit && !isMoving(app),
  )
}

export const short = (commit: string | null | undefined) => commit?.slice(0, 7) ?? '—'

// Heroku CI and GitHub Actions name their run a few seconds after a push: no check before that is no news.
const CI_START = 2 * 60_000

// A read GitHub misses says nothing: for this long, what it said last still holds on the row.
const GITHUB_SILENCE = 3 * 60_000

/** How long ago, as a length: "4 min", "2 h". */
export function age(at: number, now: number): string {
  const minutes = Math.max(1, Math.round((now - at) / 60000))

  return minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`
}

/** Whether the head of the default branch is too new for its checks to show. */
export const isCiAwaited = (main: Main | null | undefined, now: number) =>
  main?.ci === null && now - main.firstSeenAt < CI_START

/** What the checks of the head of the default branch say of `card`. */
function headVerdict(card: Card, main: Main, now: number): Verdict {
  const verdict = (state: Verdict['state'], text: string) => ({ state, text })
  const name = main.run ? `Heroku CI #${main.run}` : 'main CI'
  if (main.ci === 'failed') return verdict('failed', `${name} failed on ${short(main.commit)}`)
  if (main.ci === 'running') return verdict('waiting', `Wait: ${name} running`)
  if (isCiAwaited(main, now)) return verdict('waiting', `Wait: CI not started on ${short(main.commit)}`)
  if (main.ci === null) return verdict('unknown', `No CI on ${short(main.commit)}`)
  if (main.commit !== card.commit)
    return verdict('waiting', `Wait: ${short(main.commit)} not deployed yet`)

  return verdict('ready', 'Ready for production · CI passed')
}

/**
 * Whether `card` can be promoted without a second thought; null where the
 * question does not arise. Main feeds the first stage alone.
 */
export function gateOf(card: Card, cards: Card[], { main, githubError }: Pick<View, 'main' | 'githubError'>, now: number): Verdict | null {
  if (card.stage !== 'development' && card.stage !== 'staging') return null
  const verdict = (state: Verdict['state'], text: string) => ({ state, text })
  if (isMoving(card))
    return verdict('waiting', `Wait: ${card.deploy === 'building' ? 'build' : 'release'} in progress`)
  if (STAGES.slice(1).find(stage => cards.some(one => one.stage === stage)) !== card.stage) return null
  if (card.deploy === 'failed') return verdict('failed', 'Deploy failed')
  if (hasCrashed(card))
    return verdict('failed', `${card.dynos.filter(one => one.crashed).map(one => one.type).join(', ')} crashed`)
  if (!main) return verdict('unknown', 'GitHub unreachable')
  if (githubError !== null && now - main.readAt >= GITHUB_SILENCE)
    return verdict('unknown', `GitHub unreachable · ${age(main.readAt, now)}`)

  return headVerdict(card, main, now)
}

/** The app whose code `app` receives by promotion. */
export function feederOf(app: App, apps: App[]): App | null {
  if (app.stage !== 'staging' && app.stage !== 'production') return null
  const before = STAGES.slice(1, STAGES.indexOf(app.stage)).reverse()
  for (const stage of before) {
    const found = apps.find(one => one.stage === stage)
    if (found) return found
  }

  return null
}

export function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`

  return `${Math.round(minutes / 1440)} d ago`
}

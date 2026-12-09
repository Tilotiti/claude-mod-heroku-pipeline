import { expect, test } from 'claude-code/testing'

import { ciOf, failingOf, prNumbersIn } from '../hooks/parse'
import { remoteErrorsIn } from '../hooks/logs'
import { changesOf, checkOf, deployState, gateOf, isReleaseOf, lastRuns, mainWith, repoSlug, targetsOf, withRun } from '../hooks/pipeline'
import type { App, Card, Main } from '../types'

const app = (name: string, stage: App['stage'], commit: string, extra: Partial<App> = {}): App => ({
  id: name,
  name,
  url: `https://${name}.example`,
  stage,
  releaseId: `release-${name}`,
  version: 1,
  commit,
  deployedAt: '2026-11-30T10:00:00Z',
  deploy: 'ok',
  build: null,
  ...extra,
})

const release = (status: string, current: boolean, version: number) => ({
  id: `r${version}`,
  version,
  status,
  current,
  created_at: `2026-11-30T10:0${version}:00Z`,
  slug: { id: `slug${version}` },
})

test('a git remote gives its GitHub repository', async () => {
  expect(repoSlug('git@github.com:Acme-co/MyShop.git')).toBe('acme-co/myshop')
  expect(repoSlug('https://github.com/a/b')).toBe('a/b')
  expect(repoSlug('https://git.heroku.com/myshop-hub.git')).toBeNull()
  expect(repoSlug(null)).toBeNull()
})

test('the deploy state reads the build and the releases', async () => {
  const ok = release('succeeded', true, 1)
  const build = (status: string) => ({ id: 'b', status, created_at: '2026-11-30T11:00:00Z' })
  expect(deployState([ok], build('succeeded'))).toBe('ok')
  expect(deployState([ok], build('pending'))).toBe('building')
  expect(deployState([release('pending', false, 2), ok], undefined)).toBe('releasing')
  expect(deployState([release('failed', false, 2), ok], undefined)).toBe('failed')
  expect(deployState([ok], build('failed'))).toBe('failed')
  expect(deployState([], undefined)).toBe('none')
})

test('a release under way is the newest build\'s own when it is the first to carry its slug, whatever the dates', async () => {
  const ok = release('succeeded', true, 1)
  const pending = release('pending', false, 2)
  const build = (status: string, slug: string | null) => ({
    id: 'b',
    status,
    // Started before the release in place: a config change landed while it ran.
    created_at: '2026-11-30T10:00:00Z',
    slug: slug ? { id: slug } : null,
  })
  expect(isReleaseOf(build('succeeded', 'slug2'), [pending, ok])).toBe(true)
  // A config change releases once more the slug the last build made.
  expect(isReleaseOf(build('succeeded', 'slug1'), [{ ...pending, slug: ok.slug }, ok])).toBe(false)
  // A config change or a promotion after a build that failed, or whose release failed.
  expect(isReleaseOf(build('failed', null), [pending, ok])).toBe(false)
  expect(isReleaseOf(build('succeeded', 'other'), [pending, ok])).toBe(false)
  // No build at all, as on an app fed by promotion; and nothing under way.
  expect(isReleaseOf(undefined, [pending, ok])).toBe(false)
  expect(isReleaseOf(build('succeeded', 'slug1'), [ok])).toBe(false)
})

test('the CI check is the last run of the commit', async () => {
  const runs = [
    { number: 1, status: 'failed', commit_sha: 'x' },
    { number: 2, status: 'succeeded', commit_sha: 'x' },
  ]
  expect(checkOf(runs, 'x')).toEqual({ state: 'ok', number: 2 })
  expect(checkOf(runs, 'y')).toBeNull()
})

test('promotion goes to the next stage, for apps that differ and are still', async () => {
  const staging = app('s', 'staging', 'new')
  const apps = [
    app('r', 'review', 'other'),
    staging,
    app('p1', 'production', 'old'),
    app('p2', 'production', 'new'),
    app('p3', 'production', 'old', { deploy: 'releasing' }),
  ]
  expect(targetsOf(staging, apps).map(one => one.name)).toEqual(['p1'])
  expect(targetsOf(apps[0]!, apps)).toEqual([])
  expect(targetsOf(apps[2]!, apps)).toEqual([])
  // A moving source keeps its current release: it can be forced.
  expect(targetsOf({ ...staging, deploy: 'building' }, apps).map(one => one.name)).toEqual(['p1'])
})

test('staging is ready only with the head of main, green and at rest', async () => {
  const card = (name: string, stage: App['stage'], extra: Partial<Card> = {}): Card => ({
    ...app(name, stage, 'abcdef1234'),
    ci: null,
    buildCi: null,
    behind: null,
    targets: [],
    dynos: [],
    waitsForCi: null,
    ...extra,
  })
  const NOW = Date.parse('2026-11-30T12:00:00Z')
  const staging = card('s', 'staging')
  const cards = [staging, card('p', 'production')]
  const head = (ci: Main['ci'], commit = 'abcdef1234', firstSeenAt = NOW): Main => ({ commit, ci, firstSeenAt, readAt: NOW })
  const of = (main: Main | null, source = staging, githubError: string | null = null, now = NOW) =>
    gateOf(source, cards, { main, githubError }, now)

  expect(of(head('ok'))).toEqual({ state: 'ready', text: 'Ready for production · CI passed' })
  expect(of(head('running', 'fedcba9876'))).toEqual({ state: 'waiting', text: 'Wait: main CI running' })
  expect(of(head('failed', 'fedcba9876'))).toEqual({ state: 'failed', text: 'main CI failed on fedcba9' })
  expect(of(head('ok', 'fedcba9876'))).toEqual({ state: 'waiting', text: 'Wait: fedcba9 not deployed yet' })
  // A head just pushed has no check yet: two minutes later, no CI tests it.
  expect(of(head(null))).toEqual({ state: 'waiting', text: 'Wait: CI not started on abcdef1' })
  expect(of(head(null, 'abcdef1234', NOW - 120_000))).toEqual({ state: 'unknown', text: 'No CI on abcdef1' })
  // A GitHub that does not answer is not a commit without checks: what it said last shows with its age.
  expect(of(null, staging, 'timeout')).toEqual({ state: 'unknown', text: 'GitHub unreachable' })
  // One missed read says nothing: for three minutes the row keeps the last verdict.
  expect(of(head('ok'), staging, 'timeout', NOW + 170_000)).toEqual({ state: 'ready', text: 'Ready for production · CI passed' })
  expect(of(head('ok'), staging, 'timeout', NOW + 180_000)).toEqual({ state: 'unknown', text: 'GitHub unreachable · 3 min' })
  expect(of(head('ok'), staging, 'timeout', NOW + 2 * 3_600_000)?.text).toBe('GitHub unreachable · 2 h')
  expect(of(head('ok'), { ...staging, deploy: 'releasing' })?.text).toBe('Wait: release in progress')
  expect(of(head('ok'), { ...staging, deploy: 'failed' })?.state).toBe('failed')
  expect(of(head('ok'), { ...staging, dynos: [{ type: 'worker', up: 0, wanted: 1, crashed: 1 }] })?.state).toBe('failed')
  expect(of(head('ok'), cards[1]!)).toBeNull()
  // Behind a development stage, main does not feed staging.
  expect(gateOf(staging, [card('d', 'development'), ...cards], { main: head('failed'), githubError: null }, NOW)).toBeNull()
})

test('a pull request is green only when every check is', async () => {
  expect(ciOf([])).toBeNull()
  expect(ciOf([{ state: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'SKIPPED' }])).toBe('ok')
  expect(ciOf([{ state: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: '' }])).toBe('running')
  expect(ciOf([{ state: 'PENDING' }, { status: 'COMPLETED', conclusion: 'FAILURE' }])).toBe('failed')
})

test('heroku logs give router, platform and application errors', async () => {
  const text = [
    '2026-11-30T10:00:00+00:00 heroku[router]: at=error code=H12 desc="Request timeout" path="/x"',
    '2026-11-30T10:01:00+00:00 heroku[worker.1]: State changed from up to crashed',
    '2026-11-30T10:02:00+00:00 heroku[web.1]: Error R14 (Memory quota exceeded)',
    '2026-11-30T10:03:00+00:00 app[web.1]: {"message":"nothing","level_name":"WARNING","channel":"app"}',
    '2026-11-30T10:04:00+00:00 app[web.1]: PHP Fatal error: Allowed memory size exhausted',
    '2026-11-30T10:05:00+00:00 heroku[router]: at=info method=GET status=200',
  ].join('\n')
  const found = remoteErrorsIn(text)

  expect(found.count).toBe(4)
  expect(found.last[0]).toEqual({
    at: '2026-11-30T10:04:00+00:00',
    source: 'web.1',
    text: 'PHP Fatal error: Allowed memory size exhausted',
  })
})

test('a worker that ends on purpose is no crash', async () => {
  const exit = (status: number) =>
    [
      `2026-11-30T10:00:00+00:00 heroku[worker.1]: Process exited with status ${status}`,
      '2026-11-30T10:00:01+00:00 heroku[worker.1]: State changed from up to crashed',
    ].join('\n')

  expect(remoteErrorsIn(exit(0)).count).toBe(0)
  expect(remoteErrorsIn(exit(1)).count).toBe(1)
})

test('only an action on a pull request ties it to the session, reading does not', async () => {
  const of = (command: string, output = '') => prNumbersIn(command, output, 'me/shop')
  expect(of('gh pr checks 140 --watch --interval 30')).toEqual([140])
  expect(of('gh pr checks --watch --interval 30 2>&1')).toEqual([])
  expect(of('cd x && gh pr diff 12 | head -50; gh pr view #13 --json state')).toEqual([])
  expect(of('gh pr merge --merge --match-head-commit 12345 140')).toEqual([140])
  expect(of('gh pr review https://github.com/Me/Shop/pull/8')).toEqual([8])
  const body = `gh pr create --title "Follows 99" --body "$(cat <<'EOF'\nSee gh pr merge 98\nEOF\n)"`
  expect(of(body, 'https://github.com/me/shop/pull/141\n')).toEqual([141])
  expect(of('gh pr merge 5 --repo other/repo')).toEqual([])
  expect(of('gh pr create', 'https://github.com/other/repo/pull/3')).toEqual([])
  expect(of('gh pr list --limit 3')).toEqual([])
})

test('the failing checks keep their names and addresses', async () => {
  const checks = [
    { name: 'tests', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://ci/1' },
    { context: 'heroku/test', state: 'ERROR', targetUrl: 'https://ci/2' },
    { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' },
  ]
  expect(ciOf(checks)).toBe('failed')
  expect(failingOf(checks)).toEqual([
    { name: 'tests', url: 'https://ci/1' },
    { name: 'heroku/test', url: 'https://ci/2' },
  ])
})

test('a promotion lists the pull requests along the branch, and direct commits', async () => {
  const commit = (sha: string, message: string, parent: string) => ({ sha, message, at: null, parent })
  const commits = [
    commit('a', 'Work inside the branch', 'old'),
    commit('b', 'Squashed change (#11)', 'old'),
    commit('c', 'Direct fix', 'b'),
    commit('d', 'Merge pull request #12 from me/branch\n\nSecond change', 'c'),
  ]
  expect(changesOf(commits, 'd')).toEqual([
    { number: 12, title: 'Second change', at: null },
    { number: null, title: 'Direct fix', at: null },
    { number: 11, title: 'Squashed change', at: null },
  ])
  // A comparison GitHub cut before its head shows what it holds.
  expect(changesOf(commits.slice(0, 2), 'gone').map(one => one.title)).toEqual(['Squashed change', 'Work inside the branch'])
})

test('Heroku CI speaks for a commit GitHub knows nothing of yet', async () => {
  const run = (status: string) => lastRuns([{ number: 4, status, commit_sha: 'x' }])
  const of = (github: 'ok' | 'running' | 'failed' | null, runs = run('running')) =>
    mainWith({ commit: 'x', ci: github, firstSeenAt: 0, readAt: 0 }, runs)?.ci
  expect(of(null)).toBe('running')
  expect(of('ok')).toBe('running')
  expect(of('failed')).toBe('failed')
  expect(of(null, run('failed'))).toBe('failed')
  expect(of(null, run('succeeded'))).toBe('ok')
  expect(of('ok', [])).toBe('ok')
  expect(of(null, [])).toBeNull()
  expect(mainWith(null, run('running'))).toBeNull()
  expect(mainWith({ commit: 'x', ci: null, firstSeenAt: 0, readAt: 0 }, run('running'))?.run).toBe(4)
})

test('a pull request takes the failed Heroku run of its head, once', async () => {
  const pull = { number: 7, title: 't', url: 'u', head: 'x', state: 'open' as const, ci: null, failing: [] }
  const runs = lastRuns([
    { number: 3, status: 'succeeded', commit_sha: 'x' },
    { number: 4, status: 'failed', commit_sha: 'x' },
  ])
  const tested = withRun(pull, runs, 'P')
  expect(tested.ci).toBe('failed')
  expect(tested.failing).toEqual([{ name: 'Heroku CI #4', url: 'https://dashboard.heroku.com/pipelines/P/tests/4' }])
  const listed = { ...pull, failing: [{ name: 'continuous-integration/heroku', url: 'u' }] }
  expect(withRun(listed, runs, 'P').failing).toEqual(listed.failing)
  expect(withRun({ ...pull, head: 'other' }, runs, 'P')).toEqual({ ...pull, head: 'other' })
})

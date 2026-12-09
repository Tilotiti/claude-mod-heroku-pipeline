// What the mod reads from Heroku and GitHub.
import type { EngineInterface } from 'claude-code'

import type { App, Card, Dyno, Gap, Main, Pipeline, PullRequest, Review, Stage, View } from '../types'
import { STAGES, changesOf, checkOf, deployState, feederOf, isReleaseOf, lastRuns, mainWith, targetsOf } from './pipeline'
import type { Build, Commit, Release, TestRun } from './pipeline'
import { ciOf, failingOf } from './parse'
import { sh } from './shell'

const API = 'https://api.heroku.com'
// ponytail: this API is undocumented; it maps a pipeline to its GitHub repo.
// If it goes away, `/heroku-pipeline <name>` stores the link by hand.
const GITHUB_LINKS = 'https://kolkrabbi.heroku.com'

// Caches: a reload starts them over.
let token: string | null = null
const appInfos = new Map<string, { name: string; url: string }>()
const commits = new Map<string, string | null>()
const gaps = new Map<string, Gap>()
const dynos = new Map<string, { at: number; dynos: Dyno[] }>()
const waits = new Map<string, { at: number; waitsForCi: boolean | null }>()

export async function api<T>(
  $: EngineInterface,
  url: string,
  init: { method?: string; body?: unknown; range?: string } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    token ??= (await sh($, 'heroku', ['auth:token'])).trim()
    const answer = await $.http.fetch(url.startsWith('https:') ? url : API + url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.heroku+json; version=3',
        ...(init.range ? { Range: init.range } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    })
    if (answer.status === 401 && attempt === 0) {
      token = null
      continue
    }
    if (!answer.ok) {
      let reason = ''
      try {
        reason = (JSON.parse(answer.text) as { message?: string }).message ?? ''
      } catch {}
      throw new Error(`Heroku ${answer.status} ${reason}`.trim())
    }

    return JSON.parse(answer.text) as T
  }
}

export async function findPipeline($: EngineInterface, repo: string): Promise<Pipeline | null> {
  const stored = (await $.store.get(`pipeline:${repo}`)) as Pipeline | undefined
  if (stored) return stored
  const all = await api<{ id: string; name: string }[]>($, '/pipelines')
  const linked = await Promise.all(
    all.map(async one => {
      try {
        const link = await api<{ repository?: { name?: string } }>(
          $,
          `${GITHUB_LINKS}/pipelines/${one.id}/repository`,
        )

        return link.repository?.name?.toLowerCase() === repo ? one : null
      } catch {
        return null
      }
    }),
  )
  const found = linked.find(one => one !== null)
  if (!found) return null
  const pipeline = { id: found.id, name: found.name, repo }
  await $.store.set(`pipeline:${repo}`, pipeline)

  return pipeline
}

type Coupling = { app: { id: string }; stage: Stage }

function couplingsOf($: EngineInterface, pipeline: Pipeline) {
  return api<Coupling[]>($, `/pipelines/${pipeline.id}/pipeline-couplings`)
}

async function lastBuildOf($: EngineInterface, appId: string) {
  const builds = await api<Build[]>($, `/apps/${appId}/builds`, {
    range: 'created_at ..; order=desc, max=1',
  })

  return builds[0]
}

async function appOf($: EngineInterface, coupling: Coupling): Promise<App> {
  const id = coupling.app.id
  let info = appInfos.get(id)
  if (!info) {
    const found = await api<{ name: string; web_url: string }>($, `/apps/${id}`)
    info = { name: found.name, url: found.web_url }
    appInfos.set(id, info)
  }
  const [releases, build] = await Promise.all([
    api<Release[]>($, `/apps/${id}/releases`, { range: 'version ..; order=desc, max=10' }),
    lastBuildOf($, id),
  ])
  const current = releases.find(one => one.current)
  const slug = current?.slug?.id
  if (slug && !commits.has(slug)) {
    const found = await api<{ commit: string | null }>($, `/apps/${id}/slugs/${slug}`)
    commits.set(slug, found.commit)
  }

  return {
    id,
    ...info,
    stage: coupling.stage,
    releaseId: current?.id ?? null,
    version: current?.version ?? null,
    commit: slug ? (commits.get(slug) ?? null) : null,
    deployedAt: current?.created_at ?? null,
    deploy: deployState(releases, build),
    build: build
      ? {
          id: build.id,
          commit: build.source_blob?.version ?? null,
          status: build.status,
          at: build.created_at,
          isReleasing: isReleaseOf(build, releases),
        }
      : null,
  }
}

export async function gapOf($: EngineInterface, repo: string, base: string, head: string) {
  const key = `${base}...${head}`
  const known = gaps.get(key)
  if (known) return known
  try {
    const out = await sh($, 'gh', [
      'api',
      `repos/${repo}/compare/${key}`,
      '--jq',
      '{ahead: .ahead_by, missing: .behind_by, commits: [.commits[] | {sha, message: .commit.message, at: .commit.committer.date, parent: .parents[0].sha}]}',
    ])
    const found = JSON.parse(out) as { ahead: number; missing: number; commits: Commit[] }
    const gap: Gap = { ahead: found.ahead, missing: found.missing, changes: changesOf(found.commits, head) }
    gaps.set(key, gap)

    return gap
  } catch {
    return null
  }
}

/** Read once a minute at most: two requests an app would eat the quota during a deployment. */
async function dynosOf($: EngineInterface, appId: string): Promise<Dyno[]> {
  const now = await $.clock.now()
  const known = dynos.get(appId)
  if (known && now - known.at < 55_000) return known.dynos
  try {
    const [formation, running] = await Promise.all([
      api<{ type: string; quantity: number }[]>($, `/apps/${appId}/formation`),
      api<{ type: string; state: string }[]>($, `/apps/${appId}/dynos`),
    ])
    const found = formation
      .map(({ type, quantity }) => {
        const own = running.filter(one => one.type === type)

        return {
          type,
          wanted: quantity,
          up: own.filter(one => one.state === 'up' || one.state === 'idle').length,
          crashed: own.filter(one => one.state === 'crashed').length,
        }
      })
      // The release phase and the process types scaled to zero run nothing.
      .filter(one => one.type !== 'release' && (one.wanted > 0 || one.up + one.crashed > 0))
      .sort((a, b) => a.type.localeCompare(b.type))
    dynos.set(appId, { at: now, dynos: found })

    return found
  } catch {
    return []
  }
}

/** Read once in ten minutes: the setting changes on a person's press in the dashboard alone. */
async function waitsForCiOf($: EngineInterface, appId: string): Promise<boolean | null> {
  const now = await $.clock.now()
  const known = waits.get(appId)
  if (known && now - known.at < 600_000) return known.waitsForCi
  // The same undocumented API as the pipeline's link: without it the bar draws the CI as before.
  const found = await api<{ auto_deploy?: boolean; wait_for_ci?: boolean }>($, `${GITHUB_LINKS}/apps/${appId}/github`).catch(
    () => null,
  )
  const waitsForCi = found?.auto_deploy ? (found.wait_for_ci ?? null) : null
  waits.set(appId, { at: now, waitsForCi })

  return waitsForCi
}

/**
 * One GraphQL call covers commit statuses and check runs alike. Never cached: it gates a promotion.
 * Rejects when GitHub does not answer: no answer is not a commit without checks.
 */
async function mainOf($: EngineInterface, repo: string): Promise<Pick<Main, 'commit' | 'ci'>> {
  const [owner = '', name = ''] = repo.split('/')
  const out = await sh($, 'gh', [
    'api',
    'graphql',
    '-f',
    `owner=${owner}`,
    '-f',
    `name=${name}`,
    '-f',
    'query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){defaultBranchRef{target{... on Commit{oid statusCheckRollup{state}}}}}}',
    '--jq',
    '.data.repository.defaultBranchRef.target | {commit: .oid, state: .statusCheckRollup.state}',
  ])
  const { commit, state } = JSON.parse(out) as { commit?: string; state?: string | null }
  if (!commit) throw new Error(`no default branch on ${repo}`)

  return { commit, ci: ciOf(state ? [{ state }] : []) }
}

/** `before` is the last view read: it dates the head of the default branch, and stands in for a GitHub that does not answer. */
export async function loadView($: EngineInterface, pipeline: Pipeline, before: View | null = null): Promise<View> {
  // The review apps are read one session at a time, in `loadReviews`.
  const couplings = (await couplingsOf($, pipeline)).filter(
    one => one.stage !== 'review' && STAGES.includes(one.stage),
  )
  const [apps, runs, head] = await Promise.all([
    Promise.all(couplings.map(one => appOf($, one))),
    // A pipeline without Heroku CI refuses this call.
    api<TestRun[]>($, `/pipelines/${pipeline.id}/test-runs`, {
      range: 'number ..; order=desc, max=100',
    }).catch(() => []),
    mainOf($, pipeline.repo).catch((error: unknown) => ({
      githubError: String((error as Error).message ?? error).split('\n')[0]!,
    })),
  ])
  apps.sort((a, b) => a.name.localeCompare(b.name))
  const cards = await Promise.all(
    apps.map(async (app): Promise<Card> => {
      const feeder = feederOf(app, apps)

      return {
        ...app,
        ci: checkOf(runs, app.commit),
        buildCi: checkOf(runs, app.build?.commit ?? null),
        behind:
          feeder?.commit && app.commit && feeder.commit !== app.commit
            ? await gapOf($, pipeline.repo, app.commit, feeder.commit)
            : null,
        targets: targetsOf(app, apps).map(one => one.id),
        dynos: await dynosOf($, app.id),
        // The default branch feeds the first stage alone.
        waitsForCi: feeder ? null : await waitsForCiOf($, app.id),
      }
    }),
  )

  const tested = lastRuns(runs)
  const now = await $.clock.now()
  const known = before?.main ?? null
  if ('githubError' in head) return { cards, main: known, githubError: head.githubError, runs: tested, at: now }
  const main = { ...head, firstSeenAt: known?.commit === head.commit ? known.firstSeenAt : now, readAt: now }

  return { cards, main: mainWith(main, tested), githubError: null, runs: tested, at: now }
}

type ReviewApp = { pr_number: number | null; status: Review['status']; app: { id: string } | null }

/** The review apps of these pull requests, and of no other: Heroku's quota is shared. */
export async function loadReviews($: EngineInterface, pipeline: Pipeline, numbers: number[]): Promise<Review[]> {
  if (numbers.length === 0) return []
  const all = await api<ReviewApp[]>($, `/pipelines/${pipeline.id}/review-apps`)

  return Promise.all(
    all
      .filter(one => numbers.includes(one.pr_number ?? 0))
      .map(async (one): Promise<Review> => {
        // An app being created or deleted may not answer yet, or any more.
        const card = one.app
          ? await appOf($, { app: one.app, stage: 'review' })
              .then(async app => ({ ...app, ci: null, buildCi: null, behind: null, targets: [], dynos: await dynosOf($, app.id), waitsForCi: null }))
              .catch(() => null)
          : null

        return { pr: one.pr_number!, status: one.status, card }
      }),
  )
}

/** A pull request, else the checked out branch's; null when GitHub knows none. */
export async function findPullRequest(
  $: EngineInterface,
  cwd: string,
  number?: number,
): Promise<PullRequest | null> {
  try {
    const which = number === undefined ? [] : [String(number)]
    const found = JSON.parse(
      await sh($, 'gh', ['pr', 'view', ...which, '--json', 'number,title,url,headRefOid,state,isDraft,statusCheckRollup'], cwd),
    )

    return {
      number: found.number,
      title: found.title,
      url: found.url,
      head: found.headRefOid,
      state: found.state === 'OPEN' ? (found.isDraft ? 'draft' : 'open') : found.state === 'MERGED' ? 'merged' : 'closed',
      ci: ciOf(found.statusCheckRollup ?? []),
      failing: failingOf(found.statusCheckRollup ?? []),
    }
  } catch {
    return null
  }
}

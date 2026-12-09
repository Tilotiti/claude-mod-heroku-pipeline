import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
const release = (status: string, current: boolean, version: number) => ({
  id: `r${version}`,
  version,
  status,
  current,
  created_at: `2026-11-30T10:0${version}:00Z`,
  slug: { id: `slug${version}` },
})

const BAND = {
  plugin: 'heroku-pipeline',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

/** What a test changes about this computer. */
type Here = {
  /** Answers a command before the usual ones do; read at each run. */
  answer?: (line: string) => string | undefined
  /** The worker of the first production app crashed. */
  isCrashed?: boolean
  /** The conclusion of the pull requests' check. */
  checks?: string
  /** Why a command cannot run, as the engine says it; read at each run. */
  refuse?: (line: string) => string | undefined
  /** GitHub refuses the read of the default branch. */
  isGithubDown?: boolean
  /** Whether staging waits for the checks of a push before it builds it; Heroku does not say without it. */
  waitsForCi?: boolean
  /** The status of a Heroku CI run, and the commit it tests. */
  run?: { status: string; commit: string }
  /** The Heroku CLI is not installed. */
  isWithoutHeroku?: boolean
  /** What Heroku says of a promotion, by target app; the first production app pending without it. */
  promoted?: Record<string, { status: string; error: string | null }>
  /** The id of an app that releases its slug in place once more, as a config change does. */
  releasing?: string
  /** The id of an app Heroku builds a newer commit for; `isBuilt` once that build ended and its release phase runs. */
  building?: string
  isBuilt?: boolean
  /** A path Heroku answers with an error. */
  refused?: string
  /** Called when Heroku lists the apps of the pipeline: a test moves its clock there. */
  onRead?: () => unknown
}

/** A computer and a Heroku with one staging app ahead of two production apps. */
function world(on: On, here: Here = {}) {
  const seen = {
    posts: [] as unknown[],
    opened: [] as string[],
    toasts: [] as string[],
    ran: [] as string[],
    read: [] as string[],
  }
  const heroku = { build: '2026-11-30T10:00:00Z', released: [] as string[] }
  const done = (stdout: string) => ({
    value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'heroku-pipeline' } }))
  on('session.cwd', () => ({ value: '/r/shop' }))
  on('session.repo', () => ({ value: { root: '/r', remote: 'git@github.com:me/shop.git', internal: false, name: null } }))
  on('ui.open', (_, e) => {
    seen.opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('session.id', () => ({ value: 'S1' }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const line = e.argv.join(' ')
    seen.ran.push(line)
    const thrown = here.refuse?.(line)
    if (thrown) return { deny: thrown }
    const answered = here.answer?.(line)
    if (answered !== undefined) return done(answered)
    if (here.isWithoutHeroku && line.includes('heroku'))
      return { value: { ...done('').value, exitCode: 127, stderr: 'command not found: heroku' } }
    if (line.includes('auth:token')) return done('token\n')
    if (line.includes('logs -a'))
      return done(
        [
          '2026-11-30T11:50:00+00:00 app[worker.1]: {"message":"boom","level_name":"CRITICAL","channel":"messenger","context":{"mail":"secret@example.com"}}',
          '2026-11-30T11:51:00+00:00 app[web.1]: {"message":"fine","level_name":"INFO","channel":"app"}',
        ].join('\n'),
      )
    if (line.includes('api graphql') && here.isGithubDown)
      return { value: { ...done('').value, exitCode: 1, stderr: 'HTTP 502: Bad Gateway\nmore' } }
    if (line.includes('api graphql')) return done('{"commit":"newcommit","state":"SUCCESS"}')
    // `gh pr view` alone reads the branch's pull request, number 7.
    if (line.includes('pr view')) {
      const number = Number(/pr view (\d+)/.exec(line)?.[1] ?? 7)

      return done(
        JSON.stringify({
          number,
          title: number === 7 ? 'A menu' : `Other ${number}`,
          url: `https://github.com/me/shop/pull/${number}`,
          headRefOid: `head${number}`,
          state: number === 11 ? 'MERGED' : 'OPEN',
          isDraft: false,
          statusCheckRollup: [{ context: 'tests', state: here.checks ?? 'SUCCESS', targetUrl: 'https://ci/1' }],
        }),
      )
    }

    return done(
      JSON.stringify({
        ahead: 2,
        missing: 0,
        commits: [
          { sha: 'mid', message: 'First change (#11)', at: '2026-11-30T09:00:00Z', parent: 'oldcommit' },
          { sha: 'newcommit', message: 'Merge pull request #12 from me/x\n\nSecond change', at: '2026-11-30T10:00:00Z', parent: 'mid' },
        ],
      }),
    )
  })
  on('http.fetch', async (_, e) => {
    const path = e.url.replace(/^https:\/\/[^/]+/, '')
    const isStaging = path.startsWith('/apps/s')
    seen.read.push(path)
    if (path === here.refused) return { value: { status: 500, ok: false, headers: {}, text: '{"message":"down"}' } }
    let body: unknown = []
    if (e.init?.method === 'POST') {
      seen.posts.push(JSON.parse(String(e.init.body)))
      body = { id: 'promo' }
    } else if (path.endsWith('/formation'))
      body = ['release', 'web', 'worker'].map(type => ({ type, quantity: type === 'release' ? 0 : 1 }))
    else if (path.endsWith('/dynos'))
      body = [
        { type: 'web', state: 'up' },
        { type: 'worker', state: here.isCrashed && path.startsWith('/apps/p1/') ? 'crashed' : 'up' },
      ]
    else if (path === '/pipelines') body = [{ id: 'P', name: 'shop' }]
    else if (path === '/pipelines/P/repository') body = { repository: { name: 'me/shop' } }
    else if (path === '/pipelines/P/test-runs' && here.run)
      body = [{ number: 41, status: here.run.status, commit_sha: here.run.commit }]
    else if (path === '/pipelines/P/review-apps')
      body = [7, 9, 30].map(number => ({ pr_number: number, status: 'created', app: { id: `r${number}` } }))
    else if (path === '/pipelines/P/pipeline-couplings') {
      await here.onRead?.()
      body = [
        { app: { id: 'r7' }, stage: 'review' },
        { app: { id: 'r30' }, stage: 'review' },
        { app: { id: 's' }, stage: 'staging' },
        { app: { id: 'p1' }, stage: 'production' },
        { app: { id: 'p2' }, stage: 'production' },
      ]
    }
    else if (path.endsWith('/builds'))
      body =
        path.split('/')[2] === here.building
          ? [
              {
                id: 'b2',
                status: here.isBuilt ? 'succeeded' : 'pending',
                created_at: '2026-11-30T11:30:00Z',
                source_blob: { version: 'nextcommit' },
                slug: here.isBuilt ? { id: 'next' } : null,
              },
            ]
          : [{ id: 'b', status: 'succeeded', created_at: heroku.build, source_blob: { version: 'newcommit' }, slug: { id: 'new' } }]
    else if (path.endsWith('/releases'))
      body = [
        ...(path.split('/')[2] === here.releasing
          ? [{ ...release('pending', false, 2), slug: { id: isStaging || heroku.released.includes(path.split('/')[2]!) ? 'new' : 'old' } }]
          : []),
        ...(path.split('/')[2] === here.building && here.isBuilt ? [{ ...release('pending', false, 2), slug: { id: 'next' } }] : []),
        { ...release('succeeded', true, 1), id: `release-${path.split('/')[2]}`, slug: { id: isStaging || heroku.released.includes(path.split('/')[2]!) ? 'new' : 'old' } },
      ]
    else if (path.includes('/slugs/')) body = { commit: path.endsWith('/new') ? 'newcommit' : 'oldcommit' }
    else if (path.endsWith('/promotion-targets')) {
      const said = Object.entries(here.promoted ?? { p1: { status: 'pending', error: null } })
      // An app runs the promoted slug only after Heroku said so.
      heroku.released = said.filter(([, one]) => one.status === 'succeeded').map(([id]) => id)
      body = said.map(([id, one]) => ({ app: { id }, status: one.status, error_message: one.error }))
    }
    else if (path === '/apps/s/github' && here.waitsForCi !== undefined)
      body = { auto_deploy: true, wait_for_ci: here.waitsForCi }
    else if (path.startsWith('/apps/'))
      body = { name: `shop-${path.split('/')[2]}`, web_url: 'https://shop.example' }

    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } }
  })

  return { seen, heroku }
}


const run = { command: 'heroku-pipeline', args: '', origin: { kind: 'person' }, presentation: {} } as never

/** A session with its store, its clock and the band mounted. */
async function opened($: Engine, on: On, here: Here = {}) {
  mock.store(on)
  const clock = mock.clock(on, { now: Date.parse('2026-11-30T12:00:00Z') })
  const made = world(on, here)
  await $.session.start({ cwd: '/r/shop', surface: 'desktop', isInteractive: true })
  await $.command.run(run)
  const ui = await $.ui.mount(BAND)

  return { ...made, clock, ui }
}

/** The steps the bar of a row shows, as a screen reader says them; undefined for a row without a bar. */
async function stepsOn(ui: Awaited<ReturnType<typeof opened>>['ui'], id: string) {
  const bar = (await ui.find({ key: `steps-${id}` }))?.children[0] as { props: { alt?: string } } | undefined

  return bar?.props.alt
}

/** A Bash call as Claude would make it; typed loosely, past the compiler's depth limit otherwise. */
const bash = ($: Engine, command: string) =>
  ($.tool as unknown as { call: (input: object) => Promise<unknown> }).call({ tool: 'Bash', command })

/** Collects what the mod puts in the prompt box. */
function prompts(on: On) {
  const filled: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push(`${e.mode}:${e.text}`)

    return { isFilled: true }
  })

  return filled
}

test('a confirmed promotion shows what ships and posts the release read, to the picked apps only', async ($, on) => {
  const { seen, ui } = await opened($, on)

  await ui.press({ key: 'promote-s' })
  expect(seen.posts).toEqual([])
  for (const text of [/Staging → Production/, /^#12$/, /^Second change$/, /^First change$/])
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
  await ui.press({ key: 'diff' })
  expect(seen.ran).toContain('open -a Google Chrome https://github.com/me/shop/compare/oldcommit...newcommit')
  await ui.press({ key: 'pick-p2' })
  await ui.press({ key: 'confirm' })

  expect(seen.posts).toEqual([
    {
      pipeline: { id: 'P' },
      source: { app: { id: 's' }, release: { id: 'release-s' } },
      targets: [{ app: { id: 'p1' } }],
    },
  ])
  // The app that receives the promotion says so on its own row.
  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeDefined()
  // A promotion runs no CI and no build: the bar has its release alone.
  expect(await stepsOn(ui, 'p1')).toBe('Release in progress')
  expect(await stepsOn(ui, 'p2')).toBeUndefined()
  expect(await ui.find({ key: 'promote-s' })).toBeUndefined()
  await ui.press({ key: 'fold' })
  expect(await ui.find({ key: 'name-summary', text: /In progress/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /shop-p1 promoting/ })).toBeDefined()
  await ui.unmount()
})

/** Promotes staging to these production apps. */
async function promoted($: Engine, on: On, here: Here, apps = ['p1']) {
  const made = await opened($, on, here)
  await made.ui.press({ key: 'promote-s' })
  for (const id of ['p1', 'p2']) if (!apps.includes(id)) await made.ui.press({ key: `pick-${id}` })
  await made.ui.press({ key: 'confirm' })

  return made
}

test('a promotion that ends shows the commit its app now runs, with nothing to close', async ($, on) => {
  const here: Here = { promoted: { p1: { status: 'pending', error: null } } }
  const { seen, clock, ui } = await promoted($, on, here)
  // As on a real clock, Heroku's answer comes after the read that asked for it began.
  here.onRead = () => clock.advance(1)

  expect(await ui.find({ key: 'diff-p1' })).toBeDefined()
  here.promoted!.p1!.status = 'succeeded'
  await $.command.run(run)
  expect(seen.toasts.join()).toContain('Heroku promotion done')
  expect(await ui.find({ type: 'Text', text: /Promot/ })).toBeUndefined()
  // Production is read again once Heroku said so: the row is no longer behind staging.
  expect(await ui.find({ key: 'diff-p1' })).toBeUndefined()
  expect(await ui.find({ key: 'diff-p2' })).toBeDefined()
  await ui.unmount()
})

test('a failed promotion keeps its reason under the row of its app, until closed', async ($, on) => {
  const { seen, ui } = await promoted($, on, { promoted: { p1: { status: 'failed', error: 'Release command failed' } } })

  expect(seen.toasts.join()).toContain('Heroku promotion failed')
  expect(await ui.find({ type: 'Text', text: /Promotion failed/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Release command failed$/ })).toBeDefined()
  expect(await ui.find({ key: 'dismiss-p1' })).toBeDefined()
  await ui.press({ key: 'fold' })
  expect(await ui.find({ key: 'name-summary', text: /Failure/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /shop-p1 promotion failed/ })).toBeDefined()
  expect(await ui.find({ key: 'dismiss' })).toBeDefined()
  await ui.press({ key: 'fold' })
  await ui.press({ key: 'dismiss-p1' })
  expect(await ui.find({ type: 'Text', text: /Promotion failed|Release command failed/ })).toBeUndefined()
  await ui.unmount()
})

test('a failure cannot be closed while Heroku still releases another app', async ($, on) => {
  const here: Here = {
    promoted: { p1: { status: 'failed', error: 'Release command failed' }, p2: { status: 'pending', error: null } },
  }
  const { seen, clock, ui } = await promoted($, on, here, ['p1', 'p2'])

  expect(await ui.find({ type: 'Text', text: /^Release command failed$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeDefined()
  expect(await ui.find({ key: 'dismiss-p1' })).toBeUndefined()
  expect(seen.toasts.join()).not.toContain('Heroku promotion')
  here.promoted!.p2!.status = 'succeeded'
  await clock.advance(10_000)
  expect(seen.toasts.join()).toContain('Heroku promotion failed')
  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeUndefined()
  expect(await ui.find({ key: 'dismiss-p1' })).toBeDefined()
  await ui.unmount()
})

test('Heroku refusing the review apps or the promotion does not hold the other read', async ($, on) => {
  const here: Here = { promoted: { p1: { status: 'pending', error: null } } }
  const { seen, clock, ui } = await promoted($, on, here)
  const reviewApps = () => seen.read.filter(path => path === '/pipelines/P/review-apps').length

  const before = reviewApps()
  here.refused = '/pipeline-promotions/promo/promotion-targets'
  await clock.advance(10_000)
  expect(reviewApps()).toBe(before + 1)
  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeDefined()
  here.refused = '/pipelines/P/review-apps'
  here.promoted!.p1!.status = 'succeeded'
  await clock.advance(10_000)
  expect(seen.toasts.join()).toContain('Heroku promotion done')
  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeUndefined()
  await ui.unmount()
})

test('the bar of a deployment has a segment for each step that happens', async ($, on) => {
  const here: Here = { building: 's' }
  const { ui } = await opened($, on, here)
  const steps = (id: string) => stepsOn(ui, id)

  // The CI gates the first stage; the caption names the step under way.
  expect(await steps('s')).toBe('CI done, Build in progress, Release to come')
  expect(await ui.find({ type: 'Text', text: /^Build$/ })).toBeDefined()
  for (const text of [/^CI$/, /^Release$/]) expect(await ui.find({ type: 'Text', text })).toBeUndefined()
  // A build on a stage fed by promotion waits for no CI.
  here.building = 'p1'
  await $.command.run(run)
  expect(await steps('s')).toBeUndefined()
  expect(await steps('p1')).toBe('Build in progress, Release to come')
  // The build ended: its own release phase keeps the segment of the build.
  here.isBuilt = true
  await $.command.run(run)
  expect(await steps('p1')).toBe('Build done, Release in progress')
  // A config change releases the slug in place once more: no build runs, on any stage.
  for (const id of ['p1', 's']) {
    Object.assign(here, { building: undefined, isBuilt: false, releasing: id })
    await $.command.run(run)
    expect(await steps(id)).toBe('Release in progress')
  }
  await ui.unmount()
})

test('an app Heroku does not name stops reading as promoting once the promotion ended', async ($, on) => {
  const here: Here = { promoted: { p1: { status: 'failed', error: 'Release command failed' } } }
  const { ui } = await promoted($, on, here, ['p1', 'p2'])

  expect(await ui.find({ type: 'Text', text: /Promoting newcomm/ })).toBeUndefined()
  expect(await ui.find({ key: 'dismiss-p1' })).toBeDefined()
  await ui.unmount()
})

test('every environment shows by default, by stage', async ($, on) => {
  const { seen, ui } = await opened($, on)

  for (const text of [/^Review apps$/, /^Staging$/, /^Production$/])
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
  for (const key of ['open-r7', 'open-s', 'diff-p1', 'errors-p1', 'name-pr-7', 'name-s']) await ui.press({ key })
  for (const url of [
    'https://shop.example',
    'https://github.com/me/shop/compare/oldcommit...newcommit',
    'https://github.com/me/shop/pull/7',
    'https://dashboard.heroku.com/apps/shop-s',
  ])
    expect(seen.ran).toContain(`open -a Google Chrome ${url}`)
  expect(seen.opened).toEqual([])
  await ui.unmount()
})

test('the corner button folds the pipeline into one line, and unfolds it', async ($, on) => {
  const { seen, ui } = await opened($, on)

  await ui.press({ key: 'fold' })
  expect(await ui.find({ key: 'name-s' })).toBeUndefined()
  expect(await ui.find({ key: 'name-summary', text: /All green/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /staging newcomm/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /production 2 commits behind/ })).toBeDefined()
  expect(await ui.find({ key: 'promote-s', text: /Promote/ })).toBeDefined()
  await ui.press({ key: 'name-summary' })
  expect(seen.ran).toContain('open -a Google Chrome https://dashboard.heroku.com/pipelines/P')
  await ui.unmount()
  // The folded line draws in a terminal too.
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await terminal.press({ key: 'fold' })
  expect(await terminal.find({ key: 'name-s' })).toBeDefined()
  await terminal.unmount()
})

test('a folded pipeline still says what fails', async ($, on) => {
  const { ui } = await opened($, on, { isCrashed: true })

  await ui.press({ key: 'fold' })
  expect(await ui.find({ type: 'Text', text: /shop-p1: worker crashed/ })).toBeDefined()
  await ui.unmount()
})

test('a failing pull request puts its checks in the prompt box, unsent', async ($, on) => {
  const filled = prompts(on)
  const { ui } = await opened($, on, { checks: 'FAILURE' })

  expect(await ui.find({ type: 'Text', text: /CI failed: tests/ })).toBeDefined()
  await ui.press({ key: 'fix-7' })

  expect(filled.length).toBe(1)
  expect(filled[0]).toMatch(/^insert:/)
  expect(filled[0]).toMatch(/- tests https:\/\/ci\/1/)
  await ui.unmount()
})

test('without the Heroku CLI the band stays hidden, and the command says why', async ($, on) => {
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>nothing</Text>
  })
  mock.store(on)
  mock.clock(on)
  world(on, { isWithoutHeroku: true })

  await $.session.start({ cwd: '/r/shop', surface: 'desktop', isInteractive: true })
  const answer = await $.command.run(run)
  const ui = await $.ui.mount(BAND)

  expect(await ui.find({ type: 'Text', text: /^nothing$/ })).toBeDefined()
  expect(answer.text).toMatch(/command not found/)
  await ui.unmount()
})

test('only the review apps of the pull requests the session acts on are read', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  const { seen, clock, ui } = await opened($, on)
  expect(await ui.find({ key: 'name-pr-9' })).toBeUndefined()

  // Reading pull request 9 is not acting on it.
  await bash($, 'gh pr diff 9')
  await clock.advance(70_000)
  expect(await ui.find({ key: 'name-pr-9' })).toBeUndefined()
  expect(seen.read.filter(path => /^\/apps\/r(9|30)\b/.test(path))).toEqual([])

  // Checking 9, and 11 which is merged already.
  await bash($, 'gh pr checks 9 && gh pr checks 11')
  await clock.advance(70_000)

  expect(await ui.find({ key: 'name-pr-9' })).toBeDefined()
  expect(await ui.find({ key: 'open-r9' })).toBeDefined()
  expect(await ui.find({ key: 'name-pr-11' })).toBeUndefined()
  expect(await ui.find({ key: 'name-pr-30' })).toBeUndefined()
  expect(seen.read.filter(path => /^\/apps\/r30\b/.test(path))).toEqual([])
  await ui.unmount()
})

test('a merge shows the build it waits for, on the first stage', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  const { heroku, clock, ui } = await opened($, on)

  await bash($, 'gh pr merge 7 --merge')
  await clock.advance(10_000)
  expect(await ui.find({ type: 'Text', text: /build expected/ })).toBeDefined()

  heroku.build = '2026-11-30T12:03:00Z'
  await clock.advance(70_000)
  expect(await ui.find({ type: 'Text', text: /build expected/ })).toBeUndefined()
  await ui.unmount()
})

test('a new staging build is announced once', async ($, on) => {
  const { seen, heroku, clock, ui } = await opened($, on)
  await clock.advance(70_000)
  expect(seen.toasts).toEqual([])

  heroku.build = '2026-11-30T12:02:00Z'
  await clock.advance(70_000)
  expect(seen.toasts.length).toBe(1)
  await ui.unmount()
})

test('an app logs are read on a press, and given without their context', async ($, on) => {
  const filled = prompts(on)
  const { seen, ui } = await opened($, on)
  expect(seen.ran.filter(line => line.includes('logs -a'))).toEqual([])

  await ui.press({ key: 'errors-p1' })
  expect(seen.ran).toContain('heroku logs -a shop-p1 -n 1500')
  expect(await ui.find({ type: 'Text', text: /messenger: boom$/ })).toBeDefined()

  await ui.press({ key: 'give-p1' })
  expect(filled[0]).toMatch(/messenger: boom/)
  expect(filled[0]).not.toMatch(/secret@example/)

  await ui.press({ key: 'close-p1' })
  expect(await ui.find({ type: 'Text', text: /boom/ })).toBeUndefined()
  await ui.unmount()
})

const HEAD = (state: string, commit = 'newcommit') => (line: string) =>
  line.includes('api graphql') ? JSON.stringify({ commit, state }) : undefined

test('a green head of main offers the promotion', async ($, on) => {
  const { ui } = await opened($, on)

  expect(await ui.find({ key: 'promote-s', text: /Promote/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Ready for production/ })).toBeDefined()
  expect(await ui.find({ key: 'promote-s', text: /Promote/ })).toBeDefined()
  await ui.press({ key: 'promote-s' })
  expect(await ui.find({ key: 'confirm', text: /Promote/ })).toBeDefined()
  await ui.unmount()
})

test('a red head of main leaves the forced promotion alone, with its reason', async ($, on) => {
  const { seen, ui } = await opened($, on, { answer: HEAD('FAILURE', 'broken99') })

  expect(await ui.find({ type: 'Text', text: /main CI failed on broken9/ })).toBeDefined()
  expect(await ui.find({ key: 'promote-s', text: /Force/ })).toBeDefined()
  await ui.press({ key: 'promote-s' })
  expect(await ui.find({ type: 'Text', text: /broken9 stays out of this promotion/ })).toBeDefined()
  expect(seen.posts).toEqual([])
  await ui.press({ key: 'confirm' })
  expect(seen.posts.length).toBe(1)
  await ui.unmount()
})

test('the press reads main again: a merge since the last look is told', async ($, on) => {
  const here: Here = {}
  const { ui } = await opened($, on, here)
  here.answer = HEAD('PENDING', 'later555')

  await ui.press({ key: 'promote-s' })

  expect(await ui.find({ type: 'Text', text: /main CI running/ })).toBeDefined()
  expect(await ui.find({ key: 'confirm', text: /Force/ })).toBeDefined()
  await ui.unmount()
})


const SILENT = (line: string) =>
  line.includes('api graphql') ? JSON.stringify({ commit: 'later555', state: null }) : undefined

test('while Heroku CI runs on main, staging names the run and opens it', async ($, on) => {
  const { seen, ui } = await opened($, on, { answer: SILENT, run: { status: 'running', commit: 'later555' } })

  expect(await ui.find({ type: 'Text', text: /Wait: Heroku CI #41 running/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /CI unknown/ })).toBeUndefined()
  await ui.press({ key: 'ci-s' })
  expect(seen.ran).toContain('open -a Google Chrome https://dashboard.heroku.com/pipelines/P/tests/41')
  await ui.unmount()
})

test('a failed Heroku run marks its pull request before GitHub hears of it', async ($, on) => {
  const filled = prompts(on)
  const { ui } = await opened($, on, { run: { status: 'failed', commit: 'head7' } })

  expect(await ui.find({ type: 'Text', text: /CI failed: Heroku CI #41/ })).toBeDefined()
  expect(await ui.find({ key: 'ci-pr-7' })).toBeDefined()
  await ui.press({ key: 'fix-7' })
  expect(filled[0]).toMatch(/pipelines\/P\/tests\/41/)
  await ui.unmount()
})

test('a head of main without a check yet waits and is read again soon, then names a commit no CI tests', async ($, on) => {
  const { seen, clock, ui } = await opened($, on, { answer: SILENT })
  const reads = () => seen.ran.filter(line => line.includes('api graphql')).length

  expect(await ui.find({ type: 'Text', text: /Wait: CI not started on later55/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /CI unknown/ })).toBeUndefined()
  const before = reads()
  await clock.advance(10_000)
  expect(reads()).toBe(before + 1)

  await clock.advance(120_000)
  expect(await ui.find({ type: 'Text', text: /No CI on later55/ })).toBeDefined()
  await ui.unmount()
})

test('a GitHub that misses a read changes nothing on the row; three minutes of silence say so in one line', async ($, on) => {
  const here: Here = {}
  const { clock, ui } = await opened($, on, here)
  here.isGithubDown = true
  await clock.advance(70_000)

  // One missed read: the row keeps what GitHub said last.
  expect(await ui.find({ type: 'Text', text: /GitHub unreachable/ })).toBeUndefined()
  expect(await ui.find({ key: 'promote-s', text: /Promote/ })).toBeDefined()
  // A promotion does not keep silent: old news makes it a forced one.
  await ui.press({ key: 'promote-s' })
  expect(await ui.find({ type: 'Text', text: /^GitHub did not answer: the CI verdict is 1 min old\.$/ })).toBeDefined()
  expect(await ui.find({ key: 'confirm', text: /Force/ })).toBeDefined()
  await ui.press({ key: 'cancel' })

  await clock.advance(120_000)
  expect(await ui.find({ type: 'Text', text: /GitHub unreachable · 3 min/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /HTTP 502/ })).toBeUndefined()
  expect(await ui.find({ key: 'promote-s', text: /Force/ })).toBeDefined()
  // The command gives GitHub's reason.
  expect((await $.command.run(run)).text).toMatch(/GitHub did not answer: HTTP 502: Bad Gateway$/)

  here.isGithubDown = false
  await clock.advance(20_000)
  expect(await ui.find({ type: 'Text', text: /GitHub unreachable/ })).toBeUndefined()
  await ui.unmount()
})

test('where Heroku deploys a push without waiting for the CI, the bar has no CI step and the row says so', async ($, on) => {
  const { ui } = await opened($, on, { building: 's', waitsForCi: false })

  expect(await stepsOn(ui, 's')).toBe('Build in progress, Release to come')
  expect(await ui.find({ type: 'Text', text: /deploys without waiting for CI/ })).toBeDefined()
  await ui.unmount()
})

test('where Heroku waits for the CI, the bar keeps its CI step', async ($, on) => {
  const { ui } = await opened($, on, { building: 's', waitsForCi: true })

  expect(await stepsOn(ui, 's')).toBe('CI done, Build in progress, Release to come')
  expect(await ui.find({ type: 'Text', text: /deploys without waiting for CI/ })).toBeUndefined()
  await ui.unmount()
})

test('a command that starts and fails is not looked for elsewhere, and the path that starts is kept', async ($, on) => {
  const here: Here = {
    // The desktop app without Homebrew in PATH: `gh` alone is no file.
    refuse: line => (line.startsWith('gh ') ? '$.process.run(gh) failed to start: ENOENT' : undefined),
  }
  const { seen, clock, ui } = await opened($, on, here)
  const graphql = () => seen.ran.filter(line => line.includes('api graphql')).map(line => line.split(' ')[0])
  // The missing path is tried once: every later call starts where the first one did.
  expect(seen.ran.filter(line => line.startsWith('gh ')).length).toBe(1)
  expect(graphql().length).toBeGreaterThan(0)
  expect(graphql().every(path => path === '/opt/homebrew/bin/gh')).toBe(true)

  // Homebrew's gh starts, and GitHub is slow: the failure is the command's own.
  here.refuse = line => (line.includes('api graphql') ? '$.process.run(/opt/homebrew/bin/gh) timed out' : undefined)
  seen.ran.length = 0
  await clock.advance(70_000)

  expect(graphql()).toEqual(['/opt/homebrew/bin/gh'])
  expect(seen.ran.some(line => line.startsWith('/usr/local/bin/'))).toBe(false)
  expect((await $.command.run(run)).text).toMatch(/timed out/)
  await ui.unmount()
})

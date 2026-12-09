// What the band draws. No `$` here: the hook hands in the surface's elements,
// the data and what a press does.
import type {
  AppErrors,
  Card,
  Confirm,
  LogError,
  Pipeline,
  Promotion,
  PullRequest,
  Review,
  Verdict,
  View,
} from '../types'
import { STAGES, STAGE_LABELS, ago, compareUrl, feederOf, gateOf, hasCrashed, isMoving, runUrl, short, stepsOf, withRun } from './pipeline'
import {
  ALERT,
  CARD,
  CHECKS,
  COLLAPSE,
  DIFF,
  EXPAND,
  FIX,
  GIVE,
  LINE,
  LOGS,
  NAME,
  OPEN,
  PAINT,
  PROMOTE,
  group,
  line,
  plural,
  svg,
} from './style'
import type { RenderChildren, Row, Status, Step, Tone, UI } from './style'

export type Actions = {
  open: (url: string) => unknown
  readErrors: (appId: string) => unknown
  giveAppErrors: (appId: string) => unknown
  closeErrors: (appId: string) => unknown
  fixCi: (pullNumber: number) => unknown
  ask: (sourceId: string) => unknown
  toggle: (targetId: string) => unknown
  confirm: () => unknown
  cancel: () => unknown
  dismiss: () => unknown
  fold: (isFolded: boolean) => unknown
}

export type Data = {
  pulls: PullRequest[]
  reviews: Review[]
  appErrors: Record<string, AppErrors>
  pipeline: Pipeline
  view: View | null
  mergedAt: number | null
  confirm: Confirm | null
  promotion: Promotion | null
  note: string | null
  isFolded: boolean
  now: number
}

/** The steps a deployment goes through: a step it skips has no segment. */
export type Steps = { ci?: Step; build?: Step; release: Step }

// One width for the bar of every moving row, so that they line up whatever the
// row's name, text and buttons.
const BAR = 64
const GAP = 2
const STEP_NAMES = { ci: 'CI', build: 'Build', release: 'Release' }
const STEP_STATES = { ok: 'done', running: 'in progress', failed: 'failed', waiting: 'to come' }

/** A deployment as one bar, a segment a step: the running one slides, and the caption names the step to watch. */
function bar(ui: UI, steps: Steps, key: string) {
  const { Box, Text, Svg } = ui
  const shown = (['ci', 'build', 'release'] as const).flatMap(name => (steps[name] ? [{ name, step: steps[name] }] : []))
  // What failed, else what runs, else what comes next.
  const watched =
    (['failed', 'running', 'waiting'] as const).map(state => shown.find(one => one.step === state)).find(one => one) ??
    shown.at(-1)!
  const width = (BAR - GAP * (shown.length - 1)) / shown.length
  const segment = (step: Step, index: number) => {
    const slide =
      step === 'running'
        ? `<rect width="${width * 0.4}" height="4" rx="2" fill="${PAINT.running}"><animate attributeName="x" values="${-width * 0.4};${width}" dur="1.4s" repeatCount="indefinite"/></rect>`
        : ''
    const fill = step === 'running' ? '#80808040' : PAINT[step]

    // A nested svg cuts the slide at the ends of its segment.
    return `<svg x="${index * (width + GAP)}" width="${width}" height="4"><rect width="${width}" height="4" rx="2" fill="${fill}"/>${slide}</svg>`
  }

  return (
    <Box key={key} flexShrink={0} flexDirection="column" alignItems="center">
      {Svg ? (
        <Svg
          source={svg(BAR, 4, shown.map((one, index) => segment(one.step, index)).join(''))}
          alt={shown.map(one => `${STEP_NAMES[one.name]} ${STEP_STATES[one.step]}`).join(', ')}
          width={BAR}
          height={4}
        />
      ) : (
        <Text>{shown.map(one => ({ ok: '━━', running: '━╺', failed: '✗✗', waiting: '╌╌' })[one.step]).join(' ')}</Text>
      )}
      <Text size="caption" dimColor={watched.step !== 'failed'} color={watched.step === 'failed' ? 'error' : undefined}>
        {STEP_NAMES[watched.name]}
      </Text>
    </Box>
  )
}

export const isLive = (pull: PullRequest) => pull.state === 'open' || pull.state === 'draft'

const isCreating = (review: Review) => review.status === 'pending' || review.status === 'creating'

export const isDeploying = (view: View | null, reviews: Review[]) =>
  Boolean(
    view?.cards.some(isMoving) ||
      reviews.some(one => isCreating(one) || (one.card && isMoving(one.card))),
  )

const stateOf = (card: Card): Step =>
  isMoving(card)
    ? 'running'
    : card.deploy === 'failed' || hasCrashed(card)
      ? 'failed'
      : card.deploy === 'none'
        ? 'waiting'
        : 'ok'

/** Where the deployment under way stands. */
function stepsUnderWay(card: Card): Steps {
  // A promotion, a config change or a rollback releases a slug no build of this app just made.
  if (card.deploy === 'releasing' && !card.build?.isReleasing) return { release: 'running' }
  const commit = card.build?.commit ?? card.commit ?? ''
  const steps = stepsOf(card, commit)
  const ci = (commit === card.commit ? card.ci : card.buildCi)?.state
  // Where Heroku waits for the CI, it builds once the CI passed; elsewhere the CI is no step of the deployment.
  const waited: Pick<Steps, 'ci'> = card.waitsForCi === false ? {} : { ci: ci ?? 'ok' }
  if (card.deploy === 'releasing') return { ...waited, build: 'ok', release: 'running' }

  return { ...waited, build: steps?.build ?? 'ok', release: steps?.release ?? 'waiting' }
}

/** A pull request's way to its review app; null once nothing moves. */
function stepsOfPull(pull: PullRequest, review: Review | undefined): Steps | null {
  const card = review?.card
  const isBuilding = card ? isMoving(card) : false
  const isNew = review ? isCreating(review) : false
  if (!isBuilding && !isNew && pull.ci !== 'running') return null
  const ci: Step = pull.ci ?? 'waiting'
  if (isBuilding) return { ...stepsUnderWay(card!), ci }

  return { ci, build: isNew && ci === 'ok' ? 'running' : 'waiting', release: 'waiting' }
}

const errorList = (ui: UI, card: Card, errors: AppErrors, now: number, act: Actions) => {
  const { Box, Text, Button } = ui
  const head =
    errors.state === 'loading'
      ? 'Reading the logs…'
      : errors.state === 'failed'
        ? errors.note
        : errors.count
          ? `${plural(errors.count, 'error', 'errors')} in the last 1500 lines`
          : 'No error in the last 1500 lines'
  const where = (one: LogError) => [one.source, one.at && ago(one.at, now)].filter(Boolean).join(' · ')

  return (
    <Box flexDirection="column" paddingX={3}>
      <Box gap={1} alignItems="center">
        <Text size="caption" color={errors.state === 'failed' ? 'error' : undefined}>{head}</Text>
        {errors.last.length > 0 && (
          <Button key={`give-${card.id}`} plain label={`${GIVE}Give to Claude`} onPress={() => act.giveAppErrors(card.id)} />
        )}
        {errors.state !== 'loading' && (
          <Button key={`close-${card.id}`} plain dimColor label="Close" onPress={() => act.closeErrors(card.id)} />
        )}
      </Box>
      {errors.last.map(one => (
        <Text size="caption" color="error" wrap="truncate-end">{`${where(one)}: ${one.text}`}</Text>
      ))}
    </Box>
  )
}

const crashedFact = (card: Card) =>
  hasCrashed(card) && {
    text: `${card.dynos.filter(one => one.crashed).map(one => one.type).join(', ')} crashed`,
    tone: 'error' as const,
  }

const logsButton = ({ Button }: UI, card: Card, data: Data, act: Actions) =>
  !data.appErrors[card.id] && (
    <Button key={`errors-${card.id}`} plain dimColor label={`${LOGS}Logs`} onPress={() => act.readErrors(card.id)} />
  )

const isReviewReady = (review: Review | undefined) =>
  review?.status === 'created' && review.card !== null && !isMoving(review.card) && review.card.deploy === 'ok'

const isReviewBroken = (review: Review | undefined) =>
  review?.status === 'errored' ||
  Boolean(review?.card && (review.card.deploy === 'failed' || hasCrashed(review.card)))

type Drawn = Row & { steps?: Steps | null }

/** A row whose deployment moves ends with its bar. */
const drawn = (ui: UI, { steps, ...row }: Drawn, nameWidth: number) =>
  line(ui, { ...row, end: steps && bar(ui, steps, `steps-${row.key}`) }, nameWidth)

function pullRow(ui: UI, pull: PullRequest, data: Data, act: Actions): Drawn {
  const { Button } = ui
  const review = data.reviews.find(one => one.pr === pull.number)
  const card = review?.card
  const isBroken = isReviewBroken(review)
  const steps = stepsOfPull(pull, review)

  return {
    key: `pr-${pull.number}`,
    name: `PR #${pull.number}`,
    onName: () => act.open(pull.url),
    state: pull.ci === 'failed' || isBroken ? 'failed' : steps ? 'running' : pull.ci === 'ok' || isReviewReady(review) ? 'ok' : 'waiting',
    facts: [
      pull.ci === 'failed' && { text: `CI failed${pull.failing[0] ? `: ${pull.failing[0].name}` : ''}`, tone: 'error' },
      isBroken && { text: 'review app failed', tone: 'error' },
      card && crashedFact(card),
      review && isCreating(review) && { text: 'review app being created', tone: 'warning' },
      data.view && !review && { text: 'no review app' },
      pull.state === 'draft' && { text: 'draft' },
      { text: pull.title },
    ],
    actions: [
      pull.failing.length > 0 && (
        <Button key={`fix-${pull.number}`} plain label={`${FIX}Fix CI`} onPress={() => act.fixCi(pull.number)} />
      ),
      runButton(ui, `ci-pr-${pull.number}`, pull.head, data, act),
      card && logsButton(ui, card, data, act),
      card && isReviewReady(review) && (
        <Button key={`open-${card.id}`} plain label={`${OPEN}Review app`} onPress={() => act.open(card.url)} />
      ),
    ],
    steps,
    below: card && data.appErrors[card.id] && errorList(ui, card, data.appErrors[card.id]!, data.now, act),
  }
}

const GATE: Record<Verdict['state'], { icon: Status; tone: Tone }> = {
  ready: { icon: 'ok', tone: 'success' },
  waiting: { icon: 'running', tone: 'warning' },
  failed: { icon: 'failed', tone: 'error' },
  unknown: { icon: 'warning', tone: 'warning' },
}

const firstStage = (view: View) => STAGES.slice(1).find(stage => view.cards.some(one => one.stage === stage))

/** The verdict on an app's code, a merge still waiting for its build included. */
function verdictOf(card: Card, data: Data): Verdict | null {
  if (!data.view) return null
  // Heroku waits for the CI of the merge before it builds: nothing shows on the app yet.
  if (data.mergedAt !== null && card.stage === firstStage(data.view) && !isMoving(card))
    return { state: 'waiting', text: 'Wait: merged, build expected' }

  return gateOf(card, data.view.cards, data.view, data.now)
}

function promoteButton({ Button }: UI, card: Card, data: Data, act: Actions) {
  if (card.targets.length === 0 || data.promotion?.state === 'pending') return null
  const verdict = verdictOf(card, data)
  const isForced = verdict !== null && verdict.state !== 'ready'

  return (
    <Button
      key={`promote-${card.id}`}
      variant={isForced ? undefined : 'primary'}
      plain={isForced || undefined}
      label={`${PROMOTE}${isForced ? 'Force' : 'Promote'}`}
      onPress={() => act.ask(card.id)}
    />
  )
}

/** Forgets a failed promotion, once the person read its reason. */
const dismissButton = ({ Button }: UI, key: string, act: Actions) => (
  <Button key={key} plain dimColor label="Close" onPress={() => act.dismiss()} />
)

/** Opens the Heroku CI run of a commit, while it is not a pass. */
function runButton({ Button }: UI, key: string, commit: string, data: Data, act: Actions) {
  const run = data.view?.runs.find(one => one.commit === commit)
  if (!run || run.state === 'ok') return null

  return (
    <Button key={key} plain label={`${CHECKS}CI`} onPress={() => act.open(runUrl(data.pipeline.id, run.number))} />
  )
}

/** What the promotion says of this app, while it runs or once it failed there. */
const promotedTo = (card: Card, promotion: Promotion | null) =>
  promotion?.targets.find(one => one.id === card.id && one.state !== 'succeeded') ?? null

function appRow(ui: UI, card: Card, data: Data, act: Actions): Drawn {
  const { Box, Text, Button } = ui
  const promoted = promotedTo(card, data.promotion)
  const isPromoting = promoted?.state === 'pending'
  const isAwaited = data.mergedAt !== null && data.view !== null && card.stage === firstStage(data.view) && !isMoving(card)
  const main = data.view?.main
  // The head of the branch this stage will receive, while it holds an older commit.
  const coming =
    main && data.view && card.stage === firstStage(data.view) && main.commit !== card.commit ? main : null
  const feeder = data.view && feederOf(card, data.view.cards)
  const waitsForCi = card.waitsForCi !== false
  // A promotion copies a slug already built: its release alone runs.
  // The CI gates the first stage: a build on a stage fed by promotion never waits for one.
  const steps: Steps | null = isPromoting
    ? { release: 'running' }
    : isMoving(card)
      ? { ...stepsUnderWay(card), ...(feeder ? { ci: undefined } : {}) }
      : waitsForCi && (coming?.ci === 'running' || coming?.ci === 'failed')
        ? { ci: coming.ci, build: 'waiting', release: 'waiting' }
        : isAwaited
          ? { ...(waitsForCi ? { ci: 'running' as const } : {}), build: 'waiting', release: 'waiting' }
          : null
  const late = card.behind?.ahead ?? 0
  const gate = verdictOf(card, data)
  // A green stage with nothing to promote says nothing.
  const shown = gate && (card.targets.length > 0 || gate.state !== 'ready') ? gate : null

  return {
    key: card.id,
    name: card.name,
    onName: () => act.open(`https://dashboard.heroku.com/apps/${card.name}`),
    state:
      hasCrashed(card) || promoted?.state === 'failed'
        ? 'failed'
        : isPromoting
          ? 'running'
          : shown
            ? GATE[shown.state].icon
            : stateOf(card),
    facts: [
      promoted?.state === 'failed' && { text: 'Promotion failed', tone: 'error' },
      isPromoting && { text: `Promoting ${short(data.promotion!.commit)}`, tone: 'warning' },
      shown && { text: shown.text, tone: GATE[shown.state].tone },
      !waitsForCi && isMoving(card) && card.buildCi?.state !== 'ok' && { text: 'deploys without waiting for CI', tone: 'warning' },
      !shown && card.deploy === 'failed' && { text: 'deploy failed', tone: 'error' },
      !shown && crashedFact(card),
      { text: card.commit ? short(isMoving(card) ? (card.build?.commit ?? card.commit) : card.commit) : 'never deployed' },
      late > 0 && { text: `${plural(late, 'commit', 'commits')} behind`, tone: 'warning' },
      !steps && card.deployedAt !== null && { text: ago(card.deployedAt, data.now) },
    ],
    // The same order on every row: “Open” ends it, so they line up.
    actions: [
      // Once every app answered: closing sooner would hide the ones Heroku still releases.
      promoted?.state === 'failed' && data.promotion?.state === 'failed' && dismissButton(ui, `dismiss-${card.id}`, act),
      promoteButton(ui, card, data, act),
      late > 0 && card.commit && feeder?.commit && (
        <Button
          key={`diff-${card.id}`}
          plain
          label={`${DIFF}Diff`}
          onPress={() => act.open(compareUrl(data.pipeline.repo, card.commit!, feeder.commit!))}
        />
      ),
      coming && runButton(ui, `ci-${card.id}`, coming.commit, data, act),
      logsButton(ui, card, data, act),
      <Button key={`open-${card.id}`} plain label={`${OPEN}Open`} onPress={() => act.open(card.url)} />,
    ],
    steps,
    below: [
      // Heroku's reason in full, under the row: the line would cut a long one.
      promoted?.state === 'failed' && promoted.error && (
        <Box paddingX={3}>
          <Text size="caption" color="error">{promoted.error}</Text>
        </Box>
      ),
      // GitHub's reason in full, under the row whose verdict it holds up.
      shown && data.view?.githubError && card.stage === firstStage(data.view) && (
        <Box paddingX={3}>
          <Text size="caption" color="error" wrap="truncate-end">{data.view.githubError}</Text>
        </Box>
      ),
      data.appErrors[card.id] && errorList(ui, card, data.appErrors[card.id]!, data.now, act),
    ],
  }
}

type Alert = { text: string; isFailure: boolean }

/** What fails, moves or waits for the person: the folded line must not hide it. */
export function alertsOf(data: Data): Alert[] {
  const { view, pulls, reviews } = data
  const failure = (text: string) => ({ text, isFailure: true })
  const wait = (text: string) => ({ text, isFailure: false })
  const ofPulls = pulls.flatMap(pull => {
    const review = reviews.find(one => one.pr === pull.number)
    if (pull.ci === 'failed') return [failure(`PR #${pull.number} CI failed`)]
    if (isReviewBroken(review)) return [failure(`PR #${pull.number} review app failed`)]

    return stepsOfPull(pull, review) ? [wait(`PR #${pull.number} in progress`)] : []
  })
  const ofApps = (view?.cards ?? []).flatMap(card => {
    const crashed = crashedFact(card)
    if (crashed) return [failure(`${card.name}: ${crashed.text}`)]
    const promoted = promotedTo(card, data.promotion)
    if (promoted) return [promoted.state === 'failed' ? failure(`${card.name} promotion failed`) : wait(`${card.name} promoting`)]
    // The first stage answers for the default branch too: its verdict says more.
    const verdict = verdictOf(card, data)
    if (verdict && (verdict.state === 'failed' || verdict.state === 'waiting'))
      return [verdict.state === 'failed' ? failure(verdict.text) : wait(verdict.text)]
    if (card.deploy === 'failed') return [failure(`${card.name} deploy failed`)]

    return isMoving(card) ? [wait(`${card.name} deploying`)] : []
  })

  return [...ofPulls, ...ofApps]
}

/** The folded pipeline: where it stands, and what asks for a look. */
function summaryRow(ui: UI, view: View, data: Data, act: Actions): Row {
  const { Button } = ui
  const alerts = alertsOf(data)
  const isFailing = alerts.some(one => one.isFailure)
  const first = view.cards.find(card => card.stage === firstStage(view))
  const production = view.cards.filter(card => card.stage === 'production' && card.id !== first?.id)
  const late = Math.max(0, ...production.map(card => card.behind?.ahead ?? 0))
  const ready = data.reviews.filter(review => isReviewReady(review) && data.pulls.some(one => one.number === review.pr))

  return {
    key: 'summary',
    state: isFailing ? 'failed' : alerts.length ? 'running' : 'ok',
    name: isFailing ? 'Failure' : alerts.length ? 'In progress' : 'All green',
    onName: () => act.open(`https://dashboard.heroku.com/pipelines/${data.pipeline.id}`),
    facts: [
      ...alerts.map(one => ({ text: one.text, tone: one.isFailure ? ('error' as const) : ('warning' as const) })),
      ...data.pulls.map(pull => ({
        text: ready.some(one => one.pr === pull.number) ? `PR #${pull.number} ready` : `PR #${pull.number}`,
      })),
      first && { text: `${STAGE_LABELS[first.stage].toLowerCase()} ${short(first.commit)}` },
      production.length > 0 &&
        (late > 0
          ? { text: `production ${plural(late, 'commit', 'commits')} behind`, tone: 'warning' as const }
          : { text: 'production up to date' }),
    ],
    actions: [
      ready.length === 1 && (
        <Button key={`open-${ready[0]!.card!.id}`} plain label={`${OPEN}Review app`} onPress={() => act.open(ready[0]!.card!.url)} />
      ),
      data.promotion?.state === 'failed' && dismissButton(ui, 'dismiss', act),
      first && promoteButton(ui, first, data, act),
    ],
  }
}

/** The promotion about to be sent: what ships, where to, and why it would be forced. */
function confirmCard(ui: UI, confirm: Confirm, now: number, act: Actions) {
  const { Box, Text, Button } = ui
  const picked = confirm.targets.filter(target => target.picked)
  const alerts = [
    ...confirm.warnings,
    ...picked
      .filter(target => target.missing > 0)
      .map(target => `${target.name} loses ${plural(target.missing, 'commit', 'commits')} the source does not have.`),
  ]

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={LINE} backgroundColor={CARD} paddingX={1} gap={1}>
      <Box justifyContent="space-between" alignItems="center" gap={1}>
        <Box gap={1} alignItems="center">
          <Text weight="bold">{confirm.route}</Text>
          <Text mono size="caption" dimColor>{short(confirm.commit)}</Text>
        </Box>
        {confirm.diffUrl && <Button key="diff" plain label={`${DIFF}Diff`} onPress={() => act.open(confirm.diffUrl!)} />}
      </Box>
      {alerts.length > 0 && (
        <Box flexDirection="column" backgroundColor={ALERT} paddingX={1}>
          {alerts.map(text => (
            <Text size="caption" color="error">{text}</Text>
          ))}
        </Box>
      )}
      <Box flexDirection="column">
        {confirm.changes.length === 0 && <Text size="caption" dimColor>Change list unavailable.</Text>}
        {confirm.changes.slice(0, 6).map(change => (
          <Box gap={1}>
            <Box width={7} flexShrink={0}>
              <Text mono size="caption" dimColor>{change.number ? `#${change.number}` : '—'}</Text>
            </Box>
            <Box flexGrow={1} flexShrink={1} width={0}>
              <Text size="caption" wrap="truncate-end">{change.title}</Text>
            </Box>
            {change.at && <Text size="caption" dimColor>{ago(change.at, now)}</Text>}
          </Box>
        ))}
        {confirm.changes.length > 6 && <Text size="caption" dimColor>{`and ${confirm.changes.length - 6} more`}</Text>}
      </Box>
      {confirm.error && <Text size="caption" color="error">{confirm.error}</Text>}
      <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Box gap={1} flexWrap="wrap">
          {confirm.targets.map(target => (
            <Button
              key={`pick-${target.id}`}
              plain={target.picked ? undefined : true}
              dimColor={!target.picked}
              label={`${target.picked ? '\u2713' : '\u25CB'}\u2002${target.name}`}
              onPress={() => act.toggle(target.id)}
            />
          ))}
        </Box>
        <Box gap={1} alignItems="center">
          <Button key="cancel" plain label="Cancel" onPress={() => act.cancel()} />
          {picked.length > 0 && (
            <Button
              key="confirm"
              variant="primary"
              label={`${PROMOTE}${confirm.warnings.length ? 'Force' : 'Promote'}`}
              onPress={() => act.confirm()}
            />
          )}
        </Box>
      </Box>
    </Box>
  )
}

/** The session's review apps, then each stage of the pipeline, framed apart. */
function stageGroups(ui: UI, data: Data, act: Actions, corner: RenderChildren) {
  const cards = data.view?.cards ?? []
  // One name column for all rows, so that what follows lines up.
  const nameWidth = Math.min(28, Math.max(NAME, ...cards.map(card => card.name.length + 1)))

  const stages = STAGES.map(stage => ({
    stage,
    rows:
      stage === 'review'
        ? data.pulls.map(pull => pullRow(ui, pull, data, act))
        : cards.filter(card => card.stage === stage).map(card => appRow(ui, card, data, act)),
  })).filter(one => one.rows.length > 0)

  return stages.map(({ stage, rows }, index) =>
    group(ui, stage, STAGE_LABELS[stage], rows.map(row => drawn(ui, row, nameWidth)), index === 0 && corner),
  )
}

/** Every environment, unless the person folded them: the first frame's corner does both. */
export function band(ui: UI, given: Data, act: Actions) {
  const { Box, Text, Button } = ui
  // Every row reads the pull requests with what Heroku CI says of them.
  const runs = given.view?.runs ?? []
  const data = { ...given, pulls: given.pulls.map(pull => withRun(pull, runs, given.pipeline.id)) }
  const { view, confirm, note, isFolded } = data
  if (confirm) return confirmCard(ui, confirm, data.now, act)
  const corner = (
    <Button key="fold" plain dimColor={!isFolded} label={isFolded ? EXPAND : COLLAPSE} onPress={() => act.fold(!isFolded)} />
  )

  // A little room between the frames, and above them: another mod's card may sit there.
  return (
    <Box flexDirection="column" marginTop="xs" rowGap="xs">
      {note && <Text size="caption" color="error" wrap="truncate-end">{note}</Text>}
      {!view && group(ui, 'reading', 'Heroku', <Text size="caption" dimColor>Reading Heroku…</Text>)}
      {view && isFolded ? group(ui, 'folded', 'Heroku', line(ui, summaryRow(ui, view, data, act)), corner) : null}
      {view && !isFolded ? stageGroups(ui, data, act, corner) : null}
    </Box>
  )
}

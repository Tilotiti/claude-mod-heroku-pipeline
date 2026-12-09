export type Stage = 'review' | 'development' | 'staging' | 'production'

export type Deploy = 'ok' | 'building' | 'releasing' | 'failed' | 'none'

export type Check = { state: 'ok' | 'failed' | 'running'; number: number }

/** A pull request, or a commit pushed straight to the branch, that a promotion would ship. */
export type Change = { number: number | null; title: string; at: string | null }

/** What `head` brings that `base` lacks, and what `base` has that `head` lacks. */
export type Gap = { ahead: number; missing: number; changes: Change[] }

export type App = {
  id: string
  name: string
  url: string
  stage: Stage
  releaseId: string | null
  version: number | null
  commit: string | null
  deployedAt: string | null
  deploy: Deploy
  /** The newest build, which may not be released yet; `isReleasing` while the release under way is its own. */
  build: { id: string; commit: string | null; status: string; at: string; isReleasing: boolean } | null
}

export type Card = App & {
  ci: Check | null
  /** The CI of the newest build's commit. */
  buildCi: Check | null
  /** From this app to the app that feeds it; null when they match or unknown. */
  behind: Gap | null
  /** Ids of the apps this one can be promoted to now. */
  targets: string[]
  /** The process types the app runs, empty where Heroku does not say. */
  dynos: Dyno[]
  /** Whether Heroku waits for the checks of a pushed commit before it builds it; null where it deploys no push or does not say. */
  waitsForCi: boolean | null
}

export type Dyno = { type: string; up: number; wanted: number; crashed: number }

/** The errors of one app's logs, read when the person asks. */
export type AppErrors = { state: 'loading' | 'done' | 'failed'; count: number; last: LogError[]; note: string | null }

/** The Heroku review app of a pull request; `card` is null until its app answers. */
export type Review = {
  pr: number
  status: 'pending' | 'creating' | 'created' | 'deleting' | 'deleted' | 'errored'
  card: Card | null
}

/**
 * The head of the default branch on GitHub, with the verdict of its checks and its Heroku CI run.
 * `firstSeenAt` is when the mod first read this commit there, `readAt` when GitHub last answered.
 */
export type Main = { commit: string; ci: Check['state'] | null; run?: number; firstSeenAt: number; readAt: number }

/** Whether the code of the first stage can go to the next one, and why. */
export type Verdict = { state: 'ready' | 'waiting' | 'failed' | 'unknown'; text: string }

/** The last Heroku CI run of a commit. */
export type Run = Check & { commit: string }

/** `githubError` is why GitHub did not answer this read: `main` then holds what it said before. */
export type View = { cards: Card[]; main: Main | null; githubError: string | null; runs: Run[]; at: number }

export type Target = { id: string; name: string; picked: boolean; missing: number }

export type Confirm = {
  sourceId: string
  source: string
  releaseId: string
  commit: string
  /** From one stage to the next, in words. */
  route: string
  targets: Target[]
  /** Newest first. */
  changes: Change[]
  diffUrl: string | null
  /** Why this promotion is a forced one; empty when the source is ready. */
  warnings: string[]
  error: string | null
}

/** A promotion under way or failed: one that went through leaves nothing, the rows say it. */
export type Promotion = {
  id: string
  commit: string
  /** `error` is Heroku's reason, on a failed target. */
  targets: { id: string; name: string; state: 'pending' | 'succeeded' | 'failed'; error: string | null }[]
  state: 'pending' | 'failed'
}

export type LogError = { at: string | null; source: string; text: string }

export type PullRequest = {
  number: number
  title: string
  url: string
  /** The commit at the tip of its branch. */
  head: string
  state: 'open' | 'draft' | 'merged' | 'closed'
  ci: 'ok' | 'running' | 'failed' | null
  /** The checks that fail, as GitHub names them. */
  failing: { name: string; url: string }[]
}

export type Pipeline = { id: string; name: string; repo: string }

declare module 'claude-code' {
  interface PluginState {
    'heroku-pipeline': {
      appErrors: Shaped<Record<string, AppErrors>>
      /** When Claude last merged a pull request, until its build shows. */
      mergedAt: Shaped<number | null>
      /** The numbers of the pull requests this session works on. */
      tracked: Shaped<number[]>
      /** Those among them still open. */
      pulls: Shaped<PullRequest[]>
      reviews: Shaped<Review[]>
      pipeline: Shaped<Pipeline | null>
      view: Shaped<View | null>
      confirm: Shaped<Confirm | null>
      promotion: Shaped<Promotion | null>
      note: Shaped<string | null>
      /** The person folded the band into one line. */
      isFolded: Shaped<boolean>
    }
  }
}

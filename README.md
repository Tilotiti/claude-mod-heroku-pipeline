# heroku-pipeline

The Heroku pipeline of the session's GitHub repository, above the prompt, framed by stage: the
review apps of the session's pull requests, staging, production.

## Collapse

Every environment shows by default, under a “Heroku” title. A press on the title folds the session's
pipeline into that line: pull requests, the commit on staging, how far production lags, and the
promotion. The line still names what fails or moves. Another press brings the rows back. The
pipeline's name, next to the title, opens Heroku.

## Pull requests

A pull request belongs to the session when it is the branch's one, or when a command of the session
acts on it (`gh pr create`, `checkout`, `checks`, `review`, `merge`, `comment`, `edit`, `ready`).
Reading one (`view`, `diff`) does not. It leaves the band once merged or closed. “Fix CI” puts the
failing checks in the prompt box without sending them.

## Promotion

The row of the first stage says whether its code can go to production: “Ready” when it runs the
head of the default branch with a passing CI and nothing under way, else “Wait”, “main CI failed”
or “CI unknown”. The button then reads “Force”: it promotes what already runs on staging, and the
confirmation says what stays out. The confirmation lists the pull requests that ship, links their
diff on GitHub and lets you untick an app. Only a press on “Promote” or “Force” in it starts a
promotion.

## Requirements

The `heroku` and `gh` CLIs, both signed in. Without a pipeline linked to the repository, or without
the Heroku CLI, the mod draws nothing.

## Command

`/heroku-pipeline` refreshes the band and says why it is hidden. `/heroku-pipeline <pipeline>`
links the repository to a pipeline by hand.

## What it touches

It reads Heroku and GitHub. It changes something only on your press: a promotion on Heroku. It reads
your Heroku token from the CLI and sends it to Heroku alone. App logs are read on a press, and
“Give to Claude” puts error lines in the prompt box without sending them.

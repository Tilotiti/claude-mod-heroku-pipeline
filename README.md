# heroku-pipeline

The Heroku pipeline of the session's GitHub repository, above the prompt, framed by stage: the
review apps of the session's pull requests, staging, production.

Its sibling, [local-server](https://github.com/Tilotiti/claude-mod-local-server), shows the Symfony
server of the session's folder. With both installed, the local server sits above the pipeline, in the
same style.

## Install

At the prompt of a terminal session:

```
/plugin install heroku-pipeline --marketplace Tilotiti/claude-mod-heroku-pipeline
```

From a shell:

```bash
claude plugin install heroku-pipeline --marketplace Tilotiti/claude-mod-heroku-pipeline
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `Tilotiti/claude-mod-heroku-pipeline`, then Add plugin.

## Collapse

Every environment shows by default. The arrow in the top right corner of the first frame folds the
session's pipeline into one line: pull requests, the commit on staging, how far production lags, and
the promotion. The line still names what fails or moves. The same arrow brings the rows back.

## Pull requests

A pull request belongs to the session when it is the branch's one, or when a command of the session
acts on it (`gh pr create`, `checkout`, `checks`, `review`, `merge`, `comment`, `edit`, `ready`).
Reading one (`view`, `diff`) does not. It leaves the band once merged or closed. “Fix CI” puts the
failing checks in the prompt box without sending them.

## Promotion

The row of the first stage says whether its code can go to production: “Ready” when it runs the
head of the default branch with a passing CI and nothing under way, else “Wait” or “main CI failed”.
The button then reads “Force”: it promotes what already runs on staging, and the
confirmation says what stays out. The confirmation lists the pull requests that ship, links their
diff on GitHub and lets you untick an app. Only a press on “Promote” or “Force” in it starts a
promotion.

A running promotion adds no line. The row of each app that receives it reads “Promoting” with the commit,
then shows that commit once Heroku released it. If Heroku refuses, a line under the row gives
Heroku's reason until you press “Close”.

Three texts tell why the row has no CI verdict. “Wait: CI not started” shows for two minutes after
the mod first sees a commit at the head of the default branch: Heroku CI and GitHub Actions name
their run a few seconds after a push, and the mod reads again every ten seconds. “No CI” shows after
those two minutes, when no check tests the commit.

When GitHub misses a read, the row keeps what GitHub said last and the mod asks again within twenty
seconds. After three minutes without an answer the row reads “GitHub unreachable” with the length of
the silence, and `/heroku-pipeline` gives GitHub's reason. A promotion asked during the silence is a
forced one: its confirmation says how old the CI verdict is.

## Heroku CI

The band reads the pipeline's Heroku CI runs as well as GitHub's checks, since GitHub may hear of a
run only once it ended. While Heroku CI runs on the default branch, staging names the run and shows
its bar; a pull request takes the verdict of the run of its head. “CI” opens the run on Heroku.

Heroku CI starts on every push and waits for no other check. An app with automatic deploys builds a
push at once, unless “Wait for CI to pass before deploy” is ticked in its Deploy tab. The bar
follows that setting: with it the bar reads CI, Build, Release; without it the bar has no CI step,
and the row reads “deploys without waiting for CI” while the CI of the commit has not passed.

## Requirements

- macOS (the mod uses `open`).
- Claude Code with mods; built and tested on 2.1.331.
- The `heroku` and `gh` CLIs, both signed in. Without a pipeline linked to the repository, or without
  the Heroku CLI, the mod draws nothing.

## Command

`/heroku-pipeline` refreshes the band and says why it is hidden. `/heroku-pipeline <pipeline>`
links the repository to a pipeline by hand.

## What it touches

It reads Heroku and GitHub. It changes something only on your press: a promotion on Heroku. It reads
your Heroku token from the CLI and sends it to Heroku alone. App logs are read on a press, and
“Give to Claude” puts error lines in the prompt box without sending them.

Links open in Google Chrome, or in the default browser without it.

## License

MIT

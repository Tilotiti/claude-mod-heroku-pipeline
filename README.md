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
head of the default branch with a passing CI and nothing under way, else “Wait”, “main CI failed”
or “CI unknown”. The button then reads “Force”: it promotes what already runs on staging, and the
confirmation says what stays out. The confirmation lists the pull requests that ship, links their
diff on GitHub and lets you untick an app. Only a press on “Promote” or “Force” in it starts a
promotion.

A running promotion adds no line. The row of each app that receives it reads “Promoting” with the commit,
then shows that commit once Heroku released it. If Heroku refuses, a line under the row gives
Heroku's reason until you press “Close”.

## Heroku CI

The band reads the pipeline's Heroku CI runs as well as GitHub's checks, since GitHub may hear of a
run only once it ended. While Heroku CI runs on the default branch, staging names the run and shows
its bar; a pull request takes the verdict of the run of its head. “CI” opens the run on Heroku.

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

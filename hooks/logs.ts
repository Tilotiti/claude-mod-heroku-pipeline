// Pure reader of an app's logs.

const REMOTE = /at=error|Error R\d+|State changed from \w+ to crashed|PHP (?:Fatal|Parse) error|\.(?:ERROR|CRITICAL|ALERT|EMERGENCY):|\[(?:error|critical)\]/

/** The message of an error line of `heroku logs`, JSON or plain; null for any other line. */
function errorOf(body: string): string | null {
  if (body.startsWith('{')) {
    try {
      const line = JSON.parse(body) as { level_name?: string; channel?: string; message?: string }
      // The context stays out: it holds the data of the request.
      return ['ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'].includes(line.level_name ?? '')
        ? `${line.channel}: ${line.message}`
        : null
    } catch {}
  }

  return REMOTE.test(body) ? body : null
}

/** The errors of a `heroku logs` output: how many, and the latest five. */
export function remoteErrorsIn(text: string) {
  // Heroku calls any exit of a dyno a crash, a worker's planned restart too.
  const exits = new Map<string, string>()
  const found = text.split('\n').flatMap(line => {
    const [, at, source, body] = /^(\d{4}-\S+) \w+\[([^\]]+)\]: (.*)$/.exec(line) ?? []
    const status = /^Process exited with status (\d+)/.exec(body ?? '')?.[1]
    if (status !== undefined) exits.set(source!, status)
    const isRestart = body?.endsWith('to crashed') && exits.get(source!) === '0'
    const message = body === undefined || isRestart ? null : errorOf(body)

    return message === null ? [] : [{ at: at!, source: source!, text: message.slice(0, 600) }]
  })

  return { count: found.length, last: found.slice(-5).reverse() }
}

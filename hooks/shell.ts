import type { EngineInterface } from 'claude-code'

/**
 * A command's output; rejects when it is missing or fails. The desktop app may
 * start Claude without Homebrew in PATH.
 */
export async function sh(
  $: EngineInterface,
  bin: 'heroku' | 'gh',
  args: string[],
  cwd?: string,
  timeoutMs?: number,
) {
  const paths = [bin, `/opt/homebrew/bin/${bin}`, `/usr/local/bin/${bin}`]
  let failure: unknown
  for (const path of paths) {
    let ran
    try {
      ran = await $.process.run([path, ...args], { ...(cwd ? { cwd } : {}), timeoutMs })
    } catch (error) {
      failure = error
      continue
    }
    if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `${bin} failed`)

    return ran.stdout
  }
  throw failure
}

import type { EngineInterface } from 'claude-code'

// Where each command started last: asked first the next time. A reload starts it over.
const found = new Map<string, string>()

const isMissing = (error: unknown) => /ENOENT/.test(String((error as Error).message ?? error))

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
  const known = found.get(bin)
  for (const path of known ? [known] : [bin, `/opt/homebrew/bin/${bin}`, `/usr/local/bin/${bin}`]) {
    let ran
    try {
      ran = await $.process.run([path, ...args], { ...(cwd ? { cwd } : {}), timeoutMs })
    } catch (error) {
      // No file there: the next path may hold it. Any other failure, a timeout among them, is the command's own.
      if (!isMissing(error)) throw error
      found.delete(bin)
      continue
    }
    found.set(bin, path)
    if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `${bin} failed`)

    return ran.stdout
  }
  throw new Error(`${bin} not found`)
}

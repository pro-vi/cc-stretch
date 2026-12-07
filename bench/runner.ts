// Shared Node/Bun CLI execution helpers for benchmark runners (`replay.ts`, `coverage.ts`, `ab.ts`,
// `resend.ts`, `live.ts`): tracks active `claude -p` child processes and temporary folders across
// `SIGINT`/`SIGTERM`, validates integer CLI flags, writes state files atomically, and streams
// slot outputs in input order with an 8-consecutive-failure circuit breaker.
import { execFile } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeArgs, resultOf } from './grading.ts'
import { messageOf } from './manifest.ts'
import { isRefusal } from './measure.ts'

export const MAX_CONSECUTIVE_FAILURES = 8

const activeChildren = new Set<ChildProcess>()
const activeTempDirs = new Set<string>()
const interruptCallbacks = new Set<() => void>()
let signalInstalled = false

function ensureSignalHandlers(): void {
  if (signalInstalled) return
  signalInstalled = true
  const handle = (code: number) => {
    for (const cb of [...interruptCallbacks]) {
      try {
        cb()
      } catch {}
    }
    for (const child of [...activeChildren]) {
      try {
        child.kill('SIGTERM')
      } catch {}
    }
    activeChildren.clear()
    for (const dir of [...activeTempDirs]) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {}
    }
    activeTempDirs.clear()
    process.exit(code)
  }
  process.once('SIGINT', () => handle(130))
  process.once('SIGTERM', () => handle(143))
}

export function trackChild<T extends ChildProcess>(child: T): T {
  ensureSignalHandlers()
  activeChildren.add(child)
  const clear = () => activeChildren.delete(child)
  child.once('exit', clear)
  child.once('error', clear)
  return child
}

export function createTempDir(prefix: string): string {
  ensureSignalHandlers()
  const dir = mkdtempSync(join(tmpdir(), prefix))
  activeTempDirs.add(dir)
  return dir
}

export function removeTempDir(dir: string): void {
  activeTempDirs.delete(dir)
  rmSync(dir, { recursive: true, force: true })
}

export async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = createTempDir(prefix)
  try {
    return await fn(dir)
  } finally {
    removeTempDir(dir)
  }
}

let atomicSeq = 0
export function writeFileAtomic(file: string, content: string, mode = 0o600): void {
  const tmp = `${file}.tmp.${process.pid}.${atomicSeq++}`
  writeFileSync(tmp, content, { mode })
  renameSync(tmp, file)
}

export function positiveIntFlag(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(n)) {
    console.error(`--${flag} wants a whole number of at least 1, not ${raw}`)
    process.exit(1)
  }
  return n
}

export function intFlag(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(n)) {
    console.error(`--${flag} wants an integer, not ${raw}`)
    process.exit(1)
  }
  return n
}

/** Runs one `claude -p --output-format json` call in `options.cwd`, rejecting on CLI errors or safety refusals. */
export function askClaude(
  model: string,
  prompt: string,
  options: { cwd: string; system?: string; effort?: string; settings?: string; env?: NodeJS.ProcessEnv; includeExitInError?: boolean },
): Promise<{ text: string; models: string[]; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = trackChild(
      execFile(
        'claude',
        claudeArgs(model, prompt, {
          ...(options.system !== undefined && { system: options.system }),
          ...(options.effort !== undefined && { effort: options.effort }),
          ...(options.settings !== undefined && { settings: options.settings }),
        }),
        { maxBuffer: 1 << 26, timeout: 900000, cwd: options.cwd, ...(options.env !== undefined && { env: options.env }) },
        (error, stdout, stderr) => {
          try {
            const answer = resultOf(stdout)
            if (isRefusal(answer.text)) throw new Error('stopped by a safety classifier')
            resolve({ ...answer, stderr })
          } catch (parsing) {
            const ended =
              !options.includeExitInError || error === null
                ? ''
                : typeof error.code === 'number'
                  ? ` (exit ${error.code})`
                  : error.signal
                    ? ` (signal ${error.signal})`
                    : ''
            const why =
              error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
                ? 'its output passed the buffer limit'
                : error?.killed === true && error.signal === 'SIGTERM'
                  ? 'killed after the time limit'
                  : [messageOf(parsing), error !== null ? /\S.*/.exec(stderr)?.[0] : undefined].filter(Boolean).join(': ') + ended
            const err = new Error(why)
            Object.assign(err, { stderr })
            reject(err)
          }
        },
      ),
    )
    child.stdin?.end()
  })
}

/**
 * Runs `work(item)` over `items` with `concurrency` workers, flushing contiguous completed slot lines to
 * stdout immediately in `items` order (and draining any finished non-contiguous slots on `SIGINT`/`SIGTERM`),
 * stopping after `MAX_CONSECUTIVE_FAILURES` consecutive failures, and setting `process.exitCode = 1` when
 * halted, when `requireAll` is true and any slot failed, or when `items` is non-empty and 0 slots succeeded.
 */
export async function runStreamingSlots<T>(
  items: readonly T[],
  concurrency: number,
  options: { requireAll?: boolean; onError: (item: T, firstLine: string) => void },
  work: (item: T) => Promise<string[]>,
): Promise<void> {
  ensureSignalHandlers()
  const outputs: (string[] | undefined)[] = new Array(items.length)
  let cursor = 0
  const flush = () => {
    while (cursor < outputs.length && outputs[cursor] !== undefined) {
      for (const line of outputs[cursor] ?? []) {
        if (line !== '') console.log(line)
      }
      outputs[cursor] = []
      cursor += 1
    }
  }
  const drainCompleted = () => {
    for (let j = cursor; j < outputs.length; j++) {
      for (const line of outputs[j] ?? []) {
        if (line !== '') console.log(line)
      }
    }
    cursor = outputs.length
  }
  interruptCallbacks.add(drainCompleted)

  let next = 0
  let consecutiveFailures = 0
  let failedSlots = 0
  let succeededSlots = 0
  let halted = false
  try {
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (!halted && next < items.length) {
          const i = next++
          const item = items[i]
          if (item === undefined) {
            outputs[i] = []
            flush()
            continue
          }
          try {
            const lines = await work(item)
            outputs[i] = lines
            succeededSlots += 1
            if (!halted) consecutiveFailures = 0
          } catch (error) {
            outputs[i] = []
            failedSlots += 1
            consecutiveFailures += 1
            if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) halted = true
            options.onError(item, messageOf(error).split('\n')[0] ?? messageOf(error))
          }
          flush()
        }
      }),
    )
  } finally {
    interruptCallbacks.delete(drainCompleted)
  }
  flush()
  if (halted) {
    console.error(`stopped: ${MAX_CONSECUTIVE_FAILURES} calls failed in a row`)
    process.exitCode = 1
  } else if ((options.requireAll === true && failedSlots > 0) || (items.length > 0 && succeededSlots === 0)) {
    process.exitCode = 1
  }
}

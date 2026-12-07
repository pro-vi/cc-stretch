// Replays real replies from ordinary coding sessions under cc-stretch: each sampled reply is
// rewritten by Claude with the plugin's guide, told to keep every fact and add nothing, and then
// measured. Short replies (under MIN_WORDS) need no stretches by the guide's own rule and are
// counted as they are, without a model call.
//   node bench/replay.ts [--per-project 20] [--seed 7] [--model opus] [--effort high] <~/.claude/projects/<dir>>... > bench/out/replay.jsonl
//   node bench/replay.ts --slots <existing-replay.jsonl> [--projects-root ~/.claude/projects] [--model opus] > bench/out/replay-060.jsonl
// Needs a signed-in `claude`. Raw text stays in bench/out/, which git ignores.
import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { GUIDE } from '../hooks/guide.ts'
import { isOpenable, parse, stretches } from '../hooks/parse.ts'
import { claudeArgs, resultOf, REWRITE } from './grading.ts'
import { isRefusal, measure, MIN_WORDS, recall, render, words } from './measure.ts'
import { turnsOf } from './transcripts.ts'
import type { Turn } from './transcripts.ts'

const MAX_FAILURES = 8
const { values, positionals: dirs } = parseArgs({
  allowPositionals: true,
  options: {
    'per-project': { type: 'string' },
    seed: { type: 'string' },
    concurrency: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    slots: { type: 'string' },
    'projects-root': { type: 'string' },
  },
})
const intOption = (raw: string | undefined, fallback: number) => (raw === undefined ? fallback : Number(raw))
const perProject = intOption(values['per-project'], 20)
const seed = intOption(values.seed, 7)
const concurrency = intOption(values.concurrency, 3)
const model = values.model ?? 'opus'
const effort = values.effort
const slotsFile = values.slots
const projectsRoot = values['projects-root'] ?? `${homedir()}/.claude/projects`

/** A small seeded generator, so the same transcripts always give the same sample. */
function random(state: number) {
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

const BLANK = mkdtempSync(join(tmpdir(), 'cc-stretch-replay-'))

function rewrite(reply: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'claude',
      claudeArgs(model, REWRITE(reply), { system: GUIDE, ...(effort !== undefined && { effort }) }),
      { maxBuffer: 1 << 26, timeout: 900000, cwd: BLANK },
      (error, stdout, stderr) => {
        try {
          const { text } = resultOf(stdout)
          if (isRefusal(text)) throw new Error('stopped by a safety classifier')
          resolve(text)
        } catch (parsing) {
          if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            reject(new Error('its output passed the buffer limit'))
            return
          }
          if (error?.killed === true && error.signal === 'SIGTERM') {
            reject(new Error('killed after the time limit'))
            return
          }
          const message = parsing instanceof Error ? parsing.message : String(parsing)
          const extra = error !== null && stderr.trim() !== '' ? `: ${stderr.trim().split('\n')[0]}` : ''
          reject(new Error(`${message}${extra}`))
        }
      },
    )
    child.stdin?.end()
  })
}

type Planned = { project: string; turn: Turn }
const planned: Planned[] = []

type Slot = { project: string; session: string; turn: number }
function readSlot(line: string): Slot {
  const raw: unknown = JSON.parse(line)
  if (typeof raw !== 'object' || raw === null) throw new Error('--slots row is not an object')
  const project = Reflect.get(raw, 'project'), session = Reflect.get(raw, 'session'), turn = Reflect.get(raw, 'turn')
  if (typeof project !== 'string' || typeof session !== 'string' || !Number.isInteger(turn)) {
    throw new Error('--slots row wants string project, string session, and integer turn')
  }
  return { project, session, turn: Number(turn) }
}

if (slotsFile !== undefined) {
  const slots = readFileSync(slotsFile, 'utf8').split('\n').filter(Boolean).map(readSlot)
  const cache = new Map<string, Turn[]>()
  for (const slot of slots) {
    const file = `${projectsRoot}/${slot.project}/${slot.session}.jsonl`
    let turns = cache.get(file)
    if (turns === undefined) {
      turns = turnsOf(file)
      cache.set(file, turns)
    }
    const turn = turns.find(t => t.index === slot.turn)
    if (turn === undefined) {
      console.error(`missing turn ${slot.project} ${slot.session} #${slot.turn}`)
      process.exit(1)
    }
    planned.push({ project: slot.project, turn })
  }
} else {
  for (const dir of dirs) {
    const project = dir.split('/').filter(Boolean).pop() ?? dir
    // Sorted before shuffling so filesystem entry order never alters a seeded sample.
    const turns = readdirSync(dir).filter(f => f.endsWith('.jsonl')).sort().flatMap(f => turnsOf(`${dir}/${f}`)).filter(t => words(t.reply) > 0 && !stretches(parse(t.reply)).some(isOpenable))
    const pick = random(seed)
    const shuffled = [...turns]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(pick() * (i + 1))
      const a = shuffled[i], b = shuffled[j]
      if (a !== undefined && b !== undefined) {
        shuffled[i] = b
        shuffled[j] = a
      }
    }
    for (const turn of shuffled.slice(0, perProject)) planned.push({ project, turn })
  }
}

// Output order matches the sampled order, not API completion order, while flushing contiguous completed
// slots immediately (and any non-contiguous completed slots on SIGINT/SIGTERM) so an interrupt or an
// upstream failure preserves finished work and cleans up its temporary folder.
const outputs: (string | undefined)[] = new Array(planned.length)
let cursor = 0
const flush = () => {
  while (cursor < outputs.length && outputs[cursor] !== undefined) {
    const line = outputs[cursor]
    if (line !== undefined && line !== '') console.log(line)
    cursor += 1
  }
}
const onInterrupt = (code: number) => {
  flush()
  for (let j = cursor; j < outputs.length; j++) {
    const line = outputs[j]
    if (line !== undefined && line !== '') console.log(line)
  }
  cursor = outputs.length
  rmSync(BLANK, { recursive: true, force: true })
  process.exit(code)
}
process.once('SIGINT', () => onInterrupt(130))
process.once('SIGTERM', () => onInterrupt(143))

let next = 0
let consecutiveFailures = 0
let halted = false
try {
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (!halted && next < planned.length) {
      const i = next++
      const item = planned[i]
      if (item === undefined) {
        outputs[i] = ''
        flush()
        continue
      }
      const { project, turn } = item
      const plainOriginal = render(turn.reply, 'all')
      const original = words(plainOriginal)
      const row = { source: 'replay', project, session: turn.session, turn: turn.index, original, counter: 'clause-v1' }
      if (original < MIN_WORDS) {
        outputs[i] = JSON.stringify({ ...row, skim: original, full: original, rewritten: false, recall: 1 })
        flush()
        continue
      }
      try {
        const text = await rewrite(plainOriginal)
        const m = measure(text)
        outputs[i] = JSON.stringify({ ...row, ...m, rewritten: true, recall: recall(plainOriginal, render(text, 'all')), text })
        if (!halted) consecutiveFailures = 0
      } catch (error) {
        outputs[i] = ''
        consecutiveFailures += 1
        if (consecutiveFailures >= MAX_FAILURES) halted = true
        console.error(`skipped ${project} ${turn.session} #${turn.index}: ${(error as Error).message.split('\n')[0]}`)
      }
      flush()
    }
  }))
  if (halted) {
    console.error(`stopped: ${MAX_FAILURES} calls failed in a row`)
    process.exitCode = 1
  }
} finally {
  rmSync(BLANK, { recursive: true, force: true })
}
flush()

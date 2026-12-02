// Does the skim still carry the answer? For a seeded sample of replayed replies, a point extractor
// lists the original reply's must-know points (with the user's prompt for context, blind to any
// rewrite), two blind readers each see only one version (the skim, or the original as a control) and
// write down what they were told, and an independent checker scores each reader's notes against the
// frozen point list without seeing the original reply or the other reader's notes.
//   node bench/coverage.ts [--per-project 5] [--replay bench/out/replay.jsonl] [--reader opus] [--judge opus] > bench/out/coverage.jsonl
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { CHECK, claudeArgs, POINTS, pointsOf, READ, readChecks, readPoints, resultOf } from './grading.ts'
import type { Grade } from './grading.ts'
import { isRefusal, recall, render, VALID_RECALL } from './measure.ts'
import { turnsOf } from './transcripts.ts'

const MAX_FAILURES = 8
const { values } = parseArgs({
  options: {
    'per-project': { type: 'string' },
    seed: { type: 'string' },
    concurrency: { type: 'string' },
    replay: { type: 'string' },
    slots: { type: 'string' },
    'points-in': { type: 'string' },
    'points-out': { type: 'string' },
    reader: { type: 'string' },
    model: { type: 'string' },
    judge: { type: 'string' },
    'projects-root': { type: 'string' },
  },
})
const intOption = (raw: string | undefined, fallback: number) => (raw === undefined ? fallback : Number(raw))
const perProject = intOption(values['per-project'], 5)
const seed = intOption(values.seed, 11)
const concurrency = intOption(values.concurrency, 3)
const replayPath = values.replay ?? new URL('./out/replay.jsonl', import.meta.url).pathname
const slotsFile = values.slots
const pointsInFile = values['points-in']
const pointsOutFile = values['points-out']
const readerModel = values.reader ?? values.model ?? 'opus'
const judgeModel = values.judge ?? readerModel
const projectsRoot = values['projects-root'] ?? `${homedir()}/.claude/projects`

type Replayed = { project: string; session: string; turn: number; rewritten: boolean; text?: string }
const replayed = readFileSync(replayPath, 'utf8').split('\n').filter(Boolean)
  .map(line => JSON.parse(line) as Replayed).filter(r => r.rewritten && r.text !== undefined)

const BLANK = mkdtempSync(join(tmpdir(), 'cc-stretch-coverage-'))

function ask(model: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('claude', claudeArgs(model, prompt, {}), { maxBuffer: 1 << 26, timeout: 900000, cwd: BLANK }, (error, stdout, stderr) => {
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
    })
    child.stdin?.end()
  })
}

function random(state: number) {
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

function tally(verdicts: Grade[]) {
  return {
    points: verdicts.length,
    yes: verdicts.filter(v => v === 'yes').length,
    partly: verdicts.filter(v => v === 'partly').length,
    verdicts,
  }
}

const slotKey = (r: { project: string; session: string; turn: number }) => `${r.project}#${r.session}#${r.turn}`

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

let sample: Replayed[]
if (slotsFile !== undefined) {
  const seen = new Set<string>()
  const wanted = readFileSync(slotsFile, 'utf8').split('\n').filter(Boolean).map(readSlot).filter(s => {
    const k = slotKey(s)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const byKey = new Map(replayed.map(r => [slotKey(r), r]))
  sample = wanted.flatMap(s => byKey.get(slotKey(s)) ?? [])
} else {
  const byProject = new Map<string, Replayed[]>()
  for (const r of replayed) byProject.set(r.project, [...(byProject.get(r.project) ?? []), r])
  sample = [...byProject.entries()].flatMap(([, rows]) => {
    // Deterministic sort by session and turn before seeded shuffle, independent of replay completion order.
    const sorted = [...rows].sort((a, b) => a.session.localeCompare(b.session) || a.turn - b.turn)
    const pick = random(seed)
    for (let i = sorted.length - 1; i > 0; i--) {
      const j = Math.floor(pick() * (i + 1))
      const a = sorted[i], b = sorted[j]
      if (a !== undefined && b !== undefined) [sorted[i], sorted[j]] = [b, a]
    }
    return sorted.slice(0, perProject)
  })
}

const savedPoints = new Map<string, string[]>()
if (pointsInFile !== undefined) {
  for (const line of readFileSync(pointsInFile, 'utf8').split('\n').filter(Boolean)) {
    const raw: unknown = JSON.parse(line)
    if (typeof raw !== 'object' || raw === null) throw new Error('--points-in row is not an object')
    const key = Reflect.get(raw, 'key')
    if (typeof key !== 'string' || key.trim() === '') throw new Error('--points-in row wants a non-empty string key')
    savedPoints.set(key, pointsOf(Reflect.get(raw, 'points')))
  }
}

const extractedPoints: { key: string; points: string[] }[] = []
const outputs: (string[] | undefined)[] = new Array(sample.length)
let next = 0
let consecutiveFailures = 0
try {
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let i = next++; i < sample.length; i = next++) {
      if (consecutiveFailures >= MAX_FAILURES) break
      const r = sample[i]
      if (r === undefined || r.text === undefined) continue
      const turn = turnsOf(`${projectsRoot}/${r.project}/${r.session}.jsonl`).find(t => t.index === r.turn)
      if (turn === undefined) continue
      if (recall(turn.reply, render(r.text, 'all')) < VALID_RECALL) {
        console.error(`skipped broken rewrite ${r.session} #${r.turn}: content recall below ${VALID_RECALL}`)
        continue
      }
      try {
        const key = slotKey(r)
        const withQuestion = turn.prompt.trim() === '' ? turn.reply : `<question>\n${turn.prompt}\n</question>\n\n${turn.reply}`
        const points = savedPoints.get(key) ?? readPoints(await ask(judgeModel, POINTS(withQuestion)))
        extractedPoints.push({ key, points })
        const [skimNotes, originalNotes] = await Promise.all([
          ask(readerModel, READ(render(r.text, new Set()))),
          ask(readerModel, READ(turn.reply)),
        ])
        // Checked independently without seeing the original reply or the other reader's notes, preventing contrast and rubric-anchoring bias.
        const [skimVerdicts, originalVerdicts] = await Promise.all([
          ask(judgeModel, CHECK(points, skimNotes)).then(ans => readChecks(ans, points.length)),
          ask(judgeModel, CHECK(points, originalNotes)).then(ans => readChecks(ans, points.length)),
        ])
        const row = { project: r.project, session: r.session, turn: r.turn }
        outputs[i] = [
          JSON.stringify({ ...row, version: 'skim', ...tally(skimVerdicts) }),
          JSON.stringify({ ...row, version: 'original', ...tally(originalVerdicts) }),
        ]
        consecutiveFailures = 0
      } catch (error) {
        consecutiveFailures += 1
        console.error(`skipped ${r.session} #${r.turn}: ${(error as Error).message.split('\n')[0]}`)
      }
    }
  }))
  if (consecutiveFailures >= MAX_FAILURES) {
    console.error(`stopped: ${MAX_FAILURES} calls failed in a row`)
    process.exitCode = 1
  }
} finally {
  rmSync(BLANK, { recursive: true, force: true })
}

if (pointsOutFile !== undefined) {
  writeFileSync(pointsOutFile, extractedPoints.map(p => `${JSON.stringify(p)}\n`).join(''))
}
for (const pair of outputs) if (pair !== undefined) for (const line of pair) console.log(line)

// Does the skim still carry the answer? For a seeded sample of replayed replies, a point extractor
// lists the original reply's must-know points (with the user's prompt for context, blind to any
// rewrite), two blind readers each see only one version (the skim, or the original as a control) and
// write down what they were told, and an independent checker scores each reader's notes against the
// frozen point list without seeing the original reply or the other reader's notes.
//   node bench/coverage.ts [--per-project 5] [--replay bench/out/replay.jsonl] [--reader opus] [--judge opus] > bench/out/coverage.jsonl
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CHECK, claudeArgs, POINTS, pointsOf, READ, readChecks, readPoints, resultOf, verifyJudgeControls } from './grading.ts'
import type { Grade } from './grading.ts'
import { isRefusal, recall, render, VALID_RECALL } from './measure.ts'
import { turnsOf } from './transcripts.ts'
import type { Turn } from './transcripts.ts'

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
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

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
  const missingInReplay = wanted.filter(s => !byKey.has(slotKey(s))).map(slotKey)
  if (missingInReplay.length > 0) {
    console.error(`--slots ${slotsFile}: ${missingInReplay.length} slot(s) missing from ${replayPath}: ${missingInReplay.join(', ')}`)
    rmSync(BLANK, { recursive: true, force: true })
    process.exit(1)
  }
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
  const missingPoints = sample.map(slotKey).filter(k => !savedPoints.has(k))
  if (missingPoints.length > 0) {
    console.error(`--points-in ${pointsInFile} is missing ${missingPoints.length} sampled slot(s): ${missingPoints.join(', ')}`)
    rmSync(BLANK, { recursive: true, force: true })
    process.exit(1)
  }
}

// In --slots mode, verify every transcript turn and content-recall check upfront before any model call.
const turnCache = new Map<string, Turn[]>()
const readTurn = (r: Replayed): Turn | undefined => {
  const file = `${projectsRoot}/${r.project}/${r.session}.jsonl`
  let list = turnCache.get(file)
  if (list === undefined) {
    list = turnsOf(file)
    turnCache.set(file, list)
  }
  return list.find(t => t.index === r.turn)
}
if (slotsFile !== undefined) {
  const unresolvable: string[] = []
  for (const r of sample) {
    try {
      const turn = readTurn(r)
      if (turn === undefined || r.text === undefined || recall(render(turn.reply, 'all'), render(r.text, 'all')) < VALID_RECALL) {
        unresolvable.push(slotKey(r))
      }
    } catch {
      unresolvable.push(slotKey(r))
    }
  }
  if (unresolvable.length > 0) {
    console.error(`--slots ${slotsFile}: ${unresolvable.length} slot(s) missing from transcripts or below recall ${VALID_RECALL}: ${unresolvable.join(', ')}`)
    rmSync(BLANK, { recursive: true, force: true })
    process.exit(1)
  }
}

// Open --points-out upfront before any model call so an unwritable path fails immediately, without
// truncating when --points-in and --points-out name the same frozen points file.
const samePointsFile = pointsOutFile !== undefined && pointsInFile !== undefined && resolve(pointsOutFile) === resolve(pointsInFile)
if (pointsOutFile !== undefined) {
  try {
    if (samePointsFile) appendFileSync(pointsOutFile, '')
    else writeFileSync(pointsOutFile, '')
  } catch (error) {
    rmSync(BLANK, { recursive: true, force: true })
    throw error
  }
}

if (sample.length > 0) {
  try {
    await verifyJudgeControls(judgeModel, async prompt => ({ text: await ask(judgeModel, prompt) }))
  } catch (error) {
    rmSync(BLANK, { recursive: true, force: true })
    console.error(`stopped: judge controls failed: ${(error as Error).message.split('\n')[0]}`)
    process.exit(1)
  }
}

const outputs: (string[] | undefined)[] = new Array(sample.length)
let cursor = 0
const flush = () => {
  while (cursor < outputs.length && outputs[cursor] !== undefined) {
    for (const line of outputs[cursor] ?? []) console.log(line)
    cursor += 1
  }
}
const onInterrupt = (code: number) => {
  flush()
  for (let j = cursor; j < outputs.length; j++) {
    for (const line of outputs[j] ?? []) console.log(line)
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
    while (!halted && next < sample.length) {
      const i = next++
      const r = sample[i]
      if (r === undefined || r.text === undefined) {
        outputs[i] = []
        flush()
        continue
      }
      let turn: Turn | undefined
      try {
        turn = readTurn(r)
      } catch (error) {
        outputs[i] = []
        flush()
        console.error(`skipped ${r.session} #${r.turn}: ${(error as Error).message.split('\n')[0]}`)
        continue
      }
      if (turn === undefined) {
        outputs[i] = []
        flush()
        console.error(`skipped ${r.session} #${r.turn}: turn not found in transcript`)
        continue
      }
      const plainOriginal = render(turn.reply, 'all')
      if (recall(plainOriginal, render(r.text, 'all')) < VALID_RECALL) {
        outputs[i] = []
        flush()
        console.error(`skipped broken rewrite ${r.session} #${r.turn}: content recall below ${VALID_RECALL}`)
        continue
      }
      try {
        const key = slotKey(r)
        const withQuestion = turn.prompt.trim() === '' ? plainOriginal : `<question>\n${turn.prompt}\n</question>\n\n${plainOriginal}`
        const hadSavedPoints = savedPoints.has(key)
        const points = savedPoints.get(key) ?? readPoints(await ask(judgeModel, POINTS(withQuestion)))
        if (pointsOutFile !== undefined && (!samePointsFile || !hadSavedPoints)) {
          appendFileSync(pointsOutFile, `${JSON.stringify({ key, points })}\n`)
        }
        const [skimNotes, originalNotes] = await Promise.all([
          ask(readerModel, READ(render(r.text, new Set()))),
          ask(readerModel, READ(plainOriginal)),
        ])
        // Checked independently without seeing the original reply or the other reader's notes, preventing contrast and rubric-anchoring bias.
        const [skimVerdicts, originalVerdicts] = await Promise.all([
          ask(judgeModel, CHECK(points, skimNotes)).then(ans => readChecks(ans, points.length)),
          ask(judgeModel, CHECK(points, originalNotes)).then(ans => readChecks(ans, points.length)),
        ])
        const row = { project: r.project, session: r.session, turn: r.turn, rewrite: sha256(r.text) }
        outputs[i] = [
          JSON.stringify({ ...row, version: 'skim', ...tally(skimVerdicts) }),
          JSON.stringify({ ...row, version: 'original', ...tally(originalVerdicts) }),
        ]
        if (!halted) consecutiveFailures = 0
      } catch (error) {
        outputs[i] = []
        consecutiveFailures += 1
        if (consecutiveFailures >= MAX_FAILURES) halted = true
        console.error(`skipped ${r.session} #${r.turn}: ${(error as Error).message.split('\n')[0]}`)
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

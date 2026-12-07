// Does the skim still carry the answer? For a seeded sample of replayed replies, a point extractor
// lists the original reply's must-know points (with the user's prompt for context, blind to any
// rewrite), two blind readers each see only one version (the skim, or the original as a control) and
// write down what they were told, and an independent checker scores each reader's notes against the
// frozen point list without seeing the original reply or the other reader's notes.
//   node bench/coverage.ts [--per-project 5] [--replay bench/out/replay.jsonl] [--reader opus] [--judge opus] > bench/out/coverage.jsonl
import { hash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CHECK, POINTS, pointsOf, READ, readChecks, readPoints, verifyJudgeControls } from './grading.ts'
import type { Grade } from './grading.ts'
import { messageOf } from './manifest.ts'
import { recall, render, VALID_RECALL } from './measure.ts'
import { askClaude, intFlag, positiveIntFlag, runStreamingSlots, withTempDir } from './runner.ts'
import { projectsRoots, readSlot, sampleSeeded, slotKey, turnLookup } from './transcripts.ts'
import type { Slot } from './transcripts.ts'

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
    judge: { type: 'string' },
    'projects-root': { type: 'string' },
  },
})
const perProject = positiveIntFlag(values['per-project'], 5, 'per-project')
const seed = intFlag(values.seed, 11, 'seed')
const concurrency = positiveIntFlag(values.concurrency, 3, 'concurrency')
const replayPath = values.replay ?? new URL('./out/replay.jsonl', import.meta.url).pathname
const slotsFile = values.slots
const pointsInFile = values['points-in']
const pointsOutFile = values['points-out']
const readerModel = values.reader ?? 'opus'
const judgeModel = values.judge ?? readerModel

type Replayed = Slot & { text: string }

function readReplayed(line: string, index: number): Replayed | undefined {
  const raw: unknown = JSON.parse(line)
  if (typeof raw !== 'object' || raw === null) throw new Error(`${replayPath} line ${index + 1} is not an object`)
  const rewritten = Reflect.get(raw, 'rewritten')
  if (typeof rewritten !== 'boolean') throw new Error(`${replayPath} line ${index + 1} wants boolean rewritten`)
  if (!rewritten) return undefined
  const project = Reflect.get(raw, 'project'), session = Reflect.get(raw, 'session'), turn = Reflect.get(raw, 'turn'), text = Reflect.get(raw, 'text')
  if (typeof project !== 'string' || typeof session !== 'string' || !Number.isInteger(turn) || typeof text !== 'string') {
    throw new Error(`${replayPath} line ${index + 1} wants string project, string session, integer turn, and string text`)
  }
  return { project, session, turn: Number(turn), text }
}

const replayed = readFileSync(replayPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .flatMap((line, i) => {
    const row = readReplayed(line, i)
    return row === undefined ? [] : [row]
  })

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
    process.exit(1)
  }
  sample = wanted.flatMap(s => byKey.get(slotKey(s)) ?? [])
} else {
  const byProject = new Map<string, Replayed[]>()
  for (const r of replayed) byProject.set(r.project, [...(byProject.get(r.project) ?? []), r])
  sample = [...byProject.entries()].flatMap(([, rows]) => {
    // Deterministic sort by session and turn before seeded shuffle, independent of replay completion order.
    const sorted = [...rows].sort((a, b) => a.session.localeCompare(b.session) || a.turn - b.turn)
    return sampleSeeded(sorted, seed, perProject)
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
    process.exit(1)
  }
}

type ResolvedSlot = { r: Replayed; prompt: string; plainOriginal: string }
const resolved: ResolvedSlot[] = (() => {
  const findTurn = turnLookup(projectsRoots(values['projects-root']))
  const list: ResolvedSlot[] = []
  const unresolvable: string[] = []
  const skip = (r: Replayed, why: string) => (slotsFile !== undefined ? unresolvable.push(slotKey(r)) : console.error(why))
  for (const r of sample) {
    try {
      const turn = findTurn(r.project, r.session, r.turn)
      if (turn === undefined) {
        skip(r, `skipped ${r.session} #${r.turn}: turn not found in transcript`)
        continue
      }
      const plainOriginal = render(turn.reply, 'all')
      if (recall(plainOriginal, render(r.text, 'all')) < VALID_RECALL) {
        skip(r, `skipped broken rewrite ${r.session} #${r.turn}: content recall below ${VALID_RECALL}`)
        continue
      }
      list.push({ r, prompt: turn.prompt, plainOriginal })
    } catch (error) {
      skip(r, `skipped ${r.session} #${r.turn}: ${messageOf(error).split('\n')[0] ?? messageOf(error)}`)
    }
  }
  if (unresolvable.length > 0) {
    console.error(`--slots ${slotsFile}: ${unresolvable.length} slot(s) missing from transcripts or below recall ${VALID_RECALL}: ${unresolvable.join(', ')}`)
    process.exit(1)
  }
  return list
})()

// Open --points-out upfront before any model call so an unwritable path fails immediately, without
// truncating when --points-in and --points-out name the same frozen points file.
const samePointsFile = pointsOutFile !== undefined && pointsInFile !== undefined && resolve(pointsOutFile) === resolve(pointsInFile)
if (pointsOutFile !== undefined) {
  if (samePointsFile) appendFileSync(pointsOutFile, '')
  else writeFileSync(pointsOutFile, '')
}

function tally(verdicts: Grade[]) {
  return {
    points: verdicts.length,
    yes: verdicts.filter(v => v === 'yes').length,
    partly: verdicts.filter(v => v === 'partly').length,
    verdicts,
  }
}

await withTempDir('cc-stretch-coverage-', async blankDir => {
  const ask = async (model: string, prompt: string) => (await askClaude(model, prompt, { cwd: blankDir })).text
  if (resolved.length > 0) {
    try {
      await verifyJudgeControls(judgeModel, prompt => askClaude(judgeModel, prompt, { cwd: blankDir }))
    } catch (error) {
      console.error(`stopped: judge controls failed: ${messageOf(error).split('\n')[0] ?? messageOf(error)}`)
      process.exit(1)
    }
  }

  await runStreamingSlots(
    resolved,
    concurrency,
    {
      requireAll: slotsFile !== undefined,
      onError: ({ r }, why) => console.error(`skipped ${r.session} #${r.turn}: ${why}`),
    },
    async ({ r, prompt, plainOriginal }) => {
      const key = slotKey(r)
      const hadSavedPoints = savedPoints.has(key)
      const pointsPromise = (async () => {
        const pts = savedPoints.get(key) ?? readPoints(await ask(judgeModel, POINTS(plainOriginal, prompt)))
        if (pointsOutFile !== undefined && (!samePointsFile || !hadSavedPoints)) {
          appendFileSync(pointsOutFile, `${JSON.stringify({ key, points: pts })}\n`)
        }
        return pts
      })()
      const [points, skimNotes, originalNotes] = await Promise.all([
        pointsPromise,
        ask(readerModel, READ(render(r.text, new Set()))),
        ask(readerModel, READ(plainOriginal)),
      ])
      // Checked independently without seeing the original reply or the other reader's notes, preventing contrast and rubric-anchoring bias.
      const [skimVerdicts, originalVerdicts] = await Promise.all([
        ask(judgeModel, CHECK(points, skimNotes)).then(ans => readChecks(ans, points.length)),
        ask(judgeModel, CHECK(points, originalNotes)).then(ans => readChecks(ans, points.length)),
      ])
      const row = { project: r.project, session: r.session, turn: r.turn, rewrite: hash('sha256', r.text) }
      return [
        JSON.stringify({ ...row, version: 'skim', ...tally(skimVerdicts) }),
        JSON.stringify({ ...row, version: 'original', ...tally(originalVerdicts) }),
      ]
    },
  )
})

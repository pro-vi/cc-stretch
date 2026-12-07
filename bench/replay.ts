// Replays real replies from ordinary coding sessions under cc-stretch: each sampled reply is
// rewritten by Claude with the plugin's guide, told to keep every fact and add nothing, and then
// measured. Short replies (under SHORT_WORDS) need no stretches by the guide's own rule and are
// counted as they are, without a model call.
//   node bench/replay.ts [--per-project 20] [--seed 7] [--model opus] [--effort <level>] <~/.claude/projects/<dir>>... > bench/out/replay.jsonl
//   node bench/replay.ts --slots <existing-replay.jsonl> [--projects-root ~/.claude/projects] [--model opus] > bench/out/replay-060.jsonl
// Needs a signed-in `claude`. Raw text stays in bench/out/, which git ignores.
import { hash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { GUIDE } from '../hooks/guide.ts'
import { isOpenable, parse, stretches } from '../hooks/parse.ts'
import { REWRITE } from './grading.ts'
import { measure, recall, render, SHORT_WORDS, words } from './measure.ts'
import { askClaude, intFlag, positiveIntFlag, runStreamingSlots, withTempDir } from './runner.ts'
import { projectsRoots, readSlot, sampleSeeded, turnLookup, turnsOf } from './transcripts.ts'
import type { Turn } from './transcripts.ts'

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
const perProject = positiveIntFlag(values['per-project'], 20, 'per-project')
const seed = intFlag(values.seed, 7, 'seed')
const concurrency = positiveIntFlag(values.concurrency, 3, 'concurrency')
const model = values.model ?? 'opus'
const effort = values.effort
const slotsFile = values.slots
const measureSha256 = hash('sha256', readFileSync(new URL('./measure.ts', import.meta.url)))

type Planned = { project: string; turn: Turn }
const planned: Planned[] = []

if (slotsFile !== undefined) {
  const slots = readFileSync(slotsFile, 'utf8').split('\n').filter(Boolean).map(readSlot)
  const findTurn = turnLookup(projectsRoots(values['projects-root']))
  for (const slot of slots) {
    const turn = findTurn(slot.project, slot.session, slot.turn)
    if (turn === undefined) {
      console.error(`missing turn ${slot.project} ${slot.session} #${slot.turn}`)
      process.exit(1)
    }
    planned.push({ project: slot.project, turn })
  }
} else {
  for (const dir of dirs) {
    const project = basename(dir) || dir
    // Sorted before shuffling so filesystem entry order never alters a seeded sample.
    const turns = readdirSync(dir)
      .filter(f => f.endsWith('.jsonl'))
      .sort()
      .flatMap(f => turnsOf(`${dir}/${f}`))
      .filter(t => words(t.reply) > 0 && (!t.reply.includes('{{') || !stretches(parse(t.reply)).some(isOpenable)))
    for (const turn of sampleSeeded(turns, seed, perProject)) planned.push({ project, turn })
  }
}

await withTempDir('cc-stretch-replay-', async blankDir => {
  await runStreamingSlots(
    planned,
    concurrency,
    {
      requireAll: slotsFile !== undefined,
      onError: ({ project, turn }, why) => console.error(`skipped ${project} ${turn.session} #${turn.index}: ${why}`),
    },
    async ({ project, turn }) => {
      const plainOriginal = render(turn.reply, 'all')
      const original = words(plainOriginal)
      const row = { source: 'replay', project, session: turn.session, turn: turn.index, original, measureSha256 }
      if (original < SHORT_WORDS) {
        return [JSON.stringify({ ...row, skim: original, full: original, rewritten: false, recall: 1 })]
      }
      const { text } = await askClaude(model, REWRITE(plainOriginal), {
        cwd: blankDir,
        system: GUIDE,
        ...(effort !== undefined && { effort }),
      })
      const m = measure(text)
      return [JSON.stringify({ ...row, ...m, rewritten: true, recall: recall(plainOriginal, render(text, 'all')), text })]
    },
  )
})

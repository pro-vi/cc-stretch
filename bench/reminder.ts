// Measures a live long-context prompt.submit reminder trial (`trialReminder` in plugin options)
// across Claude Code transcripts. Splits sessions deterministically by `takesTrialReminder(session)`
// (orthogonal to `takesTrialGuide(session)`) so intention-to-treat rates compare hook-off vs hook-on
// sessions at or above `--min-context` (default 200,000 tokens), with `--sessions` for no-peek counts.
//   bun bench/reminder.ts [--since <YYYY-MM-DD[THH:MM:SSZ]>] [--until <YYYY-MM-DD[THH:MM:SSZ]>]
//                         [--min-context 200000] [--model <name>] [--sessions]
//                         <transcript.jsonl>...
// Runs under bun, as bench/counts.ts imports hooks/layout.ts and hooks/grow.ts without .ts extensions.
import { parseArgs } from 'node:util'
import { GUIDE, REMINDER_THRESHOLD, takesTrialReminder } from '../hooks/guide.ts'
import { counted, FAILURES, guideIn, talliesOf } from './counts.ts'
import type { Counted, Failure, Tally } from './counts.ts'
import { VARIANTS } from './guides.ts'
import { LONG_WORDS, seeded } from './measure.ts'
import { isRecordedProductSession } from './requests.ts'
import { GUIDE_HEADING, sessionOf } from './transcripts.ts'

const { values: flags, positionals: paths } = parseArgs({
  allowPositionals: true,
  options: {
    since: { type: 'string' },
    until: { type: 'string' },
    'min-context': { type: 'string' },
    model: { type: 'string' },
    sessions: { type: 'boolean', default: false },
  },
})

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const STAMP = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/
const parseBound = (raw: string | undefined, name: string): string | undefined => {
  if (raw === undefined) return undefined
  if (!STAMP.test(raw)) fail(`${name} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ, got ${raw}`)
  return raw
}
const since = parseBound(flags.since, '--since')
const until = parseBound(flags.until, '--until')
const minContext = flags['min-context'] === undefined ? REMINDER_THRESHOLD : Number(flags['min-context'])
if (!Number.isFinite(minContext) || minContext < 0) fail(`--min-context must be a non-negative number, got ${flags['min-context']}`)
if (paths.length === 0) fail('usage: bun bench/reminder.ts [--since <date|iso>] [--until <date|iso>] [--min-context 200000] [--model <name>] [--sessions] <transcript.jsonl>...')

const before = (stamp: string, bound: string) => (bound.length === 10 ? stamp.slice(0, 10) < bound : stamp < bound)
const after = (stamp: string, bound: string) => (bound.length === 10 ? stamp.slice(0, 10) > bound : stamp > bound)

const namedGuides = new Map<string, string>([['shipped', GUIDE], ...Object.entries(VARIANTS)])

type Arm = 'off' | 'on'
type DeepObs = {
  model: string
  session: string
  arm: Arm
  guide: string
  context: number
  reminded: boolean
  counted: Counted
}

const obs: DeepObs[] = []
let unread = 0
let recordedProduct = 0

for (const path of paths) {
  let session: ReturnType<typeof sessionOf>
  try {
    session = sessionOf(path)
  } catch {
    unread += 1
    continue
  }
  if (isRecordedProductSession(session.systems.values())) {
    recordedProduct += 1
    continue
  }
  const begun = session.turns[0]?.promptAt ?? session.turns[0]?.at ?? ''
  if (since !== undefined && (begun === '' || before(begun, since))) continue
  if (until !== undefined && begun !== '' && after(begun, until)) continue

  const guides = new Map([...session.systems].map(([h, sys]) => [h, guideIn(sys, namedGuides, GUIDE_HEADING)]))
  for (const turn of session.turns) {
    if (until !== undefined && turn.at !== undefined && after(turn.at, until)) continue
    if (turn.guided !== true || turn.context === undefined || turn.context < minContext) continue
    const model = turn.model ?? 'unknown model'
    if (flags.model !== undefined && model !== flags.model) continue
    const c = counted(turn.session, turn.reply, turn.opened)
    if (c.full < LONG_WORDS) continue
    const guide = (turn.shapeHash === undefined ? undefined : guides.get(turn.shapeHash)) ?? 'unnamed'
    const arm: Arm = takesTrialReminder(turn.session) ? 'on' : 'off'
    obs.push({ model, session: turn.session, arm, guide, context: turn.context, reminded: turn.reminded === true, counted: c })
  }
}

const pct1 = (x: number) => (Number.isNaN(x) ? 'n/a' : `${(100 * x).toFixed(1)}%`)
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

function diffInterval(base: readonly Tally[], cand: readonly Tally[], draws = 1000): { diff: number; low: number; high: number } {
  const rate = (ts: readonly Tally[]) => {
    const h = sum(ts.map(t => t.hits))
    const n = sum(ts.map(t => t.of))
    return n === 0 ? NaN : h / n
  }
  const diff = rate(cand) - rate(base)
  if (base.length === 0 || cand.length === 0 || Number.isNaN(diff)) return { diff: NaN, low: NaN, high: NaN }
  const random = seeded(1)
  const samples = new Float64Array(draws)
  for (let d = 0; d < draws; d++) {
    let bh = 0, bn = 0, ch = 0, cn = 0
    for (let i = 0; i < base.length; i++) {
      const t = base[Math.floor(random() * base.length)]!
      bh += t.hits
      bn += t.of
    }
    for (let i = 0; i < cand.length; i++) {
      const t = cand[Math.floor(random() * cand.length)]!
      ch += t.hits
      cn += t.of
    }
    samples[d] = cn === 0 || bn === 0 ? diff : ch / cn - bh / bn
  }
  samples.sort()
  const at = (q: number) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))] ?? diff
  return { diff, low: at(0.025), high: at(0.975) }
}

const failureByName = (name: string): Failure => {
  const found = FAILURES.find(f => f.name === name)
  if (found === undefined) throw new Error(`missing failure ${name}`)
  return found
}

const METRICS: readonly { label: string; failure: Failure }[] = [
  { label: 'Word Drop (non-closing)', failure: failureByName("keeps-short-words, a closing block's stretch left out") },
  { label: 'Empty Drawer (no-dangling-colon)', failure: failureByName('no-dangling-colon') },
  { label: 'Section Bury (hides-sections)', failure: failureByName('a link hides several sections or a list') },
  { label: 'Flat Fallback (no-stretch)', failure: failureByName('a long reply holds no stretch') },
]

const models = [...new Set(obs.map(o => o.model))].sort((a, b) => obs.filter(o => o.model === b).length - obs.filter(o => o.model === a).length || a.localeCompare(b))
const windowNote = [since && `since ${since}`, until && `until ${until}`, `context >= ${minContext.toLocaleString()}`].filter(Boolean).join(', ')
console.log(`Live deep guided long replies (${windowNote}) across ${paths.length} transcripts (unread: ${unread}, product-test skipped: ${recordedProduct}).`)

if (models.length === 0) {
  console.log('No qualifying deep replies found yet.')
  process.exit(0)
}

for (const model of models) {
  const mine = obs.filter(o => o.model === model)
  const off = mine.filter(o => o.arm === 'off')
  const on = mine.filter(o => o.arm === 'on')
  const sessOf = (xs: readonly DeepObs[]) => new Set(xs.map(o => o.session)).size
  const strOf = (xs: readonly DeepObs[]) => xs.filter(o => o.counted.stretches > 0)
  const remOf = (xs: readonly DeepObs[]) => xs.filter(o => o.reminded).length

  console.log(`\n## ${model}\n`)
  if (flags.sessions) {
    console.log('| | hook-off | hook-on |')
    console.log('|---|---|---|')
    console.log(`| deep long replies, in sessions | ${off.length}, in ${sessOf(off)} | ${on.length}, in ${sessOf(on)} |`)
    console.log(`| deep stretched replies, in sessions | ${strOf(off).length}, in ${sessOf(strOf(off))} | ${strOf(on).length}, in ${sessOf(strOf(on))} |`)
    console.log(`| turns carrying reminder attachment | ${remOf(off)} / ${off.length} | ${remOf(on)} / ${on.length} |`)
    const guides = [...new Set(mine.map(o => o.guide))].sort()
    for (const g of guides) {
      const goff = strOf(off.filter(o => o.guide === g))
      const gon = strOf(on.filter(o => o.guide === g))
      console.log(`| stretched sessions under ${g} | ${sessOf(goff)} (${goff.length}r) | ${sessOf(gon)} (${gon.length}r) |`)
    }
    continue
  }

  const fmtCell = (ts: readonly Tally[]) => {
    const h = sum(ts.map(t => t.hits))
    const n = sum(ts.map(t => t.of))
    return n === 0 ? 'n/a' : `${h}/${n} (${pct1(h / n)}, ${ts.length}s)`
  }
  const fmtDiff = (d: { diff: number; low: number; high: number }) =>
    Number.isNaN(d.diff) ? 'n/a' : `${d.diff >= 0 ? '+' : ''}${(100 * d.diff).toFixed(1)} pts [${(100 * d.low).toFixed(1)}, ${(100 * d.high).toFixed(1)}]`

  console.log('| Metric | hook-off | hook-on | on - off (95% cluster CI) |')
  console.log('|---|---|---|---|')
  console.log(`| Deep long replies (sessions) | ${off.length} (${sessOf(off)}s) | ${on.length} (${sessOf(on)}s) | — |`)
  console.log(`| Manipulation check (reminded) | ${remOf(off)}/${off.length} (${pct1(remOf(off) / Math.max(1, off.length))}) | ${remOf(on)}/${on.length} (${pct1(remOf(on) / Math.max(1, on.length))}) | — |`)
  for (const m of METRICS) {
    const bt = talliesOf(off.map(o => o.counted), m.failure)
    const ct = talliesOf(on.map(o => o.counted), m.failure)
    console.log(`| ${m.label} | ${fmtCell(bt)} | ${fmtCell(ct)} | ${fmtDiff(diffInterval(bt, ct))} |`)
  }
  const skimRatio = (xs: readonly DeepObs[]) => {
    const st = strOf(xs)
    const full = sum(st.map(o => o.counted.full))
    return full === 0 ? 'n/a' : `${pct1(sum(st.map(o => o.counted.skim)) / full)} (${st.length}r)`
  }
  console.log(`| Skim Bloat (skim / full) | ${skimRatio(off)} | ${skimRatio(on)} | — |`)

  const guides = [...new Set(mine.map(o => o.guide))].sort()
  if (guides.length > 1) {
    console.log('\n### 2x2 slice by upfront guide (Word Drop / Empty Drawer on deep stretched replies)\n')
    console.log('| Guide | hook-off | hook-on |')
    console.log('|---|---|---|')
    for (const g of guides) {
      const cell = (xs: readonly DeepObs[]) => {
        const wd = talliesOf(xs.map(o => o.counted), METRICS[0]!.failure)
        const ed = talliesOf(xs.map(o => o.counted), METRICS[1]!.failure)
        const n = sum(wd.map(t => t.of))
        if (n === 0) return 'none'
        return `WD ${sum(wd.map(t => t.hits))}/${n} (${pct1(sum(wd.map(t => t.hits)) / n)}), ED ${sum(ed.map(t => t.hits))}/${n} (${pct1(sum(ed.map(t => t.hits)) / n)}) [${wd.length}s]`
      }
      console.log(`| ${g} | ${cell(off.filter(o => o.guide === g))} | ${cell(on.filter(o => o.guide === g))} |`)
    }
  }
}

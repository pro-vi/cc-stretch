// Measures how rule adherence and compression change with context depth in live sessions, and how
// strongly a broken reply locks in the next reply (habit transitions). Only replies whose request
// carried a guide are counted by depth (Claude Code 2.1.300 to 2.1.341 record each request's system
// prompt in the transcript). Prints counts only, never reply text.
//   bun bench/depth.ts [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>] [--model <name>]
//                      [--guide shipped|<name>=<file>] [--csv <file>] [--html <file>]
//                      <transcript.jsonl>...
// Runs under bun, as bench/counts.ts imports hooks/layout.ts and hooks/grow.ts without .ts extensions.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { GUIDE } from '../hooks/guide.ts'
import { parse, stretches } from '../hooks/parse.ts'
import { counted, FAILURES, guideIn, rateOf, talliesOf, totalOf } from './counts.ts'
import type { Counted, Failure, Tally } from './counts.ts'
import { VARIANTS } from './guides.ts'
import { messageOf } from './manifest.ts'
import { draw, LONG_WORDS, seeded, words } from './measure.ts'
import { isRecordedProductSession } from './requests.ts'
import { GUIDE_HEADING, sessionOf } from './transcripts.ts'

/** Coarse depth buckets kept compatible with bench/REPORT.md §5 paired stretch reporting. */
const COARSE_DEPTHS = [
  ['under 100k', 100_000],
  ['100k to 200k', 200_000],
  ['200k to 400k', 400_000],
  ['400k and over', Infinity],
] as const
type CoarseDepth = (typeof COARSE_DEPTHS)[number][0]
const LATER_COARSE = ['100k to 200k', '200k to 400k', '400k and over'] as const

/** Fine depth buckets for the multi-rule adherence curve. */
const FINE_DEPTHS = [
  ['<100k', 100_000],
  ['100k-200k', 200_000],
  ['200k-300k', 300_000],
  ['300k-400k', 400_000],
  ['400k-500k', 500_000],
  ['500k+', Infinity],
] as const
type FineDepth = (typeof FINE_DEPTHS)[number][0]

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const { values: flags, positionals: rawPaths } = (() => {
  try {
    return parseArgs({
      options: {
        since: { type: 'string' },
        until: { type: 'string' },
        model: { type: 'string' },
        guide: { type: 'string' },
        csv: { type: 'string' },
        html: { type: 'string' },
      },
      allowPositionals: true,
    })
  } catch (error) {
    return fail(messageOf(error))
  }
})()

const since = flags.since
if (since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(since)) fail(`--since wants a day as YYYY-MM-DD, not ${since}`)
const until = flags.until
if (until !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(until)) fail(`--until wants a day as YYYY-MM-DD, not ${until}`)
if (since !== undefined && until !== undefined && until < since) fail(`--until ${until} is earlier than --since ${since}`)

// Deduplicate paths so overlapping shell globs never double-count a session.
const paths = [...new Set(rawPaths.map(p => resolve(p)))]

// Optional guide filter: `shipped`, any variant name in guides.ts, or `<name>=<file>`.
const namedGuides = new Map<string, string>()
const registerGuide = (name: string, text: string) => {
  if (![...namedGuides.values()].includes(text)) namedGuides.set(name, text)
}
let wantGuide: string | undefined
if (flags.guide !== undefined) {
  const eq = flags.guide.indexOf('=')
  if (eq >= 1) {
    wantGuide = flags.guide.slice(0, eq)
    const file = flags.guide.slice(eq + 1)
    try {
      registerGuide(wantGuide, readFileSync(file, 'utf8').trim())
    } catch {
      fail(`--guide ${flags.guide}: cannot read ${file}`)
    }
  } else {
    wantGuide = flags.guide
  }
}
registerGuide('shipped', GUIDE)
for (const [name, text] of Object.entries(VARIANTS)) registerGuide(name, text)
if (wantGuide !== undefined && !namedGuides.has(wantGuide)) {
  fail(`--guide ${wantGuide} is not shipped, a guides.ts variant, or <name>=<file>`)
}

type Count = { replies: number; stretched: number }
const counts = <Name extends string>(names: readonly Name[]) =>
  Object.fromEntries(names.map(name => [name, { replies: 0, stretched: 0 }])) as Record<Name, Count>
const add = (count: Count, isStretched: boolean) => {
  count.replies += 1
  if (isStretched) count.stretched += 1
}
const share = ({ replies, stretched }: Count) => (replies === 0 ? 'none' : `${stretched} of ${replies} (${Math.round((100 * stretched) / replies)}%)`)
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)
const pct1 = (x: number) => `${(100 * x).toFixed(1)}%`

const failureByName = (name: string): Failure => {
  const found = FAILURES.find(f => f.name === name)
  if (found === undefined) throw new Error(`missing failure ${name}`)
  return found
}

type Metric = {
  id: string
  label: string
  shortLabel: string
  color: string
  group: 'primary' | 'rare'
  failure: Failure
  /** Whether a single long reply broke this metric, for transition and within-session pairing. */
  brokenIn: (c: Counted) => boolean | undefined
}

const METRICS: readonly Metric[] = [
  {
    id: 'no-stretch',
    label: 'Dropped stretchtext (plain long reply)',
    shortLabel: 'Dropped stretches',
    color: '#c25e00',
    group: 'primary',
    failure: failureByName('a long reply holds no stretch'),
    brokenIn: c => (c.full >= LONG_WORDS ? c.stretches === 0 : undefined),
  },
  {
    id: 'keeps-short-words-non-closing',
    label: 'Dropped short-form words (outside closing block)',
    shortLabel: 'Dropped short words',
    color: '#b42318',
    group: 'primary',
    failure: failureByName("keeps-short-words, a closing block's stretch left out"),
    brokenIn: c => (c.full >= LONG_WORDS && c.stretches > 0 ? c.dropsWordsOutsideBlock : undefined),
  },
  {
    id: 'hides-sections',
    label: 'Hid several sections or a list behind one link',
    shortLabel: 'Hid sections / list',
    color: '#6941c6',
    group: 'primary',
    failure: failureByName('a link hides several sections or a list'),
    brokenIn: c => (c.full >= LONG_WORDS && c.stretches > 0 ? c.onSections > 0 : undefined),
  },
  {
    id: 'no-dangling-colon',
    label: 'Bare dangling-colon label (`- Cause:`)',
    shortLabel: 'Dangling colon',
    color: '#0e7490',
    group: 'rare',
    failure: failureByName('no-dangling-colon'),
    brokenIn: c => (c.full >= LONG_WORDS && c.stretches > 0 ? c.broken.includes('no-dangling-colon') : undefined),
  },
  {
    id: 'adds-words',
    label: 'Stretch opens to nothing new (`adds-words`)',
    shortLabel: 'Empty expansion',
    color: '#475467',
    group: 'rare',
    failure: failureByName('adds-words'),
    brokenIn: c => (c.full >= LONG_WORDS && c.stretches > 0 ? c.broken.includes('adds-words') : undefined),
  },
]

/** Session-clustered 95% interval for a failure rate, with a Clopper-Pearson upper bound when hits = 0. */
function intervalOf(tallies: readonly Tally[], draws = 4000): { rate: number; low: number; high: number; sessions: number; hits: number; of: number } {
  const { hits, of } = totalOf(tallies)
  const sessions = tallies.length
  if (sessions === 0 || of === 0) return { rate: NaN, low: NaN, high: NaN, sessions, hits, of }
  const rate = rateOf(tallies)
  if (hits === 0) {
    // Session-level zero-event upper 95% bound: 1 - 0.05^(1/S), matching bench/counts.ts.
    return { rate: 0, low: 0, high: 1 - 0.05 ** (1 / sessions), sessions, hits, of }
  }
  if (hits === of) {
    return { rate: 1, low: 0.05 ** (1 / sessions), high: 1, sessions, hits, of }
  }
  const random = seeded(1)
  const found = new Float64Array(draws)
  for (let d = 0; d < draws; d++) {
    let h = 0
    let n = 0
    for (let i = 0; i < sessions; i++) {
      const drawn = tallies[Math.floor(random() * sessions)]
      if (drawn === undefined) continue
      h += drawn.hits
      n += drawn.of
    }
    found[d] = h / n
  }
  found.sort()
  const at = (q: number) => found[Math.min(found.length - 1, Math.floor(q * found.length))] ?? rate
  return { rate, low: at(0.025), high: at(0.975), sessions, hits, of }
}

type Pair = { from: number; to: number }
type Obs = { session: string; model: string; context: number; bucket: FineDepth; counted: Counted }

const byGuide = counts(['carried the guide', 'carried no guide', 'was not recorded'])
const byCoarseDepth = counts(COARSE_DEPTHS.map(([name]) => name))
const pairedByCoarse: Record<(typeof LATER_COARSE)[number], Pair[]> = {
  '100k to 200k': [],
  '200k to 400k': [],
  '400k and over': [],
}
const byLast = counts(['after a stretched one', 'after a plain one'])
const pairedTransitions: Pair[] = []

const allObs: Obs[] = []
let unread = 0
let recordedProduct = 0
let filteredEarly = 0
let filteredLate = 0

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
  const begun = (session.turns[0]?.at ?? '').slice(0, 10)
  if (since !== undefined && begun < since) {
    filteredEarly += 1
    continue
  }
  if (until !== undefined && begun !== '' && begun > until) {
    filteredLate += 1
    continue
  }
  const guides = new Map([...session.systems].map(([h, sys]) => [h, guideIn(sys, namedGuides, GUIDE_HEADING)]))
  const guidedLong: { depth: CoarseDepth | undefined; isStretched: boolean }[] = []
  const sessionByLast = counts(['after a stretched one', 'after a plain one'])
  let wasStretched: boolean | undefined

  for (const turn of session.turns) {
    const turnDay = (turn.at ?? '').slice(0, 10)
    if (until !== undefined && turnDay !== '' && turnDay > until) continue
    if (flags.model !== undefined && turn.model !== flags.model) continue
    const parts = turn.reply.includes('{{') ? parse(turn.reply) : undefined
    const fullWords = parts === undefined ? words(turn.reply) : words(draw(parts, 'all'))
    if (fullWords < LONG_WORDS) continue
    const isStretched = parts !== undefined && stretches(parts).length > 0
    const { guided, context } = turn
    const turnGuide = turn.shapeHash === undefined ? undefined : guides.get(turn.shapeHash)
    if (guided === true && wantGuide !== undefined && turnGuide !== wantGuide) {
      wasStretched = undefined
      continue
    }
    add(byGuide[guided === undefined ? 'was not recorded' : guided ? 'carried the guide' : 'carried no guide'], isStretched)
    if (guided !== true) {
      wasStretched = undefined
      continue
    }
    const coarse = context === undefined || context === 0 ? undefined : COARSE_DEPTHS.find(([, end]) => context < end)
    if (coarse !== undefined) add(byCoarseDepth[coarse[0]], isStretched)
    if (wasStretched !== undefined) {
      const key = wasStretched ? 'after a stretched one' : 'after a plain one'
      add(byLast[key], isStretched)
      add(sessionByLast[key], isStretched)
    }
    guidedLong.push({ depth: coarse?.[0], isStretched })
    wasStretched = isStretched

    if (context !== undefined && context > 0) {
      const fine = FINE_DEPTHS.find(([, end]) => context < end)
      if (fine !== undefined) {
        allObs.push({
          session: turn.session,
          model: turn.model ?? 'unknown model',
          context,
          bucket: fine[0],
          counted: counted(turn.session, turn.reply, turn.opened),
        })
      }
    }
  }
  if (sessionByLast['after a stretched one'].replies > 0 && sessionByLast['after a plain one'].replies > 0) {
    pairedTransitions.push({
      from: sessionByLast['after a stretched one'].stretched / sessionByLast['after a stretched one'].replies,
      to: sessionByLast['after a plain one'].stretched / sessionByLast['after a plain one'].replies,
    })
  }
  const early = guidedLong.filter(t => t.depth === 'under 100k')
  if (early.length > 0) {
    const earlyRate = early.filter(t => t.isStretched).length / early.length
    for (const bucket of LATER_COARSE) {
      const deep = guidedLong.filter(t => t.depth === bucket)
      if (deep.length > 0) {
        const deepRate = deep.filter(t => t.isStretched).length / deep.length
        pairedByCoarse[bucket].push({ from: earlyRate, to: deepRate })
      }
    }
  }
}

type BucketStats = {
  bucket: FineDepth
  sessions: number
  longReplies: number
  stretchedReplies: number
  skimWords: number
  fullWords: number
  skimRatio: number
  metrics: Record<string, ReturnType<typeof intervalOf>>
}

type TransitionStats = {
  metric: Metric
  afterClean: Tally
  afterBroken: Tally
  paired: Pair[]
}

type PairedDepthStats = {
  metric: Metric
  under200kVsOver: Pair[]
}

type ModelSummary = {
  model: string
  sessions: number
  longReplies: number
  stretchedReplies: number
  buckets: BucketStats[]
  transitions: TransitionStats[]
  pairedDepth: PairedDepthStats[]
}

function summarizeModel(model: string, obs: readonly Obs[]): ModelSummary {
  const bySession = new Map<string, Obs[]>()
  for (const o of obs) {
    const list = bySession.get(o.session) ?? []
    list.push(o)
    bySession.set(o.session, list)
  }
  const buckets: BucketStats[] = FINE_DEPTHS.map(([bucket]) => {
    const mine = obs.filter(o => o.bucket === bucket)
    const countedMine = mine.map(o => o.counted)
    const stretched = countedMine.filter(c => c.stretches > 0)
    const skimWords = stretched.reduce((a, c) => a + c.skim, 0)
    const fullWords = stretched.reduce((a, c) => a + c.full, 0)
    const metrics = Object.fromEntries(METRICS.map(m => [m.id, intervalOf(talliesOf(countedMine, m.failure))]))
    return {
      bucket,
      sessions: new Set(mine.map(o => o.session)).size,
      longReplies: mine.length,
      stretchedReplies: stretched.length,
      skimWords,
      fullWords,
      skimRatio: fullWords === 0 ? NaN : skimWords / fullWords,
      metrics,
    }
  })

  const transitions: TransitionStats[] = METRICS.map(metric => {
    const afterClean: Tally = { hits: 0, of: 0 }
    const afterBroken: Tally = { hits: 0, of: 0 }
    const paired: Pair[] = []
    for (const turns of bySession.values()) {
      const sClean: Tally = { hits: 0, of: 0 }
      const sBroken: Tally = { hits: 0, of: 0 }
      let prev: boolean | undefined
      for (const o of turns) {
        const cur = metric.brokenIn(o.counted)
        if (cur === undefined) continue
        if (prev !== undefined) {
          const target = prev ? afterBroken : afterClean
          const sTarget = prev ? sBroken : sClean
          target.of += 1
          sTarget.of += 1
          if (cur) {
            target.hits += 1
            sTarget.hits += 1
          }
        }
        prev = cur
      }
      if (sClean.of > 0 && sBroken.of > 0) {
        paired.push({ from: sClean.hits / sClean.of, to: sBroken.hits / sBroken.of })
      }
    }
    return { metric, afterClean, afterBroken, paired }
  })

  // Pair each session spanning <200k and >=200k equally, so harder/longer sessions cannot fake a slope.
  const pairedDepth: PairedDepthStats[] = METRICS.map(metric => {
    const pairs: Pair[] = []
    for (const turns of bySession.values()) {
      const early = turns.filter(o => o.context < 200_000).map(o => metric.brokenIn(o.counted)).filter((v): v is boolean => v !== undefined)
      const deep = turns.filter(o => o.context >= 200_000).map(o => metric.brokenIn(o.counted)).filter((v): v is boolean => v !== undefined)
      if (early.length > 0 && deep.length > 0) {
        pairs.push({
          from: early.filter(Boolean).length / early.length,
          to: deep.filter(Boolean).length / deep.length,
        })
      }
    }
    return { metric, under200kVsOver: pairs }
  })

  return {
    model,
    sessions: bySession.size,
    longReplies: obs.length,
    stretchedReplies: obs.filter(o => o.counted.stretches > 0).length,
    buckets,
    transitions,
    pairedDepth,
  }
}

const modelNames = [...new Set(allObs.map(o => o.model))].sort((a, b) => {
  const countA = allObs.filter(o => o.model === a).length
  const countB = allObs.filter(o => o.model === b).length
  return countB - countA || a.localeCompare(b)
})
const summaries: ModelSummary[] = modelNames.map(model => summarizeModel(model, allObs.filter(o => o.model === model)))

// ---- Text report --------------------------------------------------------------------------------

const table = (title: string, rows: Record<string, Count>) =>
  [title, ...Object.entries(rows).map(([name, count]) => `  ${name}: ${share(count)}`)].join('\n')
const pairedChange = (pairs: Pair[], fromLabel: string, toLabel: string) => {
  const fromPct = Math.round(100 * mean(pairs.map(p => p.from)))
  const toPct = Math.round(100 * mean(pairs.map(p => p.to)))
  const delta = Math.round(100 * mean(pairs.map(p => p.to - p.from)))
  return `${pairs.length} sessions, ${fromLabel} ${fromPct}% -> ${toLabel} ${toPct}% (mean within-session change ${delta > 0 ? '+' : ''}${delta} pts)`
}
const pairedLines = LATER_COARSE.map(bucket =>
  pairedByCoarse[bucket].length === 0
    ? `  ${bucket}: no session spans under 100k and ${bucket}`
    : `  ${bucket}: ${pairedChange(pairedByCoarse[bucket], 'under 100k', bucket)}`,
)
const transitionPairedLine =
  pairedTransitions.length === 0
    ? '  Paired within sessions holding both transitions: no session holds both transitions'
    : `  Paired within sessions holding both transitions: ${pairedChange(pairedTransitions, 'after a stretched one', 'after a plain one')}`

const filterNote = [
  since !== undefined ? `since ${since}` : undefined,
  until !== undefined ? `until ${until}` : undefined,
  flags.model !== undefined ? `model ${flags.model}` : undefined,
  wantGuide !== undefined ? `guide ${wantGuide}` : undefined,
].filter((x): x is string => x !== undefined)

const outLines: string[] = [
  `Replies of ${LONG_WORDS} full words or more that hold a stretch, in ${paths.length - unread - recordedProduct - filteredEarly - filteredLate} transcripts${filterNote.length > 0 ? ` (${filterNote.join(', ')})` : ''}${unread > 0 ? ` (${unread} more could not be read)` : ''}${recordedProduct > 0 ? ` (${recordedProduct} recorded test or demo sessions left out)` : ''}.`,
  table('By whether the request that wrote the reply:', byGuide),
  table('With the guide, by the context tokens the request read (pooled across sessions):', byCoarseDepth),
  ['Paired within the same guided sessions (each session weighted equally against its own under-100k rate):', ...pairedLines].join('\n'),
  [table('With the guide, by the long reply before it in the session (pooled across sessions):', byLast), transitionPairedLine].join('\n'),
]

for (const s of summaries) {
  const header = `## ${s.model} (${s.longReplies} long guided replies, ${s.stretchedReplies} stretched, in ${s.sessions} sessions)`
  const curveHead = '| depth | replies (sess) | no-stretch | drops words (non-closing) | hides sections | dangling colon | skim/full |'
  const curveSep = '|---|---:|---:|---:|---:|---:|---:|'
  const fmtCell = (st: ReturnType<typeof intervalOf> | undefined) =>
    st === undefined || Number.isNaN(st.rate) ? '-' : `${pct1(st.rate)} (${st.hits}/${st.of})`
  const curveRows = s.buckets.map(b =>
    `| ${b.bucket} | ${b.longReplies} (${b.sessions}) | ${fmtCell(b.metrics['no-stretch'])} | ${fmtCell(b.metrics['keeps-short-words-non-closing'])} | ${fmtCell(b.metrics['hides-sections'])} | ${fmtCell(b.metrics['no-dangling-colon'])} | ${Number.isNaN(b.skimRatio) ? '-' : pct1(b.skimRatio)} |`,
  )
  const pairedRuleLines = s.pairedDepth.map(p =>
    p.under200kVsOver.length === 0
      ? `  ${p.metric.shortLabel}: no session spans <200k and >=200k`
      : `  ${p.metric.shortLabel}: ${pairedChange(p.under200kVsOver, '<200k', '>=200k')}`,
  )
  const transLines = s.transitions.map(t => {
    const rClean = t.afterClean.of === 0 ? NaN : t.afterClean.hits / t.afterClean.of
    const rBroken = t.afterBroken.of === 0 ? NaN : t.afterBroken.hits / t.afterBroken.of
    const mult = !Number.isNaN(rClean) && !Number.isNaN(rBroken) && rClean > 0 ? ` (${(rBroken / rClean).toFixed(1)}x)` : ''
    const pairedNote = t.paired.length === 0 ? '' : `; paired: ${pairedChange(t.paired, 'after clean', 'after broken')}`
    return `  ${t.metric.shortLabel}: after clean ${Number.isNaN(rClean) ? '-' : pct1(rClean)} (${t.afterClean.hits}/${t.afterClean.of}) -> after broken ${Number.isNaN(rBroken) ? '-' : pct1(rBroken)} (${t.afterBroken.hits}/${t.afterBroken.of})${mult}${pairedNote}`
  })
  outLines.push(
    [
      header,
      [curveHead, curveSep, ...curveRows].join('\n'),
      ['Within-session paired depth (<200k vs >=200k, each spanning session weighted equally):', ...pairedRuleLines].join('\n'),
      ['Habit lock-in (consecutive turns, pooled and paired within sessions holding both transitions):', ...transLines].join('\n'),
    ].join('\n\n'),
  )
}

console.log(outLines.join('\n\n'))

// ---- Optional CSV export (counts only, never reply text) ----------------------------------------

if (flags.csv !== undefined) {
  const csvRows = ['model,bucket,sessions,long_replies,stretched_replies,rule,hits,of,rate,ci_low,ci_high,skim_words,full_words']
  for (const s of summaries) {
    for (const b of s.buckets) {
      for (const m of METRICS) {
        const st = b.metrics[m.id]
        if (st === undefined) continue
        const num = (v: number) => (Number.isNaN(v) ? '' : v.toFixed(6))
        csvRows.push([s.model, b.bucket, b.sessions, b.longReplies, b.stretchedReplies, m.id, st.hits, st.of, num(st.rate), num(st.low), num(st.high), b.skimWords, b.fullWords].join(','))
      }
    }
  }
  writeFileSync(flags.csv, `${csvRows.join('\n')}\n`)
}

// ---- Optional standalone HTML visual report (counts only, pure inline SVG) ----------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function renderLineChart(
  title: string,
  subtitle: string,
  buckets: readonly BucketStats[],
  series: { label: string; color: string; points: { rate: number; low: number; high: number; detail: string }[] }[],
  yMax: number,
  yMin = 0,
  showZeroTarget = true,
  compact = false,
): string {
  const W = compact ? 540 : 760
  const H = compact ? 255 : 295
  const padL = 48
  const padR = compact ? 148 : 175
  const padT = 22
  const padB = 54
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const xAt = (i: number) => padL + (buckets.length <= 1 ? plotW / 2 : (i / (buckets.length - 1)) * plotW)
  const yAt = (v: number) => padT + plotH - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / Math.max(1e-9, yMax - yMin)) * plotH

  const ticks = 4
  const grid = Array.from({ length: ticks + 1 }, (_, i) => {
    const val = yMin + (i / ticks) * (yMax - yMin)
    const y = yAt(val)
    const label = `${Math.round(val * 100)}%`
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="#e5e1d8" stroke-width="1"/>
<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#6b655c">${label}</text>`
  }).join('\n')

  const xAxis = buckets
    .map((b, i) => {
      const x = xAt(i)
      const countLabel = b.stretchedReplies === b.longReplies ? `n=${b.stretchedReplies} · ${b.sessions}s` : `${b.stretchedReplies}/${b.longReplies} · ${b.sessions}s`
      return `<text x="${x.toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" font-size="11" font-weight="600" fill="#2c2925">${esc(b.bucket)}</text>
<text x="${x.toFixed(1)}" y="${padT + plotH + 34}" text-anchor="middle" font-size="9.5" fill="#7a746a">${countLabel}</text>`
    })
    .join('\n')

  const targetLine = showZeroTarget && yMin === 0
    ? `<line x1="${padL}" y1="${yAt(0).toFixed(1)}" x2="${padL + plotW}" y2="${yAt(0).toFixed(1)}" stroke="#15803d" stroke-width="1.5" stroke-dasharray="4 4"/>
<text x="${padL + 6}" y="${(yAt(0) - 6).toFixed(1)}" font-size="10" fill="#15803d" font-weight="600">0% ideal</text>`
    : ''

  // Spread right-hand labels cleanly without colliding with one another or falling below the plot.
  const endLabels: { y: number; label: string; color: string; valText: string }[] = []

  const seriesSvg = series
    .map((s, sIdx) => {
      const valid = s.points.map((p, i) => ({ ...p, i })).filter(p => !Number.isNaN(p.rate))
      if (valid.length === 0) return ''
      const offset = (sIdx - (series.length - 1) / 2) * 3.5
      const pathD = valid.map((p, k) => `${k === 0 ? 'M' : 'L'}${xAt(p.i).toFixed(1)},${yAt(p.rate).toFixed(1)}`).join(' ')
      const whiskers = valid
        .map(p => {
          if (Number.isNaN(p.low) || Number.isNaN(p.high)) return ''
          const x = xAt(p.i) + offset
          const yLo = yAt(p.low)
          const yHi = yAt(p.high)
          const clipped = p.high > yMax
          return `<line x1="${x.toFixed(1)}" y1="${yLo.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yHi.toFixed(1)}" stroke="${s.color}" stroke-opacity="0.38" stroke-width="1.5"${clipped ? ' stroke-dasharray="2 2"' : ''}/>`
        })
        .join('\n')
      const dots = valid
        .map(p => `<circle cx="${xAt(p.i).toFixed(1)}" cy="${yAt(p.rate).toFixed(1)}" r="3.8" fill="#fbf9f5" stroke="${s.color}" stroke-width="2.2"><title>${esc(`${s.label} @ ${buckets[p.i]?.bucket}: ${p.detail}`)}</title></circle>`)
        .join('\n')
      const last = valid.at(-1)
      if (last !== undefined) endLabels.push({ y: yAt(last.rate), label: s.label, color: s.color, valText: pct1(last.rate) })
      return `${whiskers}\n<path d="${pathD}" fill="none" stroke="${s.color}" stroke-width="2.3" stroke-linejoin="round"/>\n${dots}`
    })
    .join('\n')

  endLabels.sort((a, b) => a.y - b.y)
  const gap = 16
  for (let i = 1; i < endLabels.length; i++) {
    const prev = endLabels[i - 1]
    const cur = endLabels[i]
    if (prev !== undefined && cur !== undefined && cur.y - prev.y < gap) cur.y = prev.y + gap
  }
  const bottomLimit = padT + plotH - 2
  const overflow = (endLabels.at(-1)?.y ?? 0) - bottomLimit
  if (overflow > 0) {
    for (const l of endLabels) l.y -= overflow
  }
  const labelsSvg = endLabels
    .map(l => `<text x="${padL + plotW + 10}" y="${(l.y + 4).toFixed(1)}" font-size="11" font-weight="600" fill="${l.color}">${esc(l.label)} (${l.valText})</text>`)
    .join('\n')

  return `<section class="card">
  <h3>${esc(title)}</h3>
  <p class="sub">${esc(subtitle)}</p>
  <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(title)}">
    ${grid}
    ${targetLine}
    ${xAxis}
    ${seriesSvg}
    ${labelsSvg}
  </svg>
</section>`
}

function renderTransitionsPanel(transitions: readonly TransitionStats[]): string {
  const rows = transitions
    .filter(t => t.afterClean.of > 0 && t.afterBroken.of > 0)
    .map(t => {
      const rClean = t.afterClean.hits / t.afterClean.of
      const rBroken = t.afterBroken.hits / t.afterBroken.of
      const badge = rBroken === 0
        ? ''
        : rClean > 0
          ? `<span class="badge">${(rBroken / rClean).toFixed(1)}× pooled</span>`
          : '<span class="badge">only after slip</span>'
      const paired = t.paired.length > 0
        ? `within-session (${t.paired.length}s): ${Math.round(100 * mean(t.paired.map(p => p.from)))}% → ${Math.round(100 * mean(t.paired.map(p => p.to)))}%`
        : 'no session spans both'
      return `<div class="trans-row">
  <div class="trans-meta">
    <span class="dot" style="background:${t.metric.color}"></span>
    <strong>${esc(t.metric.shortLabel)}</strong>
    ${badge}
    <span class="muted">${esc(paired)}</span>
  </div>
  <div class="bar-pair">
    <div class="bar-line"><span class="bar-lbl">After clean</span><div class="bar-track"><div class="bar-fill clean" style="width:${(rClean * 100).toFixed(1)}%"></div></div><span class="bar-val">${pct1(rClean)} (${t.afterClean.hits}/${t.afterClean.of})</span></div>
    <div class="bar-line"><span class="bar-lbl">After broken</span><div class="bar-track"><div class="bar-fill" style="width:${(rBroken * 100).toFixed(1)}%;background:${t.metric.color}"></div></div><span class="bar-val">${pct1(rBroken)} (${t.afterBroken.hits}/${t.afterBroken.of})</span></div>
  </div>
</div>`
    })
    .join('\n')
  return `<section class="card">
  <h3>Session clustering vs next-turn habit</h3>
  <p class="sub">Pooled next-turn rates jump sharply because slips cluster in specific sessions; the within-session note shows how much holds inside those same sessions.</p>
  ${rows || '<p class="muted">Not enough consecutive turns to compute transitions.</p>'}
</section>`
}

function renderPairedTable(summary: ModelSummary): string {
  const rows = summary.pairedDepth
    .map(p => {
      if (p.under200kVsOver.length === 0) {
        return `<tr><td>${esc(p.metric.shortLabel)}</td><td colspan="4" class="muted">No session spans both &lt;200k and &ge;200k</td></tr>`
      }
      const fromPct = Math.round(100 * mean(p.under200kVsOver.map(x => x.from)))
      const toPct = Math.round(100 * mean(p.under200kVsOver.map(x => x.to)))
      const delta = Math.round(100 * mean(p.under200kVsOver.map(x => x.to - x.from)))
      const sign = delta > 0 ? '+' : ''
      return `<tr><td><span class="dot" style="background:${p.metric.color}"></span>${esc(p.metric.shortLabel)}</td><td>${p.under200kVsOver.length}</td><td>${fromPct}%</td><td>${toPct}%</td><td class="${delta > 0 ? 'up' : 'flat'}">${sign}${delta} pts</td></tr>`
    })
    .join('\n')
  return `<section class="card">
  <h3>Within-session paired check (&lt;200k vs &ge;200k context)</h3>
  <p class="sub">Each session that crosses 200k tokens is weighted equally against its own shallow baseline, removing cross-session selection bias.</p>
  <table>
    <thead><tr><th>Rule</th><th>Spanning sessions</th><th>&lt;200k</th><th>&ge;200k</th><th>Mean shift</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</section>`
}

function renderHtml(allSummaries: readonly ModelSummary[]): string {
  const sections = allSummaries
    .map(s => {
      const primary = METRICS.filter(m => m.group === 'primary')
      const rare = METRICS.filter(m => m.group === 'rare')
      const primarySeries = primary.map(m => ({
        label: m.shortLabel,
        color: m.color,
        points: s.buckets.map(b => {
          const st = b.metrics[m.id]
          return {
            rate: st?.rate ?? NaN,
            low: st?.low ?? NaN,
            high: st?.high ?? NaN,
            detail: st === undefined || Number.isNaN(st.rate) ? 'n/a' : `${pct1(st.rate)} (${st.hits}/${st.of}, 95% CI ${pct1(st.low)}–${pct1(st.high)})`,
          }
        }),
      }))
      const rareMax = Math.max(
        0.1,
        ...rare.flatMap(m => s.buckets.map(b => {
          const r = b.metrics[m.id]?.rate ?? 0
          return Number.isNaN(r) ? 0 : Math.ceil(r * 20) / 20 + 0.05
        })),
      )
      const rareSeries = rare.map(m => ({
        label: m.shortLabel,
        color: m.color,
        points: s.buckets.map(b => {
          const st = b.metrics[m.id]
          return {
            rate: st?.rate ?? NaN,
            low: st?.low ?? NaN,
            high: st?.high ?? NaN,
            detail: st === undefined || Number.isNaN(st.rate) ? 'n/a' : `${pct1(st.rate)} (${st.hits}/${st.of}, 95% CI ${pct1(st.low)}–${pct1(st.high)})`,
          }
        }),
      }))
      const skimSeries = [{
        label: 'Skim / full words',
        color: '#1d4ed8',
        points: s.buckets.map(b => ({
          rate: b.skimRatio,
          low: NaN,
          high: NaN,
          detail: Number.isNaN(b.skimRatio) ? 'n/a' : `${pct1(b.skimRatio)} (${b.skimWords}/${b.fullWords} words)`,
        })),
      }]
      return `<article class="model-block">
  <header class="model-head">
    <h2>${esc(s.model)}</h2>
    <span class="pill">${s.longReplies} long guided replies · ${s.stretchedReplies} stretched · ${s.sessions} sessions</span>
  </header>
  ${renderLineChart('Primary rule failures vs context depth', 'Share of long replies breaking each rule by prompt context tokens. Vertical whiskers show session-clustered 95% intervals.', s.buckets, primarySeries, 0.8, 0, true)}
  <div class="two-col">
    ${renderLineChart('Rare structural slips (zoomed axis)', 'Dangling colon labels (`- Cause:`) and empty stretches. Dashed whiskers on 0% buckets show the session-level Clopper-Pearson 95% upper bound.', s.buckets, rareSeries, Math.min(0.4, rareMax), 0, true, true)}
    ${renderLineChart('Compression drift (skim / full words)', 'As context grows, stretches hide less of each reply even when stretchtext stays active.', s.buckets, skimSeries, 0.85, 0.35, false, true)}
  </div>
  <div class="two-col">
    ${renderTransitionsPanel(s.transitions)}
    ${renderPairedTable(s)}
  </div>
</article>`
    })
    .join('\n')

  const subtitle = `Live guided Claude Code sessions${filterNote.length > 0 ? ` (${filterNote.join(' · ')})` : ''} · counts only, no reply text`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>cc-stretch · Rule Adherence vs Context Depth</title>
<style>
  :root { --bg:#f7f4ee; --card:#fbf9f5; --ink:#1f1d1a; --muted:#6b655c; --line:#e5e1d8; }
  * { box-sizing:border-box; }
  body { margin:0; padding:32px 24px 64px; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  main { max-width:1180px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:28px; letter-spacing:-0.02em; }
  .lead { margin:0 0 28px; color:var(--muted); font-size:14px; }
  .model-block { margin-bottom:44px; }
  .model-head { display:flex; align-items:baseline; gap:14px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid var(--line); padding-bottom:8px; }
  .model-head h2 { margin:0; font-size:20px; }
  .pill { font-size:12px; color:var(--muted); background:#eeeae0; padding:2px 10px; border-radius:999px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:18px 20px; margin-bottom:16px; }
  .card h3 { margin:0 0 4px; font-size:15px; }
  .sub { margin:0 0 12px; color:var(--muted); font-size:12.5px; }
  .two-col { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  @media (max-width:900px) { .two-col { grid-template-columns:1fr; } }
  .dot { display:inline-block; width:9px; height:9px; border-radius:50%; margin-right:7px; vertical-align:middle; }
  .trans-row { padding:9px 0; border-top:1px solid var(--line); }
  .trans-row:first-of-type { border-top:0; padding-top:2px; }
  .trans-meta { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px; font-size:12.5px; }
  .badge { background:#fde8e8; color:#9b1c1c; font-weight:700; font-size:11px; padding:1px 7px; border-radius:999px; }
  .muted { color:var(--muted); font-size:12px; }
  .bar-pair { display:grid; gap:5px; }
  .bar-line { display:grid; grid-template-columns:82px 1fr 112px; align-items:center; gap:8px; font-size:11.5px; }
  .bar-lbl { color:var(--muted); }
  .bar-track { height:9px; background:#ece8de; border-radius:999px; overflow:hidden; }
  .bar-fill { height:100%; border-radius:999px; }
  .bar-fill.clean { background:#98a2b3; }
  .bar-val { text-align:right; font-variant-numeric:tabular-nums; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:7px 8px; border-bottom:1px solid var(--line); font-variant-numeric:tabular-nums; }
  th { color:var(--muted); font-weight:600; font-size:11.5px; }
  td.up { color:#b42318; font-weight:600; }
  td.flat { color:#15803d; font-weight:600; }
</style>
</head>
<body>
<main>
  <h1>Stretchtext Rule Adherence vs Context Depth</h1>
  <p class="lead">${esc(subtitle)}</p>
  ${sections || '<p class="muted">No long guided replies with recorded context tokens matched.</p>'}
</main>
</body>
</html>`
}

if (flags.html !== undefined) {
  writeFileSync(flags.html, renderHtml(summaries))
}

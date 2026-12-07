// Counts how often a long reply holds a stretch, by how much context its request read: whether
// Claude stops writing stretches deep in a long session. Only replies whose request carried the
// guide are counted by depth, so a session run headless, or without the plugin, does not read as
// one where Claude stopped; Claude Code 2.1.300 to 2.1.334 record each request's system prompt in
// the transcript. Prints counts, and no text of any reply.
//   node bench/depth.ts ~/.claude/projects/*/*.jsonl
import { parse, stretches } from '../hooks/parse.ts'
import { isRecordedProductSession, LONG_WORDS, render, words } from './measure.ts'
import { sessionOf } from './transcripts.ts'

/** Each depth's name and the context tokens it ends before. */
const DEPTHS = [
  ['under 100k', 100_000],
  ['100k to 200k', 200_000],
  ['200k to 400k', 400_000],
  ['400k and over', Infinity],
] as const
type DepthName = (typeof DEPTHS)[number][0]
const LATER_DEPTHS = ['100k to 200k', '200k to 400k', '400k and over'] as const

type Count = { replies: number; stretched: number }
const counts = <Name extends string>(names: readonly Name[]) => Object.fromEntries(names.map(name => [name, { replies: 0, stretched: 0 }])) as Record<Name, Count>
const add = (count: Count, isStretched: boolean) => {
  count.replies += 1
  if (isStretched) count.stretched += 1
}
const share = ({ replies, stretched }: Count) => (replies === 0 ? 'none' : `${stretched} of ${replies} (${Math.round((100 * stretched) / replies)}%)`)
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)

const byGuide = counts(['carried the guide', 'carried no guide', 'was not recorded'])
const byDepth = counts(DEPTHS.map(([name]) => name))
const pairedByDepth: Record<(typeof LATER_DEPTHS)[number], { early: number; deep: number }[]> = {
  '100k to 200k': [],
  '200k to 400k': [],
  '400k and over': [],
}
const byLast = counts(['after a stretched one', 'after a plain one'])
const pairedTransitions: { afterStretched: number; afterPlain: number }[] = []
const paths = process.argv.slice(2)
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
  const guidedLong: { depth: DepthName | undefined; isStretched: boolean }[] = []
  const sessionByLast = counts(['after a stretched one', 'after a plain one'])
  // The guided long reply before this one in the session; undefined before the first, and after one that was not guided.
  let wasStretched: boolean | undefined
  for (const turn of session.turns) {
    // Count words with every stretch open (`full`), not raw markup (`short + long`), so an unstretched
    // reply of 130 words and the same reply with 25 words of short forms meet the same bar.
    if (words(render(turn.reply, 'all')) < LONG_WORDS) continue
    const isStretched = stretches(parse(turn.reply)).length > 0
    const { guided, context } = turn
    add(byGuide[guided === undefined ? 'was not recorded' : guided ? 'carried the guide' : 'carried no guide'], isStretched)
    if (guided !== true) {
      wasStretched = undefined
      continue
    }
    // A request with no usage row reads as no tokens, and has no depth.
    const depth = context === undefined || context === 0 ? undefined : DEPTHS.find(([, end]) => context < end)
    if (depth !== undefined) add(byDepth[depth[0]], isStretched)
    if (wasStretched !== undefined) {
      const key = wasStretched ? 'after a stretched one' : 'after a plain one'
      add(byLast[key], isStretched)
      add(sessionByLast[key], isStretched)
    }
    guidedLong.push({ depth: depth?.[0], isStretched })
    wasStretched = isStretched
  }
  if (sessionByLast['after a stretched one'].replies > 0 && sessionByLast['after a plain one'].replies > 0) {
    pairedTransitions.push({
      afterStretched: sessionByLast['after a stretched one'].stretched / sessionByLast['after a stretched one'].replies,
      afterPlain: sessionByLast['after a plain one'].stretched / sessionByLast['after a plain one'].replies,
    })
  }
  // Pair each deep bucket against the same session's own under-100k rate so cross-session baseline differences cancel out.
  const early = guidedLong.filter(t => t.depth === 'under 100k')
  if (early.length > 0) {
    const earlyRate = early.filter(t => t.isStretched).length / early.length
    for (const bucket of LATER_DEPTHS) {
      const deep = guidedLong.filter(t => t.depth === bucket)
      if (deep.length > 0) {
        const deepRate = deep.filter(t => t.isStretched).length / deep.length
        pairedByDepth[bucket].push({ early: earlyRate, deep: deepRate })
      }
    }
  }
}

const table = (title: string, rows: Record<string, Count>) => [title, ...Object.entries(rows).map(([name, count]) => `  ${name}: ${share(count)}`)].join('\n')
const pairedLines = LATER_DEPTHS.map(bucket => {
  const pairs = pairedByDepth[bucket]
  if (pairs.length === 0) return `  ${bucket}: no session spans under 100k and ${bucket}`
  const earlyPct = Math.round(100 * mean(pairs.map(p => p.early)))
  const deepPct = Math.round(100 * mean(pairs.map(p => p.deep)))
  const deltaPts = Math.round(100 * mean(pairs.map(p => p.deep - p.early)))
  const sign = deltaPts > 0 ? '+' : ''
  return `  ${bucket}: ${pairs.length} sessions, under 100k ${earlyPct}% -> ${bucket} ${deepPct}% (mean within-session change ${sign}${deltaPts} pts)`
})
const transitionPairedLine = (() => {
  if (pairedTransitions.length === 0) return '  Paired within sessions holding both transitions: no session holds both transitions'
  const sPct = Math.round(100 * mean(pairedTransitions.map(p => p.afterStretched)))
  const pPct = Math.round(100 * mean(pairedTransitions.map(p => p.afterPlain)))
  const delta = Math.round(100 * mean(pairedTransitions.map(p => p.afterPlain - p.afterStretched)))
  const sign = delta > 0 ? '+' : ''
  return `  Paired within sessions holding both transitions: ${pairedTransitions.length} sessions, after a stretched one ${sPct}% -> after a plain one ${pPct}% (mean within-session change ${sign}${delta} pts)`
})()
console.log(
  [
    `Replies of ${LONG_WORDS} full words or more that hold a stretch, in ${paths.length - unread - recordedProduct} transcripts${unread > 0 ? ` (${unread} more could not be read)` : ''}${recordedProduct > 0 ? ` (${recordedProduct} recorded test or demo sessions left out)` : ''}.`,
    table('By whether the request that wrote the reply:', byGuide),
    table('With the guide, by the context tokens the request read (pooled across sessions):', byDepth),
    ['Paired within the same guided sessions (each session weighted equally against its own under-100k rate):', ...pairedLines].join('\n'),
    [table('With the guide, by the long reply before it in the session (pooled across sessions):', byLast), transitionPairedLine].join('\n'),
  ].join('\n\n'),
)

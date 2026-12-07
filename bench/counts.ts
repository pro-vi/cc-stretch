// What live replies show, in counts: the layout rules a reply breaks, what its links hide, how many
// a judge called labels and what the reader opened, then how often each happens under a guide and
// how two guides differ. Nothing here calls a model or keeps a reply's text. live.ts reads
// transcripts into these counts, asks the judge, and can pass the counts to another machine.
import { isOpenable, parse, stretches } from '../hooks/parse.ts'
import type { Stretch } from '../hooks/parse.ts'
import type { Label } from './grading.ts'
import { draw, isRecordedProductSession, LONG_WORDS, measure, MIN_WORDS as SHORT_WORDS } from './measure.ts'
export { isRecordedProductSession }
import type { Measure } from './measure.ts'
import { dropsWords, hiddenIn, isRuleId, RULES, verdictsOf } from './rules.ts'
import type { Hidden, RuleId } from './rules.ts'

/** One reply, counted: its words closed and open, and those the reader had read where a reading note followed. */
export type Counted = Measure & {
  session: string
  /** Its stretches that can be opened, at any depth. */
  stretches: number
  /** The layout rules it breaks: those that need no task, and `no-stretch-in-short-reply` for a reply under SHORT_WORDS. */
  broken: RuleId[]
  /**
   * Whether it breaks `keeps-short-words` in a stretch other than a closing block's, as `hiddenIn`
   * reads one from the stretch's own long form. The guide asks for that block's short form in a
   * bullet of its own: a gist, which is in no line of the block when written as a new sentence.
   */
  dropsWordsOutsideBlock: boolean
  /** Its links in view, how many of them hide several sections or a list, and how many the label count takes. */
  inView: number
  onSections: number
  labelLinks: number
  /** Where a judge's verdicts on its links in view were given: how many of those the label count takes it called labels. */
  labels?: number
  /** Where a reading note followed the reply: how many links in view the reader opened. */
  opened?: number
}

/** What a stretch hides, read from its long form with every stretch in it open. */
const hidesOf = (stretch: Stretch) => hiddenIn(draw(stretch.long ?? [], 'all'))
/** Whether a stretch that hides `hidden` holds a closing block. */
const isClosingBlock = (hidden: Hidden | undefined) => hidden === 'status block'

/** Whether the label count takes a link that hides `hidden`: a closing block's is left out, as another bullet of the guide asks for its short form. */
export const takesLabel = (hidden: Hidden | undefined) => !isClosingBlock(hidden)

/**
 * One reply's counts. `verdicts`, where the label judge was asked, are its verdicts on the reply's
 * links in view, in the order `marked` in measure.ts numbers them, which is the order met here.
 */
export function counted(session: string, reply: string, opened?: ReadonlySet<string>, verdicts?: readonly Label[]): Counted {
  const parts = parse(reply)
  const inView: Stretch[] = []
  draw(parts, new Set(), (link, drawn) => {
    inView.push(link)
    return drawn
  })
  const hides = inView.map(hidesOf)
  const all = stretches(parts)
  const sizes = measure(reply, opened)
  return {
    session,
    ...sizes,
    stretches: all.filter(isOpenable).length,
    broken: verdictsOf(reply, sizes.full < SHORT_WORDS ? { needsNoStretch: true } : {}).filter(verdict => !verdict.holds).map(verdict => verdict.rule),
    dropsWordsOutsideBlock: all.some(stretch => dropsWords(stretch) && !isClosingBlock(hidesOf(stretch))),
    inView: inView.length,
    onSections: hides.filter(hidden => hidden === 'sections').length,
    labelLinks: hides.filter(takesLabel).length,
    ...(verdicts?.length === inView.length && { labels: verdicts.filter((verdict, i) => verdict === 'label' && takesLabel(hides[i])).length }),
    ...(opened !== undefined && { opened: inView.filter(link => opened.has(link.short.trim())).length }),
  }
}

/**
 * A counted reply as one line of `live.ts --write-counts`: with its model and guide, the day (UTC)
 * its session's first reply was written, empty where no reply is dated, and the models that judged
 * its links.
 */
export type CountedRow = { model: string; guide: string; begun: string; counted: Counted; judges?: string[] }

/** The counted replies in `rows`, read from a file `live.ts --write-counts` wrote. Throws on a row that is not one. */
export function countedIn(rows: readonly unknown[]): CountedRow[] {
  const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
  const isCount = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0
  return rows.map((row, i) => {
    const { model, guide, begun, counted: counts, judges } = fields(row)
    const { session, broken, dropsWordsOutsideBlock, skim, full, stretches: openable, inView, onSections, labelLinks, read, labels, opened } = fields(counts)
    const isRow =
      typeof model === 'string' && typeof guide === 'string' && typeof session === 'string' &&
      typeof begun === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(begun) &&
      Array.isArray(broken) && broken.every(rule => typeof rule === 'string' && isRuleId(rule)) &&
      typeof dropsWordsOutsideBlock === 'boolean' &&
      (judges === undefined || (Array.isArray(judges) && judges.every(judge => typeof judge === 'string'))) &&
      [skim, full, openable, inView, onSections, labelLinks].every(isCount) && [read, labels, opened].every(count => count === undefined || isCount(count))
    if (!isRow) throw new Error(`row ${i + 1} is no counted reply`)
    return row as CountedRow
  })
}

/** How many places something can go wrong in, and in how many of them it does. */
export type Tally = { hits: number; of: number }

/** Something that can go wrong, and its tally in one reply. Its rate is the hits over the places, added up over replies. */
export type Failure = { name: string; tally: (reply: Counted) => Tally }

/** A failure a reply as a whole shows or not: one place in each reply it can happen in. */
const perReply = (name: string, applies: (reply: Counted) => boolean, hits: (reply: Counted) => boolean): Failure => ({
  name,
  tally: reply => (applies(reply) ? { hits: hits(reply) ? 1 : 0, of: 1 } : { hits: 0, of: 0 }),
})

const isLong = (reply: Counted) => reply.full >= LONG_WORDS
const isStretched = (reply: Counted) => isLong(reply) && reply.stretches > 0
const breaks = (rule: RuleId) => (reply: Counted) => reply.broken.includes(rule)

export const FAILURES: readonly Failure[] = [
  perReply('a long reply holds no stretch', isLong, reply => reply.stretches === 0),
  // Every layout rule that needs no task, so a rule added to rules.ts is counted here too.
  ...RULES.filter(rule => rule.appliesTo({})).map(({ id }) => perReply(id, isStretched, breaks(id))),
  // The same rule over the same replies. The plain row above still counts a closing block's gist.
  perReply("keeps-short-words, a closing block's stretch left out", isStretched, reply => reply.dropsWordsOutsideBlock),
  perReply('a link hides several sections or a list', isStretched, reply => reply.onSections > 0),
  perReply(`a reply under ${SHORT_WORDS} words holds a stretch`, reply => reply.full < SHORT_WORDS, breaks('no-stretch-in-short-reply')),
]

/**
 * A short form that only names or announces its long form, by the judge's word (`LABELS` in
 * grading.ts). Counted per link, in the replies whose verdicts were given, so it is no part of
 * FAILURES, which need no judge.
 */
export const LABEL: Failure = {
  name: 'a link in view is a label, by the judge',
  tally: reply => (reply.labels === undefined ? { hits: 0, of: 0 } : { hits: reply.labels, of: reply.labelLinks }),
}

/** Each session's tally of `failure`, sorted by session id and leaving out sessions with no place it can happen in. */
export function talliesOf(replies: readonly Counted[], failure: Failure): Tally[] {
  const bySession = new Map<string, Tally>()
  for (const reply of replies) {
    const { hits, of } = failure.tally(reply)
    if (of === 0) continue
    const tally = bySession.get(reply.session) ?? { hits: 0, of: 0 }
    bySession.set(reply.session, { hits: tally.hits + hits, of: tally.of + of })
  }
  return [...bySession.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, tally]) => tally)
}

export const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0)

/** Every session's tally, added up. */
export const totalOf = (tallies: readonly Tally[]): Tally => ({ hits: sum(tallies.map(t => t.hits)), of: sum(tallies.map(t => t.of)) })

/** A failure's rate over every session's tally; NaN for none. */
export function rateOf(tallies: readonly Tally[]): number {
  const { hits, of } = totalOf(tallies)
  return hits / of
}

/** Numbers from 0 up to 1, the same ones on every run (mulberry32), so an interval can be worked out again. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/**
 * `candidate`'s rate minus `base`'s, with the interval that holds 95% of the differences found when
 * each guide's sessions are drawn again with replacement. Sessions are drawn, not replies: a
 * session's replies follow one another's wording, so they are not separate observations. Undefined
 * when either guide has no place the failure can happen in.
 */
export function differenceOf(base: readonly Tally[], candidate: readonly Tally[], draws = 10_000): { difference: number; low: number; high: number } | undefined {
  if (base.length === 0 || candidate.length === 0) return undefined
  const random = seeded(1)
  /** A guide's rate with its sessions drawn again: as many as it has, each draw any one of them. */
  const again = (tallies: readonly Tally[]) => {
    let hits = 0
    let of = 0
    for (let i = 0; i < tallies.length; i++) {
      const drawn = tallies[Math.floor(random() * tallies.length)]
      if (drawn === undefined) continue
      hits += drawn.hits
      of += drawn.of
    }
    return hits / of
  }
  const found = Array.from({ length: draws }, () => again(candidate) - again(base)).sort((a, b) => a - b)
  const at = (share: number) => found[Math.min(found.length - 1, Math.floor(share * found.length))] ?? NaN

  return { difference: rateOf(candidate) - rateOf(base), low: at(0.025), high: at(0.975) }
}

export type GuardCheck = {
  name: string
  status: 'pass' | 'fail' | 'underpowered'
  sessions: [base: number, candidate: number]
  zeroEventHigh?: number
  neededObservations?: number
  difference?: number
  low?: number
  high?: number
}

export type TrialVerdict = {
  adopts: boolean
  reason: string
  target: GuardCheck
  guards: GuardCheck[]
}

function logGamma(z: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953]
  let y = z
  let tmp = z + 5.5
  tmp -= (z + 0.5) * Math.log(tmp)
  let ser = 1.000000000190015
  for (const coeff of c) ser += coeff / ++y
  return -tmp + Math.log((2.5066282746310005 * ser) / z)
}

function regBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const cf = (pa: number, pb: number, px: number) => {
    const EPS = 1e-12
    const FPMIN = 1e-30
    const qab = pa + pb
    const qap = pa + 1
    const qam = pa - 1
    let c = 1
    let d = 1 - (qab * px) / qap
    if (Math.abs(d) < FPMIN) d = FPMIN
    d = 1 / d
    let h = d
    for (let m = 1; m <= 200; m++) {
      const m2 = 2 * m
      let aa = (m * (pb - m) * px) / ((qam + m2) * (pa + m2))
      d = 1 + aa * d
      if (Math.abs(d) < FPMIN) d = FPMIN
      c = 1 + aa / c
      if (Math.abs(c) < FPMIN) c = FPMIN
      d = 1 / d
      h *= d * c
      aa = (-(pa + m) * (qab + m) * px) / ((pa + m2) * (qap + m2))
      d = 1 + aa * d
      if (Math.abs(d) < FPMIN) d = FPMIN
      c = 1 + aa / c
      if (Math.abs(c) < FPMIN) c = FPMIN
      d = 1 / d
      const del = d * c
      h *= del
      if (Math.abs(del - 1) < EPS) break
    }
    return h
  }
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? (bt * cf(a, b, x)) / a : 1 - (bt * cf(b, a, 1 - x)) / b
}

/** Exact one-sided 95% Clopper-Pearson binomial upper bound for `hits` failures out of `of` eligible observations. */
function clopperPearsonUpper95(hits: number, of: number): number {
  if (of <= 0 || hits >= of) return 1
  if (hits <= 0) return 1 - 0.05 ** (1 / of)
  let lo = 0
  let hi = 1
  for (let i = 0; i < 56; i++) {
    const mid = (lo + hi) / 2
    if (regBeta(mid, hits + 1, of - hits) < 0.95) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * Evaluates a candidate guide against `base` on a pre-specified `target` rate and `guards`:
 * - `target` passes only when both arms have at least `minSessions` sessions and the whole 95% interval lies below zero (`high < 0`).
 * - Each guard with at least `minSessions` sessions in both arms passes only when its upper 95% bound is at most `+margin` (`high <= margin`),
 *   flooring the session-bootstrap upper bound by the exact one-sided 95% Clopper-Pearson binomial upper bound (`clopperPearsonUpper95(hits, of) - baseRate`)
 *   so zero-failure and rare-failure samples stay strictly monotone in failure count and never pass on a degenerate `[0, 0]` draw.
 * - Rare guards below `minSessions` fail if their observed difference exceeds `+margin`, and otherwise are named explicitly in `reason`.
 */
export function verdictOf(
  baseReplies: readonly Counted[],
  candidateReplies: readonly Counted[],
  options: { target: Failure; guards: readonly Failure[]; minSessions?: number; margin?: number; draws?: number },
): TrialVerdict {
  const minSessions = options.minSessions ?? 30
  const margin = options.margin ?? 0.05
  const draws = options.draws ?? 10_000
  const target: GuardCheck = (() => {
    const base = talliesOf(baseReplies, options.target)
    const candidate = talliesOf(candidateReplies, options.target)
    const sessions: [number, number] = [base.length, candidate.length]
    const d = differenceOf(base, candidate, draws)
    if (base.length < minSessions || candidate.length < minSessions || d === undefined) {
      return { name: options.target.name, status: 'underpowered', sessions, ...(d !== undefined && d) }
    }
    return { name: options.target.name, status: d.high < 0 ? 'pass' : 'fail', sessions, ...d }
  })()
  const guards = options.guards.filter(g => g.name !== options.target.name).map((failure): GuardCheck => {
    const base = talliesOf(baseReplies, failure)
    const candidate = talliesOf(candidateReplies, failure)
    const sessions: [number, number] = [base.length, candidate.length]
    const d = differenceOf(base, candidate, draws)
    if (base.length < minSessions || candidate.length < minSessions || d === undefined) {
      if (d !== undefined && d.difference > margin) return { name: failure.name, status: 'fail', sessions, ...d }
      return { name: failure.name, status: 'underpowered', sessions, ...(d !== undefined && d) }
    }
    const candTot = totalOf(candidate)
    const baseRate = rateOf(base)
    const binomialHigh = clopperPearsonUpper95(candTot.hits, candTot.of) - baseRate
    const high = Math.max(d.high, binomialHigh)
    if (candTot.hits === 0 && d.high <= margin && high > margin) {
      const targetCandRate = baseRate + margin
      const neededObservations =
        targetCandRate <= 0 ? Number.POSITIVE_INFINITY : targetCandRate >= 1 ? 1 : Math.ceil(Math.log(0.05) / Math.log(1 - targetCandRate))
      return { name: failure.name, status: 'underpowered', sessions, ...d, high, zeroEventHigh: high, neededObservations }
    }
    return { name: failure.name, status: high <= margin ? 'pass' : 'fail', sessions, ...d, high }
  })
  const broken = guards.filter(g => g.status === 'fail').map(g => g.name)
  const zeroUnderpowered = guards.filter(g => g.status === 'underpowered' && g.zeroEventHigh !== undefined)
  const rareUnchecked = guards.filter(g => g.status === 'underpowered' && g.zeroEventHigh === undefined)
  const uncheckedNote =
    rareUnchecked.length === 0
      ? ''
      : `; unchecked (< ${minSessions} sessions): ${rareUnchecked.map(g => `${g.name} (${g.sessions[0]}/${g.sessions[1]})`).join(', ')}`
  if (target.status === 'underpowered') {
    return { adopts: false, reason: `target has fewer than ${minSessions} sessions per guide (${target.sessions[0]} and ${target.sessions[1]})${uncheckedNote}`, target, guards }
  }
  if (target.status === 'fail') return { adopts: false, reason: `target interval does not lie below zero${uncheckedNote}`, target, guards }
  if (broken.length > 0) {
    return { adopts: false, reason: `guardrail upper bound exceeds +${Math.round(100 * margin)} points: ${broken.join('; ')}${uncheckedNote}`, target, guards }
  }
  if (zeroUnderpowered.length > 0) {
    const needed = Math.max(...zeroUnderpowered.map(g => g.neededObservations ?? Number.POSITIVE_INFINITY))
    const detail = zeroUnderpowered.map(g => `${g.name} (0 in ${g.sessions[1]} sessions)`).join('; ')
    if (!Number.isFinite(needed)) {
      return {
        adopts: false,
        reason: `zero-event guardrail cannot rule out +${Math.round(100 * margin)} points against a 0% baseline without a positive --margin: ${detail}${uncheckedNote}`,
        target,
        guards,
      }
    }
    return {
      adopts: false,
      reason: `zero-event guardrail needs at least ${needed} eligible candidate observations (or wider --margin) to rule out +${Math.round(100 * margin)} points: ${detail}${uncheckedNote}`,
      target,
      guards,
    }
  }
  return { adopts: true, reason: `target interval lies below zero and all powered guardrails stay at or below +${Math.round(100 * margin)} points${uncheckedNote}`, target, guards }
}

/**
 * The guide a system prompt holds, by name: of the guides in `named` (name to text) whose text it
 * holds, the longest, so a guide that only adds to another is not taken for it; `unnamed` for other
 * text under `heading`; undefined for no guide.
 */
export function guideIn(system: string, named: ReadonlyMap<string, string>, heading: string): string | undefined {
  let best: { name: string; length: number } | undefined
  for (const [name, text] of named) {
    if (text.length > (best?.length ?? 0) && system.includes(text)) best = { name, length: text.length }
  }
  return best?.name ?? (system.includes(heading) ? 'unnamed' : undefined)
}

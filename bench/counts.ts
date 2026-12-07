// What live replies show, in counts: the layout rules a reply breaks, what its links hide, how many
// a judge called labels and what the reader opened, then how often each happens under a guide and
// how two guides differ. Nothing here calls a model or keeps a reply's text. live.ts reads
// transcripts into these counts, asks the judge, and can pass the counts to another machine.
import { isOpenable, parse, stretches } from '../hooks/parse.ts'
import type { Stretch } from '../hooks/parse.ts'
import type { Label } from './grading.ts'
import { draw, LONG_WORDS, seeded, SHORT_WORDS, words } from './measure.ts'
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
  /** Whether it breaks `keeps-short-words` inside a closing block's stretch. */
  dropsWordsInBlock: boolean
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
  const skimText = draw(parts, new Set(), (link, drawn) => {
    inView.push(link)
    return drawn
  })
  const hides = inView.map(hidesOf)
  const all = stretches(parts)
  const sizes: Measure = {
    skim: words(skimText),
    full: words(draw(parts, 'all')),
    ...(opened !== undefined && { read: words(draw(parts, opened)) }),
  }
  const broken = verdictsOf(reply, sizes.full < SHORT_WORDS ? { needsNoStretch: true } : {}).filter(verdict => !verdict.holds).map(verdict => verdict.rule)
  let dropsWordsOutsideBlock = false
  let dropsWordsInBlock = false
  if (broken.includes('keeps-short-words')) {
    for (const stretch of all) {
      if (!dropsWords(stretch)) continue
      if (isClosingBlock(hidesOf(stretch))) dropsWordsInBlock = true
      else dropsWordsOutsideBlock = true
      if (dropsWordsOutsideBlock && dropsWordsInBlock) break
    }
  }
  return {
    session,
    ...sizes,
    stretches: all.filter(isOpenable).length,
    broken,
    dropsWordsOutsideBlock,
    dropsWordsInBlock,
    inView: inView.length,
    onSections: hides.filter(hidden => hidden === 'sections').length,
    labelLinks: hides.filter(takesLabel).length,
    ...(verdicts?.length === inView.length && { labels: verdicts.filter((verdict, i) => verdict === 'label' && takesLabel(hides[i])).length }),
    ...(opened !== undefined && { opened: inView.filter(link => opened.has(link.short.trim())).length }),
  }
}

/**
 * A counted reply as one line of `live.ts --write-counts`: with its model and guide, the day (UTC)
 * its session's first reply was written, the day (UTC) this reply was written, empty where undated,
 * and the models that judged its links.
 */
export type CountedRow = { model: string; guide: string; begun: string; at?: string; counted: Counted; judges?: string[] }

/** The counted replies in `rows`, read from a file `live.ts --write-counts` wrote. Throws on a row that is not one. */
export function countedIn(rows: readonly unknown[]): CountedRow[] {
  const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
  const isCount = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0
  return rows.map((row, i) => {
    const { model, guide, begun, at, counted: counts, judges } = fields(row)
    const { session, broken, dropsWordsOutsideBlock, dropsWordsInBlock, skim, full, stretches: openable, inView, onSections, labelLinks, read, labels, opened } = fields(counts)
    const isRow =
      typeof model === 'string' && typeof guide === 'string' && typeof session === 'string' &&
      typeof begun === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(begun) &&
      (at === undefined || (typeof at === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(at))) &&
      Array.isArray(broken) && broken.every(rule => typeof rule === 'string' && isRuleId(rule)) &&
      typeof dropsWordsOutsideBlock === 'boolean' &&
      typeof dropsWordsInBlock === 'boolean' &&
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

/** Closing-block word drops alone, guarded whenever non-closing `keeps-short-words` is the target so shifting drops into closing blocks cannot mask a regression. */
export const CLOSING_DROPS_WORDS: Failure = perReply(
  "keeps-short-words, in a closing block's stretch",
  isStretched,
  reply => reply.dropsWordsInBlock,
)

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
  const found = new Float64Array(draws)
  for (let i = 0; i < draws; i++) found[i] = again(candidate) - again(base)
  found.sort()
  const at = (share: number) => found[Math.min(found.length - 1, Math.floor(share * found.length))] ?? NaN

  return { difference: rateOf(candidate) - rateOf(base), low: at(0.025), high: at(0.975) }
}

export type GuardCheck = {
  name: string
  status: 'pass' | 'fail' | 'underpowered'
  sessions: [base: number, candidate: number]
  underpoweredBy?: 'zero' | 'thin'
  neededSessions?: number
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

/**
 * Evaluates a candidate guide against `base` on a pre-specified `target` rate and `guards`:
 * - `target` passes only when both arms have at least `minSessions` sessions and the whole 95% interval lies below zero (`high < 0`).
 * - Each guard with at least `minSessions` sessions in both arms passes only when its upper 95% bound is at most `+margin` (`high <= margin`),
 *   flooring the session-bootstrap upper bound by `min(1, candRate + (1 - 0.05 ** (1 / candidateSessions))) - baseRate` so correlated replies
 *   within a session stay clustered and equal-rate arms remain monotone across rates. When `high > margin` with `difference <= 0`, the guard is
 *   reported as `underpowered` (sample too thin to rule out `+margin`) rather than a proved regression (`fail`).
 * - Rare guards below `minSessions` fail if candidate failures push `high > margin` or `difference > margin`, remain `underpowered` (blocking)
 *   when the trial as a whole lacks enough candidate sessions to bound unseen session failures below `+margin`, and otherwise are named as
 *   `unchecked` in `reason`.
 */
export type PrecomputedComparison = {
  base: readonly Tally[]
  candidate: readonly Tally[]
  difference: ReturnType<typeof differenceOf>
}

export function verdictOf(
  baseReplies: readonly Counted[],
  candidateReplies: readonly Counted[],
  options: {
    target: Failure
    guards: readonly Failure[]
    minSessions?: number
    margin?: number
    draws?: number
    precomputed?: ReadonlyMap<Failure, PrecomputedComparison>
  },
): TrialVerdict {
  const minSessions = options.minSessions ?? 30
  const margin = options.margin ?? 0.05
  const draws = options.draws ?? 10_000
  const totalCandSessions = new Set(candidateReplies.map(r => r.session)).size
  const expandedGuards =
    options.target.name === "keeps-short-words, a closing block's stretch left out" &&
    options.guards.some(g => g.name === 'keeps-short-words') &&
    !options.guards.some(g => g.name === CLOSING_DROPS_WORDS.name)
      ? [...options.guards, CLOSING_DROPS_WORDS]
      : options.guards
  const comparisonFor = (failure: Failure): PrecomputedComparison => {
    const cached = options.precomputed?.get(failure)
    if (cached !== undefined) return cached
    const base = talliesOf(baseReplies, failure)
    const candidate = talliesOf(candidateReplies, failure)
    return { base, candidate, difference: differenceOf(base, candidate, draws) }
  }
  const target: GuardCheck = (() => {
    const { base, candidate, difference: d } = comparisonFor(options.target)
    const sessions: [number, number] = [base.length, candidate.length]
    if (base.length < minSessions || candidate.length < minSessions || d === undefined) {
      return { name: options.target.name, status: 'underpowered', sessions, ...(d !== undefined && d) }
    }
    return { name: options.target.name, status: d.high < 0 ? 'pass' : 'fail', sessions, ...d }
  })()
  const guards = expandedGuards.filter(g => g.name !== options.target.name).map((failure): GuardCheck => {
    const { base, candidate, difference: d } = comparisonFor(failure)
    const sessions: [number, number] = [base.length, candidate.length]
    const candTot = totalOf(candidate)
    const candRate = candidate.length > 0 ? rateOf(candidate) : 0
    const baseRate = base.length > 0 ? rateOf(base) : 0
    const clusterUpper = (n: number) => Math.min(1, candRate + (1 - 0.05 ** (1 / n))) - baseRate
    const clusterHigh = candidate.length > 0 ? clusterUpper(candidate.length) : 0
    const high = d !== undefined ? Math.max(d.high, clusterHigh) : clusterHigh
    const neededForZero = () => {
      const targetCandRate = baseRate + margin
      return targetCandRate <= 0 ? Number.POSITIVE_INFINITY : targetCandRate >= 1 ? 1 : Math.ceil(Math.log(0.05) / Math.log(1 - targetCandRate))
    }
    if (base.length < minSessions || candidate.length < minSessions || d === undefined) {
      const obsDiff = candRate - baseRate
      const spread = d !== undefined ? { ...d, high } : { difference: obsDiff, high }
      if (obsDiff > margin || (candTot.hits > 0 && high > margin && obsDiff > 0 && (d === undefined || d.high > margin))) {
        return { name: failure.name, status: 'fail', sessions, ...spread }
      }
      if (candTot.hits > 0 && high > margin) {
        return { name: failure.name, status: 'underpowered', sessions, ...spread, underpoweredBy: 'thin' }
      }
      const trialZeroHigh = totalCandSessions > 0 ? clusterUpper(totalCandSessions) : Number.POSITIVE_INFINITY
      if (candTot.hits === 0 && totalCandSessions > 0 && trialZeroHigh > margin) {
        return {
          name: failure.name,
          status: 'underpowered',
          sessions,
          ...(d !== undefined && d),
          high: Math.max(high, trialZeroHigh),
          underpoweredBy: 'zero',
          neededSessions: neededForZero(),
        }
      }
      return { name: failure.name, status: 'underpowered', sessions, ...(d !== undefined && d) }
    }
    if (high <= margin) {
      return { name: failure.name, status: 'pass', sessions, ...d, high }
    }
    if (d.high <= margin || d.difference <= 0) {
      return {
        name: failure.name,
        status: 'underpowered',
        sessions,
        ...d,
        high,
        ...(candTot.hits === 0 ? { underpoweredBy: 'zero', neededSessions: neededForZero() } : { underpoweredBy: 'thin' }),
      }
    }
    return { name: failure.name, status: 'fail', sessions, ...d, high }
  })
  const broken = guards.filter(g => g.status === 'fail').map(g => g.name)
  const zeroUnderpowered = guards.filter(g => g.status === 'underpowered' && g.underpoweredBy === 'zero')
  const thinUnderpowered = guards.filter(g => g.status === 'underpowered' && g.underpoweredBy === 'thin')
  const rareUnchecked = guards.filter(g => g.status === 'underpowered' && g.underpoweredBy === undefined)
  const uncheckedNote =
    rareUnchecked.length === 0
      ? ''
      : `; unchecked (< ${minSessions} sessions): ${rareUnchecked.map(g => `${g.name} (${g.sessions[0]}/${g.sessions[1]})`).join(', ')}`
  const marginPts = Math.round(100 * margin)
  if (target.status === 'underpowered') {
    return { adopts: false, reason: `target has fewer than ${minSessions} sessions per guide (${target.sessions[0]} and ${target.sessions[1]})${uncheckedNote}`, target, guards }
  }
  if (target.status === 'fail') return { adopts: false, reason: `target interval does not lie below zero${uncheckedNote}`, target, guards }
  if (broken.length > 0) {
    return { adopts: false, reason: `guardrail upper bound exceeds +${marginPts} points: ${broken.join('; ')}${uncheckedNote}`, target, guards }
  }
  if (zeroUnderpowered.length > 0) {
    const needed = Math.max(...zeroUnderpowered.map(g => g.neededSessions ?? Number.POSITIVE_INFINITY))
    const detail = zeroUnderpowered.map(g => `${g.name} (0 in ${g.sessions[1]} sessions)`).join('; ')
    if (!Number.isFinite(needed)) {
      return {
        adopts: false,
        reason: `zero-event guardrail cannot rule out +${marginPts} points against a 0% baseline without a positive --margin: ${detail}${uncheckedNote}`,
        target,
        guards,
      }
    }
    return {
      adopts: false,
      reason: `zero-event guardrail needs at least ${needed} sessions (or wider --margin) to rule out +${marginPts} points: ${detail}${uncheckedNote}`,
      target,
      guards,
    }
  }
  if (thinUnderpowered.length > 0) {
    return {
      adopts: false,
      reason: `guardrail sample is too thin to rule out +${marginPts} points (non-positive observed change, upper 95% bound > +${marginPts} points): ${thinUnderpowered.map(g => g.name).join('; ')}${uncheckedNote}`,
      target,
      guards,
    }
  }
  return { adopts: true, reason: `target interval lies below zero and all powered guardrails stay at or below +${marginPts} points${uncheckedNote}`, target, guards }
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

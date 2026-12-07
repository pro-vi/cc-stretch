// What a reader faces in one reply, in words, using the plugin's own parser:
//   skim  every stretch closed: the reply as it first appears
//   full  every stretch open: everything the model wrote
//   read  the stretches the reader actually opened, and nothing else
import { drawnAs, parse, stretches } from '../hooks/parse.ts'
import type { Segment, Stretch } from '../hooks/parse.ts'

/** The reply's text with the stretches whose short form is in `opened` open (all of them for 'all'). */
export function render(reply: string, opened: ReadonlySet<string> | 'all'): string {
  return draw(parse(reply), opened)
}

/**
 * `parts` as the terminal draws them, with the stretches whose short form is in `opened` open. A
 * short form over several lines is drawn open whatever is opened, or as written when its long form
 * is empty. `mark`, when given, wraps the text drawn in each link's place, open or closed.
 */
export function draw(parts: Segment[], opened: ReadonlySet<string> | 'all', mark = (_: Stretch, drawn: string) => drawn): string {
  return parts
    .map(part => {
      if (typeof part === 'string') return part
      const long = part.long ?? []
      switch (drawnAs(part)) {
        case 'text':
          return part.short
        case 'open':
          return long.length === 0 ? part.short : draw(long, opened, mark)
        case 'link': {
          return mark(part, opened === 'all' || opened.has(part.short.trim()) ? draw(long, opened, mark) : part.short)
        }
      }
    })
    .join('')
}

/** A reply's skim with each link in view numbered, and their long forms, opened, in that order: what the label judge reads. */
export function marked(text: string): { skim: string; longs: string[] } {
  const longs: string[] = []
  const skim = draw(parse(text), new Set(), (link, shown) => {
    longs.push(draw(link.long ?? [], 'all'))
    return `⟦${longs.length}⟧${shown}⟦/${longs.length}⟧`
  })
  return { skim, longs }
}

/** The words under which a reply needs no stretch by the guide's last bullet. */
export const MIN_WORDS = 40

/** The words from which a reply counts as long: well past the "one to three short sentences" the guide leaves unstretched. */
export const LONG_WORDS = 150

/** A rewrite keeping less of the original's content words than this is broken (a refusal, a summary), not shorter, and is not judged. */
export const VALID_RECALL = 0.9

/**
 * Whether `text` is a safety-filter refusal (`API Error: ... safeguards flagged this message` or an
 * unstretched first-person refusal where Claude refuses because an attempt was `stopped by a safety
 * classifier`, seen at 15–86 words across Claude Code 2.1.304–2.1.334), rather than substantive
 * third-person prose or stretched replies discussing safety classifiers.
 */
export function isRefusal(text: string): boolean {
  if (text.includes('{{')) return false
  const trimmed = text.trim()
  if (/^API Error:[\s\S]*\b(?:safeguards flagged this message|stopped by a safety classifier)\b/i.test(trimmed)) return true
  if (/^(?:error:\s*)?(?:stopped by a safety classifier|safeguards flagged this message)[.!\s]*$/i.test(trimmed)) return true
  return (
    /\bstopped by a safety classifier\b/i.test(trimmed) &&
    /\b(?:my\s+(?:earlier|previous)\s+(?:attempt|rewrite|response|reply|answer)|I\s+(?:won't|will not|can't|cannot|haven't|am not|'m not|am unable))\b/i.test(trimmed)
  )
}

/**
 * Whether any system prompt in `systems` marks an automated E2E check (`recorded product test` in
 * `film/e2e/`) or release-film take (`recorded product demo` in `film/`), rather than a working session.
 */
export function isRecordedProductSession(systems: Iterable<string>): boolean {
  for (const system of systems) {
    if (/This session is a recorded product (?:test|demo)\b/.test(system) || system.includes('product test')) return true
  }
  return false
}

const UNSPACED_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u
const CJK_NEGATION = /[不没沒無无未非勿莫别別]/u
const SEGMENTED_SCRIPT = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_ANY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_RUN = new RegExp(`${UNSPACED_ANY.source}+`, 'gu')
const CLAUSE_OR_TOKEN = /[.!?\n;,—–]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]|\p{N}+(?:[.:/]\p{N}+)*|[\p{L}\p{N}_'-]+/gu
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' })
const SHORT_NEGATIONS = new Set(['no', 'not', 'nor', 'off'])
const CLAUSE_CONJUNCTIONS = new Set(['and', 'or', 'but', 'versus', 'vs'])
const RECALL_STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'under', 'then', 'than', 'when', 'where', 'while',
  'were', 'been', 'have', 'has', 'had', 'does', 'did', 'will', 'would', 'could', 'should', 'also', 'only', 'each', 'both',
  'some', 'such', 'onto', 'upon', 'are', 'was', 'can', 'may', 'its', 'our', 'your', 'their', 'they', 'them', 'who', 'what',
  'which', 'how', 'why', 'all', 'any', 'one', 'two', 'out', 'per', 'via', 'yet', 'but',
])

type CriticalOccurrence = { token: string; anchors: Set<string> }

/**
 * Content units of `text` for recall: singleton words (4+-letter tokens, non-negation CJK characters,
 * and segmented Southeast Asian words) plus clause-anchored numbers and negations. Matching numbers
 * and negations one-to-one with their local clause words catches dropped duplicate negations and
 * swapped number-noun bindings (even when two numbers keep their global order) without penalizing
 * reordered sentences that lose nothing.
 */
function recallParts(text: string): { units: Set<string>; critical: CriticalOccurrence[] } {
  const lower = text.toLowerCase()
  const units = new Set<string>()
  if (SEGMENTED_SCRIPT.test(lower)) {
    for (const seg of WORD_SEGMENTER.segment(lower)) {
      if (seg.isWordLike && SEGMENTED_SCRIPT.test(seg.segment)) units.add(seg.segment)
    }
  }
  const withoutSegmented = lower.replace(/[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu, ' ')
  type ClauseItem = { token: string; isUnspaced: boolean; isNum: boolean; isNeg: boolean }
  const clauses: ClauseItem[][] = [[]]
  for (const token of withoutSegmented.match(CLAUSE_OR_TOKEN) ?? []) {
    if (/^[.!?\n;,—–]+$/.test(token) || CLAUSE_CONJUNCTIONS.has(token)) {
      if ((clauses.at(-1)?.length ?? 0) > 0) clauses.push([])
      continue
    }
    const isUnspaced = UNSPACED_CHAR.test(token)
    const isNum = !isUnspaced && /\p{N}/u.test(token)
    const isNeg = isUnspaced ? CJK_NEGATION.test(token) : SHORT_NEGATIONS.has(token)
    if (isUnspaced && !isNeg) units.add(token)
    else if (!isUnspaced && !isNum && !isNeg && token.length >= 4) units.add(token)
    clauses.at(-1)?.push({ token, isUnspaced, isNum, isNeg })
  }
  const critical: CriticalOccurrence[] = []
  for (const clause of clauses) {
    const informative = clause.map(item =>
      !item.isNum && !item.isNeg && (item.isUnspaced || (item.token.length >= 3 && !RECALL_STOP.has(item.token))) ? item.token : undefined,
    )
    for (let i = 0; i < clause.length; i++) {
      const item = clause[i]
      if (item === undefined || (!item.isNum && !item.isNeg)) continue
      const anchors = new Set<string>()
      for (let l = i - 1, found = 0; l >= 0 && found < 2; l--) {
        if (item.isNum && clause[l]?.isNum) break
        const w = informative[l]
        if (w !== undefined) {
          anchors.add(w)
          found += 1
        }
      }
      for (let r = i + 1, found = 0; r < clause.length && found < 2; r++) {
        if (item.isNum && clause[r]?.isNum) break
        const w = informative[r]
        if (w !== undefined) {
          anchors.add(w)
          found += 1
        }
      }
      critical.push({ token: item.token, anchors })
    }
  }
  return { units, critical }
}

/** How many of the original's content words, CJK characters, and clause-bound numbers and negations the full rewrite keeps. */
export function recall(original: string, full: string): number {
  const before = recallParts(original), after = recallParts(full)
  const total = before.units.size + before.critical.length
  if (total === 0) return 1
  const keptUnits = [...before.units].filter(w => after.units.has(w)).length
  const used = new Set<number>()
  let keptCritical = 0
  for (const orig of before.critical) {
    for (let j = 0; j < after.critical.length; j++) {
      const cand = after.critical[j]
      if (used.has(j) || cand === undefined || cand.token !== orig.token) continue
      const sharesAnchor = orig.anchors.size === 0 || [...orig.anchors].some(a => cand.anchors.has(a))
      if (sharesAnchor) {
        used.add(j)
        keptCritical += 1
        break
      }
    }
  }
  return (keptUnits + keptCritical) / total
}

/** Words a person reads: whitespace-separated tokens on spaced scripts, characters on CJK, and segmented words on Thai/Lao/Khmer/Myanmar. */
export function words(text: string): number {
  if (!UNSPACED_ANY.test(text)) return text.split(/\s+/).filter(token => /[\p{L}\p{N}]/u.test(token)).length
  let count = 0
  for (const token of text.split(/\s+/)) {
    if (token === '' || !/[\p{L}\p{N}]/u.test(token)) continue
    if (!UNSPACED_ANY.test(token)) {
      count += 1
      continue
    }
    for (const ch of token) if (UNSPACED_CHAR.test(ch)) count += 1
    if (SEGMENTED_SCRIPT.test(token)) {
      for (const seg of WORD_SEGMENTER.segment(token)) {
        if (seg.isWordLike && SEGMENTED_SCRIPT.test(seg.segment)) count += 1
      }
    }
    const rest = token.replace(UNSPACED_RUN, ' ')
    count += rest.split(/\s+/).filter(part => /[\p{L}\p{N}]/u.test(part)).length
  }
  return count
}

export type Measure = { skim: number; full: number; read?: number }

export function measure(reply: string, opened?: ReadonlySet<string>): Measure {
  const skim = words(render(reply, new Set()))
  const full = words(render(reply, 'all'))
  return opened === undefined ? { skim, full } : { skim, full, read: words(render(reply, opened)) }
}

/**
 * The reader's opened stretch names from a reading note (`hooks/register.tsx`): `opened "a", "b". They did not open "c".`
 * or `no click on a stretch of your last reply was recorded` (written as `opened no stretch` before 0.5.2).
 * Quotes inside a stretch name are unescaped in the note, so items split on `", "` rather than every `"`;
 * when `knownNames` are given, names that themselves contain `", "` match whole before falling back to `", "`.
 */
export function openedFrom(note: string, knownNames?: Iterable<string>): Set<string> {
  if (/opened no stretch|^Stretchtext: no click on a stretch/.test(note)) return new Set()
  const raw = /opened ("[\s\S]*?")(?:\. They did not open "[\s\S]*"\.$|\.$)/.exec(note)?.[1] ?? ''
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return new Set()
  const known = knownNames === undefined ? [] : [...new Set([...knownNames].map(s => s.trim()))].sort((a, b) => b.length - a.length)
  const found = new Set<string>()
  let pos = 0
  while (pos < raw.length) {
    if (raw[pos] !== '"') break
    const matched = known.find(c => {
      const end = pos + 1 + c.length
      return raw.startsWith(`"${c}"`, pos) && (end + 1 === raw.length || raw.startsWith(', "', end + 1))
    })
    if (matched !== undefined) {
      found.add(matched)
      pos += matched.length + 2
      if (raw.startsWith(', ', pos)) pos += 2
      continue
    }
    const sep = raw.indexOf('", "', pos + 1)
    if (sep === -1) {
      found.add(raw.slice(pos + 1, -1).trim())
      break
    }
    found.add(raw.slice(pos + 1, sep).trim())
    pos = sep + 3
  }
  return found
}

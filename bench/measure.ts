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
 * Whether `text` is a short safety-filter refusal wrapped as an assistant reply (seen from Claude Code
 * 2.1.304 on), rather than substantive prose quoting the refusal wording.
 */
export function isRefusal(text: string): boolean {
  return words(text) < MIN_WORDS && /stopped by a safety classifier|safeguards flagged this message/i.test(text)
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
const CJK_NEGATION = /[不没無未非勿莫]/u
const SEGMENTED_SCRIPT = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_ANY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_RUN = new RegExp(`${UNSPACED_ANY.source}+`, 'gu')
const ORDERED_TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]|\p{N}+(?:[.:/]\p{N}+)*|[\p{L}\p{N}_'-]+/gu
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' })
const SHORT_NEGATIONS = new Set(['no', 'not', 'nor', 'off'])

/** Length of the longest common subsequence of two ordered token lists. */
function lcsLength(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  let prev = new Uint32Array(b.length + 1)
  let curr = new Uint32Array(b.length + 1)
  for (let i = 0; i < a.length; i++) {
    curr.fill(0)
    const ai = a[i]
    for (let j = 0; j < b.length; j++) {
      curr[j + 1] = ai === b[j] ? (prev[j] ?? 0) + 1 : Math.max(prev[j + 1] ?? 0, curr[j] ?? 0)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[b.length] ?? 0
}

/**
 * Content units of `text` for recall: singleton words (4+-letter tokens, non-negation CJK characters,
 * and segmented Southeast Asian words) plus ordered numbers and negations so dropped duplicate
 * negations and swapped or altered numbers reduce recall.
 */
function recallParts(text: string): { units: Set<string>; critical: string[] } {
  const lower = text.toLowerCase()
  const units = new Set<string>()
  const critical: string[] = []
  if (SEGMENTED_SCRIPT.test(lower)) {
    for (const seg of WORD_SEGMENTER.segment(lower)) {
      if (seg.isWordLike && SEGMENTED_SCRIPT.test(seg.segment)) units.add(seg.segment)
    }
  }
  const withoutSegmented = lower.replace(/[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu, ' ')
  for (const token of withoutSegmented.match(ORDERED_TOKEN) ?? []) {
    if (UNSPACED_CHAR.test(token)) {
      if (CJK_NEGATION.test(token)) critical.push(token)
      else units.add(token)
    } else if (/\p{N}/u.test(token) || SHORT_NEGATIONS.has(token)) {
      critical.push(token)
    } else if (token.length >= 4) {
      units.add(token)
    }
  }
  return { units, critical }
}

/** How many of the original's content words, CJK characters, and ordered numbers and negations the full rewrite keeps. */
export function recall(original: string, full: string): number {
  const before = recallParts(original), after = recallParts(full)
  const total = before.units.size + before.critical.length
  if (total === 0) return 1
  const keptUnits = [...before.units].filter(w => after.units.has(w)).length
  const keptCritical = lcsLength(before.critical, after.critical)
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

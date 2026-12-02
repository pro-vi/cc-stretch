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

/** Whether `text` is a safety-filter refusal wrapped as a normal assistant reply (seen from Claude Code 2.1.304 on). */
export function isRefusal(text: string): boolean {
  return /stopped by a safety classifier|safeguards flagged this message/i.test(text)
}

const UNSPACED_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u
const SEGMENTED_SCRIPT = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_ANY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const UNSPACED_RUN = new RegExp(`${UNSPACED_ANY.source}+`, 'gu')
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' })
const SHORT_NEGATIONS = new Set(['no', 'not', 'nor', 'off'])

/** Content units of `text` for recall: 4+-letter words, numbers, short negations, CJK characters, and segmented Southeast Asian words. */
function recallUnits(text: string): Set<string> {
  const lower = text.toLowerCase()
  const units = new Set<string>()
  if (UNSPACED_ANY.test(lower)) {
    for (const ch of lower) if (UNSPACED_CHAR.test(ch)) units.add(ch)
    if (SEGMENTED_SCRIPT.test(lower)) {
      for (const seg of WORD_SEGMENTER.segment(lower)) {
        if (seg.isWordLike && SEGMENTED_SCRIPT.test(seg.segment)) units.add(seg.segment)
      }
    }
  }
  const spaced = lower.replace(UNSPACED_RUN, ' ')
  for (const token of spaced.match(/[\p{L}\p{N}_'-]+/gu) ?? []) {
    if (token.length >= 4 || /\p{N}/u.test(token) || SHORT_NEGATIONS.has(token)) units.add(token)
  }
  return units
}

/** How many of the original's content words, numbers, short negations, and CJK characters the full rewrite still has. */
export function recall(original: string, full: string): number {
  const before = recallUnits(original), after = recallUnits(full)
  return before.size === 0 ? 1 : [...before].filter(w => after.has(w)).length / before.size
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
 * `shortsNamed` in `bench/opened.ts` maps 0.5.2+ lead-in names for wordless links back to their short forms.
 */
export function openedFrom(note: string): Set<string> {
  if (/opened no stretch|^Stretchtext: no click on a stretch/.test(note)) return new Set()
  const part = /opened (.*?)(?:\. They did not open|\.$)/s.exec(note)?.[1] ?? ''
  return new Set([...part.matchAll(/"([^"]*)"/g)].map(m => (m[1] ?? '').trim()))
}

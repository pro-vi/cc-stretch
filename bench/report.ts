// Turns bench/out/*.jsonl into bench/results.md and bench/results.csv: aggregate and per-reply counts
// only, no reply text. Recomputes skim and full from saved rewrite text, and recomputes original and
// recall from local transcripts when present (warning and labeling honestly when a replay file holds
// unrefreshed counts and its source transcripts are absent), plus session-clustered 95% intervals.
//   node bench/report.ts [--replay <file> --coverage <file|none> --native <file|none>] [--projects-root <dir>] [--out-md <file>] [--out-csv <file>]
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { measure, recall, render, words } from './measure.ts'
import { turnsOf } from './transcripts.ts'
import type { Turn } from './transcripts.ts'

type Row = { source: 'native' | 'replay'; project?: string; session?: string; turn?: number; original?: number; skim: number; full: number; read?: number; rewritten?: boolean; recall?: number; counter?: string; text?: string }
type Graded = { project: string; session?: string; turn?: number; rewrite?: string; version: 'skim' | 'original'; points: number; yes: number; partly: number; verdicts?: string[] }
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const { values } = parseArgs({
  options: {
    replay: { type: 'string' },
    coverage: { type: 'string' },
    native: { type: 'string' },
    'projects-root': { type: 'string' },
    'out-md': { type: 'string' },
    'out-csv': { type: 'string' },
  },
})
const REPO = new URL('..', import.meta.url).pathname
const OUT = new URL('./out/', import.meta.url).pathname
const anyExplicit = values.replay !== undefined || values.coverage !== undefined || values.native !== undefined
if (anyExplicit && (values.replay === undefined || values.coverage === undefined || values.native === undefined)) {
  fail('When overriding inputs, pass all three of --replay, --coverage, and --native (use "none" to omit --coverage or --native) so runs from different eras are never mixed.')
}

const replayFile = values.replay ?? `${OUT}replay.jsonl`
const coverageFile = values.coverage ?? `${OUT}coverage.jsonl`
const nativeFile = values.native ?? `${OUT}native.jsonl`
const outMd = values['out-md'] ?? new URL('./results.md', import.meta.url).pathname
const outCsv = values['out-csv'] ?? new URL('./results.csv', import.meta.url).pathname

if (!existsSync(replayFile)) fail(`Replay input not found: ${replayFile}`)
if (values.coverage !== undefined && values.coverage !== 'none' && !existsSync(coverageFile)) {
  fail(`Coverage input not found: ${coverageFile}`)
}
if (values.native !== undefined && values.native !== 'none' && !existsSync(nativeFile)) {
  fail(`Native input not found: ${nativeFile}`)
}

const readRows = (file: string): Row[] =>
  file !== 'none' && existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Row) : []

const profileRoots = [
  ...(values['projects-root'] !== undefined ? [values['projects-root']] : []),
  ...['.claude', '.claude2', '.claude3', '.claude4', '.claude-pro', '.claude-zai'].map(d => join(homedir(), d, 'projects')),
]
const transcriptCache = new Map<string, Turn[] | null>()
function findOriginalTurn(project?: string, session?: string, turnIndex?: number): Turn | undefined {
  if (project === undefined || session === undefined || turnIndex === undefined) return undefined
  const key = `${project}#${session}`
  if (!transcriptCache.has(key)) {
    let loaded: Turn[] | null = null
    for (const root of profileRoots) {
      const candidate = join(root, project, `${session}.jsonl`)
      if (existsSync(candidate)) {
        try {
          loaded = turnsOf(candidate)
          break
        } catch {
          loaded = null
        }
      }
    }
    transcriptCache.set(key, loaded)
  }
  return transcriptCache.get(key)?.find(t => t.index === turnIndex)
}

let hasUnrecomputedStoredCounts = false

// Recompute skim and full from saved text, and recompute original and recall from local transcripts when available.
const recompute = (row: Row): Row => {
  const sized = row.text === undefined ? row : { ...row, ...measure(row.text) }
  if (sized.source !== 'replay') return sized
  const origTurn = findOriginalTurn(sized.project, sized.session, sized.turn)
  if (origTurn !== undefined) {
    const plainOriginal = render(origTurn.reply, 'all')
    const original = words(plainOriginal)
    const rec = sized.rewritten && sized.text !== undefined ? recall(plainOriginal, render(sized.text, 'all')) : 1
    return { ...sized, original, recall: rec, counter: 'clause-v1' }
  }
  if (sized.counter !== 'clause-v1') hasUnrecomputedStoredCounts = true
  return sized
}

const replay = readRows(replayFile).filter(r => r.source === 'replay').map(recompute)
if (hasUnrecomputedStoredCounts) {
  console.error(
    `warning: ${replayFile} holds stored original/recall counts from an earlier counter and its source transcripts were not found locally to recompute them.`,
  )
}
const native = readRows(nativeFile).filter(r => r.source === 'native').map(recompute)
const rewritten = replay.filter(r => r.rewritten)
const noted = native.filter(r => r.read !== undefined)
// Refuse empty replay inputs so tracked results.md and results.csv are never overwritten with empty sections.
if (replay.length === 0) {
  fail(`No replay rows in ${replayFile}. Write some with bench/replay.ts first; bench/README.md has the commands.`)
}
if (values.native !== undefined && values.native !== 'none' && native.length === 0) {
  fail(`No native rows in ${nativeFile}. Pass --native none to omit the Native section.`)
}

const graded: Graded[] = coverageFile !== 'none' && existsSync(coverageFile)
  ? readFileSync(coverageFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Graded)
  : []
if (values.coverage !== undefined && values.coverage !== 'none' && graded.length === 0) {
  fail(`No coverage rows in ${coverageFile}. Pass --coverage none to omit the Coverage section.`)
}
if (graded.length > 0) {
  const byFullSlot = new Map<string, Row>()
  const byShortSlot = new Map<string, Row>()
  for (const r of replay) {
    byFullSlot.set(`${r.project ?? ''}#${r.session ?? ''}#${r.turn ?? -1}`, r)
    byShortSlot.set(`${r.project ?? ''}#${(r.session ?? '').slice(0, 8)}#${r.turn ?? -1}`, r)
  }
  for (const g of graded) {
    if (g.turn === undefined) {
      fail(`Coverage input ${coverageFile} holds a row with no turn index (${g.project}#${g.session ?? ''}).`)
    }
    const matched =
      byFullSlot.get(`${g.project}#${g.session ?? ''}#${g.turn}`) ??
      byShortSlot.get(`${g.project}#${(g.session ?? '').slice(0, 8)}#${g.turn}`)
    if (matched === undefined || !matched.rewritten || matched.text === undefined) {
      fail(`Coverage input ${coverageFile} names a row absent or unrewritten in ${replayFile} (${g.project}#${g.session ?? ''}#${g.turn}).`)
    }
    const expectedDigest = sha256(matched.text)
    if (g.rewrite !== expectedDigest) {
      fail(`Coverage input ${coverageFile} does not match the rewrite text in ${replayFile} at ${g.project}#${g.session ?? ''}#${g.turn} (expected rewrite digest ${expectedDigest.slice(0, 12)}, got ${g.rewrite ? g.rewrite.slice(0, 12) : 'missing'}). Re-run bench/coverage.ts against ${replayFile}.`)
    }
  }
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const at = (i: number) => s[i] ?? NaN
  return s.length === 0 ? NaN : s.length % 2 ? at((s.length - 1) / 2) : (at(s.length / 2 - 1) + at(s.length / 2)) / 2
}
const pct = (x: number) => `${Math.round(x * 100)}%`
const credit = (v: string) => (v === 'yes' ? 1 : v === 'partly' ? 0.5 : 0)

function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

/** Session-clustered 95% bootstrap interval for `sum(part) / sum(whole)` over sorted session keys. */
function sessionInterval(items: { sessionKey: string; part: number; whole: number }[], draws = 10_000): string {
  const bySession = new Map<string, { part: number; whole: number }>()
  for (const item of items) {
    const cur = bySession.get(item.sessionKey) ?? { part: 0, whole: 0 }
    bySession.set(item.sessionKey, { part: cur.part + item.part, whole: cur.whole + item.whole })
  }
  const sessions = [...bySession.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, s]) => s)
    .filter(s => s.whole > 0)
  if (sessions.length < 2) return 'n/a (1 session)'
  const rand = seeded(1)
  const found = Array.from({ length: draws }, () => {
    let p = 0, w = 0
    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[Math.floor(rand() * sessions.length)]
      if (s !== undefined) {
        p += s.part
        w += s.whole
      }
    }
    return p / w
  }).sort((a, b) => a - b)
  const low = found[Math.floor(0.025 * found.length)] ?? NaN
  const high = found[Math.floor(0.975 * found.length)] ?? NaN
  return `${pct(low)}–${pct(high)}`
}

// Public outputs name projects by letter, in the order they first appear; real names stay in bench/out/.
const letters = new Map<string, string>()
const projectName = (dir = '') => {
  if (!letters.has(dir)) letters.set(dir, `project ${String.fromCharCode(65 + letters.size)}`)
  return letters.get(dir) ?? dir
}

const displayArg = (file: string) => {
  if (file === 'none') return 'none'
  const rel = relative(REPO, resolve(file))
  return rel.startsWith('..') ? file : rel
}
const generatedCmd = anyExplicit
  ? `node bench/report.ts --replay ${displayArg(replayFile)} --coverage ${displayArg(coverageFile)} --native ${displayArg(nativeFile)}`
  : 'node bench/report.ts'

const lines: string[] = ['# cc-stretch benchmark results', '']
lines.push(`Generated by \`${generatedCmd}\`. **skim**: a reply with every stretch closed. **full**: every stretch open. **read**: only the stretches the reader opened.`, '')
if (replay.length > 0) {
  const projects = [...new Set(replay.map(r => r.project))]
  lines.push('## Replay: real replies from greenfield coding sessions, rewritten with the cc-stretch guide', '')
  lines.push('The comparison is with the reply as it was first written: what you would have read without cc-stretch. Intervals resample sessions (10,000 draws).', '')
  lines.push('| project | sessions | replies | rewritten | original words | skim words | skim / original | 95% session CI | median per reply | full / original |', '|---|---|---|---|---|---|---|---|---|---|')
  for (const p of [...projects, undefined]) {
    const set = p === undefined ? replay : replay.filter(r => r.project === p)
    const sessionKeyOf = (r: Row) => `${projectName(r.project)}#${(r.session ?? '').slice(0, 8)}`
    const sessionCount = new Set(set.map(sessionKeyOf)).size
    const original = sum(set.map(r => r.original ?? r.full))
    const ci = sessionInterval(set.map(r => ({ sessionKey: sessionKeyOf(r), part: r.skim, whole: r.original ?? r.full })))
    lines.push(`| ${p === undefined ? '**all**' : projectName(p)} | ${sessionCount} | ${set.length} | ${set.filter(r => r.rewritten).length} | ${original} | ${sum(set.map(r => r.skim))} | **${pct(sum(set.map(r => r.skim)) / original)}** | ${ci} | ${pct(median(set.map(r => r.skim / (r.original ?? r.full))))} | ${pct(sum(set.map(r => r.full)) / original)} |`)
  }
  lines.push('')
  if (rewritten.length > 0) {
    const meanRecall = pct(sum(rewritten.map(r => r.recall ?? 0)) / rewritten.length)
    const minRecall = pct(Math.min(...rewritten.map(r => r.recall ?? 0)))
    const recallDesc = hasUnrecomputedStoredCounts
      ? `content words as stored when the replay file was written (lowest ${minRecall}; source transcripts were not found locally to recompute original words and clause-bound recall)`
      : `content words, CJK characters, and clause-bound numbers and negations (lowest ${minRecall})`
    lines.push(`Fidelity of the ${rewritten.length} rewrites: with every stretch open, the text kept a mean ${meanRecall} of the original's ${recallDesc}. Full words exceed original words where rewrites coin a new short-form summary sentence (such as a status-block gist) and preserve it inside the long form. Replies under 40 words need no stretches by the guide's own rule and were counted as written.`, '')
  }
}
if (graded.length > 0) {
  const replies = graded.length / 2
  lines.push('## Coverage: does the skim still carry the answer?', '')
  lines.push(`For ${replies} of the replayed replies, must-know points (at most eight, most important first) were extracted from the original reply and its user prompt without seeing any rewrite. Two blind readers each saw only one version (skim or original) and noted every main answer, decision, action and result; an independent checker graded each reader's notes separately against the frozen point list.`, '')
  lines.push('| reader saw | must-know points | caught | partly | missed | coverage, all points | coverage, top three |', '|---|---|---|---|---|---|---|')
  for (const version of ['skim', 'original'] as const) {
    const set = graded.filter(g => g.version === version)
    const points = sum(set.map(g => g.points)), yes = sum(set.map(g => g.yes)), partly = sum(set.map(g => g.partly))
    const top = set.flatMap(g => (g.verdicts ?? []).slice(0, 3))
    lines.push(`| ${version} | ${points} | ${yes} | ${partly} | ${points - yes - partly} | **${pct((yes + partly / 2) / points)}** | **${pct(sum(top.map(credit)) / top.length)}** |`)
  }
  lines.push('', 'Coverage counts a caught point as 1 and a partly caught one as 0.5. "top three" scores the first three points of each reply.', '')
}

if (native.length > 0) {
  const nativeSessions = new Set(native.map(r => (r.session ?? '').slice(0, 8))).size
  lines.push('## Native: replies written with cc-stretch on, and what the reader opened', '')
  lines.push(`${native.length} stretched replies across ${nativeSessions} ${nativeSessions === 1 ? 'session' : 'sessions'}: skim ${sum(native.map(r => r.skim))} of ${sum(native.map(r => r.full))} full words (${pct(sum(native.map(r => r.skim)) / sum(native.map(r => r.full)))}).`)
  if (noted.length > 0) lines.push(`${noted.length} of them came with a reading note: skim ${sum(noted.map(r => r.skim))} words (${pct(sum(noted.map(r => r.skim)) / sum(noted.map(r => r.full)))}), and with opened stretches ${sum(noted.map(r => r.read ?? 0))} of ${sum(noted.map(r => r.full))} full words (${pct(sum(noted.map(r => r.read ?? 0)) / sum(noted.map(r => r.full)))}).`)
  lines.push('')
}
writeFileSync(outMd, `${lines.join('\n')}\n`)
// Count-only rows for every section in results.md (replay, coverage, native), with no reply or point text,
// so every published figure in results.md can be recomputed directly from results.csv.
const csv = [
  'section,project,session,reply,rewritten,original_words,skim_words,full_words,read_words,content_recall,reader_saw,points,caught,partly,top3_points,top3_credit',
  ...replay.map(r => [
    'replay', projectName(r.project), (r.session ?? '').slice(0, 8), r.turn ?? '', Boolean(r.rewritten),
    r.original ?? r.full, r.skim, r.full, '', (r.recall ?? 1).toFixed(3), '', '', '', '', '', '',
  ].join(',')),
  ...graded.map(g => {
    const top = (g.verdicts ?? []).slice(0, 3)
    return [
      'coverage', projectName(g.project), (g.session ?? '').slice(0, 8), g.turn ?? '', '',
      '', '', '', '', '', g.version, g.points, g.yes, g.partly, top.length, sum(top.map(credit)),
    ].join(',')
  }),
  ...native.map(r => [
    'native', '', (r.session ?? '').slice(0, 8), r.turn ?? '', '',
    '', r.skim, r.full, r.read ?? '', '', '', '', '', '', '', '',
  ].join(',')),
]
writeFileSync(outCsv, `${csv.join('\n')}\n`)
console.log(lines.join('\n'))

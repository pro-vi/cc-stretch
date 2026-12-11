// Sends a request recorded in a live session again with its guide swapped, and counts what the
// replies do (bench/README.md, Sending a live request again).
//   bun bench/resend.ts cases --out <dir> [--where stretch|closing|dropped|colon|keeps] [--per-session 1]
//                             [--guide <name>=<file>]... <transcript>...
//   bun bench/resend.ts verify --out <dir> [--no-tools] [--case <n>]...
//   bun bench/resend.ts run --out <dir> --arm <guide>... [--guide <name>=<file>]... [--note <arm>=<guide>@<prompt|last>:<file>]...
//                           [--repeats 2] [--concurrency 2] [--no-tools] [--case <n>]...
//   bun bench/resend.ts grade --out <dir> [--judge sonnet] [--concurrency 4] [--case <n>]...
//   bun bench/resend.ts report --out <dir>
// cases freezes <dir>/cases.json. A case is one assistant row's text that --where picks, whose
// request rebuilds to its recorded digest, holds a guide this bench can name in exactly one system
// block, and fits a settings file. --per-session takes that many, spread over the session. A guide
// is named as in guides.ts (the plugin's own is `g0`), or by --guide.
// verify sends a case unchanged (or with tool_choice: none under --no-tools) to a receiver on this
// machine: without --case, the first case of each model and effort. run sends only cases whose model,
// effort, and --no-tools mode verify has passed under the Claude Code now installed.
// run sends a case under one arm, then its repeats, before the next, so a repeat can read the
// prompt its first send cached. It ends at the first reply, and a reply that asks for a tool (or
// exits empty) is counted, not read. A reply is kept with the guide text, --no-tools mode, and
// Claude Code version it was sent under; a folder that mixes any of them is refused.
// grade checks the judge on seven controls, then scores text replies for labels and skim coverage.
// A case file names transcripts and the replies hold a session's text: keep <dir> under
// bench/out/, which git ignores. Runs under bun, as the plugin's hooks import each other without
// file extensions.
import { execFile, execFileSync } from 'node:child_process'
import { hash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { CLOSING, closingOf, isInStretch } from './closing.ts'
import type { Closing } from './closing.ts'
import { counted, FAILURES, guideIn, LABEL, sum, takesLabel, totalOf } from './counts.ts'
import { CHECK, gradeCredit, gradesOf, LABELS, labelsOf, POINTS, pointsOf, READ, readChecks, readLabels, readPoints, verifyJudgeControls } from './grading.ts'
import type { Grade, Label } from './grading.ts'
import { VARIANTS } from './guides.ts'
import { lock } from './lock.ts'
import { messageOf } from './manifest.ts'
import { isRefusal, marked, render } from './measure.ts'
import { assistantTextsAtLines, canonical, recordingOf, requestBehind } from './requests.ts'
import type { Body, Recording } from './requests.ts'
import { hiddenIn, verdictsOf } from './rules.ts'
import { askClaude, createTempDir, MAX_CONSECUTIVE_FAILURES, removeTempDir, trackChild, withTempDir, writeFileAtomic } from './runner.ts'
import { stringsOf } from './tasks.ts'
import { GUIDE_HEADING, linesOf } from './transcripts.ts'

/** Claude Code 2.1.304 refuses a `--settings` file over 2 MiB, and the rebuilt request travels in one. */
const SETTINGS_LIMIT = 2 * 1048576
const sha256 = (text: string) => hash('sha256', text)
const settingsOf = (body: Body) => JSON.stringify({ env: { CLAUDE_CODE_EXTRA_BODY: JSON.stringify(body) } })

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}
const OPTIONS = {
  out: { type: 'string' }, where: { type: 'string' }, 'per-session': { type: 'string' }, guide: { type: 'string', multiple: true },
  note: { type: 'string', multiple: true },
  case: { type: 'string', multiple: true }, arm: { type: 'string', multiple: true }, repeats: { type: 'string' }, concurrency: { type: 'string' },
  'no-tools': { type: 'boolean' }, judge: { type: 'string' },
} as const
/** Each command takes only its own flags, so a misspelt or misplaced one stops it instead of being ignored. */
const FLAGS: Record<string, readonly string[]> = {
  cases: ['out', 'where', 'per-session', 'guide'],
  verify: ['out', 'case', 'no-tools'],
  run: ['out', 'arm', 'guide', 'note', 'repeats', 'concurrency', 'case', 'no-tools'],
  grade: ['out', 'judge', 'concurrency', 'case'],
  report: ['out'],
}
const { positionals, values } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options: OPTIONS })
  } catch (error) {
    return fail(messageOf(error))
  }
})()
const [command = '', ...transcripts] = positionals
const allowed = FLAGS[command] ?? fail(`usage: bun bench/resend.ts ${Object.keys(FLAGS).join('|')} --out <dir> ...`)
const stray = Object.keys(values).find(name => !allowed.includes(name))
if (stray !== undefined) fail(`${command} takes no --${stray}`)
const out = values.out ?? fail('--out <dir> is required')
const casesFile = join(out, 'cases.json'), verifiedFile = join(out, 'verified.json'), replies = join(out, 'replies'), pointsFile = join(out, 'points.json'), gradesDir = join(out, 'grades')
/** `given` as a whole number of at least `least`, or `fallback` where the flag `name` was left out. */
const count = (name: string, given: string | undefined, fallback: number, least = 1): number => {
  if (given === undefined) return fallback
  return /^\d+$/.test(given) && Number(given) >= least ? Number(given) : fail(`--${name} wants a whole number of at least ${least}, not ${given}`)
}
const claudeVersion = () => execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim()

/** The guides this run can name: the variants of guides.ts, then each --guide <name>=<file>. */
function guides(): Map<string, string> {
  const named = new Map(Object.entries(VARIANTS))
  for (const given of values.guide ?? []) {
    const at = given.indexOf('=')
    if (at < 1) fail(`--guide wants <name>=<file>, not ${given}`)
    try {
      named.set(given.slice(0, at), readFileSync(given.slice(at + 1), 'utf8').trim())
    } catch {
      fail(`--guide ${given}: cannot read ${given.slice(at + 1)}`)
    }
  }
  return named
}

/** The request behind one reply of a transcript: where it is, its digest, and what was recorded of it. No text. */
type Case = {
  transcript: string; line: number; digest: string; version: string; model: string; effort?: string
  /** The name of the guide its system prompt held, the bytes it takes in a settings file, and what became of the recorded reply's closing block. */
  guide: string; bytes: number; closing: Closing
}
const readCases = (): Case[] => (existsSync(casesFile) ? (JSON.parse(readFileSync(casesFile, 'utf8')) as Case[]) : fail(`${casesFile}: no cases yet; run \`cases\` first`))
/** The cases `--case` names, each with its index, or all of them. */
function selected(all: Case[]): { c: Case; index: number }[] {
  const only = values.case?.map(given => count('case', given, 0, 0))
  const unknown = only?.find(index => all[index] === undefined)
  if (unknown !== undefined) fail(`no case ${unknown}`)
  return all.map((c, index) => ({ c, index })).filter(({ index }) => only === undefined || only.includes(index))
}
/** A case's model, effort, and tool-choice mode: `verify` shows that a request with these arrives unchanged. */
const sendModeOf = (c: Case, noTools = false) => `${c.model}, ${c.effort ?? 'default'} effort${noTools ? ', no-tools' : ''}`
const ownGuideCache = new Map<string, string>()
/** The text of the guide a case's session ran under, as `cases` kept it. */
const ownGuide = (c: Case): string => {
  const cached = ownGuideCache.get(c.guide)
  if (cached !== undefined) return cached
  const text = readFileSync(join(out, `guide-${c.guide}.txt`), 'utf8')
  ownGuideCache.set(c.guide, text)
  return text
}

type NoteSpec = { where: 'prompt' | 'last'; text: string }
type ArmSpec = { guide: string; note?: NoteSpec }

/** Hash that pins an arm's inputs (guide text plus any injected reminder placement and text). */
const armHashOf = ({ guide, note }: ArmSpec): string =>
  note === undefined ? sha256(guide) : sha256(`${guide}\n--note:${note.where}\n${note.text}`)

/** Resolves all named arms: plain guides plus `--note <arm>=<guide>@<prompt|last>:<file>` specs. */
function armSpecs(named: ReadonlyMap<string, string>): Map<string, ArmSpec> {
  const specs = new Map<string, ArmSpec>([...named].map(([name, guide]) => [name, { guide }]))
  for (const given of values.note ?? []) {
    const eq = given.indexOf('=')
    if (eq < 1) fail(`--note wants <arm>=<guide>@<prompt|last>:<file>, not ${given}`)
    const armName = given.slice(0, eq)
    const rest = given.slice(eq + 1)
    const at = rest.indexOf('@')
    const colon = at === -1 ? -1 : rest.indexOf(':', at + 1)
    if (at < 1 || colon === -1) fail(`--note wants <arm>=<guide>@<prompt|last>:<file>, not ${given}`)
    const guideName = rest.slice(0, at)
    const rawWhere = rest.slice(at + 1, colon)
    const where: NoteSpec['where'] = rawWhere === 'prompt' || rawWhere === 'last' ? rawWhere : fail(`--note placement must be prompt or last, not ${rawWhere}`)
    const file = rest.slice(colon + 1)
    const guide = named.get(guideName) ?? fail(`--note ${armName}: unknown guide ${guideName}`)
    const text = (() => {
      try {
        return readFileSync(file, 'utf8').trim()
      } catch {
        return fail(`--note ${armName}: cannot read ${file}`)
      }
    })()
    if (text === '') fail(`--note ${armName}: ${file} is empty`)
    specs.set(armName, { guide, note: { where, text } })
  }
  return specs
}

const WHERE: Record<string, (text: string) => boolean> = {
  stretch: text => marked(text).longs.length > 0,
  closing: text => isInStretch(closingOf(text)),
  dropped: text => closingOf(text) === 'dropped',
  colon: text => verdictsOf(text, {}).some(v => v.rule === 'no-dangling-colon' && !v.holds),
  keeps: text => counted('case', text).dropsWordsOutsideBlock,
}

/** The case for the reply at `line`; throws, saying why, where its request cannot be sent again. */
function caseOf(recording: Recording, transcript: string, line: number, reply: { text: string; version?: string }, named: Map<string, string>): Case {
  const { body, digest } = requestBehind(recording, line)
  const system = body.system.map(block => block.text ?? '')
  const guide = guideIn(system.join('\n'), named, GUIDE_HEADING)
  const text = guide === undefined ? undefined : named.get(guide)
  if (guide === undefined || text === undefined) throw new Error('its guide has no name here')
  // The guide is swapped in place, so exactly one system block must hold it.
  if (system.filter(block => block.includes(text)).length !== 1) throw new Error('its guide is not in exactly one system block')
  const bytes = Buffer.byteLength(settingsOf(body))
  if (bytes > SETTINGS_LIMIT) throw new Error('its request is too large to send')
  return { transcript, line, digest, version: reply.version ?? '', model: body.model, effort: body.output_config?.effort, guide, bytes, closing: closingOf(reply.text) }
}

function cases() {
  if (transcripts.length === 0) fail('cases wants the transcripts to read, as ~/.claude/projects/<dir>/<session>.jsonl')
  if (existsSync(casesFile)) fail(`${casesFile} is already frozen; use another --out`)
  const picks = WHERE[values.where ?? 'stretch'] ?? fail(`--where is one of ${Object.keys(WHERE).join(', ')}`)
  const perSession = count('per-session', values['per-session'], 1)
  const named = guides()
  const frozen: Case[] = []
  for (const transcript of transcripts) {
    const recording = recordingOf(linesOf(transcript, true), sha256)
    const eligible: Case[] = []
    const leftOut = new Map<string, number>()
    for (const [line, reply] of recording.replies) {
      if (!picks(reply.text)) continue
      try {
        eligible.push(caseOf(recording, transcript, line, reply, named))
      } catch (error) {
        leftOut.set(messageOf(error), (leftOut.get(messageOf(error)) ?? 0) + 1)
      }
    }
    const step = Math.max(1, Math.floor(eligible.length / perSession))
    const taken = eligible.filter((_, i) => i % step === 0).slice(0, perSession)
    console.log(`${basename(transcript)}: ${eligible.length} replies could be sent again, ${taken.length} taken${[...leftOut].map(([why, n]) => `; ${n} left out: ${why}`).join('')}`)
    frozen.push(...taken)
  }
  if (frozen.length === 0) fail('no reply of these transcripts can be sent again')
  mkdirSync(out, { recursive: true })
  for (const name of new Set(frozen.map(c => c.guide))) writeFileSync(join(out, `guide-${name}.txt`), named.get(name) ?? '')
  writeFileSync(casesFile, `${JSON.stringify(frozen, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  console.log(`froze ${frozen.length} cases in ${casesFile}`)
}

/** Each of `some` cases' requests by digest, rebuilt and held to the digest frozen for it. A transcript is read once for all of its cases. */
function rebuilt(some: Case[]): Map<string, Body> {
  const bodies = new Map<string, Body>()
  for (const transcript of new Set(some.map(c => c.transcript))) {
    const mine = some.filter(c => c.transcript === transcript)
    const recording = recordingOf(linesOf(transcript, true), sha256, Math.max(...mine.map(c => c.line)))
    for (const c of mine) {
      const request = requestBehind(recording, c.line)
      if (request.digest !== c.digest) fail(`${transcript}, line ${c.line}, no longer rebuilds to its frozen request`)
      bodies.set(c.digest, request.body)
    }
  }
  return bodies
}

/** A copy of `body` with the guide `own` replaced by `guide`, optional hook reminder `note`, and `tool_choice: none` when `noTools`. */
function armed(body: Body | undefined, own: string, guide: string, noTools = false, note?: NoteSpec): Body {
  const copy = structuredClone(body ?? fail('a request was not rebuilt'))
  const holder = copy.system.find(block => (block.text ?? '').includes(own)) ?? fail('a request no longer holds its guide')
  // As a function, so that a `$` in a guide's text is not read as a replacement pattern.
  if (own !== guide) holder.text = (holder.text ?? '').replace(own, () => guide)
  if (note !== undefined) {
    const reminder = { type: 'text', text: `<system-reminder>\nprompt.submit hook additional context: ${note.text}\n</system-reminder>\n` }
    let targetIndex = -1
    for (let i = copy.messages.length - 1; i >= 0; i -= 1) {
      const m = copy.messages[i]
      if (m?.role !== 'user') continue
      if (note.where === 'last' || !m.content.some(block => block.type === 'tool_result')) {
        targetIndex = i
        break
      }
    }
    if (targetIndex === -1) fail(`--note ${note.where}: request holds no matching user message`)
    const target = copy.messages[targetIndex]!
    if (note.where === 'prompt') target.content.unshift(reminder)
    else target.content.push(reminder)
  }
  if (noTools) Reflect.set(copy as object, 'tool_choice', { type: 'none' })
  return copy
}

/** What one `claude -p` run with a rebuilt request gave: its text, the tools it asked for, and how it ended. */
type Sent = { exitCode: number | null; text: string; tools: string[]; error?: string }
const outcomeOf = (sent: Sent): 'tool' | 'text' | 'empty' | 'failed' => {
  if (sent.tools.length > 0) return 'tool'
  if (sent.exitCode !== 0 || sent.error !== undefined || isRefusal(sent.text)) return 'failed'
  return sent.text.trim() === '' ? 'empty' : 'text'
}

/**
 * Sends `body` through `claude -p` as the whole request: as of Claude Code 2.1.326 it merges
 * CLAUDE_CODE_EXTRA_BODY, here set in a settings file, over the request it would have made, which
 * `verify` checks. The file holds a session's conversation, so only this user can read it and it is
 * removed after the call.
 */
function send(body: Body, effort: string | undefined, env: Record<string, string | undefined> = {}): Promise<Sent> {
  const folder = createTempDir('cc-stretch-resend-')
  const settings = join(folder, 'settings.json')
  writeFileSync(settings, settingsOf(body), { mode: 0o600 })
  const args = ['-p', '--safe-mode', '--settings', settings, '--no-session-persistence', '--tools', '', '--max-turns', '1', '--model', body.model,
    ...(effort === undefined ? [] : ['--effort', effort]), '--output-format', 'stream-json', '--verbose', 'Continue.']
  type Event = { type?: string; is_error?: boolean; result?: unknown; message?: { content?: { type?: string; text?: string; name?: string }[] } }
  return new Promise(resolve => {
    const child = trackChild(
      execFile('claude', args, { maxBuffer: 1 << 26, timeout: 900000, cwd: folder, env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ...env } }, (error, stdout, stderr) => {
        removeTempDir(folder)
        // One event a line; a line that is no JSON is not an event.
        const events = stdout.split('\n').flatMap((line): Event[] => {
          try {
            return [JSON.parse(line) as Event]
          } catch {
            return []
          }
        })
        const blocks = events.flatMap(event => (event.type === 'assistant' ? (event.message?.content ?? []) : []))
        const text = blocks.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
        const hasResult = events.some(event => event.type === 'result' && event.is_error === false)
        const refused = events.find(event => event.type === 'result' && event.is_error === true && typeof event.result === 'string')
        const why = refused !== undefined
          ? String(refused.result).split('\n')[0]
          : isRefusal(text)
          ? 'stopped by a safety classifier'
          : error !== null
          ? (/\S.*/.exec(stderr)?.[0] ?? messageOf(error))
          : !hasResult && blocks.length === 0
          ? 'Claude Code printed no result'
          : undefined
        resolve({
          exitCode: error === null ? 0 : typeof error.code === 'number' ? error.code : null,
          text,
          tools: blocks.filter(block => block.type === 'tool_use').map(block => block.name ?? ''),
          ...(why !== undefined && { error: why }),
        })
      }),
    )
    child.stdin?.end()
  })
}

/** Sends `body` to a receiver on this machine, and says how what arrived differs from it: undefined where it arrived as meant. */
async function arrival(body: Body, effort: string | undefined): Promise<string | undefined> {
  const intended = body as Record<string, unknown>
  let differing: string[] | undefined
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const arrived = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
      // As of Claude Code 2.1.326: what it adds for the transport is no part of a recorded request, and its beta names travel in a header.
      for (const key of ['metadata', 'stream', 'thread', 'diagnostics']) delete arrived[key]
      arrived.betas = String(request.headers['anthropic-beta'] ?? '').split(',').filter(Boolean)
      differing = [...new Set([...Object.keys(arrived), ...Object.keys(intended)])].filter(key => canonical(arrived[key]) !== canonical(intended[key]))
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const event = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      event('message_start', { message: { id: 'msg_receiver', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } })
      event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'RECEIVED' } })
      event('content_block_stop', { index: 0 })
      event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
      event('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  // An empty profile and made-up credentials: nothing of this account goes to the receiver, and nothing reaches a model.
  const sent = await withTempDir('cc-stretch-resend-profile-', profile =>
    send(body, effort, {
      CLAUDE_CONFIG_DIR: profile, ANTHROPIC_API_KEY: 'receiver-only', ANTHROPIC_AUTH_TOKEN: 'receiver-only', CLAUDE_CODE_OAUTH_TOKEN: undefined, ANTHROPIC_CUSTOM_HEADERS: undefined,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    }),
  )
  await new Promise(resolve => server.close(resolve))
  if (differing === undefined) return `nothing reached the receiver (${sent.error ?? `exit ${sent.exitCode}`})`
  if (differing.length > 0) return `these fields differ: ${differing.join(', ')}`
  // The receiver's answer read back shows that a reply's text is read from what Claude Code prints.
  return sent.text === 'RECEIVED' ? undefined : `the receiver's answer came back as ${JSON.stringify(sent.text.slice(0, 40))}`
}

/** The Claude Code version `verify` last ran under, and the model, effort, and `--no-tools` tuples (`sendModeOf`) it passed there. */
type Verified = { claude: string; pairs: string[] }
const readVerified = (): Verified => (existsSync(verifiedFile) ? (JSON.parse(readFileSync(verifiedFile, 'utf8')) as Verified) : { claude: '', pairs: [] })

async function verify() {
  const all = readCases()
  const noTools = values['no-tools'] === true
  const checked = selected(all).filter(({ c, index }) => values.case !== undefined || all.findIndex(other => sendModeOf(other, noTools) === sendModeOf(c, noTools)) === index)
  const bodies = rebuilt(checked.map(({ c }) => c))
  const claude = claudeVersion()
  const before = readVerified()
  const pairs = new Set(before.claude === claude ? before.pairs : [])
  for (const { c, index } of checked) {
    const why = await arrival(armed(bodies.get(c.digest), ownGuide(c), ownGuide(c), noTools), c.effort)
    // A failure takes back an earlier pass for the same model, effort, and --no-tools mode.
    if (why === undefined) pairs.add(sendModeOf(c, noTools))
    else {
      pairs.delete(sendModeOf(c, noTools))
      process.exitCode = 1
    }
    console.log(why === undefined ? `case ${index} (${sendModeOf(c, noTools)}) arrived as it was meant, under ${claude}` : `case ${index} (${sendModeOf(c, noTools)}) did not arrive as meant: ${why}`)
  }
  writeFileAtomic(verifiedFile, `${JSON.stringify({ claude, pairs: [...pairs] } satisfies Verified, null, 2)}\n`)
}

/** A reply as kept in the run folder, with the SHA-256 of the guide text, tool mode, and Claude Code version it was sent under. */
type Reply = Sent & { case: number; arm: string; repeat: number; guide: string; claude: string; noTools?: boolean }
const replySlotKey = (index: number, arm: string, repeat: number) => `${index}-${arm}-${repeat}`
const replyFile = (index: number, arm: string, repeat: number) => join(replies, `${replySlotKey(index, arm, repeat)}.json`)

function readSavedReply(file: string): Reply {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fail(`${file} is malformed`)
  }
  if (typeof raw !== 'object' || raw === null) return fail(`${file} is malformed`)
  const c = Reflect.get(raw, 'case'), arm = Reflect.get(raw, 'arm'), repeat = Reflect.get(raw, 'repeat')
  const guide = Reflect.get(raw, 'guide'), claude = Reflect.get(raw, 'claude'), noTools = Reflect.get(raw, 'noTools')
  const exitCode = Reflect.get(raw, 'exitCode'), text = Reflect.get(raw, 'text'), tools = stringsOf(Reflect.get(raw, 'tools')), error = Reflect.get(raw, 'error')
  if (
    !Number.isInteger(c) || typeof arm !== 'string' || !Number.isInteger(repeat) ||
    typeof guide !== 'string' || typeof claude !== 'string' ||
    (noTools !== undefined && typeof noTools !== 'boolean') ||
    (exitCode !== null && typeof exitCode !== 'number') ||
    typeof text !== 'string' ||
    tools === undefined ||
    (error !== undefined && typeof error !== 'string')
  ) {
    return fail(`${file} is malformed`)
  }
  return {
    case: Number(c),
    arm,
    repeat: Number(repeat),
    guide,
    claude,
    ...(noTools !== undefined && { noTools }),
    exitCode,
    text,
    tools,
    ...(error !== undefined && { error }),
  }
}

/**
 * Reads all saved reply files in `<out>/replies/` and verifies folder-wide invariants across every row
 * (failed and empty rows included): a single Claude Code version, a single `--no-tools` mode, and a
 * single guide text hash per arm across all cases.
 */
function readValidatedReplies(expected?: { claude: string; noTools: boolean; armHashes: ReadonlyMap<string, string> }): Reply[] {
  if (!existsSync(replies)) return []
  const files = readdirSync(replies).filter(name => name.endsWith('.json')).sort()
  const found: Reply[] = []
  let seenClaude: string | undefined
  let seenNoTools: boolean | undefined
  const armGuides = new Map<string, string>()
  for (const name of files) {
    const file = join(replies, name)
    const kept = readSavedReply(file)
    const keptNoTools = Boolean(kept.noTools)
    if (expected !== undefined && (kept.claude !== expected.claude || keptNoTools !== expected.noTools)) {
      fail(`${file} was sent under another Claude Code version or --no-tools mode; use a new --out`)
    }
    if (seenClaude !== undefined && kept.claude !== seenClaude) {
      fail(`${out} mixes replies sent under ${seenClaude} and ${kept.claude}; compare them in separate folders`)
    }
    if (seenNoTools !== undefined && keptNoTools !== seenNoTools) {
      fail(`${out} mixes replies sent with and without --no-tools; compare them in separate folders`)
    }
    seenClaude = kept.claude
    seenNoTools = keptNoTools
    const priorGuide = armGuides.get(kept.arm)
    if (priorGuide !== undefined && kept.guide !== priorGuide) {
      fail(`${file} was sent under another guide text for arm ${kept.arm}; use a new --out`)
    }
    if (expected?.armHashes.has(kept.arm) === true && kept.guide !== expected.armHashes.get(kept.arm)) {
      fail(`${file} was sent under another guide text or Claude Code version (or --no-tools mode); use a new --out`)
    }
    armGuides.set(kept.arm, kept.guide)
    found.push(kept)
  }
  return found
}

async function run() {
  const chosen = selected(readCases())
  const noTools = values['no-tools'] === true
  const arms = values.arm ?? []
  const specs = armSpecs(guides())
  if (arms.length === 0) fail(`--arm <guide> is required: ${[...specs.keys()].join(', ')}`)
  const unknown = arms.find(arm => !specs.has(arm))
  if (unknown !== undefined) fail(`--arm ${unknown} names no guide; give its text with --guide ${unknown}=<file> or --note ${unknown}=<guide>@<prompt|last>:<file>`)
  const claude = claudeVersion()
  const verified = readVerified()
  const unverified = chosen.find(({ c }) => verified.claude !== claude || !verified.pairs.includes(sendModeOf(c, noTools)))
  if (unverified !== undefined) fail(`no request for ${sendModeOf(unverified.c, noTools)} has been shown to arrive unchanged under ${claude}; run \`verify${noTools ? ' --no-tools' : ''}\` first`)
  const repeats = count('repeats', values.repeats, 2)
  const concurrency = count('concurrency', values.concurrency, 2)
  try {
    lock(out)
  } catch (error) {
    fail(messageOf(error))
  }
  mkdirSync(replies, { recursive: true })
  const armHashes = new Map([...specs].map(([name, spec]) => [name, armHashOf(spec)]))
  const existingBySlot = new Map(readValidatedReplies({ claude, noTools, armHashes }).map(r => [replySlotKey(r.case, r.arm, r.repeat), r]))
  // A case under one arm, with its repeats one after another, is one unit of work for one worker.
  let retriedRefusals = 0
  const units = chosen.flatMap(({ c, index }) => arms.map(arm => ({
    c,
    index,
    arm,
    todo: Array.from({ length: repeats }, (_, r) => r + 1).filter(repeat => {
      const kept = existingBySlot.get(replySlotKey(index, arm, repeat))
      if (kept === undefined) return true
      if (outcomeOf(kept) !== 'failed') return false
      if (isRefusal(kept.text) || isRefusal(kept.error ?? '')) retriedRefusals += 1
      return true
    }),
  })))
    .filter(unit => unit.todo.length > 0)
  if (retriedRefusals > 0) {
    console.error(`warning: resuming ${retriedRefusals} previously safety-refused slot(s); switch account or remove those slots if avoiding repeated safety flags`)
  }
  const bodies = rebuilt(units.map(unit => unit.c))
  const queue = units.values()
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (const { c, index, arm, todo } of queue) {
      const spec = specs.get(arm)!
      const body = armed(bodies.get(c.digest), ownGuide(c), spec.guide, noTools, spec.note)
      for (const repeat of todo) {
        const sent = await send(body, c.effort)
        writeFileAtomic(
          replyFile(index, arm, repeat),
          `${JSON.stringify({ case: index, arm, repeat, guide: armHashOf(spec), claude, ...(noTools && { noTools: true }), ...sent } satisfies Reply, null, 2)}\n`,
        )
        console.log(
          `case ${index}, ${arm}, repeat ${repeat}: ${{ tool: 'asked for a tool', text: 'replied', empty: 'replied with no text', failed: `failed: ${sent.error ?? `exit ${sent.exitCode}`}` }[outcomeOf(sent)]}`,
        )
      }
    }
  }))
}

type SavedGrade = {
  case: number
  arm: string
  repeat: number
  answerSha256: string
  pointsSha256: string
  judge: string
  models: string[]
  labelVerdicts: Label[]
  verdicts: Grade[]
}

function readStoredPoints(file: string, fallbackJudge: string): { judge: string; points: Record<string, string[]> } {
  if (!existsSync(file)) return { judge: fallbackJudge, points: {} }
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof raw !== 'object' || raw === null) return fail(`${file} is malformed`)
  const judge = Reflect.get(raw, 'judge'), map = Reflect.get(raw, 'points')
  if (typeof judge !== 'string' || typeof map !== 'object' || map === null || Array.isArray(map)) return fail(`${file} is malformed`)
  const points: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(map)) points[k] = pointsOf(v)
  return { judge, points }
}

function readSavedGrade(file: string): SavedGrade {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof raw !== 'object' || raw === null) throw new Error(`${file} is malformed`)
  const c = Reflect.get(raw, 'case'), arm = Reflect.get(raw, 'arm'), repeat = Reflect.get(raw, 'repeat')
  const answerSha256 = Reflect.get(raw, 'answerSha256'), pointsSha256 = Reflect.get(raw, 'pointsSha256')
  const judge = Reflect.get(raw, 'judge'), models = stringsOf(Reflect.get(raw, 'models'))
  const rawLabels = Reflect.get(raw, 'labelVerdicts'), rawVerdicts = Reflect.get(raw, 'verdicts')
  if (!Number.isInteger(c) || typeof arm !== 'string' || !Number.isInteger(repeat) || typeof answerSha256 !== 'string' || typeof pointsSha256 !== 'string' || typeof judge !== 'string') {
    throw new Error(`${file} is malformed`)
  }
  if (models === undefined) throw new Error(`${file} is malformed`)
  if (!Array.isArray(rawLabels) || !Array.isArray(rawVerdicts)) throw new Error(`${file} is malformed`)
  const labelVerdicts = labelsOf(rawLabels, rawLabels.length, 'labelVerdicts')
  const verdicts = gradesOf(rawVerdicts, rawVerdicts.length, 'verdicts')
  return { case: Number(c), arm, repeat: Number(repeat), answerSha256, pointsSha256, judge, models, labelVerdicts, verdicts }
}

function readValidatedGrades(expectedJudge?: string): Map<string, SavedGrade> {
  const bySlot = new Map<string, SavedGrade>()
  if (!existsSync(gradesDir)) return bySlot
  let seenJudge = expectedJudge
  for (const name of readdirSync(gradesDir).filter(f => f.endsWith('.json')).sort()) {
    const file = join(gradesDir, name)
    const g = readSavedGrade(file)
    if (seenJudge !== undefined && g.judge !== seenJudge) {
      fail(`${file} was graded by ${g.judge}, not ${seenJudge}`)
    }
    seenJudge = g.judge
    bySlot.set(replySlotKey(g.case, g.arm, g.repeat), g)
  }
  return bySlot
}

function gradeMatchesCurrent(g: SavedGrade, replyText: string, pts: readonly string[] | undefined): boolean {
  if (pts === undefined || g.verdicts.length !== pts.length) return false
  if (g.answerSha256 !== sha256(replyText) || g.labelVerdicts.length !== marked(replyText).longs.length) return false
  return g.pointsSha256 === sha256(JSON.stringify(pts))
}

const gradeFile = (index: number, arm: string, repeat: number) => join(gradesDir, `${replySlotKey(index, arm, repeat)}.json`)

/**
 * Grades text replies in `<out>/replies/` for judged label share (`LABELS`) and blind-reader skim
 * coverage (`POINTS` from the recorded live reply's full text, then `READ` + `CHECK` on each skim).
 */
async function grade() {
  const chosen = selected(readCases())
  const chosenSet = new Set(chosen.map(x => x.index))
  const judge = values.judge ?? 'sonnet'
  const concurrency = count('concurrency', values.concurrency, 4)
  try {
    lock(out)
  } catch (error) {
    fail(messageOf(error))
  }
  const found = readValidatedReplies()
  const textReplies = found.filter(r => outcomeOf(r) === 'text' && chosenSet.has(r.case))
  if (textReplies.length === 0) fail(`${out} holds no text reply for the selected cases`)

  const storedPoints = readStoredPoints(pointsFile, judge)
  if (storedPoints.judge !== judge) fail(`${pointsFile} was extracted with judge ${storedPoints.judge}, not ${judge}; use the same --judge`)
  const existingGrades = readValidatedGrades(judge)

  const neededCases = chosen.filter(({ index }) => textReplies.some(r => r.case === index) && storedPoints.points[String(index)] === undefined)
  const hasPendingGrades = textReplies.some(r => {
    const pts = storedPoints.points[String(r.case)]
    const g = existingGrades.get(replySlotKey(r.case, r.arm, r.repeat))
    return pts === undefined || g === undefined || !gradeMatchesCurrent(g, r.text, pts)
  })
  if (neededCases.length === 0 && !hasPendingGrades) return

  const recordedTexts = new Map<number, string>()
  for (const transcript of new Set(neededCases.map(x => x.c.transcript))) {
    const mine = neededCases.filter(x => x.c.transcript === transcript)
    const textsByLine = assistantTextsAtLines(linesOf(transcript, true), new Set(mine.map(x => x.c.line)))
    for (const { c, index } of mine) {
      const rawText = textsByLine.get(c.line)
      if (rawText === undefined) return fail(`${transcript}, line ${c.line}: recorded reply not found`)
      recordedTexts.set(index, render(rawText, 'all'))
    }
  }

  mkdirSync(gradesDir, { recursive: true })
  await withTempDir('cc-stretch-resend-grade-', async blank => {
    const askJudge = (prompt: string) => askClaude(judge, prompt, { cwd: blank })
    let consecutiveFailures = 0
    try {
      await verifyJudgeControls(judge, askJudge)
    } catch (error) {
      fail(`judge controls failed: ${messageOf(error)}`)
    }

    const pointQueue = neededCases.values()
    await Promise.all(Array.from({ length: concurrency }, async () => {
      for (const { index } of pointQueue) {
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) break
        try {
          const fullText = recordedTexts.get(index) ?? ''
          const ans = await askJudge(POINTS(fullText))
          storedPoints.points[String(index)] = readPoints(ans.text)
          writeFileAtomic(pointsFile, `${JSON.stringify(storedPoints, null, 2)}\n`)
          consecutiveFailures = 0
        } catch (error) {
          consecutiveFailures += 1
          process.exitCode = 1
          console.error(`failed points for case ${index}: ${messageOf(error)}`)
        }
      }
    }))

    const todo = textReplies.filter(r => {
      const pts = storedPoints.points[String(r.case)]
      if (pts === undefined) return false
      const g = existingGrades.get(replySlotKey(r.case, r.arm, r.repeat))
      return g === undefined || !gradeMatchesCurrent(g, r.text, pts)
    })
    const replyQueue = todo.values()
    await Promise.all(Array.from({ length: concurrency }, async () => {
      for (const r of replyQueue) {
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) break
        const pts = storedPoints.points[String(r.case)]
        if (pts === undefined) continue
        try {
          const { skim, longs } = marked(r.text)
          const labelsPromise = longs.some(l => takesLabel(hiddenIn(l)))
            ? askJudge(LABELS(skim, longs)).then(ans => readLabels(ans.text, longs.length))
            : Promise.resolve(longs.map((): Label => 'gist'))
          const checkPromise = (async () => {
            const notes = await askJudge(READ(render(r.text, new Set())))
            const check = await askJudge(CHECK(pts, notes.text))
            return { models: check.models, verdicts: readChecks(check.text, pts.length) }
          })()
          const [labelVerdicts, { models, verdicts }] = await Promise.all([labelsPromise, checkPromise])
          const saved: SavedGrade = {
            case: r.case,
            arm: r.arm,
            repeat: r.repeat,
            answerSha256: sha256(r.text),
            pointsSha256: sha256(JSON.stringify(pts)),
            judge,
            models,
            labelVerdicts,
            verdicts,
          }
          writeFileAtomic(gradeFile(r.case, r.arm, r.repeat), `${JSON.stringify(saved, null, 2)}\n`)
          consecutiveFailures = 0
          console.log(`graded case ${r.case}, ${r.arm}, repeat ${r.repeat}`)
        } catch (error) {
          consecutiveFailures += 1
          process.exitCode = 1
          console.error(`failed grade for case ${r.case}, ${r.arm}, repeat ${r.repeat}: ${messageOf(error)}`)
        }
      }
    }))
    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) console.error(`stopped: ${MAX_CONSECUTIVE_FAILURES} judge calls failed in a row`)
  })
}

function report() {
  const all = readCases()
  const found = readValidatedReplies()
  if (found.length === 0) fail(`${out} holds no reply yet`)
  // Arms in the order guides.ts names them, then any other.
  const sent = new Set(found.map(reply => reply.arm))
  const arms = [...Object.keys(VARIANTS).filter(arm => sent.has(arm)), ...[...sent].filter(arm => !Object.hasOwn(VARIANTS, arm)).sort()]
  // What each text reply did, worked out once (with validated saved judge verdicts attached when present).
  const storedPoints = existsSync(pointsFile) ? readStoredPoints(pointsFile, '') : undefined
  const existingGrades = readValidatedGrades()
  const read = new Map(found.filter(reply => outcomeOf(reply) === 'text').map(reply => {
    const pts = storedPoints?.points[String(reply.case)]
    const g = existingGrades.get(replySlotKey(reply.case, reply.arm, reply.repeat))
    const matching = g !== undefined && gradeMatchesCurrent(g, reply.text, pts) ? g : undefined
    return [reply, {
      counts: counted(String(reply.case), reply.text, undefined, matching?.labelVerdicts),
      closing: closingOf(reply.text),
      grade: matching,
    }] as const
  }))
  const texts = (mine: Reply[]) => mine.flatMap(reply => read.get(reply) ?? [])
  const mean = (numbers: number[]) => (numbers.length === 0 ? 'n/a' : String(Math.round(sum(numbers) / numbers.length)))
  const pct = (numbers: number[]) => (numbers.length === 0 ? 'n/a' : `${Math.round((100 * sum(numbers)) / numbers.length)}%`)
  const hasGrades = [...read.values()].some(r => r.grade !== undefined)
  const replyCredit = (r: NonNullable<ReturnType<typeof read.get>>, slice?: number) => {
    const vs = slice === undefined ? (r.grade?.verdicts ?? []) : (r.grade?.verdicts ?? []).slice(0, slice)
    return sum(vs.map(gradeCredit)) / Math.max(1, vs.length)
  }
  const gradedRatio = (mine: Reply[], slice?: number) => {
    const list = texts(mine)
    if (list.length === 0) return 'n/a'
    if (list.some(r => r.grade === undefined)) return 'ungraded'
    return pct(list.map(r => replyCredit(r, slice)))
  }
  const labelCell = (mine: Reply[]) => {
    if (texts(mine).some(r => r.grade === undefined)) return 'ungraded'
    const { hits, of } = totalOf(texts(mine).map(reply => LABEL.tally(reply.counts)))
    return of === 0 ? 'none' : `${hits} of ${of} (${Math.round((100 * hits) / of)}%)`
  }
  type Row = [string, (mine: Reply[]) => string | number]
  const rows: Row[] = [
    ['requests sent', mine => mine.length],
    ['asked for a tool', mine => mine.filter(reply => outcomeOf(reply) === 'tool').length],
    ['replied with no text', mine => mine.filter(reply => outcomeOf(reply) === 'empty').length],
    ['failed', mine => mine.filter(reply => outcomeOf(reply) === 'failed').length],
    ['replied', mine => texts(mine).length],
    ...Object.entries(CLOSING).map(([closing, { label }]): Row => [label, mine => texts(mine).filter(reply => reply.closing === closing).length]),
    ...FAILURES.map((failure): Row => [failure.name, mine => {
      const { hits, of } = totalOf(texts(mine).map(reply => failure.tally(reply.counts)))
      return `${hits} of ${of}`
    }]),
    ...(hasGrades
      ? ([
          [LABEL.name, labelCell],
          ['skim carries top-3 must-know points', mine => gradedRatio(mine, 3)],
          ['skim carries all must-know points', mine => gradedRatio(mine)],
        ] satisfies Row[])
      : []),
    ['words closed / open, a reply', mine => `${mean(texts(mine).map(reply => reply.counts.skim))} / ${mean(texts(mine).map(reply => reply.counts.full))}`],
  ]
  console.log(`${all.length} cases, ${found.length} requests sent under ${[...new Set(found.map(reply => reply.claude))].join(' and ')}\n\n| | ${arms.join(' | ')} |\n|${'---|'.repeat(arms.length + 1)}`)
  for (const [name, cell] of rows) console.log(`| ${name} | ${arms.map(arm => cell(found.filter(reply => reply.arm === arm))).join(' | ')} |`)
  // Paired case subset: cases where every arm answered in text at least once, weighting each paired case equally across surviving repeats.
  if (arms.length > 1) {
    const attemptedCount = all.filter((_, i) => found.some(r => r.case === i)).length
    const pairedCases = [...new Set(all.map((_, i) => i).filter(i => arms.every(arm => found.some(r => r.case === i && r.arm === arm && outcomeOf(r) === 'text'))))]
    const pairCounts = pairedCases.flatMap(c => arms.map(arm => texts(found.filter(r => r.arm === arm && r.case === c)).length))
    const hasUnevenRepeats = new Set(pairCounts).size > 1
    if (pairedCases.length > 0 && (pairedCases.length < attemptedCount || hasUnevenRepeats)) {
      console.log(`\nPaired subset (${pairedCases.length} cases where every arm answered in text, each case weighted equally):`)
      for (const arm of arms) {
        const byCase = pairedCases.map(c => texts(found.filter(r => r.arm === arm && r.case === c)))
        const subTexts = byCase.flat()
        const multiRepeatArm = subTexts.length > pairedCases.length
        const caseMeans = (fn: (r: (typeof subTexts)[number]) => number) => byCase.map(list => sum(list.map(fn)) / list.length)
        const weightedShare = (
          casePart: number,
          caseWhole: number,
          rawPart: number,
          rawWhole: number,
          empty: string,
          unit: string,
        ) => {
          if (caseWhole === 0) return empty
          const weightedPct = Math.round((100 * casePart) / caseWhole)
          return multiRepeatArm ? `${weightedPct}% case-weighted (${rawPart} of ${rawWhole} ${unit})` : `${rawPart} of ${rawWhole} (${weightedPct}%)`
        }
        const closingSummary = weightedShare(
          sum(caseMeans(r => (r.closing === 'dropped' ? 1 : 0))),
          sum(caseMeans(r => (isInStretch(r.closing) ? 1 : 0))),
          subTexts.filter(r => r.closing === 'dropped').length,
          subTexts.filter(r => isInStretch(r.closing)).length,
          '0 of 0',
          'replies',
        )
        const ungraded = byCase.some(list => list.some(r => r.grade === undefined))
        const rawLabel = totalOf(subTexts.map(r => LABEL.tally(r.counts)))
        const pairedLabels = ungraded
          ? 'ungraded'
          : weightedShare(
              sum(caseMeans(r => LABEL.tally(r.counts).hits)),
              sum(caseMeans(r => LABEL.tally(r.counts).of)),
              rawLabel.hits,
              rawLabel.of,
              'none',
              'links',
            )
        const top3 = ungraded ? 'ungraded' : pct(caseMeans(r => replyCredit(r, 3)))
        console.log(
          `- ${arm}: ${subTexts.length} text replies; closing gist dropped ${closingSummary}; words closed / open ${mean(caseMeans(r => r.counts.skim))} / ${mean(caseMeans(r => r.counts.full))}${hasGrades ? `; labels ${pairedLabels}; top-3 points ${top3}` : ''}`,
        )
      }
    }
  }
  console.log(`\nBy case: its model, the guide its session ran under and what became of the recorded reply's closing block; then, per arm, each reply in order (t asked for a tool, e replied with no text, x failed, ${Object.values(CLOSING).map(({ code, label }) => `${code} ${label}`).join(', ')})\n`)
  all.forEach((c, index) => {
    const mine = found.filter(reply => reply.case === index).sort((a, b) => a.repeat - b.repeat)
    if (mine.length === 0) return
    const cell = (arm: string) => mine.filter(reply => reply.arm === arm).map(reply => {
      const closing = read.get(reply)?.closing
      if (closing !== undefined) return CLOSING[closing].code
      const outKind = outcomeOf(reply)
      return outKind === 'tool' ? 't' : outKind === 'empty' ? 'e' : 'x'
    }).join('')
    console.log(`- case ${index} (${c.model}, ${c.guide}, ${CLOSING[c.closing].code}): ${arms.map(arm => `${arm} ${cell(arm) || '-'}`).join(' | ')}`)
  })
}

// `command` is one of FLAGS's keys by now.
const COMMANDS = { cases, verify, run, grade, report }
await COMMANDS[command as keyof typeof COMMANDS]()

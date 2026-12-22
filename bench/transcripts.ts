// Reads Claude Code session transcripts (the JSONL files under ~/.claude/projects, as written by
// Claude Code 2.1.29x to 2.1.334) into turns: the person's prompt, the reply they read, the request
// that wrote it (its system prompt, model and the context tokens it read) where the transcript
// records it, and the reading note cc-stretch attached to their next prompt, if any. `turnsOf` gives
// the turns; `sessionOf` gives them with each system prompt their requests carried.
import { closeSync, existsSync, openSync, readdirSync, readSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { GUIDE, REMINDER_PREFIX } from '../hooks/guide.ts'
import { openedShortsOf } from './opened.ts'

/** The guide's heading, which a system prompt holds when cc-stretch added the guide to it. */
export const GUIDE_HEADING = GUIDE.slice(0, GUIDE.indexOf('\n'))

export type Turn = {
  session: string
  index: number
  prompt: string
  /** The text after the turn's last tool call: what the person reads as the answer. */
  reply: string
  /** When the user prompt that opened this turn was recorded, as the transcript stamps it. */
  promptAt?: string
  /** When the reply's last text was written, as the transcript stamps it. */
  at?: string
  /**
   * Whether the request that wrote the reply carried the guide in its system prompt, and the tokens
   * that request read as context. Claude Code 2.1.300 to 2.1.334 record both; undefined where the
   * transcript does not.
   */
  guided?: boolean
  context?: number
  /** The hash `Session.systems` holds that request's system prompt under, and the model it asked for; undefined where the transcript does not record the request. */
  shapeHash?: string
  model?: string
  /**
   * Short forms the reader opened, from the note on the next prompt, beside the names it gives stretches
   * with no words of their own (bench/opened.ts); undefined when there was none.
   */
  opened?: Set<string>
  /** Whether this turn's prompt carried a long-context stretchtext reminder in `hook_additional_context`. */
  reminded?: boolean
}

type Block = { type?: string; text?: string }
type Usage = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
type Row = {
  type?: string
  isMeta?: boolean
  timestamp?: string
  /** Set on newer transcripts: `human` for a prompt the person typed. */
  origin?: { kind?: string }
  message?: { role?: string; content?: string | Block[]; usage?: Usage }
  attachment?: { type?: string; content?: unknown }
  /**
   * As of Claude Code 2.1.322: an `api-request` row holds the request's `id`, the `shapeHash` of its
   * system prompt and, in `params`, what it asked for; an `api-request-shape` row holds that system
   * prompt under the same hash; and an assistant row names its request by id in `requestRef`.
   */
  id?: string
  requestRef?: string
  shapeHash?: string
  shape?: { system?: Block[] }
  params?: { model?: string }
}

/** A transcript's turns, and each system prompt its requests carried, by the hash a turn names it by. */
export type Session = { turns: Turn[]; systems: Map<string, string> }

/** How an `api-request-blob` row starts, as of Claude Code 2.1.322: one message of a request, most of a recent transcript's bytes, and nothing a turn is read from. */
const BLOB = Buffer.from('{"type":"api-request-blob"')

/**
 * A file's lines, one at a time, without the rows that hold a request's messages unless `withBodies`.
 * The file is never held whole: a long session's transcript runs past the longest string node can make
 * (536 MB as of Node 24.14.0).
 */
export function* linesOf(path: string, withBodies = false): Generator<string> {
  const fd = openSync(path, 'r')
  try {
    const chunk = Buffer.alloc(1 << 20)
    let held: Buffer[] = []
    const lineOf = (last: Buffer) => {
      const line = held.length === 0 ? last : Buffer.concat([...held, last])
      held = []
      return line.length === 0 || (!withBodies && line.subarray(0, BLOB.length).equals(BLOB)) ? undefined : line.toString('utf8')
    }
    for (let size = readSync(fd, chunk, 0, chunk.length, null); size > 0; size = readSync(fd, chunk, 0, chunk.length, null)) {
      const read = chunk.subarray(0, size)
      let start = 0
      for (let end = read.indexOf(10); end !== -1; end = read.indexOf(10, start)) {
        const line = lineOf(read.subarray(start, end))
        if (line !== undefined) yield line
        start = end + 1
      }
      // The next read overwrites the chunk, so what is left of it is copied.
      if (start < size) held.push(Buffer.from(read.subarray(start)))
    }
    const line = lineOf(Buffer.alloc(0))
    if (line !== undefined) yield line
  } finally {
    closeSync(fd)
  }
}

const textOf = (content: string | Block[] | undefined) =>
  typeof content === 'string' ? content : (content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('\n')

/**
 * A prompt the person typed. Newer transcripts say so in `origin`; older ones are judged by
 * content: not a tool result, a reminder, a command's echo, a skill's text or a notification.
 */
function isPrompt(row: Row): boolean {
  if (row.type !== 'user' || row.isMeta || row.message?.role !== 'user') return false
  if (row.origin !== undefined) return row.origin.kind === 'human'
  const content = row.message.content
  if (Array.isArray(content) && content.some(b => b.type === 'tool_result')) return false
  const text = textOf(content).trim()
  return text !== '' && !/^(<|Base directory for this skill|\[Image|Caveat:|This session is being continued)/.test(text)
}

export const turnsOf = (path: string): Turn[] => sessionOf(path).turns

export function sessionOf(path: string): Session {
  const session = path.split('/').pop()?.replace('.jsonl', '') ?? path
  const turns: Turn[] = []
  // Each system prompt, and whether it holds the guide, by its hash; and what each request asked for, by its id.
  const systems = new Map<string, string>()
  const guidedShapes = new Map<string, boolean>()
  const requests = new Map<string, { shapeHash: string; model?: string }>()
  let current: { prompt: string; promptAt?: string; texts: string[]; request?: string; context?: number; at?: string; reminded?: boolean } | null = null
  const close = () => {
    if (current && current.texts.length > 0) {
      const request = requests.get(current.request ?? '')
      const guided = request === undefined ? undefined : guidedShapes.get(request.shapeHash)
      turns.push({
        session, index: turns.length, prompt: current.prompt, reply: current.texts.join('\n\n').trim(),
        ...(current.promptAt !== undefined && { promptAt: current.promptAt }),
        at: current.at, guided, context: current.context,
        ...(current.reminded === true && { reminded: true }),
        ...(request !== undefined && guided !== undefined && { shapeHash: request.shapeHash, model: request.model }),
      })
    }
  }
  // A line that is no JSON is the last one of a session still being written; anywhere else the file is not a transcript.
  let cut = false
  for (const line of linesOf(path)) {
    if (cut) throw new Error(`${path}: a line before the last is not JSON`)
    let row: Row
    try {
      row = JSON.parse(line) as Row
    } catch {
      cut = true
      continue
    }
    if (row.type === 'api-request-shape' && row.shapeHash !== undefined) {
      const system = (row.shape?.system ?? []).map(block => block.text ?? '').join('\n')
      systems.set(row.shapeHash, system)
      guidedShapes.set(row.shapeHash, system.includes(GUIDE_HEADING))
      continue
    }
    if (row.type === 'api-request' && row.id !== undefined && row.shapeHash !== undefined) {
      requests.set(row.id, { shapeHash: row.shapeHash, model: row.params?.model })
      continue
    }
    if (isPrompt(row)) {
      close()
      current = { prompt: textOf(row.message?.content).trim(), promptAt: row.timestamp, texts: [] }
      continue
    }
    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const note = JSON.stringify(row.attachment.content)
      const last = turns.at(-1)
      if (note.includes('Stretchtext:') && last !== undefined) {
        const text = JSON.parse(`"${/Stretchtext:[^"\\]*(?:\\.[^"\\]*)*/.exec(note)?.[0] ?? ''}"`) as string
        last.opened = openedShortsOf(last.reply, text)
      }
      if (current !== null && note.includes(REMINDER_PREFIX)) current.reminded = true
      continue
    }
    if (!current || row.type !== 'assistant') continue
    const content = row.message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      // A tool call starts the reply over: only the text after the last one is the answer.
      if (block.type === 'tool_use') current.texts = []
      else if (block.type === 'text' && (block.text ?? '').trim() !== '') {
        current.texts.push(block.text ?? '')
        current.request = row.requestRef
        current.at = row.timestamp
        const usage = row.message?.usage
        current.context = usage && (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
      }
    }
  }
  close()
  return { turns, systems }
}

export type Slot = { project: string; session: string; turn: number }
export const slotKey = (r: Slot): string => `${r.project}#${r.session}#${r.turn}`

export function readSlot(line: string): Slot {
  const raw: unknown = JSON.parse(line)
  if (typeof raw !== 'object' || raw === null) throw new Error('--slots row is not an object')
  const project = Reflect.get(raw, 'project'), session = Reflect.get(raw, 'session'), turn = Reflect.get(raw, 'turn')
  if (typeof project !== 'string' || typeof session !== 'string' || !Number.isInteger(turn)) {
    throw new Error('--slots row wants string project, string session, and integer turn')
  }
  return { project, session, turn: Number(turn) }
}

/** Discovers transcript `projects` roots: `[explicit]` when passed, otherwise `$CLAUDE_CONFIG_DIR/projects` and `~/.claude.../projects`. */
export function projectsRoots(explicit?: string): string[] {
  if (explicit !== undefined) return [explicit]
  const home = homedir()
  const candidates: string[] = []
  if (process.env.CLAUDE_CONFIG_DIR !== undefined) candidates.push(join(process.env.CLAUDE_CONFIG_DIR, 'projects'))
  candidates.push(join(home, '.claude', 'projects'))
  try {
    for (const entry of readdirSync(home).sort()) {
      if (/^\.claude[-0-9a-z_]+$/i.test(entry)) candidates.push(join(home, entry, 'projects'))
    }
  } catch {}
  return [...new Set(candidates)]
}

/** Memoized lookup of `(project, session, turn)` across one or more profile `projects` roots. */
export function turnLookup(roots: readonly string[], swallowErrors = false): (project?: string, session?: string, turnIndex?: number) => Turn | undefined {
  const cache = new Map<string, Turn[] | null>()
  return (project, session, turnIndex) => {
    if (project === undefined || session === undefined || turnIndex === undefined) return undefined
    const key = `${project}#${session}`
    if (!cache.has(key)) {
      let loaded: Turn[] | null = null
      let lastError: unknown
      for (const root of roots) {
        const candidate = join(root, project, `${session}.jsonl`)
        if (existsSync(candidate)) {
          try {
            loaded = turnsOf(candidate)
            lastError = undefined
            break
          } catch (error) {
            lastError = error
          }
        }
      }
      if (lastError !== undefined && !swallowErrors) throw lastError
      if (loaded === null && roots.length === 1 && !swallowErrors) {
        loaded = turnsOf(join(roots[0] ?? '', project, `${session}.jsonl`))
      }
      cache.set(key, loaded)
    }
    return cache.get(key)?.find(t => t.index === turnIndex)
  }
}

/** Deterministic Fisher-Yates shuffle + slice using the bench's LCG (`1664525`, `1013904223`). */
export function sampleSeeded<T>(items: readonly T[], seed: number, limit: number): T[] {
  let state = seed
  const pick = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const shuffled = [...items]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(pick() * (i + 1))
    const a = shuffled[i], b = shuffled[j]
    if (a !== undefined && b !== undefined) [shuffled[i], shuffled[j]] = [b, a]
  }
  return shuffled.slice(0, limit)
}

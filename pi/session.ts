// Which entries of a pi session are replies holding stretches, which texts are uniquely owned by
// custom stretch entries, and which replies the model has been told about. The session branch is
// the only record: nothing here is kept between calls.

/** The entry that draws a reply holding stretches. Its data is `ReplyData`. */
export const REPLY = 'stretch-reply'
/** The hidden message that tells the model which stretches the reader opened. */
export const NOTE = 'stretch-note'

export type ReplyData = { text: string }

export type MessagePart = {
  type: string
  text?: string
  thinking?: string
}

/** As much of a pi session entry as is read here. */
export type Entry = {
  type: string
  id: string
  customType?: string
  message?: { role: string; content?: readonly MessagePart[] }
  data?: unknown
}

export type ReplyEntry = Entry & { data: ReplyData }

export function isReply(entry: Entry): entry is ReplyEntry {
  if (entry.type !== 'custom' || entry.customType !== REPLY || typeof entry.data !== 'object' || entry.data === null) return false
  return 'text' in entry.data && typeof entry.data.text === 'string'
}

const isPrompt = (entry: Entry) => entry.type === 'message' && entry.message?.role === 'user'
const isAssistant = (entry: Entry) => entry.type === 'message' && entry.message?.role === 'assistant'
const isNote = (entry: Entry) => entry.type === 'custom_message' && entry.customType === NOTE

/**
 * The text parts of an assistant message when every visible part (`text` or non-empty `thinking`)
 * is an openable stretch text part; undefined for mixed replies that must stay in Pi's native
 * renderer so custom entries appended before persistence (as of pi 0.87.1) do not reorder parts.
 */
export function ownableTextParts(parts: readonly MessagePart[], isOpenableText: (text: string) => boolean): string[] | undefined {
  const texts: string[] = []
  for (const part of parts) {
    if (part.type === 'text') {
      if (typeof part.text !== 'string' || part.text.trim() === '') continue
      if (!isOpenableText(part.text)) return undefined
      texts.push(part.text)
    } else if (part.type === 'thinking') {
      if (typeof part.thinking === 'string' && part.thinking.trim() !== '') return undefined
    }
  }
  return texts.length > 0 ? texts : undefined
}

/**
 * Pairs each custom `stretch-reply` sequence strictly with the immediately following ownable
 * `assistant` message on the same turn (matching pi 0.87.1, where `message_end` appends custom
 * entries right before persisting the assistant message). Applies the same `ownableTextParts`
 * check as live `message_end`, so mixed replies persisted by older builds stay in Pi's native
 * renderer in source order. Orphan or misordered custom entries and any multi-part message sharing
 * an unowned text are placed in `unowned` so Pi keeps rendering whole messages natively.
 */
export function ownershipOf(
  branch: readonly Entry[],
  isOpenableText: (text: string) => boolean,
): { owned: Set<string>; unowned: Set<string> } {
  const unowned = new Set<string>()
  const pairedMessages: string[][] = []
  let pendingReplies: string[] = []
  const dropPending = () => {
    for (const key of pendingReplies) unowned.add(key)
    pendingReplies = []
  }

  for (const entry of branch) {
    if (isReply(entry)) {
      pendingReplies.push(entry.data.text.trim())
      continue
    }
    if (isAssistant(entry)) {
      const content = Array.isArray(entry.message?.content) ? entry.message.content : []
      const ownable = ownableTextParts(content, isOpenableText)?.map(text => text.trim())
      if (
        ownable !== undefined &&
        pendingReplies.length === ownable.length &&
        ownable.every((key, index) => pendingReplies[index] === key)
      ) {
        pairedMessages.push(ownable)
        pendingReplies = []
      } else {
        for (const part of content) {
          if (part.type === 'text' && typeof part.text === 'string' && isOpenableText(part.text)) {
            unowned.add(part.text.trim())
          }
        }
        dropPending()
      }
      continue
    }
    if (isPrompt(entry)) dropPending()
  }
  dropPending()

  let changed = true
  while (changed) {
    changed = false
    for (const keys of pairedMessages) {
      if (!keys.some(key => unowned.has(key))) continue
      for (const key of keys) {
        if (!unowned.has(key)) {
          unowned.add(key)
          changed = true
        }
      }
    }
  }

  const owned = new Set<string>()
  for (const keys of pairedMessages) {
    for (const key of keys) {
      if (!unowned.has(key)) owned.add(key)
    }
  }
  return { owned, unowned }
}

type Turn = { replies: ReplyEntry[]; hasAssistant: boolean }

/**
 * The stretch replies written after each prompt of `branch`, oldest prompt first, and whether an
 * assistant reply occurred in that turn. A note reports every reply before it, so those are cleared.
 */
function unreportedByTurn(branch: readonly Entry[]): Turn[] {
  const turns: Turn[] = [{ replies: [], hasAssistant: false }]
  for (const entry of branch) {
    if (isPrompt(entry)) turns.push({ replies: [], hasAssistant: false })
    else if (isNote(entry)) {
      for (const turn of turns) turn.replies.length = 0
    } else if (isAssistant(entry)) {
      const current = turns.at(-1)
      if (current !== undefined) current.hasAssistant = true
    } else if (isReply(entry)) {
      turns.at(-1)?.replies.push(entry)
    }
  }

  return turns
}

/**
 * The stretch replies the model has not been told about, read as a prompt starts a run. Pi may
 * append the newly submitted user prompt before or after `before_agent_start` (after as of pi
 * 0.87.1), so fall back to the previous turn only when the latest group is an empty prompt with no
 * assistant reply yet.
 */
export function unreportedReplies(branch: readonly Entry[]): ReplyEntry[] {
  const turns = unreportedByTurn(branch)
  const last = turns.at(-1)
  if (last === undefined) return []
  if (last.replies.length > 0) return last.replies

  return last.hasAssistant ? [] : (turns.at(-2)?.replies ?? [])
}

/** The stretch replies of the newest turn that has any, reported or not. */
export function newestReplies(branch: readonly Entry[]): ReplyEntry[] {
  const turns = unreportedByTurn(branch.filter(entry => !isNote(entry)))

  return turns.findLast(turn => turn.replies.length > 0)?.replies ?? []
}

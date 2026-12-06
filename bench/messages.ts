// Multi-turn wire conversations for `ab.ts`: builds the exact `messages` array and `<system-reminder>`
// Stretchtext reading notes that `hooks/register.tsx` and Claude Code 2.1.334 send on the wire, using
// `namesOf` and `openedOf` from `hooks/layout.ts` directly so lone-period lead-in names and click
// order match live sessions. Loaded under Bun (`ab.ts` and `claude plugin test`).
import { namesOf, openedOf } from '../hooks/layout.ts'
import type { OpenedStretch } from '../hooks/layout.ts'
import { isLinkable, paragraphsOf, parse, stretches } from '../hooks/parse.ts'
import { ANSWER, askedQuestion } from './grading.ts'
import type { Task } from './tasks.ts'

export type WireMessage = { role: 'user' | 'assistant'; content: { type: 'text'; text: string }[] }

/**
 * Builds the reading note `hooks/register.tsx` attaches to the next prompt after `reply`, given the
 * stretch names or short forms `openedNames` the reader clicked in click order (`[]` when no click
 * was recorded; undefined attaches no note).
 */
export function readingNoteFor(reply: string, openedNames?: readonly string[]): string | undefined {
  if (openedNames === undefined) return undefined
  const written = paragraphsOf(reply)
    .filter(paragraph => paragraph.hasStretch)
    .flatMap(({ text }) => {
      const parts = parse(text)
      const names = namesOf(parts)
      return stretches(parts)
        .filter(isLinkable)
        .map(stretch => ({ stretch, opened: openedOf(stretch, names) }))
    })
  if (written.length === 0) {
    if (openedNames.length > 0) {
      throw new Error(`readingNoteFor: reply holds no linkable stretch, cannot open ${JSON.stringify(openedNames[0])}`)
    }
    return undefined
  }
  const opened: OpenedStretch[] = []
  for (const raw of openedNames) {
    const target = raw.trim()
    const match = written.find(({ stretch, opened: item }) =>
      (item.name === target || stretch.short.trim() === target) &&
      !opened.some(was => was.source === item.source && was.name === item.name),
    )
    if (match !== undefined) opened.push(match.opened)
    else if (!written.some(({ stretch, opened: item }) => item.name === target || stretch.short.trim() === target)) {
      throw new Error(`readingNoteFor: no linkable stretch matches ${JSON.stringify(target)}; available: ${written.map(w => JSON.stringify(w.opened.name)).join(', ')}`)
    }
  }
  const unopened = written
    .map(w => w.opened)
    .filter(item => !opened.some(was => was.source === item.source && was.name === item.name))
  const quote = (list: OpenedStretch[]) => list.map(s => `"${s.name}"`).join(', ')
  return opened.length > 0
    ? `Stretchtext: since your last reply the reader opened ${quote(opened)}.${unopened.length > 0 ? ` They did not open ${quote(unopened)}.` : ''}`
    : 'Stretchtext: no click on a stretch of your last reply was recorded. The reader may have read only the short forms; where clicks do not reach the plugin (the classic renderer, apps other than the terminal and the Claude desktop app), every stretch was drawn open.'
}

/**
 * For a multi-turn task (`task.turns`), the full `messages` list Claude Code 2.1.334 sends on the
 * wire when `CLAUDE_CODE_EXTRA_BODY` sets `{ messages }`, with each turn's Stretchtext reading note
 * attached as `<system-reminder>` on the user message that follows it. Undefined for a single-turn task.
 */
export function MESSAGES(task: Task): WireMessage[] | undefined {
  if (task.kind === 'rewrite' || task.turns === undefined || task.turns.length === 0) return undefined
  const messages: WireMessage[] = []
  let pendingNote: string | undefined
  const pushUser = (text: string) => {
    const content: { type: 'text'; text: string }[] = []
    if (pendingNote !== undefined) {
      // As recorded in api-request-blob rows from Claude Code 2.1.318 to 2.1.334, prompt.submit context
      // carries this hook prefix and a trailing newline inside the <system-reminder> block.
      content.push({ type: 'text', text: `<system-reminder>\nprompt.submit hook additional context: ${pendingNote}\n</system-reminder>\n` })
      pendingNote = undefined
    }
    content.push({ type: 'text', text })
    messages.push({ role: 'user', content })
  }
  task.turns.forEach((turn, i) => {
    // Standing closing instructions ride on the first prompt of the session, as in a real session.
    pushUser(askedQuestion(turn.question, turn.evidence, i === 0 ? task.closing : undefined))
    messages.push({ role: 'assistant', content: [{ type: 'text', text: turn.reply }] })
    pendingNote = readingNoteFor(turn.reply, turn.opened)
  })
  pushUser(askedQuestion(task.question, task.evidence))
  return messages
}

/** Renders the full writer input of `task` for `comparison.html`, including prior turns and reading notes when present. */
export function promptForComparison(task: Task): string {
  const messages = MESSAGES(task)
  if (messages === undefined) return ANSWER(task)
  return messages
    .map((m, i) => `[turn ${Math.floor(i / 2) + 1} · ${m.role}]\n${m.content.map(block => block.text).join('\n\n')}`)
    .join('\n\n---\n\n')
}

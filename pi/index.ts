// cc-stretch for pi (checked against @earendil-works/pi-coding-agent 0.87.1). A reply's
// `{{short|long}}` stretches are drawn closed in the TUI, and a paragraph holding one opens in
// place on a click or with /stretch. The model receives the shared GUIDE as a named system-prompt
// section (when the prompt does not already carry stretch rules) and a hidden reading note before
// the next turn naming which stretches the reader opened.

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { GUIDE } from '../hooks/guide.ts'
import { drawPlain, hasOpenable, noteOf, ReplyState } from './blocks.ts'
import { replyComponent } from './reply.ts'
import { type Entry, isReply, newestReplies, NOTE, REPLY, type ReplyData, type ReplyEntry, unreportedReplies } from './session.ts'

const ACTIONS = ['open', 'close', 'on', 'off', 'status'] as const
const SECTION_NAME = 'stretchtext'

export default function (pi: ExtensionAPI) {
  /** What stands open in each reply, by the id of the entry that draws it. Lost when pi restarts. */
  const states = new Map<string, ReplyState>()
  /**
   * The text of each reply an entry draws, so the transformer leaves that reply's own text blank.
   * Trimmed, because pi trims a reply's text before it reaches the transformer.
   */
  const drawnByEntry = new Set<string>()
  let enabled = true
  const markDrawn = (reply: string) => drawnByEntry.add(reply.trim())

  const stateOf = (entry: ReplyEntry): ReplyState => {
    const known = states.get(entry.id)
    if (known !== undefined) return known
    const state = new ReplyState(entry.data.text)
    states.set(entry.id, state)

    return state
  }

  const branchOf = (ctx: ExtensionContext) => ctx.sessionManager.getBranch() as readonly Entry[]

  // Single-argument registration checks `messageType` inside context (compatible with pi 0.87.1).
  pi.registerMarkdownTransformer((markdown, context) => {
    if (context.messageType !== 'assistant' || !markdown.includes('{{')) return markdown
    if (!enabled) return drawPlain(markdown, true)
    if (context.isStreaming) return drawPlain(markdown, false)

    // A finished reply no entry draws has nothing to click, so every stretch is drawn open.
    return drawnByEntry.has(markdown.trim()) ? '' : drawPlain(markdown, true)
  })

  pi.registerEntryRenderer<ReplyData>(REPLY, entry => (enabled && isReply(entry) ? replyComponent(stateOf(entry), () => enabled) : undefined))

  pi.on('session_start', (_event, ctx) => {
    states.clear()
    drawnByEntry.clear()
    for (const entry of ctx.sessionManager.getEntries() as readonly Entry[]) if (isReply(entry)) markDrawn(entry.data.text)
  })

  pi.on('session_shutdown', () => {
    states.clear()
    drawnByEntry.clear()
  })

  pi.on('message_end', (event, ctx) => {
    // Only the terminal UI draws interactive entries; elsewhere the reply is left as the model wrote it.
    if (!enabled || ctx.mode !== 'tui' || event.message.role !== 'assistant') return
    for (const part of event.message.content) {
      if (part.type !== 'text' || !hasOpenable(part.text)) continue
      markDrawn(part.text)
      pi.appendEntry<ReplyData>(REPLY, { text: part.text })
    }
  })

  pi.on('before_agent_start', (event, ctx) => {
    // pi 0.87.1 fires before_agent_start without `messageType` (user turns only); newer builds may carry it.
    if ('messageType' in event && event.messageType !== undefined && event.messageType !== 'user') return
    const sections = event.systemPromptOptions?.sections
    if (sections !== undefined) {
      if (enabled && ctx.mode === 'tui' && !event.systemPrompt.includes('{{short|long}}')) sections[SECTION_NAME] = GUIDE
      else delete sections[SECTION_NAME]
    }
    if (!enabled) return

    const replies = unreportedReplies([...branchOf(ctx)]).map(stateOf)
    const note = noteOf(
      replies.flatMap(reply => reply.opened()),
      replies.flatMap(reply => reply.unopened()),
    )
    if (note === undefined) return

    return { message: { customType: NOTE, content: note, display: false } }
  })

  pi.registerCommand('stretch', {
    description: 'Toggle stretchtext or open/close the newest reply: /stretch [open|close|on|off|status]',
    // Null once an action is typed in full: pi's Enter then runs the command, not the completion.
    getArgumentCompletions: prefix => {
      const typed = prefix.trim()
      const matches = ACTIONS.filter(action => action.startsWith(typed) && action !== typed)

      return matches.length > 0 ? matches.map(action => ({ value: action, label: action })) : null
    },
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase()
      if (action === 'on' || action === 'off') {
        enabled = action === 'on'
        ctx.ui.notify(enabled ? 'Stretchtext on for this session.' : 'Stretchtext off: replies show open until turned back on.', 'info')
        return
      }
      const replies = newestReplies([...branchOf(ctx)]).map(stateOf)
      if (action === 'status') {
        const stretchCount = replies.reduce((sum, reply) => sum + reply.opened().length + reply.unopened().length, 0)
        ctx.ui.notify(`Stretchtext is ${enabled ? 'on' : 'off'} (${stretchCount} stretch(es) in the newest stretched turn).`, 'info')
        return
      }
      if (action !== '' && action !== 'open' && action !== 'close') {
        ctx.ui.notify('Usage: /stretch [open|close|on|off|status]', 'error')
        return
      }
      if (replies.length === 0) {
        ctx.ui.notify('No reply in this session has a stretch to open.', 'info')
        return
      }
      // With no action named, open everything unless everything is already open.
      const isOpening = action === '' ? !replies.every(reply => reply.isAllOpen()) : action === 'open'
      for (const reply of replies) reply.setAll(isOpening)
      ctx.ui.notify(isOpening ? 'Opened every stretch of the newest reply.' : 'Closed every stretch of the newest reply.', 'info')
    },
  })
}

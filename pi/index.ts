// cc-stretch for pi (checked against @earendil-works/pi-coding-agent 0.87.1). A reply's
// `{{short|long}}` stretches are drawn closed in the TUI, and a paragraph holding one opens in
// place on a click or with /stretch. The model receives the shared GUIDE as a named system-prompt
// section (when the prompt does not already carry stretch rules) and a hidden reading note before
// the next turn naming which stretches the reader opened.

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { GUIDE } from '../hooks/guide.ts'
import { drawPlain, hasOpenable, noteOf, ReplyState } from './blocks.ts'
import { replyComponent } from './reply.ts'
import { type Entry, isReply, newestReplies, NOTE, ownableTextParts, ownershipOf, REPLY, type ReplyData, type ReplyEntry, unreportedReplies } from './session.ts'

const ACTIONS = ['open', 'close', 'on', 'off', 'status'] as const
const SECTION_NAME = 'stretchtext'

export default function (pi: ExtensionAPI) {
  /** What stands open in each reply, by the id of the entry that draws it. Lost when pi restarts. */
  const states = new Map<string, ReplyState>()
  /**
   * Trimmed texts where every assistant occurrence on the active branch has a paired custom
   * `stretch-reply` entry (`owned`), versus texts with at least one unowned occurrence (`unowned`).
   * Because pi 0.87.1's markdown transformer receives only the text string, only unambiguously
   * owned texts are suppressed in native rendering (in both enabled and disabled modes).
   */
  let owned = new Set<string>()
  let unowned = new Set<string>()
  /** True once ownership has been reconciled for the current session load (or first message_end). */
  let isReconciled = false
  /** Width where each mounted entry last rendered while owned, preserved across Ctrl+O rebuilds. */
  const lastOwnedWidths = new Map<string, number>()
  let enabled = true

  const isOwnedText = (text: string) => {
    const key = text.trim()
    return owned.has(key) && !unowned.has(key)
  }
  const markOwned = (text: string) => {
    const key = text.trim()
    if (!unowned.has(key)) owned.add(key)
  }
  const markUnowned = (text: string) => {
    const key = text.trim()
    owned.delete(key)
    unowned.add(key)
  }

  /** Context-visible entries Pi actually renders (post-compaction), falling back to `getBranch()`. */
  const visibleEntriesOf = (ctx: ExtensionContext): readonly Entry[] =>
    (typeof ctx.sessionManager.buildContextEntries === 'function'
      ? ctx.sessionManager.buildContextEntries()
      : ctx.sessionManager.getBranch()) as readonly Entry[]
  const reconcile = (ctx: ExtensionContext) => {
    const next = ownershipOf(visibleEntriesOf(ctx), hasOpenable)
    owned = next.owned
    unowned = next.unowned
    isReconciled = true
    lastOwnedWidths.clear()
  }

  const stateOf = (entry: ReplyEntry): ReplyState => {
    const known = states.get(entry.id)
    if (known !== undefined) return known
    const state = new ReplyState(entry.data.text)
    states.set(entry.id, state)

    return state
  }

  // Single-argument registration checks `messageType` inside context (compatible with pi 0.87.1).
  pi.registerMarkdownTransformer((markdown, context) => {
    if (context.messageType !== 'assistant' || !markdown.includes('{{')) return markdown
    if (context.isStreaming) return drawPlain(markdown, !enabled)

    // Owned replies stay suppressed in both modes so their mounted custom entry is the sole owner.
    return isOwnedText(markdown) ? '' : drawPlain(markdown, true)
  })

  // Mount owned entries even while disabled (drawing plain open) so `/tree` rebuilds while off keep
  // their component ready if `/stretch on` is later run. Also mount before `session_start` runs
  // (`!isReconciled`), because pi 0.87.1 calls `rebuildChatFromMessages()` before emitting
  // `session_start` on `/reload`, `/resume`, `/fork`, and `/import` (an unowned entry yields `[]`
  // on its first render once reconciled), and keep a demoted entry mounted across Ctrl+O rebuilds
  // while `lastOwnedWidths` remembers native's cached blank width.
  pi.registerEntryRenderer<ReplyData>(REPLY, entry => {
    if (!isReply(entry)) return undefined
    const key = entry.data.text.trim()
    if (isReconciled && !isOwnedText(key) && !lastOwnedWidths.has(entry.id)) return undefined
    return replyComponent(
      stateOf(entry),
      () => enabled,
      () => (!isReconciled ? 'pending' : owned.has(key) && !unowned.has(key) ? 'owned' : 'unowned'),
      {
        get: () => lastOwnedWidths.get(entry.id),
        set: width => {
          if (width === undefined) lastOwnedWidths.delete(entry.id)
          else lastOwnedWidths.set(entry.id, width)
        },
      },
    )
  })

  pi.on('session_start', (_event, ctx) => {
    states.clear()
    reconcile(ctx)
  })

  pi.on('session_tree', (_event, ctx) => {
    reconcile(ctx)
  })

  pi.on('session_compact', (_event, ctx) => {
    reconcile(ctx)
  })

  pi.on('session_shutdown', () => {
    states.clear()
    owned.clear()
    unowned.clear()
    lastOwnedWidths.clear()
    isReconciled = false
  })

  pi.on('message_end', (event, ctx) => {
    if (event.message.role !== 'assistant') return
    if (!isReconciled) reconcile(ctx)
    const content = event.message.content
    const openable = content.filter((part): part is { type: 'text'; text: string } => part.type === 'text' && hasOpenable(part.text))
    if (openable.length === 0) return

    const ownable = enabled && ctx.mode === 'tui' ? ownableTextParts(content, hasOpenable) : undefined
    if (ownable === undefined || ownable.some(text => unowned.has(text.trim()))) {
      const next = ownershipOf(
        [...visibleEntriesOf(ctx), { type: 'message', id: '', message: event.message }],
        hasOpenable,
      )
      for (const part of openable) next.unowned.add(part.text.trim())
      for (const key of next.unowned) markUnowned(key)
      return
    }
    for (const text of ownable) {
      markOwned(text)
      pi.appendEntry<ReplyData>(REPLY, { text })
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

    const replies = unreportedReplies(visibleEntriesOf(ctx))
      .filter(entry => isOwnedText(entry.data.text))
      .map(stateOf)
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
      const replies = newestReplies(visibleEntriesOf(ctx))
        .filter(entry => isOwnedText(entry.data.text))
        .map(stateOf)
      if (action === 'status') {
        const stretchCount = replies.reduce((sum, reply) => sum + reply.opened().length + reply.unopened().length, 0)
        ctx.ui.notify(`Stretchtext is ${enabled ? 'on' : 'off'} (${stretchCount} stretch(es) in the newest stretched turn).`, 'info')
        return
      }
      if (action !== '' && action !== 'open' && action !== 'close') {
        ctx.ui.notify('Usage: /stretch [open|close|on|off|status]', 'error')
        return
      }
      if (!enabled) {
        ctx.ui.notify('Stretchtext is off: replies are already shown open. Run /stretch on to fold replies.', 'info')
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

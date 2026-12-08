// How pi draws a reply holding stretches: plain markdown between blocks that open and close on a click.

import { getMarkdownTheme } from '@earendil-works/pi-coding-agent'
import { type Component, Container, Markdown, MouseRegion, Spacer, type TuiMouseEvent } from '@earendil-works/pi-tui'
import { drawBlock, drawBlockPlain, isOpenableBlock, type ReplyState } from './blocks.ts'

/** The same left padding as pi's own assistant text. */
const PADDING_X = 1

/** Ownership state of a mounted reply entry before and after session reconciliation. */
export type Ownership = 'pending' | 'owned' | 'unowned'

/** Per-entry storage of the width where this view last rendered while owning native's blank cache. */
export type WidthSlot = { get: () => number | undefined; set: (width: number | undefined) => void }

export function replyComponent(
  state: ReplyState,
  isEnabled: () => boolean = () => true,
  ownership: () => Ownership = () => 'owned',
  widthSlot?: WidthSlot,
): Component {
  return new ReplyView(state, isEnabled, ownership, widthSlot)
}

/**
 * Wraps the blocks of one reply entry. Before session ownership is reconciled (`'pending'`), it
 * draws nothing without permanently handing back (so a render before `session_start` cannot orphan
 * an owned entry on `/reload`, `/resume`, `/fork`, or `/import`). While `'owned'`, this component
 * is the sole renderer of the reply (folded/open when enabled, plain open when disabled). If a
 * duplicate unowned reply later moves the text to `'unowned'`, this component keeps drawing plain
 * at the width where native Markdown cached its blank output (even across Ctrl+O
 * `CustomEntryComponent` rebuilds via `widthSlot`), then yields permanently (`[]`) as soon as a
 * width change or invalidation forces native Markdown to re-transform.
 */
class ReplyView implements Component {
  private readonly container = new Container()
  private lastOwnedWidth: number | undefined
  private handedBack = false
  private readonly ownership: () => Ownership
  private readonly widthSlot: WidthSlot | undefined

  constructor(state: ReplyState, isEnabled: () => boolean, ownership: () => Ownership, widthSlot?: WidthSlot) {
    this.ownership = ownership
    this.widthSlot = widthSlot
    this.lastOwnedWidth = widthSlot?.get()
    const interactive = () => !this.handedBack && this.ownership() === 'owned' && isEnabled()
    state.blocks.forEach((block, index) => {
      if (index > 0) this.container.addChild(new Spacer(1))
      this.container.addChild(
        isOpenableBlock(block)
          ? new StretchBlock(state, index, interactive)
          : new Markdown(drawBlock(block, false), PADDING_X, 0, getMarkdownTheme()),
      )
    })
  }

  private handBack(): void {
    this.handedBack = true
    this.lastOwnedWidth = undefined
    this.widthSlot?.set(undefined)
  }

  render(width: number): string[] {
    if (this.handedBack) return []
    const mode = this.ownership()
    if (mode === 'pending') return []
    if (mode === 'unowned') {
      const blankWidth = this.widthSlot?.get() ?? this.lastOwnedWidth
      if (blankWidth === undefined || width !== blankWidth) {
        this.handBack()
        return []
      }
    } else {
      this.lastOwnedWidth = width
      this.widthSlot?.set(width)
    }

    return this.container.render(width)
  }

  handleMouse(event: TuiMouseEvent) {
    return this.handedBack || this.ownership() !== 'owned' ? undefined : this.container.handleMouse?.(event)
  }

  invalidate(): void {
    if (this.ownership() === 'unowned') this.handBack()
    this.container.invalidate()
  }
}

/** One block holding a stretch. A click anywhere on it opens it, or closes it. */
class StretchBlock implements Component {
  private readonly markdown = new Markdown('', PADDING_X, 0, getMarkdownTheme())
  private readonly region: MouseRegion
  private drawnMode: 'closed' | 'open' | 'plain' | undefined
  private readonly state: ReplyState
  private readonly index: number
  private readonly isInteractive: () => boolean

  constructor(state: ReplyState, index: number, isInteractive: () => boolean) {
    this.state = state
    this.index = index
    this.isInteractive = isInteractive
    this.region = new MouseRegion(this.markdown, event => {
      // Only a click while stretchtext owns and folds this block: drags stay with pi for selection.
      if (!this.isInteractive() || event.type !== 'click' || event.button !== 'left') return undefined
      this.state.toggle(this.index)

      return { handled: true, render: true }
    })
  }

  // The state or enabled switch can change via /stretch without rebuilding the mounted component.
  render(width: number): string[] {
    const mode = !this.isInteractive() ? 'plain' : this.state.isOpen(this.index) ? 'open' : 'closed'
    if (mode !== this.drawnMode) {
      const block = this.state.blocks[this.index]
      if (block !== undefined) this.markdown.setText(mode === 'plain' ? drawBlockPlain(block) : drawBlock(block, mode === 'open'))
      this.drawnMode = mode
    }

    return this.region.render(width)
  }

  handleMouse(event: TuiMouseEvent) {
    return this.region.handleMouse(event)
  }

  invalidate(): void {
    this.region.invalidate()
  }
}

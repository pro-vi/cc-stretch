// How pi draws a reply holding stretches: plain markdown between blocks that open and close on a click.

import { getMarkdownTheme } from '@earendil-works/pi-coding-agent'
import { type Component, Container, Markdown, MouseRegion, Spacer, type TuiMouseEvent } from '@earendil-works/pi-tui'
import { drawBlock, drawBlockPlain, isOpenableBlock, type ReplyState } from './blocks.ts'

/** The same left padding as pi's own assistant text. */
const PADDING_X = 1

export function replyComponent(
  state: ReplyState,
  isEnabled: () => boolean = () => true,
  isOwned: () => boolean = () => true,
): Component {
  return new ReplyView(state, isEnabled, isOwned)
}

/**
 * Wraps the blocks of one reply entry. While `isOwned()` holds, this component is the sole renderer
 * of the reply (folded/open when enabled, plain open when disabled). If a duplicate unowned reply
 * later hands the text back to Pi's native Markdown renderer, this component keeps drawing plain at
 * the width where native Markdown cached its blank output, then yields permanently (`[]`) as soon
 * as a width change or invalidation forces native Markdown to re-transform.
 */
class ReplyView implements Component {
  private readonly container = new Container()
  private lastOwnedWidth: number | undefined
  private handedBack = false
  private readonly isOwned: () => boolean

  constructor(state: ReplyState, isEnabled: () => boolean, isOwned: () => boolean) {
    this.isOwned = isOwned
    const interactive = () => !this.handedBack && this.isOwned() && isEnabled()
    state.blocks.forEach((block, index) => {
      if (index > 0) this.container.addChild(new Spacer(1))
      this.container.addChild(
        isOpenableBlock(block)
          ? new StretchBlock(state, index, interactive)
          : new Markdown(drawBlock(block, false), PADDING_X, 0, getMarkdownTheme()),
      )
    })
  }

  render(width: number): string[] {
    if (this.handedBack) return []
    if (!this.isOwned()) {
      if (this.lastOwnedWidth === undefined || width !== this.lastOwnedWidth) {
        this.handedBack = true
        return []
      }
    } else {
      this.lastOwnedWidth = width
    }

    return this.container.render(width)
  }

  handleMouse(event: TuiMouseEvent) {
    return this.handedBack || !this.isOwned() ? undefined : this.container.handleMouse?.(event)
  }

  invalidate(): void {
    if (!this.isOwned()) this.handedBack = true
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

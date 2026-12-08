// How pi draws a reply holding stretches: plain markdown between blocks that open and close on a click.

import { getMarkdownTheme } from '@earendil-works/pi-coding-agent'
import { type Component, Container, Markdown, MouseRegion, Spacer, type TuiMouseEvent } from '@earendil-works/pi-tui'
import { drawBlock, drawBlockPlain, isOpenableBlock, type ReplyState } from './blocks.ts'

/** The same left padding as pi's own assistant text. */
const PADDING_X = 1

export function replyComponent(state: ReplyState, isEnabled: () => boolean = () => true): Component {
  const container = new Container()
  state.blocks.forEach((block, index) => {
    if (index > 0) container.addChild(new Spacer(1))
    container.addChild(
      isOpenableBlock(block)
        ? new StretchBlock(state, index, isEnabled)
        : new Markdown(drawBlock(block, false), PADDING_X, 0, getMarkdownTheme()),
    )
  })

  return container
}

/** One block holding a stretch. A click anywhere on it opens it, or closes it. */
class StretchBlock implements Component {
  private readonly markdown = new Markdown('', PADDING_X, 0, getMarkdownTheme())
  private readonly region: MouseRegion
  private drawnMode: 'closed' | 'open' | 'plain' | undefined
  private readonly state: ReplyState
  private readonly index: number
  private readonly isEnabled: () => boolean

  constructor(state: ReplyState, index: number, isEnabled: () => boolean) {
    this.state = state
    this.index = index
    this.isEnabled = isEnabled
    this.region = new MouseRegion(this.markdown, event => {
      // Only a click while stretchtext is on: drags stay with pi for text selection.
      if (!this.isEnabled() || event.type !== 'click' || event.button !== 'left') return undefined
      this.state.toggle(this.index)

      return { handled: true, render: true }
    })
  }

  // The state or enabled switch can change via /stretch without rebuilding the mounted component.
  render(width: number): string[] {
    const mode = !this.isEnabled() ? 'plain' : this.state.isOpen(this.index) ? 'open' : 'closed'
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

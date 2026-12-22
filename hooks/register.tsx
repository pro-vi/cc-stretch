import { atom, memberOf, read, update } from 'claude-code'
import type { ClassicEventOf, ClassicResultOf, EngineInterface, Register, RenderInput, RenderNode, SessionMessage } from 'claude-code'

import { durationOf, grow, motionOf } from './grow'
import { GUIDE, REMINDER, REMINDER_INTERVAL, REMINDER_THRESHOLD, takesTrialGuide, takesTrialReminder } from './guide'
import { codeSpan, drawnAs, hideLongForms, isLinkable, isOpenable, newStreamState, paragraphsOf, parentOf, parse, stretches } from './parse'
import type { Segment, StreamState, Stretch } from './parse'
import { frameAsMarkdown, isWebLink, namesOf, openedOf, sectionOf, targetsIn, withCloser, withoutStretch } from './layout'
import type { Action, OpenedStretch } from './layout'
import { contrastOn, hex, mix } from './contrast'
import type { Hex, Rgb } from './contrast'
import { isColour, isSameLook, lookOf, MARK_NAMES, marksSetting, storedLook, textOf, TINTED } from './look'
import type { DrawnLook, Highlight, Look, Mark } from './look'
import type { ReplyPost, ReplyProps, Tint } from './reply'

const openStretches = atom({ plugin: 'cc-stretch', key: 'open' } as const, [])
// Kept under a shape tag: before 0.5.2 it held short forms, and as of Claude Code 2.1.304 plugin state
// outlives a reload of the plugin's code, so a session that loaded 0.5.1 still holds them; under the
// tag they read as absent.
const seen = atom({ plugin: 'cc-stretch', key: 'seen' } as const, [], { shape: 'opened-stretches' })
const growingStretch = atom({ plugin: 'cc-stretch', key: 'growing' } as const, null)
const stretchOrder = atom({ plugin: 'cc-stretch', key: 'order' } as const, { order: {}, count: 0 })
const newestReply = atom({ plugin: 'cc-stretch', key: 'newest' } as const, '')
const askedStretch = atom({ plugin: 'cc-stretch', key: 'ask' } as const, null)
const lettering = atom({ plugin: 'cc-stretch', key: 'lettering' } as const, null)
const pickedLook = atom({ plugin: 'cc-stretch', key: 'look' } as const, null)
const switched = atom({ plugin: 'cc-stretch', key: 'switched' } as const, null)
const toolbarShown = atom({ plugin: 'cc-stretch', key: 'toolbar' } as const, false)
/** Plugin state, not module state: as of Claude Code 2.1.302 each setting written reloads the plugin, and a save outlives the reload. */
const toolbarHolder = atom({ plugin: 'cc-stretch', key: 'busy' } as const, null)
/** Plugin state for the same reason: a save can land while a reply streams, and its next flush continues from here. */
const streamCheckpoints = atom({ plugin: 'cc-stretch', key: 'streams' } as const, {})
/** Plugin state, so that a session's system prompt stays one text when the plugin reloads or the file on trial changes. */
const sessionGuide = atom({ plugin: 'cc-stretch', key: 'guide' } as const, null)
/** Plugin state, so that a session's long-context reminder stays one text once settled on its first deep turn. */
const sessionReminder = atom({ plugin: 'cc-stretch', key: 'reminder' } as const, null)
/** Plugin state, tracking the context token count at the last long-context reminder across reloads. */
const remindedAt = atom({ plugin: 'cc-stretch', key: 'remindedAt' } as const, 0)

// The highlight colours the toolbar offers: deep colours, whose text turns light. A light highlight would draw
// dark text on a light ground, as a selection does. No text colour is offered: links, code and the
// words a click added already speak in colour.
const SWATCHES = ['#264f78', '#1f3a5f', '#3b4261', '#4b3b6b', '#5c2a4a', '#5f2a2a', '#5c4a00', '#1e4d2b', '#1d4b4b'] as const

// Claude Code 2.1.300 can start a session on the main screen even with fullscreen set, and the
// variable overrides that.
const FULLSCREEN_HOW = 'run /tui fullscreen. If it says fullscreen is already on, start Claude Code with CLAUDE_CODE_NO_FLICKER=1, which forces fullscreen.'
const MAIN_SCREEN_NOTE =
  "cc-stretch: stretches are open because this session is on Claude Code's main screen, where a printed reply cannot change. " +
  `For clickable stretches, ${FULLSCREEN_HOW}`
// As of Claude Code 2.1.322 its built-in plugin cc-plugin-sec-default, seated on a machine with
// managed settings and for a Team or Enterprise account, sends prompt.compose and classic.* past the
// hooks of every plugin a person installs, so the guide is never added unless the person picks the
// plugin's output style (`output-styles/stretchtext.md`).
const OUTPUT_STYLE = 'cc-stretch:stretchtext'
const GUIDE_SKIPPED_NOTE =
  'cc-stretch: Claude Code has not asked this plugin for its writing guide, so Claude is not told to write stretches. ' +
  'Claude Code skips that step for the plugins a person installs on a machine with managed settings and on a Team or Enterprise account. ' +
  `Run /output-style ${OUTPUT_STYLE} to load the stretchtext guide as an output style there (and turn off systemPromptGuide, filterWhileStreaming and longContextReminder in /plugin Configure options to stop skipped-hook notices), unless an administrator changes that in managed settings.`

// Where the palette setting or the theme setting names a palette, the words a stretch adds are drawn
// in Claude Code's own theme colours (its 2.1.300 values for warning, autoAccept, planMode and
// claude), mixed 45% toward the text colour so they tint rather than shout. Each open stretch keeps
// its colour; all but the newest take a faded form of it, mixed 35% toward the background, quieter
// but still that colour. In the tinted highlight a closed stretch sits on the same theme colour mixed
// 75% toward the background, deep on the dark theme and pale on the light one; on both, the text
// contrastOn picks reads at 10:1 or more. Where neither setting names a palette, THEME_COLOURS below.
const BASE: Record<'dark' | 'light', readonly [Rgb, Rgb, Rgb, Rgb]> = {
  dark: [[255, 193, 7], [175, 135, 255], [72, 150, 140], [215, 119, 87]],
  light: [[150, 108, 30], [135, 0, 255], [0, 102, 102], [215, 119, 87]],
}
const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const paletteOf = (base: readonly Rgb[], text: Rgb, background: Rgb) =>
  base.map(rgb => {
    const soft = mix(rgb, text, 0.45)
    return { soft: hex(soft), faded: hex(mix(soft, background, 0.35)), highlight: hex(mix(rgb, background, 0.75)) }
  })
const PALETTES = { dark: paletteOf(BASE.dark, WHITE, BLACK), light: paletteOf(BASE.light, BLACK, WHITE) }
/**
 * The `palette` setting: `light` or `dark`, in any case, picks that palette whatever the theme setting
 * says; anything else is '', which follows the theme setting.
 */
const forcedPaletteOf = (value: unknown): keyof typeof PALETTES | '' => {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return name === 'light' || name === 'dark' ? name : ''
}
/**
 * The palette Claude Code's theme setting names by how its name starts, or '' when it names neither:
 * `auto`, a custom theme, no theme row, or a settings list that fails. As of Claude Code 2.1.322 a
 * plugin reads the setting, not the theme the screen shows, so under those it cannot tell a light
 * screen from a dark one.
 */
async function themePaletteOf($: EngineInterface): Promise<keyof typeof PALETTES | ''> {
  const theme = String((await $.config.list().catch(() => [])).find(row => row.key === 'theme')?.value)
  return theme.startsWith('light') ? 'light' : theme.startsWith('dark') ? 'dark' : ''
}
/** How many colours stretches take in turn. */
const HUES = BASE.dark.length
/**
 * The colours an open stretch's words take where no palette is named: the theme's own, by their keys
 * in BASE's order, which as of Claude Code 2.1.322 it draws for the theme the screen shows. A key
 * cannot be mixed, so there no open stretch fades.
 */
const THEME_COLOURS = (['warning', 'autoAccept', 'planMode', 'claude'] as const satisfies { length: typeof HUES }).map(key => ({ soft: key, faded: key }))
/** `count`, or the next count when `count` would give the colour of the stretch holding it, whose count is `parent`. */
const hueAfter = (count: number, parent: number | undefined) => (parent !== undefined && count % HUES === parent % HUES ? count + 1 : count)
/** The colours (a palette entry) a count or a place picks, taken in turn. */
const colourAt = <Entry,>(palette: readonly Entry[], n: number): Entry | undefined => palette[n % HUES]

// Every link the mod draws is answered by the mod: a click opens or closes,
// and the link is never followed. A ctrl- or cmd-click opens it in a browser,
// so it points at a reserved name that resolves nowhere.
const HREF = 'https://cc-stretch.invalid/'

/**
 * A streaming reply's filter state, with what it held and what it was shown as so far; `isWhole` is
 * false for one first seen midway, after the plugin loaded again, whose text so far is not all of it.
 */
type Stream = { state: StreamState; raw: string; shown: string; isWhole: boolean }

/** The letters, in row order: home, top, bottom. */
const LETTERS = 'asdfghjklqwertyuiopzxcvbnm'
// As of Claude Code 2.1.301 a plugin has no chord of its own: a Button naming one of the engine's
// keybinding actions is pressed by that action's chords while no engine handler of it is mounted.
// These two actions scroll the diff panel's file list, bound in its Global context to alt+down and
// ctrl+down, and alt+up and ctrl+up.
const CHORDS: Record<Action, string> = { open: 'app:diffFileListDown', close: 'app:diffFileListUp' }
/** How many of the latest replies on screen holding a stretch take letters. */
const LETTERED_REPLIES = 3
/** How many of the latest replies drawn by Clients are kept, to find the ones that take letters. */
const KEPT_DRAWN_REPLIES = 50

// The desktop app draws a reply only when the plugin hands it one, so a growth there is a run of
// redraws, one each DESKTOP_FRAME_MS: the app takes ten a second (a stretch redrawn every 33 ms
// changed on screen every 100, with Claude Code 2.1.331 in Claude desktop 7.37095.0). A Client that
// drew the reply's markdown on the page's own frame clock was refused there: the reply left the
// screen for as long as the Client stood in its place.
const DESKTOP_FRAME_MS = 100
/**
 * Module state: for each reply growing or shrinking a stretch in the desktop app, by the reply's
 * member, what ends that growth. `growing` is drawn only while its reply is here, so a growth whose
 * timer a reload of the plugin dropped is drawn as ended: the open list already says how it ends.
 */
const desktopGrowths = new Map<string, () => Promise<void>>()

/**
 * Grows stretch `key` of the reply `member` open in the desktop app, or shrinks it shut: `growing`
 * says how much of its long form shows, written now and then each DESKTOP_FRAME_MS until `duration`
 * milliseconds after `startedAt`, and cleared as the growth ends. The caller changes the open list
 * right after, so the growth ends as that list already draws the stretch. A reply has one growth at
 * a time: a press that lands during one starts its own, and the one it replaces is drawn as ended.
 */
async function growInDesktop($: EngineInterface, member: string, { key, isOpening, startedAt, duration }: { key: string; isOpening: boolean; startedAt: number; duration: number }): Promise<void> {
  const growing = memberOf(growingStretch, { requestId: member })
  let isDrawing = false
  const stop = () => {
    frames.cancel()
    last.cancel()
  }
  const end = async () => {
    stop()
    if (desktopGrowths.get(member) !== end) return
    desktopGrowths.delete(member)
    await update($, growing, () => null)
  }
  const frame = async () => {
    // A growth another one replaced stops its own timers.
    if (desktopGrowths.get(member) !== end) return stop()
    if (isDrawing) return
    isDrawing = true
    try {
      const at = (((await timeOf($)) ?? Infinity) - startedAt) / duration
      if (desktopGrowths.get(member) !== end) return
      if (at < 1) await update($, growing, () => ({ key, progress: isOpening ? at : 1 - at }))
      else await end()
    } catch {
      await end().catch(() => undefined)
    } finally {
      isDrawing = false
    }
  }
  const frames = $.clock.every(DESKTOP_FRAME_MS, () => void frame())
  // The growth ends on its own timer too: a stretch left part grown has no link to press, and a hook
  // that refuses one period ends the frames.
  const last = $.clock.after(duration, () => void end().catch(() => undefined))
  desktopGrowths.set(member, end)
  await update($, growing, () => ({ key, progress: isOpening ? 0 : 1 }))
}

/**
 * A reply drawn by Clients: its text, whether any of its rows are on screen, and its paragraphs that
 * hold a stretch, with each one's state member.
 */
type DrawnReply = { text: string; isOnScreen: boolean; paragraphs: { member: string; text: string }[] }
// Module state, not an atom: as of Claude Code 2.1.301 a render hook cannot write plugin state.
const drawnReplies = new Map<string, DrawnReply>()

/** A reply's text with its whitespace gone, as the site may break and trim its lines. */
const keyOf = (text: string) => text.replace(/\s+/g, '')

// Claude Code 2.1.299 and 2.1.300 hand the AssistantMessage site the reply as the streaming filter
// left it, with its long forms gone. Each filtered reply is kept by what it was shown as, so the
// site can draw it from its markup again; null for one that held no stretch. Replies it could not
// keep, from before the plugin last loaded or whose final flush it did not see whole, are read from the
// session's messages when a draw first finds one missing.
const unfiltered = new Map<string, string | null>()
/** The read of the session's replies into `unfiltered`: undefined until a draw needs it, after a read that failed, and after a reply not kept has finished. */
let sessionKept: Promise<void> | undefined

function remember(raw: string, shown: string): void {
  unfiltered.set(keyOf(shown), raw === shown ? null : raw)
}

/** Sets `key` in `map` as its newest entry, dropping the oldest past `size`. */
function setNewest<V>(map: Map<string, V>, key: string, value: V, size: number): void {
  map.delete(key)
  map.set(key, value)
  for (const old of map.keys()) {
    if (map.size <= size) break
    map.delete(old)
  }
}

/** The text a reply was written with, markup and all, when `text` is how the filter showed it. */
async function rawOf($: EngineInterface, text: string): Promise<string | undefined> {
  const key = keyOf(text)
  if (!unfiltered.has(key)) await (sessionKept ??= keepSession($))
  return unfiltered.get(key) ?? undefined
}

/** Keeps every reply of the session by what the streaming filter shows of it. */
async function keepSession($: EngineInterface): Promise<void> {
  const messages = await $.session.messages().catch(() => undefined)
  if (messages === undefined) {
    sessionKept = undefined
    return
  }
  for (const message of messages) if (message.role === 'assistant') remember(message.text, hideLongForms(message.text, newStreamState()))
}

/** One filter state per streaming message, until its final flush, or until another begins while none of its flushes is pending; null for a message left as written. */
const streams = new Map<string, Stream | null>()
/** Each streaming message's latest flush, which its next one waits for. */
const flushes = new Map<string, Promise<void>>()

type Flush = ClassicEventOf['classic.MessageDisplay']
type Shown = ClassicResultOf['classic.MessageDisplay']
/** A streaming reply's flush with each stretch shown as its short form. */
async function display($: EngineInterface, e: Flush, answer: Shown, startsOn: boolean): Promise<Shown> {
  let stream = streams.get(e.message_id)
  if (stream === undefined) {
    // As of Claude Code 2.1.302 a message that begins abandons any not finished, which then gets no
    // final flush; a finished one may still have flushes on their way.
    if (e.index === 0) for (const id of streams.keys()) if (!flushes.has(id)) streams.delete(id)
    // Seen midway: the plugin loaded again while it streamed, and its last flush left its state.
    const left = e.index === 0 ? undefined : (await read($, streamCheckpoints))[e.message_id]
    // The desktop app draws a finished reply from this display text, so hiding the long forms here
    // would strip the markup its links are made from. Decided on a message's first flush, so a
    // surface that attaches or leaves midway cannot half-filter it.
    if (left !== undefined) stream = left && { state: left, raw: '', shown: '', isWhole: false }
    else stream = !(await isOn($, startsOn)) || (await $.session.surfaces()).includes('desktop') ? null : { state: newStreamState(), raw: '', shown: '', isWhole: e.index === 0 }
    streams.set(e.message_id, stream)
  }

  let displayContent = answer.displayContent
  if (stream !== null) {
    const delta = answer.displayContent ?? e.delta
    displayContent = hideLongForms(delta, stream.state)
    stream.raw += delta
    stream.shown += displayContent
  }
  if (e.final) {
    streams.delete(e.message_id)
    // A reply seen only in part is read from the session's messages when it is drawn.
    if (stream?.isWhole) remember(stream.raw, stream.shown)
    else if (stream !== null) sessionKept = undefined
  }
  await update($, streamCheckpoints, () => Object.fromEntries([...streams].map(([id, kept]) => [id, kept && kept.state])))
  return stream === null ? answer : { ...answer, displayContent }
}

/**
 * Writes the style being tried into the plugin's settings, the ones that differ from `saved`, then
 * drops the try unless a press since made it differ again. A refusal keeps the try and says what was
 * and was not saved. As of Claude Code 2.1.302 the settings land in the person's user settings, keyed
 * `<plugin>.<field>`, and each write reloads the plugin with them.
 */
function saveLook($: EngineInterface, saved: Look): Promise<void> {
  return withClaim($, 'save', async () => {
    // Read when pressed: a mark pressed after the toolbar was last drawn is part of what is saved.
    const tried = storedLook(await read($, pickedLook))
    if (tried === null) return
    const fields: [string, string, string][] = [
      ['marks', marksSetting(tried.marks), marksSetting(saved.marks)],
      ['highlight', tried.highlight, saved.highlight],
    ]
    const written: string[] = []
    for (const [field, value] of fields.filter(([, value, before]) => value !== before)) {
      const result = await $.config.set({ key: `cc-stretch.${field}`, value }).catch((error: unknown) => ({ deny: error instanceof Error ? error.message : String(error) }))
      if (result.deny !== undefined) {
        $.ui.toast(written.length === 0 ? `cc-stretch: the style was not saved: ${result.deny}` : `cc-stretch: ${written.join(' and ')} saved, ${field} not saved: ${result.deny}`)
        return
      }
      written.push(field)
    }
    await update($, pickedLook, stored => (isSameLook(storedLook(stored) ?? saved, tried) ? null : stored))
  })
}

/** Drops the try, unless a save or a close holds the claim: a reset drawn before it began does nothing then. */
async function resetTry($: EngineInterface): Promise<void> {
  if ((await read($, toolbarHolder)) === null) await update($, pickedLook, () => null)
}

/**
 * Puts the toolbar away; a try not saved goes with it, and the reader is told so. It takes the same
 * claim as a save, so a close and a save pressed together never both act on the try.
 */
function closeToolbar($: EngineInterface, saved: Look): Promise<void> {
  return withClaim($, 'close', async () => {
    const [stored] = await Promise.all([read($, pickedLook), update($, toolbarShown, () => false)])
    await update($, pickedLook, () => null)
    const tried = storedLook(stored)
    if (tried !== null && !isSameLook(tried, saved)) $.ui.toast('cc-stretch: the style you tried was not saved')
  })
}

/**
 * Runs a save or a close under the toolbar's one-at-a-time claim, taken before it reads the try and
 * released after, so a second press, or one from a toolbar drawn before the first began, finds the
 * claim held and does nothing.
 */
async function withClaim($: EngineInterface, holder: 'save' | 'close', run: () => Promise<void>): Promise<void> {
  const taken = { isMine: false }
  await update($, toolbarHolder, held => {
    taken.isMine = held === null
    return taken.isMine ? holder : held
  })
  if (!taken.isMine) return
  try {
    await run()
  } finally {
    await update($, toolbarHolder, () => null)
  }
}

/**
 * The command that opens a URL on this machine, the URL its last argument: `open` on macOS; on
 * Windows, where no `uname` starts or Git Bash's or Cygwin's names itself,
 * `rundll32 url.dll,FileProtocolHandler`, which runs no shell, where `cmd /c start` would read an `&`
 * or a `|` in the URL as its own; elsewhere `xdg-open`, its output sent to /dev/null, since a browser
 * it starts can keep those pipes, and `$.process.run` waits for them to close.
 *
 * As of Claude Code 2.1.306 a ctrl- or alt-click on a hyperlink in a paragraph a Client draws reaches
 * the Client, and as of 2.1.302 a Client has no call that opens a URL. So the hooks module opens it,
 * as Claude Code 2.1.304 opens a link in a paragraph it draws itself.
 */
async function openerOf($: EngineInterface): Promise<readonly string[]> {
  const system = await $.process.run(['uname', '-s']).then(({ stdout }) => stdout.trim(), () => undefined)
  if (system === 'Darwin') return ['open']
  if (system === undefined || /^(MINGW|MSYS|CYGWIN)/.test(system)) return ['rundll32', 'url.dll,FileProtocolHandler']
  return ['sh', '-c', 'xdg-open "$1" </dev/null >/dev/null 2>&1', 'sh']
}

/** Opens `href` as the machine opens a URL, and says so in a toast when it could not. */
async function follow($: EngineInterface, href: string): Promise<void> {
  const isOpened = await $.process.run([...(await openerOf($)), href]).then(({ exitCode }) => exitCode === 0, () => false)
  if (!isOpened) $.ui.toast(`cc-stretch: could not open ${href}`)
}

/**
 * The guide this session's requests carry: the plugin's own, or, for the half of the sessions their
 * id picks, the text of the file the `trialGuide` setting names. Settled at the session's first
 * request under the setting. Whatever fails leaves the plugin's own guide: no such file, an empty
 * one, or a Claude Code whose plugins cannot read the session's id or a file (both can as of
 * Claude Code 2.1.322).
 */
async function guideOf($: EngineInterface, file: string): Promise<string> {
  if (file === '') return GUIDE
  const settled = await read($, sessionGuide)
  if (settled !== null) return settled
  let guide = GUIDE
  try {
    if (takesTrialGuide(await $.session.id())) guide = (await $.fs.read(file)).trim() || GUIDE
  } catch {
    // The plugin's own guide stays.
  }
  await update($, sessionGuide, () => guide)

  return guide
}

/**
 * The long-context reminder for this session: the default `REMINDER` when `enabled` is true (or
 * `''` when off), swapped for `file` on the half of sessions `takesTrialReminder` picks. Settled
 * once per session on its first deep turn so later edits to `file` do not change the arm mid-session.
 */
async function reminderOf($: EngineInterface, file: string, enabled: boolean): Promise<string> {
  const base = enabled ? REMINDER : ''
  if (file === '') return base
  const settled = await read($, sessionReminder)
  if (settled !== null) return settled
  let reminder = base
  try {
    if (takesTrialReminder(await $.session.id())) reminder = (await $.fs.read(file)).trim() || base
  } catch {
    // Missing or unreadable file keeps the default reminder (or silence when off).
  }
  await update($, sessionReminder, () => reminder)

  return reminder
}

const CHARS_PER_TOKEN = 4
const MAX_BATCH_ESTIMATE_CHARS = 4_000_000

/**
 * Rough token size of the tool responses about to enter the next model request. Bounded in size
 * and depth so a large or cyclic tool output never stalls `classic.PostToolBatch`.
 */
function batchTokenEstimate(toolCalls: readonly { tool_response?: unknown }[]): number {
  let chars = 0
  const seen = new Set<object>()
  const walk = (value: unknown, depth: number): void => {
    if (chars >= MAX_BATCH_ESTIMATE_CHARS || depth > 8 || value === null || value === undefined) return
    if (typeof value === 'string') {
      chars += value.length
      return
    }
    if (typeof value !== 'object') return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
    } else {
      for (const item of Object.values(value)) walk(item, depth + 1)
    }
  }
  for (const call of toolCalls) walk(call.tool_response, 0)
  return Math.ceil(chars / CHARS_PER_TOKEN)
}

/** The active output style's name from Claude Code's settings, or '' when absent or unreadable. */
async function outputStyleOf($: EngineInterface): Promise<string> {
  return String((await $.config.list().catch(() => [])).find(row => row.key === 'outputStyle')?.value ?? '')
}

/** Whether stretchtext is active in this session: the explicit switch wins, else `startOn`, else an active cc-stretch output style. */
async function isOn($: EngineInterface, startsOn: boolean): Promise<boolean> {
  const asked = await read($, switched)
  if (asked !== null) return asked
  if (startsOn) return true
  return (await outputStyleOf($)) === OUTPUT_STYLE
}

/** One-line reply for /cc-stretch:stretch naming whether folding is on and which guide source remains active. */
function switchAnswer(enabled: boolean, activeStyle: string, sendsGuide: boolean): string {
  if (!enabled) {
    if (activeStyle === OUTPUT_STYLE) {
      return `Stretchtext off: every stretch is drawn open and plugin folding is off. Output style ${OUTPUT_STYLE} is still selected and keeps sending its rules; run /output-style default to stop it.`
    }
    if (!sendsGuide) return 'Stretchtext off: every stretch is drawn open (systemPromptGuide is off).'
    return "Stretchtext off: every stretch is drawn open and this plugin stops adding its guide. If this session already sent the guide on an earlier turn, Claude Code's system-prompt snapshot (as of 2.1.339) keeps sending it until a new session (or with snapshots disabled)."
  }
  if (activeStyle === OUTPUT_STYLE) return `Stretchtext on: the output style ${OUTPUT_STYLE} holds the rules.`
  if (!sendsGuide) return `Stretchtext on: systemPromptGuide is off, so Claude gets no rules unless you run /output-style ${OUTPUT_STYLE}.`
  return 'Stretchtext on: Claude gets the stretchtext guide in the system prompt.'
}

export const register: Register = (on, options) => {
  const baseLook = lookOf(options)
  const trialGuide = textOf(options.trialGuide)
  const trialReminder = textOf(options.trialReminder)
  const forcedPalette = forcedPaletteOf(options.palette)
  const startsOn = options.startOn !== false
  const motion = motionOf(options.motion)
  // Leaving prompt.compose, classic.MessageDisplay or classic.PostToolBatch unregistered when its
  // setting is false lets managed, Team and Enterprise setups run with /output-style
  // cc-stretch:stretchtext and no skipped-hook notices (as of Claude Code 2.1.309, which reports
  // each skipped hook once per session).
  const sendsGuide = options.systemPromptGuide !== false
  const filtersStreaming = options.filterWhileStreaming !== false
  const remindsLongContext = options.longContextReminder !== false

  on('command.run', { command: 'cc-stretch:stretch' }, async ($, e) => {
    const asked = e.args.trim().toLowerCase()
    if (asked !== '' && asked !== 'on' && asked !== 'off') {
      return { text: `Usage: /cc-stretch:stretch [on|off]; with no argument it switches. Stretchtext is ${(await isOn($, startsOn)) ? 'on' : 'off'}.` }
    }
    const turnsOn = asked === '' ? !(await isOn($, startsOn)) : asked === 'on'
    await update($, switched, () => turnsOn)
    return { text: switchAnswer(turnsOn, await outputStyleOf($), sendsGuide) }
  })
  // As of Claude Code 2.1.302, /cc-stretch:style is listed from commands/style.md and answered here;
  // Claude reads the file only when the hooks did not answer. It only shows the toolbar: the band
  // above the prompt has its own [-], which collapses it without the plugin knowing, so a toggle could
  // hide a toolbar the reader no longer sees.
  on('command.run', { command: 'cc-stretch:style' }, async ($, e) => {
    if (!(await $.session.surfaces()).includes('terminal')) return { text: 'The style toolbar is drawn in the terminal, above the prompt; with no terminal attached there is none.' }
    if (!e.presentation.isFullscreen) return { text: `The style toolbar is drawn in fullscreen; on the main screen every stretch is drawn open. To use it, ${FULLSCREEN_HOW}` }
    await update($, toolbarShown, () => true)
    return { text: 'Style toolbar shown above the prompt; close puts it away.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Terminal only: as of Claude Code 2.1.302 the desktop app draws each Button natively, where a highlight swatch has no label.
    if (e.surface !== 'terminal' || e.props.hasSurvey || !(await read($, toolbarShown))) return next(e)
    const [stored, holder] = await Promise.all([read($, pickedLook), read($, toolbarHolder)])
    const tried = storedLook(stored)
    const look = tried ?? baseLook
    // Only a try that differs from the saved style leaves anything to reset or save.
    const isTrying = tried !== null && !isSameLook(tried, baseLook)
    // Each press starts from the look as it is now, not as this draw saw it, so quick presses add up.
    const change = (edit: (now: Look) => Partial<Look>) =>
      update($, pickedLook, stored => {
        const now = storedLook(stored) ?? baseLook
        return { ...now, ...edit(now) }
      })
    const setHighlight = (highlight: Highlight) => () => change(() => ({ highlight }))
    // One colour for every stretch: the one being tried, else the saved one, else the first swatch; the
    // swatches then pick which.
    const startColour = isColour(baseLook.highlight) ? baseLook.highlight : SWATCHES[0]
    const pickColour = () => change(now => ({ highlight: isColour(now.highlight) ? now.highlight : startColour }))
    const toggle = (mark: Mark) => change(now => ({ marks: now.marks.includes(mark) ? now.marks.filter(m => m !== mark) : [...now.marks, mark] }))
    const { Box, Button, Text } = $.ui.resolve(e)
    const chosen = (isOn: boolean, label: string) => (isOn ? <Text bold>[{label}]</Text> : <Text>{label}</Text>)
    // While a save or a close holds the claim nothing is pressable: a press then would race it.
    const pressable = (key: string, onPress: () => unknown, label: RenderNode) =>
      holder !== null ? <Text key={key}>{label}</Text> : <Button plain key={key} onPress={onPress}>{label}</Button>
    const swatch = (c: Hex) =>
      pressable(`highlight-${c}`, setHighlight(c), <Text backgroundColor={c} {...contrastOn(c)}>{look.highlight === c ? '◆◆' : '  '}</Text>)
    const row = (label: string, parts: RenderNode[]) => (
      <Box key={`row-${label}`} flexWrap="wrap" columnGap={1}>
        <Text dimColor>{label.padEnd(9)}</Text>
        {parts}
      </Box>
    )
    return (
      <Box flexDirection="column">
        {row('marks', [
          ...MARK_NAMES.map(mark => pressable(`mark-${mark}`, () => toggle(mark), chosen(look.marks.includes(mark), mark))),
          // A close holds the claim only while the toolbar goes away, so it shows no word.
          ...(holder !== null
            ? holder === 'save' ? [<Text key="saving" dimColor>saving</Text>] : []
            : [
                ...(isTrying
                  ? [
                      <Button plain key="reset" onPress={() => resetTry($)}>reset</Button>,
                      <Button plain key="save" onPress={() => saveLook($, baseLook)}>save</Button>,
                    ]
                  : []),
                <Button plain key="close" onPress={() => closeToolbar($, baseLook)}>close</Button>,
              ]),
        ])}
        {row('highlight', [
          pressable('highlight-none', setHighlight(''), chosen(look.highlight === '', 'no highlight')),
          pressable('highlight-colour', pickColour, chosen(isColour(look.highlight), 'colour')),
          pressable('highlight-tinted', setHighlight(TINTED), chosen(look.highlight === TINTED, 'tinted')),
          ...(isColour(look.highlight) ? SWATCHES.map(swatch) : []),
        ])}
      </Box>
    )
  })

  // While a reply streams, Claude Code draws its lines as they arrive, before the reply reaches
  // the AssistantMessage site below. Showing each stretch as its short form there too keeps the
  // raw markup from flashing past. As of Claude Code 2.1.302 up to three flushes of a message run at
  // once and the final one does not wait, so each flush filters after the one before it.
  if (filtersStreaming)
    on('classic.MessageDisplay', ($, e, next) => {
      const before = flushes.get(e.message_id)
      const flush = (async () => {
        try {
          const answer = await next(e)
          await before
          return await display($, e, answer, startsOn)
        } catch (error) {
          // A reply whose final flush failed is not kept, so the session is read again when it is drawn.
          if (e.final) sessionKept = undefined
          throw error
        }
      })()
      const settled = flush.then(
        () => undefined,
        () => undefined,
      )
      flushes.set(e.message_id, settled)
      void settled.then(() => flushes.get(e.message_id) === settled && flushes.delete(e.message_id))
      return flush
    })

  // Whether this load of the plugin still waits for Claude Code to ask for the guide, until it asks
  // or the reader is told it has not; and the reply that stood last when a prompt from the composer
  // last passed, undefined before the first. As of Claude Code 2.1.322 the system prompt is composed
  // again for every prompt, after prompt.submit in the terminal and before it in a stream-json
  // session. So a reply that has come since such a prompt, with the wait still on, was written
  // without the guide. Kept here, not in plugin state, so that each load starts the wait over.
  let isAwaitingGuideAsk = sendsGuide
  let replyAtPrompt: string | undefined
  if (sendsGuide)
    on('prompt.compose', async ($, e, next) => {
      isAwaitingGuideAsk = false
      const composed = await next(e)
      // Where stretchtext is off or the plugin's output style is active, skip the system-prompt section.
      if (!(await isOn($, startsOn)) || e.surfaces.length === 0 || e.outputStyle?.name === OUTPUT_STYLE) return composed

      return {
        sections: [
          ...composed.sections,
          { id: 'cc-stretch:guide', text: await guideOf($, trialGuide), scope: 'session' },
        ],
      }
    })

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind !== 'composer') return next(e)

    const opened = await read($, seen)
    const reply = lastReply(await $.session.messages())
    await update($, seen, () => [])
    await update($, newestReply, () => '')
    await update($, lettering, () => null)
    if (!(await isOn($, startsOn))) {
      replyAtPrompt = reply
      return next(e)
    }
    // A stretch that is not a link is drawn open, so it is neither opened nor unopened. Each is named
    // as its paragraph draws it, where a lone period is named with the words before it.
    const written = paragraphsOf(reply)
      .filter(paragraph => paragraph.hasStretch)
      .flatMap(({ text }) => {
        const parts = parse(text)
        const names = namesOf(parts)
        return stretches(parts)
          .filter(isLinkable)
          .map(stretch => openedOf(stretch, names))
      })
    const unopened = written.filter(stretch => !opened.some(was => isSameStretch(was, stretch)))
    // Said once, in a dim line of the transcript that is not sent to Claude (`$.ui.log`, by the plugin
    // API types that Claude Code 2.1.294 and 2.1.302 wrote), unless the output style already supplied it.
    if (isAwaitingGuideAsk && replyAtPrompt !== undefined && reply !== '' && reply !== replyAtPrompt) {
      isAwaitingGuideAsk = false
      const hasStretch = stretches(parse(reply)).some(isOpenable)
      const activeStyle = hasStretch ? OUTPUT_STYLE : await outputStyleOf($)
      if (activeStyle !== OUTPUT_STYLE) $.ui.log(GUIDE_SKIPPED_NOTE)
    }
    replyAtPrompt = reply
    const extra: string[] = []
    if (opened.length > 0 || unopened.length > 0) {
      const quote = (list: OpenedStretch[]) => list.map(stretch => `"${stretch.name}"`).join(', ')
      // A prompt cannot tell whether the reply was drawn where clicks land, so with no clicks the
      // note names both cases.
      extra.push(
        opened.length > 0
          ? `Stretchtext: since your last reply the reader opened ${quote(opened)}.${unopened.length > 0 ? ` They did not open ${quote(unopened)}.` : ''}`
          : 'Stretchtext: no click on a stretch of your last reply was recorded. The reader may have read only the short forms; where clicks do not reach the plugin (the classic renderer, apps other than the terminal and the Claude desktop app), every stretch was drawn open.',
      )
    }
    if (remindsLongContext || trialReminder !== '') {
      const tokens = (await $.session.usage().catch(() => undefined))?.context?.tokens
      if (tokens !== undefined) {
        if (tokens >= REMINDER_THRESHOLD) {
          const reminder = await reminderOf($, trialReminder, remindsLongContext)
          if (reminder !== '') {
            extra.push(reminder)
            await update($, remindedAt, () => tokens)
          }
        } else if ((await read($, remindedAt)) !== 0) {
          await update($, remindedAt, () => 0)
        }
      }
    }
    if (extra.length === 0) return next(e)

    return next({ ...e, context: [...(e.context ?? []), ...extra] })
  }).catch(($, e, next) => next(e))

  // Long tool loops can cross 200k tokens mid-turn (after prompt.submit saw <200k) or pile another
  // 100k+ tokens on top of an earlier reminder. classic.PostToolBatch fires once per resolved batch
  // before the next model request without turning off tool streaming or web-tool backgrounding
  // (unlike tool.call / tool.run, checked on Claude Code 2.1.355).
  if (remindsLongContext || trialReminder !== '')
    on('classic.PostToolBatch', async ($, e, next) => {
      const answer = await next(e)
      try {
        if (e.agent_id !== undefined || !(await isOn($, startsOn))) return answer
        const usageTokens = (await $.session.usage().catch(() => undefined))?.context?.tokens
        if (usageTokens === undefined) return answer
        const tokens = usageTokens + batchTokenEstimate(e.tool_calls)
        const lastAt = await read($, remindedAt)
        if (tokens < REMINDER_THRESHOLD) {
          if (lastAt !== 0) await update($, remindedAt, () => 0)
          return answer
        }
        const baseline = tokens < lastAt ? 0 : lastAt
        if (tokens - baseline < REMINDER_INTERVAL) return answer
        const reminder = await reminderOf($, trialReminder, remindsLongContext)
        if (reminder === '') return answer
        await update($, remindedAt, () => tokens)
        return { ...answer, additionalContext: [...(answer.additionalContext ?? []), reminder] }
      } catch {
        return answer
      }
    }).catch(($, e, next) => next(e))

  // The reply that says why stretches are open on the main screen: the first drawn there since the
  // plugin loaded. As of Claude Code 2.1.301 a render hook cannot write plugin state, so it is kept here.
  let notedRequest: string | undefined
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.props.isSummary === true) return next(e)
    // A stretch still streaming has no closing braces yet; drawing it here keeps the raw markup
    // off the screen until it closes and becomes pressable.
    let text = e.props.text
    let parts = parse(text)
    let all = stretches(parts)
    // Text without a stretch may be a reply the streaming filter already drew short.
    if (all.length === 0) {
      const raw = text.trim() === '' ? undefined : await rawOf($, text)
      if (raw === undefined) return next(e)
      text = raw
      parts = parse(text)
      all = stretches(parts)
      if (all.length === 0) return next(e)
    }

    const isOff = !(await isOn($, startsOn))

    // The desktop app draws markdown links and hands a press on one to the plugin: the whole block is
    // one Markdown whose closed stretches are links that open in place, each open one ending in a «.
    if (e.surface === 'desktop' && !isOff) {
      const { Markdown } = $.ui.resolve(e)
      const member = `${e.requestId}#desktop`
      const open = memberOf(openStretches, { requestId: member })
      const [openKeys, growth] = await Promise.all([read($, open), read($, memberOf(growingStretch, { requestId: member }))])
      const links: string[] = []
      const text = linkedMarkdown(parts, openKeys, all, links, desktopGrowths.has(member) ? growth : null)
      // Open that stretch, or close it with every stretch inside it. Opening one is what the next
      // prompt reports, as a press in the terminal is.
      const press = async (href: string) => {
        const [action, index] = href.slice(HREF.length).split('/')
        const stretch = all[Number(index)]
        if (stretch?.long === undefined || (action !== 'open' && action !== 'close')) return
        const { key, long } = stretch
        const isOpening = action === 'open'
        const duration = durationOf(long, motion)
        // A long form of several lines opens and closes at once, as a block of markdown half arrived
        // (a list mark alone, a fence not closed) is drawn as another block; so does any long form
        // under instant motion or where the engine has no clock to pace a growth by.
        const startedAt = duration === 0 || writeOpen(long).trim().includes('\n') ? undefined : await timeOf($)
        // A growth that could not start leaves the press to open or close at once.
        if (startedAt !== undefined) await growInDesktop($, member, { key, isOpening, startedAt, duration }).catch(() => undefined)
        // A closing leaves the stretches inside it open while it shrinks, as the terminal does: what
        // they still hold in the list is dropped when the stretch next opens.
        await update($, open, list => (isOpening ? [...withoutStretch(list, key), key] : list.filter(k => k !== key)))
        if (!isOpening) return
        const opened = openedOf(stretch, namesOf(parts))
        await update($, seen, list => (list.some(was => isSameStretch(was, opened)) ? list : [...list, opened]))
      }
      return <Markdown key="stretch" text={text} pressableLinks={links} onLinkPress={link => press(link.href)} />
    }

    const marker = e.props.isFirstOfReply ? '⏺ ' : '  '
    if (!isOff && canPress(e)) {
      // A paragraph holding a stretch is drawn by a Client, on the screen's side; the rest is
      // Claude Code's own markdown.
      const { Box, Button, Client, Markdown, Text } = $.ui.resolve(e)
      const [{ order, count }, newest, shown, picked] = await Promise.all([
        read($, memberOf(stretchOrder, { requestId: e.requestId })),
        read($, newestReply),
        read($, lettering),
        read($, pickedLook),
      ])
      const look = storedLook(picked) ?? baseLook
      const isTinted = look.highlight === TINTED
      // The theme matters only once a stretch in this reply is drawn in its colour: open, or with the tinted highlight.
      const isColoured = isTinted || Object.keys(order).length > 0
      // The palette setting, when it names one, wins over the theme setting.
      const named = forcedPalette !== '' ? forcedPalette : isColoured ? await themePaletteOf($) : ''
      // Where neither names a palette, the words take the theme's own colours. A highlight there stays
      // the dark palette's: its text is picked to read on it, whatever the screen.
      const palette = PALETTES[named === '' ? 'dark' : named]
      const wordColours = named === '' ? THEME_COLOURS : palette
      const paragraphs = paragraphsOf(text).map((paragraph, i) => ({ ...paragraph, key: `paragraph-${i}`, member: `${e.requestId}#paragraph-${i}` }))
      const holding = paragraphs.filter(p => p.hasStretch)
      const places = isTinted ? placesOf(holding) : undefined
      // The tinted highlight is each stretch's own, handed to the reply by key in place of the look's.
      const drawnLook: DrawnLook = { ...look, highlight: isColour(look.highlight) ? look.highlight : '' }
      // The terminal says again whether a reply is on screen whenever a scroll changes it; null is off it.
      setNewest(drawnReplies, e.requestId, { text, isOnScreen: e.props.onScreen !== null, paragraphs: holding }, KEPT_DRAWN_REPLIES)
      const parts = await Promise.all(
        paragraphs.map(async ({ hasStretch, text, key, member }) => {
          if (!hasStretch) return <Markdown text={text} />
          const [open, ask] = await Promise.all([read($, memberOf(openStretches, { requestId: member })), read($, memberOf(askedStretch, { requestId: member }))])
          const placed = places?.get(key)
          const tints = tintsOf(order, key, newest === e.requestId ? count - 1 : -1, wordColours, placed)
          const keys = Object.fromEntries((shown?.targets ?? []).filter(one => one.member === member).map(one => [one.key, one.letter]))
          const props: ReplyProps = {
            text,
            open,
            tints,
            ask,
            letters: shown === null ? null : { action: shown.action, keys },
            look: drawnLook,
            highlights: placed === undefined ? {} : highlightsOf(placed, palette),
            motion,
          }
          return <Client key={key} module="./reply.tsx" props={props} width="100%" />
        }),
      )
      // On a reply's first row the bullet and the space after it are Buttons: the first puts up the
      // letters that open, or puts them away when they show; the second does the same for those that
      // close. A chord presses them, and so does a click.
      return (
        <Box flexDirection="row">
          {e.props.isFirstOfReply
            ? [
                <Button key="open-letters" plain label="⏺" action={CHORDS.open} onPress={() => void showLetters($, 'open')} />,
                <Button key="close-letters" plain label=" " action={CHORDS.close} onPress={() => void showLetters($, 'close')} />,
              ]
            : <Text>{marker}</Text>}
          <Box flexDirection="column" flexShrink={1} gap={1}>
            {parts}
          </Box>
        </Box>
      )
    }

    // Where a press is not known to land, or stretchtext is switched off, every stretch is drawn open;
    // on the main screen while stretchtext is on, the first such reply says why.
    const { Box, Markdown, Text } = $.ui.resolve(e)
    const isNoted = !isOff && isMainScreen(e)
    if (isNoted) notedRequest ??= e.requestId
    return (
      <Box flexDirection="row">
        <Text>{marker}</Text>
        <Box flexDirection="column" flexShrink={1}>
          <Markdown text={writeOpen(parts)} />
          {isNoted && notedRequest === e.requestId && <Text dimColor>{MAIN_SCREEN_NOTE}</Text>}
        </Box>
      </Box>
    )
  })

  // A paragraph's Client posts text the reader selected, a hyperlink the reader ctrl- or alt-clicked,
  // and the stretches open in it whenever they change, with the one the reader just opened. Kept
  // here, the open stretches survive a redraw, reach the next prompt and keep their colours.
  on('ui.message', async ($, e, next) => {
    if (!e.module.endsWith('reply.tsx')) return next(e)
    // Text the reader dragged across in a paragraph, where as of Claude Code 2.1.302 the transcript
    // selects nothing itself.
    const copy = copyOf(e.data)
    if (copy !== undefined) {
      const copied = await $.ui.copy({ text: copy, surface: e.surface })
      if (!copied.isCopied) $.ui.toast(`cc-stretch: the selection was not copied: ${copied.reason}`)
      return next(e)
    }
    // A hyperlink the reader ctrl- or alt-clicked, opened without holding the post's chain on another program.
    const followed = followOf(e.data)
    if (followed !== undefined) {
      void follow($, followed)
      return next(e)
    }
    const post = replyPostOf(e.data)
    if (post === undefined) return next(e)
    await update($, memberOf(openStretches, { requestId: `${e.requestId}#${e.element}` }), () => post.open)
    const { opened } = post
    if (opened !== undefined) await update($, seen, list => (list.some(was => isSameStretch(was, opened)) ? list : [...list, { source: opened.source, name: opened.name }]))

    // Each open stretch keeps the count it was opened at, across the reply's paragraphs, which picks
    // its colour outside the tinted highlight; a nested one skips its parent's colour. The newest is the
    // open stretch with the reply's last count.
    const here = `${e.element}#`
    await update($, memberOf(stretchOrder, { requestId: e.requestId }), ({ order, count }) => {
      const kept = Object.fromEntries(Object.entries(order).filter(([at]) => !at.startsWith(here) || post.open.includes(at.slice(here.length))))
      if (opened === undefined) return { order: kept, count }
      const parent = kept[`${here}${parentOf(opened.key)}`]
      const n = hueAfter(count, parent)
      return { order: { ...kept, [`${here}${opened.key}`]: n }, count: n + 1 }
    })
    if (opened !== undefined) await update($, newestReply, () => e.requestId)
    return next(e)
  })

  // While the letters show, the next edit at the prompt puts them away. A key that is one of the
  // letters asks its stretch's paragraph to open or close it, in place as a click does, and is not
  // typed; any other key, including a capital and a letter no stretch has, is typed as usual.
  on('prompt.edit', async ($, e, next) => {
    const shown = await read($, lettering)
    if (shown === null) return next(e)
    await update($, lettering, () => null)
    const typed = e.key?.ctrl === undefined && e.key?.meta === undefined ? e.key?.key : undefined
    const target = shown.targets.find(one => one.letter === typed)
    if (target === undefined) return next(e)
    await update($, memberOf(askedStretch, { requestId: target.member }), last => ({ key: target.key, action: shown.action, n: (last?.n ?? 0) + 1 }))

    return { text: e.text, cursor: e.cursor }
  })

  // A change to the prompt box that is not an edit, such as a recalled history entry or a clear,
  // puts the letters away too. Hooked by exact name (`prompt.change`, Claude Code 2.1.300+) rather
  // than `prompt.*`, so managed setups do not report skipped prompt.context, prompt.section and
  // prompt.attachment hooks (as of Claude Code 2.1.309).
  on('prompt.change', async ($, e, next) => {
    if ((await read($, lettering)) !== null) await update($, lettering, () => null)
    return next(e)
  })
}

/**
 * Puts up the letters for `action`, or puts them away when they already show for it or no stretch
 * in the latest replies on screen takes one.
 */
async function showLetters($: EngineInterface, action: Action): Promise<void> {
  const shown = await read($, lettering)
  const targets = shown?.action === action ? [] : await lettersFor($, action)
  await update($, lettering, () => (targets.length === 0 ? null : { action, targets }))
}

/**
 * A letter for each of the first 26 stretches `action` can act on in the latest three replies on
 * screen holding a stretch, newest first, in reading order within each. The order is read from the
 * session's messages because Claude Code 2.1.301 draws a reply for the first time when it scrolls
 * into view.
 */
async function lettersFor($: EngineInterface, action: Action): Promise<{ letter: string; member: string; key: string }[]> {
  // With their whitespace gone, no reply is found across two messages joined by a line break.
  const written = (await $.session.messages().catch(() => []))
    .filter(message => message.role === 'assistant' && message.text.includes('{{'))
    .map(message => keyOf(message.text))
    .join('\n')
  const replies = [...drawnReplies.values()]
    .filter(reply => reply.isOnScreen)
    .map(reply => ({ reply, at: written.lastIndexOf(keyOf(reply.text)) }))
    .filter(({ at }) => at !== -1)
    .sort((a, b) => b.at - a.at)
    .slice(0, LETTERED_REPLIES)
  const paragraphs = replies.flatMap(({ reply }) => reply.paragraphs)
  const targets = await Promise.all(
    paragraphs.map(async ({ member, text }) => {
      const parts = parse(text)
      const names = namesOf(parts)
      const sectionKey = sectionOf(parts)?.key
      const open = await read($, memberOf(openStretches, { requestId: member }))
      return targetsIn(parts, open, action)
        .filter(stretch => action === 'close' || sectionKey === stretch.key || (names.get(stretch.key) ?? '') !== '')
        .map(stretch => ({ member, key: stretch.key }))
    }),
  )

  return targets.flat().slice(0, LETTERS.length).map((target, i) => ({ ...target, letter: LETTERS.charAt(i) }))
}

/**
 * The tint of each open stretch in one paragraph: its colour by the count it was opened at, or under
 * the tinted highlight by its place, faded unless it was opened at `newest`.
 */
function tintsOf(
  order: Record<string, number>,
  paragraph: string,
  newest: number,
  palette: { soft: string; faded: string }[],
  places?: ReadonlyMap<string, number>,
): Record<string, Tint> {
  const here = `${paragraph}#`
  return Object.fromEntries(
    Object.entries(order)
      .filter(([at]) => at.startsWith(here))
      .flatMap(([at, n]) => {
        const key = at.slice(here.length)
        // Under the tinted highlight a stretch with no place has no colour to keep, so none is made up.
        const place = places === undefined ? n : places.get(key)
        const colours = place === undefined ? undefined : colourAt(palette, place)
        return colours === undefined ? [] : [[key, { words: n === newest ? colours.soft : colours.faded, closer: colours.soft }]]
      }),
  )
}

/**
 * Each pressable stretch's place in a reply, by paragraph then key, which picks its colour under the
 * tinted highlight: counted in reading order across the reply's paragraphs, a nested stretch after the
 * one holding it and never in that one's colour, so a stretch has its colour before it is opened.
 */
function placesOf(paragraphs: { text: string; key: string }[]): Map<string, Map<string, number>> {
  let next = 0
  return new Map(
    paragraphs.map(({ text, key }) => {
      const places = new Map<string, number>()
      // The holding stretch is passed down the parse, not read back from a key, which a short form can spell like a nested one.
      const walk = (segments: Segment[], holder: number | undefined) => {
        for (const segment of segments) {
          if (typeof segment === 'string') continue
          let inside = holder
          if (isLinkable(segment)) {
            inside = hueAfter(next, holder)
            places.set(segment.key, inside)
            next = inside + 1
          }
          walk(segment.long ?? [], inside)
        }
      }
      walk(parse(text), undefined)
      return [key, places]
    }),
  )
}

/** Under the tinted highlight, each stretch's highlight in one paragraph, by key: its colour's deep form. */
function highlightsOf(places: ReadonlyMap<string, number>, palette: readonly { highlight: Hex }[]): Record<string, Hex> {
  return Object.fromEntries(
    [...places].flatMap(([key, place]) => {
      const colours = colourAt(palette, place)
      return colours === undefined ? [] : [[key, colours.highlight]]
    }),
  )
}

/**
 * A reply as markdown for the desktop: each closed stretch a link, each open one its long form then a
 * «, on a line of its own after a rule or a code fence. A link names its stretch by its place in `all`, not by its key, which can hold any character and
 * run past the 2048 characters a `pressableLinks` entry may have (Claude Code 2.1.295). The stretch
 * `growth` names is drawn as that share of its long form's added words, with no link and no «,
 * whether it is open or not: ten redraws a second leave no frames to ease in and out with.
 */
function linkedMarkdown(parts: Segment[], open: readonly string[], all: Stretch[], links: string[], growth: { key: string; progress: number } | null = null): string {
  return parts
    .map(part => {
      if (typeof part === 'string') return part
      const long = part.long ?? []
      switch (drawnAs(part)) {
        case 'text':
          return part.short
        case 'open':
          return long.length === 0 ? part.short : linkedMarkdown(long, open, all, links, growth)
        case 'link': {
          if (growth?.key === part.key) return frameAsMarkdown(grow(part.short, long, growth.progress, nested => linkedMarkdown([nested], open, all, links)))
          const index = all.indexOf(part)
          if (open.includes(part.key)) {
            const close = `${HREF}close/${index}`
            links.push(close)
            return withCloser(linkedMarkdown(long, open, all, links, growth), `[«](${close})`, '\n\n')
          }
          const href = `${HREF}open/${index}`
          links.push(href)
          return `[${labelOf(part.short)}](${href})`
        }
      }
    })
    .join('')
}

/**
 * A short form as link text. Outside code spans, where an escape would show, a link inside it becomes
 * its text and target (the pattern `layout.ts` draws that way in the terminal), and brackets and
 * backslashes are escaped.
 */
function labelOf(short: string): string {
  const plain = (text: string) => text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '$1 ($2)').replace(/([[\]\\])/g, '\\$1')
  let label = ''
  let from = 0
  for (let at = short.indexOf('`'); at !== -1; at = short.indexOf('`', from)) {
    const { stop } = codeSpan(short, at)
    label += plain(short.slice(from, at)) + short.slice(at, stop)
    from = stop
  }

  return label + plain(short.slice(from))
}

/** The engine's time in milliseconds, or undefined where it gives none. */
async function timeOf($: EngineInterface): Promise<number | undefined> {
  try {
    return await $.clock.now()
  } catch {
    return undefined
  }
}

/** A reply with every stretch drawn as its long form, following `drawnAs`. */
function writeOpen(parts: Segment[]): string {
  return parts
    .map(part => {
      if (typeof part === 'string') return part
      const long = part.long ?? []
      switch (drawnAs(part)) {
        case 'text':
          return part.short
        case 'open':
          return long.length === 0 ? part.short : writeOpen(long)
        case 'link':
          return writeOpen(long)
      }
    })
    .join('')
}

function isSameStretch(a: OpenedStretch, b: OpenedStretch): boolean {
  return a.source === b.source && a.name === b.name
}

/** A Client's post, if it is one: the open stretches, and the one just opened. */
function replyPostOf(data: unknown): ReplyPost | undefined {
  if (typeof data !== 'object' || data === null || !('open' in data) || !Array.isArray(data.open)) return undefined
  const open = data.open.filter((key): key is string => typeof key === 'string')
  const opened: unknown = 'opened' in data ? data.opened : undefined
  if (typeof opened !== 'object' || opened === null || !('name' in opened) || !('source' in opened) || !('key' in opened)) return { open }
  const { name, source, key } = opened

  return typeof name === 'string' && typeof source === 'string' && typeof key === 'string' ? { open, opened: { name, source, key } } : { open }
}

/** A Client's post of a web link to open, if it is one. */
function followOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('follow' in data)) return undefined
  return typeof data.follow === 'string' && isWebLink(data.follow) ? data.follow : undefined
}

/** A Client's post of text to copy, if it is one. */
function copyOf(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null || !('copy' in data)) return undefined
  return typeof data.copy === 'string' && data.copy !== '' ? data.copy : undefined
}

/** The text of the model's last reply: its rows after the person's last prompt. */
function lastReply(messages: SessionMessage[]): string {
  const texts: string[] = []
  for (const message of [...messages].reverse()) {
    if (message.role === 'user' && (message.toolResults?.length ?? 0) === 0 && message.text !== '') break
    if (message.role === 'assistant') texts.unshift(message.text)
  }

  return texts.join('\n')
}

// A press on a Client, or on the tool-call fold's link, is known to land only in the fullscreen
// terminal. In the desktop app (Claude Code 2.1.293) a press on a Client's one-cell « missed, so the
// desktop draws stretches as Markdown links instead (above).
function canPress<E extends Pick<RenderInput, 'surface' | 'viewport'>>(e: E): e is E & { surface: 'terminal' } {
  return e.surface === 'terminal' && e.viewport?.isFullscreen === true
}

// The terminal's main screen prints each reply into its scrollback, where nothing can change it.
// Unknown is not the main screen, and the phone app's `false` is not the terminal's.
function isMainScreen(e: Pick<RenderInput, 'surface' | 'viewport'>): boolean {
  return e.surface === 'terminal' && e.viewport?.isFullscreen === false
}

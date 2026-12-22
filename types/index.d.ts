declare module 'claude-code' {
  interface PluginState {
    'cc-stretch': {
      /** Per paragraph of a reply drawn by a Client: the keys of the stretches the reader has open. */
      open: StateFamily<string[]>
      /**
       * The stretches the reader opened since their last prompt: each as written and by the name the
       * note to Claude gives it, which together tell apart two with the same short form after
       * different words.
       */
      seen: Shaped<{ source: string; name: string }[]>
      /**
       * Per reply drawn in the desktop app: the stretch growing open or shrinking shut there, and how
       * much of its long form shows, 0 to 1; null while none is.
       */
      growing: StateFamily<{ key: string; progress: number } | null>
      /** Per group of tool calls: whether the reader opened it. */
      groups: StateFamily<boolean>
      /**
       * Per reply: the count each open stretch was opened at, keyed `<paragraph>#<stretch key>`, which
       * picks the newest and, outside the tinted highlight, its colour; and the count the next one
       * opened takes.
       */
      order: StateFamily<{ order: Record<string, number>; count: number }>
      /** The request id of the reply in which a stretch was opened last, until the next prompt; empty for none. */
      newest: string
      /**
       * Per paragraph of a reply drawn by a Client: the stretch the reader last asked to open or close
       * from the keyboard, numbered so each ask acts once; null before any.
       */
      ask: StateFamily<{ key: string; action: 'open' | 'close'; n: number } | null>
      /**
       * While letters show, until the next edit or other change to the prompt, a submitted prompt or
       * their chord again: whether they open or close, and each one's stretch, by paragraph member
       * and stretch key; null while none show.
       */
      lettering: { action: 'open' | 'close'; targets: { letter: string; member: string; key: string }[] } | null
      /** The style the toolbar is trying (marks, highlight: a hex colour, `tinted` or empty), drawn in place of the saved one until saved; null for none. */
      look: { marks: string[]; highlight: string } | null
      /** Whether /cc-stretch:stretch turned stretchtext on or off for this session; null until run, while `startOn` (or the plugin's output style) decides. */
      switched: boolean | null
      /** Whether /cc-stretch:style has the toolbar open. */
      toolbar: boolean
      /** Which action holds the toolbar's one-at-a-time claim, a save or a close; null while none does. */
      busy: 'save' | 'close' | null
      /**
       * Each streaming message's filter state (open stretches, code fence and code span) as its last
       * flush left it, by message id, until its final flush, or until another message begins while
       * none of its flushes is pending; null for a message left as written.
       */
      streams: Record<string, { open: { isLong: boolean }[]; fence: string | undefined; span: string | undefined } | null>
      /** The guide this session carries under the `trialGuide` setting, once settled; null until then. */
      guide: string | null
      /** The long-context reminder this session carries under `trialReminder`, once settled; null until then. */
      reminder: string | null
      /** Context token count when the last long-context reminder was attached; 0 before any or after compaction below 200k. */
      remindedAt: number
    }
  }
}

# Benchmark Audit and 0.6.0 Report

This report records what changed in the `cc-stretch` benchmark suite, what happened when we reran the public numbers on the `0.6.0` guide under Claude Code `2.1.334`, and what still breaks in real working sessions. It contains aggregate counts and synthetic task findings only — no text from private transcripts.

## Limits to read first

1. **One author and one workflow.** Every replay turn (`69` replies across `18` sessions in `4` greenfield coding projects) and every native `0.6.0` working session (`166` stretched replies across `57` sessions) comes from one developer whose instructions require a closing markdown status block on every reply. Hiding that block accounts for a steady share of the word savings. Users with short plain replies will save less.
2. **Offline rewrites compress much harder than live sessions.** Rewriting finished plain replies under `0.6.0` gives a `28%` skim (`95%` session interval `23%–33%`). Real `0.6.0` replies written in one pass during tool work have a `48%` skim on stretched replies (`52%` across all Opus 5.5 replies when unstretched long replies are included). Neither number alone describes the whole plugin; both are needed.
3. **Fixing topic labels in `0.6.0` raised `keeps-short-words` breaches in live Opus sessions.** When Opus 5.5 writes a real summary sentence in `short` instead of a label, its `long` form drops or reorders at least one word of that summary in `48%` of stretched replies (`43%` when closing blocks are left out). Offline rewrites hide this (`4%` breach rate).
4. **Forced text mode in `resend.ts --no-tools` stops `tool_use` exits, not `xhigh` empty-text exits.** Setting `tool_choice: {"type":"none"}` cut `tool_use` exits on recorded live requests from `33%–50%` to `0%` (`0/18`), but `3/18` (`17%`) requests at `xhigh` effort exited `0` with thinking blocks and empty text after the model decided during thinking that it wanted a tool.

---

## 1. Headline numbers: before vs after

| measure | published (`0.1.0`, old grader) | `0.1.0` re-graded (blind, separated) | `0.6.0` paired replay & coverage | `0.6.0` native working sessions |
|---|---|---|---|---|
| sample | 69 replies (18 sessions) | same 69 replies (18 sessions) | same 69 replies (18 sessions) | 166 stretched replies (57 sessions) |
| `skim / original` (or `skim / full`) | **17%** | **17%** (CI `15%–19%`) | **28%** (CI `23%–33%`, median `29%`) | **48%** of `full` (`52%` read on 105 noted) |
| `full / original` | 106% | 106% | **103%** | n/a (no unstretched twin) |
| content/number/negation recall | 99% (min 96%) | 99% (min 96%) | **99%** (min 95%) | n/a |
| `skim` coverage, top-3 points | **68%** | **68%** | **87%** (+19 pts) | n/a |
| `skim` coverage, all 158 points | **45%** | **46%** (47 yes, 51 partly, 60 missed) | **69%** (+23 pts; 89 yes, 39 partly, 30 missed) | n/a |
| `original` control coverage (all / top-3) | 99% / 99% | 98% / 100% | **99% / 99%** | n/a |

**Main takeaway:** The `0.6.0` guide puts `11` percentage points more of the reply into view up front (`17% -> 28%` in replay) and gets back `19` to `23` percentage points of answer coverage (`68% -> 87%` on top-3 points, cutting missed points in half from `60` to `30`).

---

## 2. What was broken in the earlier benchmark — and what held up

### Defects fixed in code

- **Stale public numbers (`results.md`, `README.md`, `bench/README.md`).** The repo shipped `0.6.0` while publishing `0.1.0` replay numbers (`17%` skim, `45%` coverage) and `5` native replies from the single session that built the plugin.
- **Mismatched denominators and synthetic test leakage in `live.ts`.** `live.ts` printed `words with every stretch closed` across *all* guided replies (where an unstretched reply has `skim = full = 100%`) directly above `words the reader had then read` restricted to *replies followed by a reading note*. On real transcripts that produced impossible-looking pairs such as `49% closed` beside `43% read`, even though `read >= skim` holds on every reply. `live.ts` also included `product test` sessions (`172` automated test replies on this machine) and pooled automated zero-click panes with interactive sessions. Both denominators now use the noted-reply subset side by side, `product test` sessions are excluded automatically, and link clicks are reported both overall and inside sessions with at least one click.
- **Asymmetric "innocent until proved harmful" adoption rule in `counts.ts`.** The old trial rule required `high < 0` on one chosen target metric and passed every other metric unless `low > 0` proved harm, with no minimum session floor. A secondary metric with baseline `0%` or wide `12`-session intervals could jump by `+10` to `+20` points and still pass. `verdictOf()` in `counts.ts` (wired to `--target`, `--min-sessions`, and `--margin` in `live.ts`) now requires at least `30` sessions per arm by default and tests non-inferiority (`high <= +5` percentage points) on secondary rates.
- **Markup-inflated length filter and pooled confounding in `depth.ts`.** `depth.ts` tested `words(turn.reply) >= 150` on raw markup (`short` + `long`), pushing shorter stretched replies over `150` while leaving equivalent plain replies under `150`. It now measures `words(render(turn.reply, 'all'))` and prints a within-session cohort table across guided sessions that span `< 100k` to `200k+` context tokens.
- **Tokenizer, safety-refusal, and broken-default bugs (`measure.ts`, `ab.ts`, `report.ts`, `replay.ts`).**
  - `words()` and `recall()` in `measure.ts` now count numbers (`0`, `404`, `2.1.302`), short negations (`no`, `not`, `nor`, `off`), and CJK/Southeast Asian characters.
  - `isRefusal()` rejects safety-classifier stop strings as errors instead of scoring them as short valid answers, and `ab.ts` prints a safeguard warning before halting after repeated refusals.
  - `ab.ts run` defaulted `--writer` to `haiku`, which writes no stretches on unprompted tasks (`Claude Code 2.1.301+`); defaults are now `--writer opus` and `--judge sonnet`, backed by `bun bench/ab.ts check-judge`.
  - `report.ts` recomputes `skim` and `full` from saved `text`, adds session counts, and computes `10,000`-draw session-bootstrap `95%` intervals. `replay.ts` sorts directory walks, keeps slot order across workers, runs inside a blank temporary directory with `--safe-mode` and a `15`-minute timeout, and accepts `--slots <file>` for exact paired reruns.

### Earlier results that held up when tested

- **Joint grading did not cause `0.1.0`'s low coverage (`45% / 68%`).** In the original `coverage.ts`, one grader extracted points from `original` (without `turn.prompt`) and scored both readers in the same prompt, where the `original` reader's full notes sat beside the `skim` reader's brief notes. We split `coverage.ts` into three isolated calls: point extraction from `turn.prompt` + `original`, then two separate `CHECK` calls that each see only one reader's notes and never see `original`. Re-grading the exact `0.1.0` rewrites (`158` frozen points across `20` turns, Opus 5.5 under Claude Code `2.1.334`) gave **46% all-point / 68% top-3** (`98% / 100%` for the original control), within `1` point of the published `45% / 68%`. The earlier score was measuring a real defect in the `0.1.0` guide, not grader anchoring.
- **Guided stretch rate across long sessions (`depth.ts`).** Measuring `full` words (`>= 150`) across `2,281` local transcripts (`3,962` guided long replies and `3,105` unguided long replies) gave **92%** (`3,648 / 3,962`) stretched with the guide vs **0%** (`10 / 3,105`) without it, matching the issue #8 figure.

---

## 3. Paired `0.1.0` vs `0.6.0` replay and layout audit

All `69` sampled turns (`68` >= 40 words rewritten, `1` < 40 words kept as written, across `18` sessions in `4` projects) were rewritten with Opus 5.5 under the `0.6.0` guide on Claude Code `2.1.334`, then scored against the exact `158` points frozen on `0.1.0`.

### Per-project replay (`0.1.0` -> `0.6.0`)

| project | sessions | replies | `0.1.0` skim / original (95% CI) | `0.6.0` skim / original (95% CI) | `0.1.0` -> `0.6.0` full / original |
|---|---|---|---|---|---|
| project A | 4 | 20 | 17% (12%–18%) | **36%** (30%–38%) | 107% -> 103% |
| project B | 6 | 20 | 21% (17%–25%) | **28%** (23%–36%) | 106% -> 104% |
| project C | 1 | 9 | 12% (n/a, 1 session) | **19%** (n/a, 1 session) | 106% -> 105% |
| project D | 7 | 20 | 16% (13%–20%) | **25%** (18%–31%) | 106% -> 103% |
| **all** | **18** | **69** | **17%** (15%–19%) | **28%** (23%–33%) | **106% -> 103%** |

### Structural rule breaches across the 68 rewrites (`0.1.0` -> `0.6.0`)

| check | `0.1.0` rewrites | `0.6.0` rewrites | change |
|---|---|---|---|
| links in view | 397 | 505 | +108 granular links |
| replies where a link hides sections or a list | 47 / 68 (69%) | 20 / 68 (29%) | -40 pts (79 -> 32 links) |
| wordless lone-period links (`short-form-has-words`) | 15 / 68 (22%) | 1 / 68 (1%) | -21 pts |
| `keeps-short-words` broken | 9 / 68 (13%) | 3 / 68 (4%) | -9 pts |
| closing-block stretch drops a word of its gist | 4 / 68 (6%) | 0 / 68 (0%) | -6 pts |

In offline rewrites, `0.6.0` improved every layout metric while lifting `skim` coverage from `46%` to `69%` (`68%` to `87%` on top-3 points). The next section shows why offline rewrites are not enough on their own.

---

## 4. Native `0.6.0` working sessions and re-evaluation of the `0.6.0` live trial

### Post-adoption `0.6.0` working sessions (`2026-11-26` to `2026-12-02`)

Excluding `172` replies in `product test` sessions leaves `187` guided working replies under `0.6.0` on this machine (`167` on `claude-opus-5-5` across `59` sessions, `16` on `claude-fable-5-2` across `6` sessions, `4` on `claude-sonnet-5-5` across `1` session). Across all models, `166` replies in `57` sessions hold at least one stretch (`native.ts`):

- **Skim and read shares (`native.ts`).** Across all `166` stretched replies, `skim / full` is **48%** (`33,001 / 69,017` words). On the `105` stretched replies followed by a reading note, `skim / full` is **48%** (`23,454 / 48,579` words) and `read / full` is **52%** (`25,366 / 48,579` words).
- **Opus 5.5 live error rates (`live.ts`, `59` sessions, `167` replies).**
  - Long replies (`>= 150` full words) with no stretch: **9%** (`13 / 145`). Including unstretched replies puts overall `skim / full` at `52%`.
  - Links opened where a reading note followed: **10%** (`37 / 380`) across all noted replies, and **12%** (`37 / 302`) inside sessions with at least one click.
  - `keeps-short-words` broken: **48%** (`64 / 132`), and **43%** (`57 / 132`) with closing blocks left out.
  - Link hides several sections or a list: **17%** (`22 / 132`).
  - Reply under `40` words still holds a stretch: **80%** (`4 / 5`, small sample).

### What the stricter adoption gate (`verdictOf`) says on the `0.6.0` trial transcripts

Re-running `live.ts --since 2026-11-12 --target label --min-sessions 30 --margin 5` on this machine's `209` trial transcripts (`72` `pre-0.6.0` Opus sessions vs `63` `0.6.0` Opus sessions, after removing `product test` sessions):

1. **Aligned reading denominators resolve the `read < skim` paradox.** On noted Opus replies, `pre-0.6.0` went from `36%` closed to `41%` read (`7%` links opened; `8%` in clicked sessions), and `0.6.0` went from `44%` closed to `45%` read (`3%` links opened; `4%` in clicked sessions). Readers clicked half as often under `0.6.0` because `8` percentage points more of the reply was already in view.
2. **Primary target passed; secondary guardrail failed on Opus.** Under `verdictOf`, `0.6.0` passed its primary target on Opus (judged labels fell `-10` points, `95%` session CI `-17` to `-4`), **failed** the `+5`-point non-inferiority guardrail on `keeps-short-words` outside closing blocks (`38% -> 48%`, `+9` points, `95%` CI `-8` to `+24`), and flagged Fable (`12` vs `20` sessions) and Sonnet (`5` vs `2` sessions) as underpowered (`< 30` sessions per arm) instead of silently passing them.

Why `keeps-short-words` rose when labels fell: under `pre-0.6.0`, Opus often wrote a short label (`{{Details.|...}}`) or appended words after a short stem. Under `0.6.0`, Opus writes a fuller summary sentence in `short`, then writes the `long` paragraph naturally without checking that every word of `short` survived in order.

---

## 5. Context depth and plain-reply stickiness (`depth.ts`)

Running the fixed `depth.ts` (`>= 150` rendered `full` words) across `2,281` transcripts (`3,962` guided long replies):

| context tokens read | all guided sessions | within the 44 sessions spanning `< 100k` to `200k+` |
|---|---|---|
| under 100k | 96% (164 / 170) | **96%** (65 / 68) |
| 100k to 200k | 95% (973 / 1,028) | **97%** (380 / 393) |
| 200k to 400k | 93% (1,466 / 1,575) | **95%** (548 / 576) |
| 400k+ | **88%** (1,045 / 1,189) | **85%** (339 / 397) |
| **all** | **92%** (3,648 / 3,962) | **93%** (1,332 / 1,434) |

Stretch generation stays flat at `95%–97%` all the way from `< 100k` to `400k` context tokens inside the same sessions, then drops by `10` to `11` points (`95%–96% -> 85%`) past `400k`.

Checking turn-to-turn transitions inside those guided sessions shows the mechanism:
- After a **stretched** long guided reply, the next long guided reply stretches **96%** of the time (`3,153 / 3,286`).
- After a **plain** long guided reply, the next long guided reply stretches **47%** of the time (`129 / 276`).

Once one long reply in a deep session drops stretch markup, the session's own recent assistant turns pull subsequent replies toward plain markdown half the time.

---

## 6. Closing the offline-vs-live gap in `resend.ts`

### Why changed guides lost half their replies to tool calls

Previously, resending live requests under a modified guide saw roughly twice as many `tool_use` exits as resending under the session's original guide (`docs/BACKLOG.md`, `closing-gist-kept`). To isolate the cause, we added a `neutral-edit` variant (`# Stretchtext replies` -> `# Stretchtext reply guide`, changing zero rules) and resent `6` recorded Opus 5.5 `xhigh` cases under Claude Code `2.1.334` without `--no-tools`:

- `g0` (exact recorded guide): **0 / 6 (0%)** asked for a tool (`6` text replies).
- `closing-gist-first`: **2 / 6 (33%)** asked for a tool (`4` text replies).
- `neutral-edit` (title tweak only): **3 / 6 (50%)** asked for a tool (`3` text replies).

Changing *any* bytes in the system prompt invalidates the prompt cache prefix from that block onward and shifts borderline sampling at turn boundaries toward another tool call. Without censoring control, only `3 / 6` cases produced text across all three arms.

### `--no-tools` (`tool_choice: {"type":"none"}`) and `resend.ts grade`

Adding `--no-tools` keeps the recorded `tools` definitions intact on the wire while setting `tool_choice: {"type":"none"}`, and `resend.ts grade` scores every text reply for judged labels and blind-reader skim coverage against points extracted from the recorded reply. Across the same `6` Opus `xhigh` cases (`18` requests) comparing `g0`, `closing-gist-first`, and `series-keep-sum`:

- **`tool_use` exits dropped from `33%–50%` to `0 / 18 (0%)`**, raising paired text cases from `3 / 6` to `4 / 6`.
- **Residual `xhigh` limit:** `3 / 18 (17%)` requests (`1` on `closing-gist-first`, `2` on `series-keep-sum`) returned exit `0` with thinking tokens and `text: ""` when Opus decided during thinking to inspect another file and stopped when tool calls were disallowed.
- **Paired results across the `4` common cases:**
  - `g0`: dropped closing gist in `3 / 3` stretched closing blocks; `4%` judged labels; `71%` top-3 skim coverage; `172 / 484` words closed/open.
  - `closing-gist-first`: dropped closing gist in **1 / 3** (`2 / 3` began with the gist line); `9%` judged labels; `75%` top-3 skim coverage; `167 / 435` words closed/open.
  - `series-keep-sum`: dropped closing gist in `1 / 1` (`3` left the closing block open in view); `14%` judged labels; **79%** top-3 skim coverage; `247 / 502` words closed/open.

---

## 7. Closing the offline-vs-live gap in `ab.ts`: multi-turn habits and reading notes

We verified the judge first (`bun bench/ab.ts check-judge --judge sonnet` passed all `4 / 4` controls under Claude Code `2.1.334`), then ran `6` new multi-turn tasks (`3` wire-accurate `<system-reminder>` reading-note tasks and `3` seeded 2-turn session-habit tasks) across `4` arms × `2` repeats with Opus 5.5 (`high` effort) and Sonnet judging (`48` graded answers, `0` forbidden claims).

### Finding A: 2-turn seeded histories reproduce `closing-gist-kept` failures offline

On single-turn tasks in `tasks.ts`, Opus broke `closing-gist-kept` in `0 / 126` (`0%`) answers, making guide changes untestable without live trials or `1 MiB` resends. Seeding just two realistic prior turns whose closing stretches use summary gists (`habit-closing-drift` and held-out `habit-closing-handoff`) produced **10 / 16 (63%)** dropped closing gists across arms (`2 / 4` on `g0`, `3 / 4` on `without-reading-note`, `3 / 4` on `closing-gist-first`, `3 / 4` on `series-keep-sum`). Once two prior turns in conversation history model a closing stretch whose gist is not repeated verbatim inside the `---` block, `closing-gist-first`'s system-prompt wording alone does not override the in-context pattern.

By contrast, on `habit-section-relay` (seeded with two prior turns that hid subagent findings behind `{{What the note says.|...}}` and `{{Audit details.|...}}` label links), all `4` arms overcame the prior label habit: `0` judged labels across all `8` answers, and `8 / 8` named all three database findings in the skim (`series-in-view` passed `8 / 8` once `'connection leak'` was listed beside `'pool'` and `'idle_in_transaction'` in `tasks.ts`).

### Finding B: Repeating the reading-note rule in `hooks/guide.ts` hurts skim coverage via "second-time re-hiding"

When a reader leaves stretches closed, `hooks/register.tsx` injects a `<system-reminder>` right before the user's next message (`Stretchtext: in your previous reply ... Leave that unless it matters now; if it does, say it again.`). `hooks/guide.ts` repeats the same instruction in a `45`-word paragraph in the system prompt.

Across the three reading-note tasks (`note-unopened-lock`, `note-partial-open`, and held-out `note-unopened-env`), **removing** that paragraph from the system guide (`without-reading-note`) beat `g0` on every task:

| task | `g0` skim know | `without-reading-note` skim know | `closing-gist-first` skim know | `series-keep-sum` skim know |
|---|---|---|---|---|
| `note-unopened-lock` | 63% | **75%** | 88% | 75% |
| `note-partial-open` | 88% | **100%** | 88% | 100% |
| `note-unopened-env` (held-out) | 75% | **100%** | 88% | 75% |
| **mean across 3 note tasks** | **75%** | **92%** | **88%** | **83%** |

Inspection of the answers shows why:
1. `<system-reminder>` at the point of use is already enough — `full` coverage was `92%` under `without-reading-note` vs `89%` under `g0`, with `0` forbidden claims (`"You already read..."`) in any arm.
2. Under `g0`, Claude obeyed "say it again" in `full`, **and wrapped the unopened critical warning inside a closed stretch a second time in `skim`** (for example, answering `"No, wait for Sunday."` in `skim` while hiding the unopened 4-minute 95M-row table lock detail inside a new stretch).

### Finding C: Token-boundary bug surfaced in `hooks/grow.ts`

On `habit-section-relay`, three answers wrote `short` = `"a missing index on orders"` and `long` = `"a missing index on orders(organization_id, created_at)"`. `dropsWords` flagged `keeps-short-words` broken because `bare()` in `hooks/grow.ts` strips punctuation only at token edges: `orders` does not match `orders(organization_id`. Both the live growth matcher and `keeps-short-words` treat `word(args)` as a dropped word whenever `(` attaches without a space.

---

## 8. Recommended next steps

1. **Test `without-reading-note` (or a sharper rule: *"when an unopened detail matters now, state it in view, not inside another stretch"*)** across the full `tasks.ts` suite and a `30`-session live trial.
2. **Target Opus 5.5's `43%` non-closing `keeps-short-words` breach rate.** Offline tasks now catch it on multi-turn runs (`5 / 8` choosing, `2 / 4` held-out on `g0`); any candidate fix should clear `--min-sessions 30 --margin 5` in `live.ts` before replacing `hooks/guide.ts`.
3. **Fix mid-token `(` splitting in `hooks/grow.ts` (`orders` vs `orders(...)`)** in its own plugin PR with layout tests, so code identifiers gaining call/column parentheses keep their short-form words anchored on screen.
4. **Reset turn-to-turn plain drift past `400k` tokens or after an unstretched long reply** only if live usage regularly crosses `400k` tokens (`depth.ts` shows `96%` stability below `400k`).

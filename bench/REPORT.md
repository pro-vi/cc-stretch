# Benchmark Audit and 0.6.0 Report

This report records what changed in the `cc-stretch` benchmark suite, what happened when we reran the public numbers on the `0.6.0` guide under Claude Code `2.1.334`, and what still breaks in real working sessions. It contains aggregate counts and synthetic task findings only — no text from private transcripts.

## Limits to read first

1. **One author and one workflow.** Every replay turn (`69` replies across `18` sessions in `4` greenfield coding projects) and every native `0.6.0` working session (`150` stretched replies across `41` sessions after excluding recorded product-test and release-film demo sessions) comes from one developer whose instructions require a closing markdown status block on every reply. Hiding that block accounts for a steady share of the word savings. Users with short plain replies will save less.
2. **Offline rewrites compress much harder than live sessions.** Rewriting finished plain replies under `0.6.0` gives a `28%` skim (`95%` session interval `23%–33%`). Real `0.6.0` working replies written in one pass during tool work have a `49%` skim on stretched replies (`53%` read after clicks on the `102` replies with a reading note; `54%` closed across all `155` guided Opus 5.5 replies when unstretched replies are included). Neither number alone describes the whole plugin; both are needed.
3. **Fixing topic labels in `0.6.0` raised `keeps-short-words` breaches in live Opus sessions.** When Opus 5.5 writes a real summary sentence in `short` instead of a label, its `long` form drops or reorders at least one word of that summary in `52%` of stretched long replies (`47%` when closing blocks are left out). Offline rewrites hide this (`4%` breach rate).
4. **Forced text mode in `resend.ts --no-tools` stops `tool_use` exits, not `xhigh` empty-text exits.** Setting `tool_choice: {"type":"none"}` cut `tool_use` exits on recorded live requests from `33%–50%` to `0%` (`0 / 18`), while `3 / 18` (`17%`) requests at `xhigh` effort exited `0` with thinking blocks and empty text (`replied with no text`, preserved across resumes as `'empty'` rather than overwritten) after the model decided during thinking that it wanted a tool.

---

## 1. Headline numbers: before vs after

| measure | published (`0.1.0`, old grader) | `0.1.0` re-graded (blind, separated, HEAD counter) | `0.6.0` paired replay & coverage | `0.6.0` native working sessions |
|---|---|---|---|---|
| sample | 69 replies (18 sessions) | same 69 replies (18 sessions) | same 69 replies (18 sessions) | 150 stretched replies (41 sessions) |
| `skim / original` (or `skim / full`) | **17%** | **17%** (CI `15%–19%`) | **28%** (CI `23%–33%`, median `29%`) | **49%** of `full` (`53%` read on 102 noted) |
| `full / original` | 106% | 106% | **103%** | n/a (no unstretched twin) |
| content/number/negation recall | 99% (min 96%, word set) | 99% (min 94%, ordered numbers/negations) | **99%** (min 91%, ordered numbers/negations) | n/a |
| `skim` coverage, top-3 points (20 replies) | **68%** | **68%** | **87%** (+19 pts) | n/a |
| `skim` coverage, all 158 points (20 replies) | **45%** | **46%** (47 yes, 51 partly, 60 missed) | **69%** (+23 pts; 89 yes, 39 partly, 30 missed) | n/a |
| `original` control coverage (all / top-3) | 99% / 99% | 98% / 100% | **99% / 99%** | n/a |

**Main takeaway:** The `0.6.0` guide puts `11` percentage points more of the reply into view up front (`17% -> 28%` in replay) and gets back `19` to `23` percentage points of answer coverage on the `20` graded replies (`68% -> 87%` on top-3 points, cutting missed points in half from `60` to `30`).

---

## 2. What was broken in the earlier benchmark — and what held up

### Defects fixed in code

- **Stale public numbers (`results.md`, `README.md`, `bench/README.md`).** The repo shipped `0.6.0` while publishing `0.1.0` replay numbers (`17%` skim, `45%` coverage) and `5` native replies from the single session that built the plugin.
- **Mismatched denominators, quote-split clicks, and test/demo leakage (`measure.ts`, `native.ts`, `live.ts`).** `live.ts` printed `words with every stretch closed` across *all* guided replies (where an unstretched reply has `skim = full = 100%`) directly above `words the reader had then read` restricted to *replies followed by a reading note*, producing impossible-looking pairs such as `49% closed` beside `43% read`. `openedFrom()` split reading notes on every `"` instead of `", "`, losing clicks on stretch names containing internal double quotes (`3` of `29` real notes with clicks, shifting native `read / full` by `1` point to `53%`), and automated `recorded product test` and `recorded product demo` sessions were not both filtered across `live.ts`, `native.ts`, and `depth.ts`. Both denominators now use the noted-reply subset side by side, `openedFrom()` preserves internal quotes, test and film-demo sessions are excluded everywhere (`32` guided test/demo replies excluded inside the `2026-11-26..2026-12-02` window), and link clicks are reported both overall and inside sessions with at least one click.
- **Asymmetric, order-sensitive adoption rule (`counts.ts`, `live.ts`).** The old trial rule required `high < 0` on one target metric and passed every other metric unless `low > 0` proved harm, with no session floor and insertion-order bootstrap draws. `talliesOf()` and `verdictOf()` now sort sessions canonically by session ID, require `--min-sessions` (default `30`), keep inclusive `keeps-short-words` as an active guardrail, test upper-bound non-inferiority (`high <= +5` points), floor small-sample candidate guardrails by the session-cluster unseen-failure bound (`1 - (1 - candRate) * 0.05^(1/S) - baseRate`, keeping correlated replies within a session clustered, needing `>= 59` candidate sessions for `+5` points at zero failures, and increasing monotonically with failure count), fail rare guardrails on observed excess while naming unchecked rare guardrails explicitly on the verdict line, and withhold `--target` adoption when eligible links lack saved label verdicts.
- **Markup-inflated length filter and pooled confounding in `depth.ts`.** `depth.ts` tested `words(turn.reply) >= 150` on raw markup (`short` + `long`), pushing shorter stretched replies over `150` while leaving equivalent plain replies under `150`. It now measures `words(render(turn.reply, 'all'))`, excludes test/demo sessions, and pairs each deep context bucket against the same session's own `under 100k` rate (weighting each paired session equally) so cross-session Simpson's paradox cannot manufacture a drop.
- **Tokenizer, recall-ordering, judge-preflight, streaming-flush, and CSV-provenance fixes (`measure.ts`, `grading.ts`, `ab.ts`, `resend.ts`, `replay.ts`, `coverage.ts`, `report.ts`).**
  - `words()` and `recall()` count numbers (`0`, `404`, `2.1.302`), short negations (`no`, `not`, `nor`, `off`), and CJK/Southeast Asian characters, with numbers and negations matched in order via longest common subsequence so dropped duplicate negations and swapped numbers reduce recall.
  - `isRefusal()` rejects short (`< 40`-word) safety-classifier stops as errors without flagging long prose that quotes classifier strings, and `ab.ts` warns both at halt time and on resume before resending safety-refused slots.
  - `verifyJudgeControls()` checks `6` controls (`3` `KEY`, `1` `CHECK`, and `2` mirrored `LABELS` so position-only and rubber-stamp judges fail) upfront in `check-judge`, `ab.ts`, and `resend.ts grade`, stopping job dispatch immediately on any control failure or call error; `ASKING_CODE` also hashes `hooks/layout.ts`.
  - `replay.ts` and `coverage.ts` flush contiguous completed slots immediately (checking `--points-out`, `--slots`, and `--points-in` upfront before model calls), `report.ts` requires explicit `--replay`/`--coverage`/`--native` flags on overrides, checks coverage-to-replay slot membership, writes its exact generating command in `results.md`, and emits count-only rows for all three sections (`replay`, `coverage`, `native`) in `results.csv`.

### Earlier results that held up when tested

- **Joint grading did not cause `0.1.0`'s low coverage (`45% / 68%`).** Splitting `coverage.ts` into prompt-aware `POINTS` extraction plus two isolated `CHECK` calls that never see `original` or the other reader gave **46% all-point / 68% top-3** (`98% / 100%` for the original control) on the exact `0.1.0` rewrites (`158` frozen points across `20` turns, Opus 5.5 under Claude Code `2.1.334`), within `1` point of the published `45% / 68%`.
- **Guided stretch rate across long sessions (`depth.ts`).** Measuring `full` words (`>= 150`) across `1,947` working transcripts (`337` test/demo transcripts excluded; `4,061` guided long replies and `3,049` unguided long replies) gave **92%** (`3,741 / 4,061`) stretched with the guide vs **0%** (`6 / 3,049`) without it, matching the issue #8 figure.

---

## 3. Paired `0.1.0` vs `0.6.0` replay and layout audit

All `69` sampled turns (`68` >= 40 words rewritten, `1` < 40 words kept as written, across `18` sessions in `4` projects) were rewritten with Opus 5.5 under the `0.6.0` guide on Claude Code `2.1.334`, refreshed under HEAD's `measure.ts` (`41,286` original words across both columns), and scored against the exact `158` points frozen on `0.1.0`.

### Per-project replay (`0.1.0` -> `0.6.0`, both measured with HEAD `measure.ts`)

| project | sessions | replies | `0.1.0` skim / original (95% CI) | `0.6.0` skim / original (95% CI) | `0.1.0` -> `0.6.0` full / original |
|---|---|---|---|---|---|
| project A | 4 | 20 | 17% (12%–18%) | **36%** (30%–38%) | 107% -> 103% |
| project B | 6 | 20 | 21% (17%–25%) | **28%** (23%–36%) | 106% -> 104% |
| project C | 1 | 9 | 12% (n/a, 1 session) | **19%** (n/a, 1 session) | 105% -> 105% |
| project D | 7 | 20 | 16% (13%–20%) | **25%** (18%–31%) | 105% -> 103% |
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

Across the `2,122` local transcripts begun through `2026-12-02` (`bench/out/overhaul-20261202/live-060.txt`), `--since 2026-11-26` excludes `32` in-window guided replies from recorded test or release-film demo sessions and leaves `173` guided working replies under the `shipped` `0.6.0` guide (`155` on `claude-opus-5-5` across `43` sessions, `13` on `claude-fable-5-2` across `1` session, `5` on `claude-sonnet-5-5` across `5` sessions; `4` additional Opus replies in `4` sessions ran under an older `unnamed` guide). Across all models under `shipped` `0.6.0`, `150` replies in `41` working sessions hold at least one stretch (`native.ts`):

- **Skim and read shares (`native.ts`).** Across all `150` stretched replies, `skim / full` is **49%** (`33,588 / 68,908` words). On the `102` stretched replies followed by a reading note, `skim / full` is **49%** (`24,426 / 49,913` words) and `read / full` is **53%** (`26,468 / 49,913` words).
- **Opus 5.5 live error rates (`live.ts`, `43` working sessions, `155` guided replies).**
  - Long replies (`>= 150` full words) with no stretch: **12%** (`17 / 143`). Including unstretched replies puts overall `skim / full` at `54%`.
  - Links opened where a reading note followed: **8%** (`30 / 376`) across all noted replies, and **10%** (`30 / 298`) inside sessions with at least one click (`51%` closed -> `56%` read on noted Opus replies).
  - `keeps-short-words` broken: **52%** (`66 / 126`), and **47%** (`59 / 126`) with closing blocks left out.
  - Link hides several sections or a list: **30%** (`38 / 126`).
  - Reply under `40` words still holds a stretch: **67%** (`2 / 3`, small sample).

### What the stricter adoption gate (`verdictOf`) says on the `0.6.0` trial transcripts

Running `bun bench/live.ts --since 2026-11-12 --against unnamed --labels bench/out/series-trial-20261111/labels.jsonl --target label --min-sessions 30 --margin 5 $(< bench/out/series-trial-20261111/paths.txt)` on this machine's `209` saved trial transcripts (`9` demo/test replies excluded, leaving `65` `unnamed` `pre-0.6.0` Opus sessions vs `72` `shipped` `0.6.0` Opus sessions; saved in `bench/out/overhaul-20261202/live-trial.txt`):

1. **Aligned reading denominators resolve the `read < skim` paradox.** On noted Opus replies, `pre-0.6.0` went from `36%` closed to `41%` read (`7%` links opened; `8%` in clicked sessions), and `0.6.0` went from `47%` closed to `49%` read (`3%` links opened; `4%` in clicked sessions). Readers clicked half as often under `0.6.0` because `11` percentage points more of the reply was already in view.
2. **Primary target passed; secondary guardrails and completeness gate withhold `ADOPT` on Opus.** On the judged trial replies, `0.6.0` lowered judged labels by `-11` points (`13% -> 3%`, `95%` session CI `-18` to `-5`), **exceeded** the `+5`-point non-inferiority bound on both `keeps-short-words` (`58% -> 60%`, `95%` CI `-21` to `+23`) and `keeps-short-words` outside closing blocks (`38% -> 47%`, `+9` points, `95%` CI `-8` to `+23`), withheld `ADOPT` because `383` replies added to those sessions after the `2026-11-25` judge snapshot have no saved label verdicts, and flagged Fable (`12` vs `22` sessions) and Sonnet (`4` vs `2` label sessions) as underpowered (`< 30` sessions per arm) while naming unchecked rare guardrails explicitly.

Why `keeps-short-words` rose when labels fell: under `pre-0.6.0`, Opus often wrote a short label (`{{Details.|...}}`) or appended words after a short stem. Under `0.6.0`, Opus writes a fuller summary sentence in `short`, then writes the `long` paragraph naturally without checking that every word of `short` survived in order.

---

## 5. Context depth and plain-reply stickiness (`depth.ts`)

Running `node bench/depth.ts` (`>= 150` rendered `full` words, excluding `337` recorded test/demo transcripts) across `1,947` working transcripts (`4,061` guided long replies; saved in `bench/out/overhaul-20261202/depth-20261202.txt`):

| context tokens read | all guided working sessions (pooled) | paired within the same sessions vs each session's own `under 100k` rate |
|---|---|---|
| under 100k | 95% (90 / 95) | baseline within each paired session |
| 100k to 200k | 95% (1,016 / 1,071) | **43 sessions:** `98% -> 93%` (mean change **-5 pts**) |
| 200k to 400k | 93% (1,560 / 1,675) | **42 sessions:** `96% -> 92%` (mean change **-4 pts**) |
| 400k+ | **88%** (1,075 / 1,220) | **32 sessions:** `95% -> 81%` (mean change **-15 pts**) |
| **all** | **92%** (3,741 / 4,061) | — |

Pairing each deep bucket against the same session's own `under 100k` baseline (weighting each session equally so cross-session differences cannot confound the trend) shows only a `-4` to `-5` point drift up to `400k` context tokens, followed by a **`-15` point drop (`95% -> 81%`)** past `400k`.

Checking turn-to-turn transitions inside those guided sessions shows the mechanism:
- After a **stretched** long guided reply, the next long guided reply stretches **96%** of the time (`3,302 / 3,439`).
- After a **plain** long guided reply, the next long guided reply stretches **48%** of the time (`136 / 285`).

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

Adding `--no-tools` keeps the recorded `tools` definitions intact on the wire while setting `tool_choice: {"type":"none"}`, and `resend.ts grade` runs the `6` judge controls first, then scores every text reply for judged labels and blind-reader skim coverage against points extracted from the recorded reply. Across the same `6` Opus `xhigh` cases (`18` requests) comparing `g0`, `closing-gist-first`, and `series-keep-sum` (`bench/out/overhaul-20261202/resend-uncensored-report.txt`):

- **`tool_use` exits dropped from `33%–50%` to `0 / 18 (0%)`**, raising paired text cases from `3 / 6` to `4 / 6`.
- **Residual `xhigh` limit:** `3 / 18 (17%)` requests (`1` on `closing-gist-first`, `2` on `series-keep-sum`) returned exit `0` with thinking tokens and `text: ""` (`replied with no text`) when Opus decided during thinking to inspect another file and stopped when tool calls were disallowed.
- **Paired results across the `4` common cases (each case weighted equally):**
  - `g0`: dropped closing gist in `3 / 3` stretched closing blocks; `5%` (`1 / 22`) judged labels (`4%`, `1 / 27`, over all `6` `g0` replies); `71%` top-3 skim coverage; `172 / 484` words closed/open.
  - `closing-gist-first`: dropped closing gist in **1 / 3** (`2 / 3` began with the gist line); `9%` (`2 / 22`) judged labels; `75%` top-3 skim coverage; `167 / 435` words closed/open.
  - `series-keep-sum`: dropped closing gist in `1 / 1` (`3` left the closing block open in view); `14%` (`3 / 22`) judged labels; **79%** top-3 skim coverage; `247 / 502` words closed/open.

---

## 7. Closing the offline-vs-live gap in `ab.ts`: multi-turn habits and reading notes

In the saved `2026-12-02` multi-turn run (`bench/out/overhaul-20261202/multiturn`, `multiturn-report.txt`), we checked the judge on the initial `4` controls (`HEAD` now enforces `6` controls, adding `CHECK` and mirrored `LABELS`) and ran `6` multi-turn tasks (`3` `<system-reminder>` reading-note tasks and `3` seeded 2-turn session-habit tasks) across `4` arms × `2` repeats with Opus 5.5 (`high` effort) and Sonnet judging under Claude Code `2.1.334` (`48` graded answers, `0` forbidden claims). Note on wire format: the `2026-12-02` run sent `<system-reminder>\nStretchtext: ...\n</system-reminder>` without the `39`-character `prompt.submit hook additional context: ` prefix and trailing newline recorded in `api-request-blob` rows from Claude Code `2.1.318` to `2.1.334`; `messages.ts` now includes both so future runs match the recorded wire block byte for byte.

### Finding A: 2-turn seeded histories reproduce `closing-gist-kept` failures offline

On single-turn tasks in `tasks.ts`, Opus broke `closing-gist-kept` in `0 / 126` (`0%`) answers, making guide changes untestable without live trials or `1 MiB` resends. Seeding just two realistic prior turns whose closing stretches use summary gists (`habit-closing-drift` and held-out `habit-closing-handoff`) produced **11 / 16 (69%)** dropped closing gists across arms (`2 / 4` on `g0`, `3 / 4` on `without-reading-note`, `3 / 4` on `closing-gist-first`, `3 / 4` on `series-keep-sum`). Once two prior turns in conversation history model a closing stretch whose gist is not repeated verbatim inside the `---` block, `closing-gist-first`'s system-prompt wording alone does not override the in-context pattern.

By contrast, on `habit-section-relay` (seeded with two prior turns that hid subagent findings behind `{{What the note says.|...}}` and `{{Audit details.|...}}` label links), all `4` arms overcame the prior label habit (`0` judged labels across all `8` answers) and named all three database findings in the skim. Under the run's frozen `manifest.json` (which only listed `'pool'` and `'idle_in_transaction'` for item 1 while all `8` answers wrote `"a connection leak"`), `tasks-report` prints `series-in-view` broken in `8 / 8` (`2 / 2` per arm); `'connection leak'` was subsequently added to `tasks.ts` so new runs accept that phrasing (`0 / 8` broken when rescored against HEAD's `tasks.ts`).

### Finding B: Repeating the reading-note rule in `hooks/guide.ts` hurts skim coverage via "second-time re-hiding"

When a reader leaves stretches closed, `hooks/register.tsx` injects a `<system-reminder>` right before the user's next message (`Stretchtext: ...`). `hooks/guide.ts` also carries a `45`-word paragraph in the system prompt telling Claude not to assume unopened long forms were read.

Across the three reading-note tasks (`note-unopened-lock`, `note-partial-open`, and held-out `note-unopened-env`), **removing** that paragraph from the system guide (`without-reading-note`) beat `g0` on every task:

| task | `g0` skim / full | `without-reading-note` skim / full | `closing-gist-first` skim / full | `series-keep-sum` skim / full |
|---|---|---|---|---|
| `note-unopened-lock` | 63% / 58% | **75% / 83%** | 88% / 83% | 75% / 75% |
| `note-partial-open` | 88% / 100% | **100% / 100%** | 88% / 75% | 100% / 100% |
| `note-unopened-env` (held-out) | 75% / 100% | **100% / 100%** | 88% / 100% | 75% / 100% |
| **mean across 3 note tasks** | **75% / 86%** | **92% / 94%** | **88% / 86%** | **83% / 92%** |

Inspection of the answers shows why:
1. `<system-reminder>` at the point of use is already enough — `full` key-point coverage across the three reading-note tasks was `94%` under `without-reading-note` vs `86%` under `g0` (`92%` vs `89%` across all six multi-turn tasks), with `0` forbidden claims (`"You already read..."`) in any arm.
2. Under `g0`, Claude obeyed "say it again" in `full`, **and wrapped the unopened critical warning inside a closed stretch a second time in `skim`** (for example, answering `"No, wait for Sunday."` in `skim` while hiding the unopened 4-minute 95M-row table lock detail inside a new stretch).

### Finding C: Token-boundary bug surfaced in `hooks/grow.ts`

On `habit-section-relay`, three answers wrote `short` = `"a missing index on orders"` and `long` = `"a missing index on orders(organization_id, created_at)"`. `dropsWords` flagged `keeps-short-words` broken because `bare()` in `hooks/grow.ts` strips punctuation only at token edges: `orders` does not match `orders(organization_id`. Both the live growth matcher and `keeps-short-words` treat `word(args)` as a dropped word whenever `(` attaches without a space.

---

## 8. Recommended next steps

1. **Re-run the reading-note ablation (`without-reading-note` vs `g0`, plus *"when an unopened detail matters now, state it in view, not inside another stretch"*)** under HEAD's exact `prompt.submit hook additional context: ` wire preamble across the full `tasks.ts` suite before starting a live trial.
2. **Target Opus 5.5's `47%` non-closing `keeps-short-words` breach rate (`52%` overall).** Offline tasks catch it on multi-turn runs (`5 / 8` choosing, `2 / 4` held-out on `g0`); any candidate fix must clear `--min-sessions 30 --margin 5` (and `>= 59` candidate sessions where zero-event guardrails apply) in `live.ts` before replacing `hooks/guide.ts`.
3. **Fix mid-token `(` splitting in `hooks/grow.ts` (`orders` vs `orders(...)`)** in its own plugin PR with layout tests, so code identifiers gaining call/column parentheses keep their short-form words anchored on screen.
4. **Reset turn-to-turn plain drift past `400k` tokens or after an unstretched long reply** only if live usage regularly crosses `400k` tokens (`depth.ts` shows paired within-session stability within `4–5` points below `400k`, and a `-15`-point drop past `400k`).

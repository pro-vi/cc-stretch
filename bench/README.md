# Benchmark

What the claim in the main README rests on. The current numbers are in
[`results.md`](results.md), every section of them — replay, coverage and native — can be recomputed from
[`results.csv`](results.csv) (count-only rows per reply, no reply or point text), and the full
audit and trade-off analysis is in [`REPORT.md`](REPORT.md).

Three measures, each taken with the plugin's own parser (`measure.ts`):

- **skim**: a reply with every stretch closed. What you read by default.
- **full**: every stretch open. Everything Claude wrote.
- **read**: the skim plus the stretches the reader opened.

## What it runs

**Replay** (`replay.ts`). I took real replies from four of my greenfield projects, up to 20 per
project sampled with a fixed seed (`--slots <file>` replays the exact same turns across guides),
and had Claude (Opus 5.5) rewrite each one under the plugin's 0.6.0 guide, keeping every fact and
adding nothing. Replies under 40 words need no stretches by the guide's own rule
and are counted as written. Across 69 replies in 18 sessions the skim was 28% of the original's
words (95% session interval 23%–33%; 19% to 36% per project; 17% on the same 69 replies under the
0.1.0 guide). With every stretch open, the 68 rewrites kept 99% of the original's content words,
CJK characters, and clause-bound numbers and negations on average (never below 93%), and ran 3% longer:
where a rewrite coins a new short-form summary
sentence (such as a one-line gist over a closing status block) and obeys the rule that the long
form keeps every short-form word, that summary line stays inside the long form too. (Repeating
words already in the original inside `{{short|long}}` adds raw output tokens, not rendered `full`
words.)

**Coverage** (`coverage.ts`). Fewer words only matters if the skim still says the important things.
For 20 of the replayed replies, a point extractor saw the original reply and its user prompt
(without seeing any rewrite) and listed at most eight must-know points, most important first
(`--points-out` and `--points-in` freeze that list across guides). Two blind readers each saw only
one version (`skim` or `original`) and wrote down every main answer, decision, action and result.
An independent checker graded each reader's notes separately against the frozen list without seeing
the original reply or the other reader. Under the 0.6.0 guide across 158 points, the skim carried
87% of the top three points and 69% of all of them, against 99% for the original control (up from
68% and 46% on the same 158 points under the 0.1.0 guide). The rest is one click away.

**Native** (`native.ts`). Replies written with the plugin on, with the reading notes that say what
was opened. Across 150 stretched replies in 41 working sessions under 0.6.0 (leaving out recorded
product-test and release-film demo sessions), the skim was 49% of the full text. In the 102 replies
followed by a reading note, the skim was 49%, and after clicks the reader read 53%.

**Depth** (`depth.ts`). How rule adherence and compression change as context grows. It counts
replies of 150 `full` words or more (with every stretch open, so raw `{{short|long}}` markup
does not push shorter stretched replies over the bar) by the context tokens their request read,
only where that request carried a guide (Claude Code 2.1.300 to 2.1.341 record each request's
system prompt in the transcript). Alongside the coarse stretch-presence buckets and paired
within-session deltas, it prints a 6-bucket per-model curve (`<100k` to `500k+`) across each
deterministic rule (`no-stretch`, non-closing `keeps-short-words`, hiding sections/lists,
`no-dangling-colon`, `adds-words`) and `skim / full` word ratio, within-session `<200k` vs
`>=200k` deltas, and consecutive-turn habit transitions (`after clean` vs `after broken`). Pass
`--csv <file>` and `--html <file>` to export count-only data and a self-contained SVG chart page.
It prints counts only, so its output can go into an issue or post as it is.

**Live** (`live.ts`). Where Native measures the words of replies that hold a stretch, Live counts
how often replies in real sessions go wrong, by the guide and the model that wrote them. For every
reply whose request is recorded with a guide in its system prompt, it counts: whether a reply of
150 words or more holds no stretch; each layout rule under Comparing guides that needs only the
reply's text (`items-stay-visible`, `series-in-view` and `closing-block-last` need a task, so they
are not counted); `keeps-short-words` once more with a closing block's stretch left out, since a
gist of that block written as a new sentence is in none of its lines; whether a link in view hides
several sections or a list; and whether a reply under 40 words still holds a stretch, the live form
of `no-stretch-in-short-reply`, since no task says a reply is short.
From the reading notes it counts the links the reader opened, both over all noted replies and over
sessions that recorded at least one click (separating interactive sessions from automated panes or
surfaces where clicks never reach the plugin), and prints `skim / full` and `read / full` on the
same noted-reply subset so opening stretches never shares a column with unstretched replies'
denominator. Recorded product-test and release-film demo sessions are left out automatically.
It prints counts only, and calls no model unless asked for the label rate: with `--labels <file> --judge <model>`, a judge says of each
link in view whether its short form is a label, one that only names or announces its long form. A
closing block's link is left out, as the guide asks for its short form in a bullet of its own. The
file keeps each verdict under a hash of what the judge was asked, never a reply's text, so a later
count asks only about new replies. Where the transcripts hold two guides, it prints how their
rates differ, with an interval taken over sessions. Replies counted on another machine can join
the count without their transcripts (`--write-counts`, `--counts`). This is the count a guide is
adopted on (Adopting a guide, below).

## Read these numbers honestly

- The replay is a **rewrite** of replies written without the plugin, not replies Claude wrote with
  it from the start. Offline rewrites see the whole finished reply and compress to 28%; native 0.6.0
  replies written in one pass during tool work average 49% on stretched replies.
- All 18 replay sessions and 41 native sessions come from **my** coding projects, written under
  instructions that ask for a closing status block on every reply. My replies run long; if yours are
  short, you will save less.
- The coverage grader is a model, and model graders have their own tastes. The control row is there
  to show how strict it is.
- It measures words and extracted points, not reading time or human comprehension.

## Run it on your own transcripts

```
node bench/replay.ts --per-project 20 ~/.claude/projects/<project>... > bench/out/replay.jsonl
node bench/coverage.ts --per-project 5 > bench/out/coverage.jsonl
node bench/native.ts ~/.claude/projects/<project>/<session>.jsonl > bench/out/native.jsonl
node bench/report.ts   # or pass --replay, --coverage and --native explicitly ("none" to omit coverage or native)
bun bench/depth.ts [--since YYYY-MM-DD] [--guide shipped] [--csv bench/out/depth.csv] [--html bench/out/depth.html] ~/.claude/projects/*/*.jsonl
bun bench/live.ts ~/.claude/projects/*/*.jsonl
```

Rewrites and coverage use `claude -p` on your own account, and so do `live.ts` when given `--judge`
and `resend.ts run`. Raw text stays in `bench/out/`, which git ignores.

## Comparing guides

The guide in `hooks/guide.ts` is how the plugin teaches Claude to write stretchtext, so changes to it
are tested here first. `ab.ts` has each guide variant answer the same tasks, then checks the
answers two ways:

- **Layout rules** (`rules.ts`): checks of the guide's bullets that the text alone can decide, using
  the plugin's own parser. For example: the long form keeps the short form's words, each list
  item stays visible with a stretch of its own, and each part of a plan or series a task asks for
  is named before any click. Each rule names the bullet it checks. Rule logic in `rules.ts` calls
  no model and is worked out again whenever a report runs, against the task definitions frozen in
  that run's `manifest.json` (editing a task's `items` or `series` in `tasks.ts` applies to new
  runs).
- **Grades** (`grading.ts`): a model judge, never told which guide wrote what, checks the skim and
  the full answer against each task's key. These grades are saved, since each one costs a call, with
  the judge's verdict on each link beside the count. The judge sees the task's question, when there
  is one, which resolves references but cannot supply results, and accepts a correct command as a
  full answer.

```
bun bench/ab.ts tasks --out bench/out/<run> --arm g0 --arm no-length-rule [--repeats 2] [--writer opus] [--judge sonnet] [--effort medium]
bun bench/ab.ts tasks-report --out bench/out/<run>
bun bench/ab.ts override --out bench/out/<run> --arm no-length-rule --repeat 1 --task cache-options --rule items-stay-visible --holds true --reason "<why the rule is wrong here>"
```

Grading runs in `ab.ts`, `resend.ts`, and `coverage.ts` automatically check the judge model against
seven known controls (complete answer, missing point, forbidden claim, mirrored reader-notes point
checks, and mirrored gist-vs-label orderings) before writing grades; `bun bench/ab.ts check-judge --judge sonnet`
runs those seven controls on their own. Tasks in `tasks.ts` can also carry `turns` (earlier user and assistant turns,
with optional `opened` short forms that attach the plugin's `<system-reminder>` reading note on the
wire via `CLAUDE_CODE_EXTRA_BODY`, checked under Claude Code 2.1.334) to test reading-note repetition
and multi-turn session habits. `tasks-report` splits both layout rules and must-know point coverage
between choosing tasks and `heldOut` tasks.

This example compares `g0` with `no-length-rule`, which drops the fixed sentence limit. `g7` would
add nothing: the plugin guide already holds its list line, so `g7` equals `g0`.

To read the answers before choosing how to grade them, pass `--judge none` to `tasks` or `run`: it
writes replies and makes no judge call. `compare` then writes `comparison.html`, with both frozen
guides and every input beside its two outputs, shown as first read, fully opened, or as written.
Failed generations stay visible, and the page has no scores. It needs a run with exactly two arms,
and refuses one whose guides or input code changed; corpus runs take `--corpus` here too.
`tasks-report` and `report` refuse such a run, and its folder cannot be graded later: a different
`--judge` is a changed input, so grade in a new `--out`.

```
bun bench/ab.ts tasks --out bench/out/short-guide --arm g0 --arm shortened --judge none --writer opus --effort xhigh
bun bench/ab.ts compare --out bench/out/short-guide
```

`--tasks <file>` replaces the task list with a JSON array of tasks shaped like those in `tasks.ts`,
for reproductions that stay private. `--task <id>`, repeated, runs only the named tasks, in the
list's order; `--limit` applies after it. An unknown id, or an empty, malformed or duplicated task
file, is refused before any model call. The manifest freezes the tasks chosen, so changing them
needs a new `--out`.

`ab.ts` runs under `bun`, because the plugin's hooks import each other without file extensions. An arm
is a variant named in `guides.ts`. The first run freezes its inputs in `<run>/manifest.json`. A
second run with the same inputs picks up where the first stopped; one with any other input (a
guide, a task, the writer or judge, the Claude Code version, or what Claude is asked and shown:
`grading.ts`, `measure.ts`, `messages.ts`, `hooks/layout.ts` and `hooks/parse.ts`) is refused. Failed calls are kept as failures and tried again
on the next run. They never count as grades. A run stops once several calls in a row have failed,
as a spent usage limit fails every one. Where they failed because the model's safety filter turned
them down, look before resuming on the same account: with Sonnet 5.5 rewriting live replies under
Claude Code 2.1.322, six refusals among a run's first fifty-one rewrites were followed by a refusal
of almost every later one on that account, an invented and harmless reply included, which another
account answered. A lock lets only one run use a folder at a time.

The report shows each rule's own count. Where someone overrode it, the adjudicated count appears
next to it, and every override is listed with its reason. An override counts only for the answer
text it was made on. For the tasks that ask for a closing block, it also counts what became of the
block in each answer, held-out tasks apart. A stretch holds the block, and its long form begins
with its short form's line (the block's gist), keeps the gist's words another way, or drops one; or
the block is in view in no stretch; or the answer has no block.

When you find something new about how Claude writes stretchtext, add it here so every later guide
gets checked against it:

1. Add tasks to `tasks.ts` that reproduce it. Put a few aside with `heldOut`, so a guide shaped on
   the others is also seen on tasks it was not shaped on. Where no task reproduces it, send a live
   request that showed it again (Sending a live request again, below).
2. Add a rule to `rules.ts`, or a fixture to an existing rule, with examples that must fail and
   examples that must pass in `tests/bench.test.ts`.
3. Add the guide change that should fix it to `guides.ts` as a new variant, and run it against `g0`.
   A variant that passes goes on to a trial (Adopting a guide, below).

`bun bench/stub/check.ts` runs the bench end to end with a stand-in for `claude`, and `live.ts` and
`resend.ts` on transcripts it writes, without calling a model.

## Sending a live request again

Some failures show only in a working session, where a session falls into a form and keeps it. One
is `closing-gist-kept` in `docs/BACKLOG.md`: in live replies the stretch that holds the closing
block drops the words of its short form, and neither single-turn answers to the tasks nor rewrites
of live replies do (multi-turn tasks with seeded histories can reproduce session habits, while
`resend.ts` tests the exact recorded live request).

`resend.ts` takes such a request from its transcript, where Claude Code records it (read here from
transcripts of 2.1.302 to 2.1.325), rebuilds it, holds it to the digest recorded beside it, and
sends it again through `claude -p` on your own account with one thing changed: the guide in its
system prompt. The model, the effort, the conversation, the tools and the rest of the system prompt
are the session's own.

```
bun bench/resend.ts cases --out bench/out/<run> --where closing ~/.claude/projects/<project>/*.jsonl
bun bench/resend.ts verify --no-tools --out bench/out/<run>
bun bench/resend.ts run --no-tools --out bench/out/<run> --arm g0 --arm closing-gist-first --repeats 3
bun bench/resend.ts grade --out bench/out/<run> --judge sonnet
bun bench/resend.ts report --out bench/out/<run>
```

`cases` freezes which requests are sent again. With `--where closing` it takes the one behind each
session's first reply whose closing block sits in a stretch; with `--where dropped`, the first whose
closing stretch drops a word of its short form; with `--where colon`, the first whose skim breaks
`no-dangling-colon`; with `--where keeps`, the first whose non-closing stretch breaks
`keeps-short-words`; with `--where stretch`, the first with any link in
view. `--per-session <n>` takes more, spread over the session. A case carries the name of the guide
its session ran under, as `guides.ts` names it (`g0` for the plugin's own, which `live.ts` calls
`shipped`); a session under a guide with no name is left out unless `--guide <name>=<file>` gives
its text. In `run`, `--note <arm>=<guide>@<prompt|last>:<file>` tests a hook reminder without
altering `<guide>` in the system prompt, injecting the file's text as a `<system-reminder>`
`prompt.submit hook additional context` block at the turn's user prompt (`prompt`) or after the final
tool result on the last user message (`last`).

`verify` sends one request for each model, effort, and `--no-tools` mode unchanged to a receiver on
your own machine, with made-up credentials, and compares what arrives with what was meant, field
for field. `run` refuses a case until that has held for its model, effort, and `--no-tools` mode
under the Claude Code you have installed. It sends a case under one arm, then its repeats, before
the next. It keeps each reply with the guide text, `--no-tools` mode, and Claude Code version it
was sent under, picks up where an earlier run stopped, and refuses a folder that mixes any of
them. One run uses a folder at a time. `report` counts, per guide, what became of the closing
block, each rate `live.ts` counts without a judge, and—once `grade` has run—judged labels and
blind-reader must-know point coverage.

Read it with these in mind:

- A request costs far more than a task answer. It carries its session's whole conversation (about
  230 KiB to 1.1 MiB each at sixteen session starts sent under Claude Code 2.1.326), and under a
  changed guide the first send finds none of that conversation cached. A settings file over 2 MiB
  is refused (Claude Code 2.1.304), so replies deep in a long session cannot be sent.
- Without `--no-tools`, a reply that asks for a tool ends the request there and is not read; under a
  changed guide that happened roughly twice as often as under the session's own (`docs/BACKLOG.md`,
  `closing-gist-kept`). Passing `--no-tools` (after `verify --no-tools`) sets
  `tool_choice: {"type":"none"}` via `CLAUDE_CODE_EXTRA_BODY` while keeping the recorded `tools`
  definitions intact, stopping `tool_use` exits (checked under Claude Code 2.1.334); with Opus 5.5
  at `xhigh` effort under Claude Code 2.1.334, a turn can still exit `0` with thinking tokens and
  empty text (counted separately as `replied with no text` and preserved across resumes rather than
  overwritten). `grade` checks the judge on seven controls first, then scores every text reply for
  judged labels and blind-reader `must-know` skim coverage against points extracted from the
  recorded reply.
- It measures one request with everything earlier in the session kept as it was, not what a guide
  does over a session.
- The case file names your transcripts and the replies hold your sessions' text. Keep the run under
  `bench/out/`, which git ignores. A request itself is written only for the call, in a temporary
  folder only you can read, and removed after.

Use it after the tasks and before a trial: it can show that a change reaches a live failure that
single-turn tasks cannot produce.

## Adopting a guide

The tasks are answered without tools, each from a few lines of evidence. Replies in a working
session are not written that way, so how often a rule breaks is counted on live replies, and a
guide replaces the plugin's when it does better there. Three steps:

1. **The tasks, as a guard.** The candidate answers the tasks beside `g0`, as above. It goes no
   further if, in most repeats of a task, it does something `g0` never does there: breaks a rule,
   misses a point, or makes a forbidden claim. With a few answers per task, the tasks can show that
   a guide breaks something, not that it is better.
2. **A trial in live sessions.** Before it starts, write down the one rate the candidate is meant
   to lower, from those `live.ts` prints, the judge where that rate is the label rate, and how many
   sessions each guide gets (at least 60 sessions per guide when zero-failure or equal-rate
   guardrails must clear `+5` points). Then set the
   plugin's `trialGuide` setting, in `/plugin`'s Configure options (as of Claude Code 2.1.302), to
   the absolute path of a file that holds the candidate's text; a tasks run writes each guide it
   ran to `<run>/guide-<arm>.txt`. From then on half of the sessions, picked by their id, carry the
   candidate in place of the plugin's guide, each for the whole session. Work as usual.
3. **The count.** Once both guides have their sessions, count the replies of the sessions begun
   since the trial started:

   ```
   bun bench/live.ts --since <the trial's first day> [--until <the trial's last day>] --guide candidate=<file> --labels bench/out/trial-labels.jsonl --judge sonnet --target label --min-sessions 30 --margin 5 ~/.claude/projects/*/*.jsonl
   ```

   `--since` leaves out every session whose first reply was written before that day (UTC), its
   later replies too: the trial splits the sessions begun under its setting, and an older one is
   on neither side. `--until` leaves out sessions and later replies written after that day (UTC), so
   sessions that continue after a trial closes do not shift its count. With `--sessions` the command
   prints only how many sessions each guide has and each rate can be taken over, which tells when
   the trial has them. `--target <rate>` names `label` or any failure row's name; pass `--labels`
   and `--judge` whenever labels are targeted or kept as a guardrail, or omit both to compare
   structural rules alone. A variant from `guides.ts` is named without `--guide`. The output calls the plugin's own guide
   `shipped`, and a guide it has no name for `unnamed`. Each other guide's difference is taken from
   `shipped`, or from the guide `--against` names. Each model is counted on its own.

   Where the trial's sessions are on two machines, count each machine's replies where its
   transcripts are. `--write-counts <file>` writes what was counted of each reply: its model,
   guide, session id and counts, never its text. `--counts <file>` on the other machine adds them
   to its own count, so the interval is taken over both machines' sessions. A file written by
   another version of the bench is refused, and `--since` / `--until` filter its sessions and replies too. Its
   replies keep the guide names and the verdicts they were counted with, so give both machines the
   same `--guide` names and the same judge.

The candidate is adopted when, on a model with at least `--min-sessions` sessions per guide
(default 30) and saved label verdicts for every eligible link when `--labels` is used, the whole
95% interval of the target rate's difference lies below zero (`high < 0`), and every other powered
rate's upper 95% bound lies at or below `+<margin>` points (`high <= margin`, default `+5` points).
Each guardrail's upper bound is floored by the session-level Clopper-Pearson step
`min(1, candRate + (1 - 0.05^(1/S))) - baseRate` across `S` candidate sessions so replies within a
session stay clustered (requiring at least 59 candidate sessions for zero-failure or equal-rate
arms to clear `+5` points, and reporting non-positive differences above `+<margin>` points as
underpowered rather than broken). Rare rates below `--min-sessions` fail if their observed
difference exceeds `+<margin>` points and are otherwise named as unchecked on the verdict line.
Otherwise the plugin's guide stays. Either way, clear the setting.

## Long-context reminder trial

`trialReminder` (in `/plugin` Configure options) takes the absolute path of a reminder text file
and splits sessions 50/50 by `takesTrialReminder(sessionId)` — salted independently of
`trialGuide`, so both trials run as an orthogonal 2×2 without colliding. In picked sessions,
`prompt.submit` appends that reminder as hook context whenever live `$.session.usage().context.tokens`
reaches `200,000` or more, and stops automatically whenever compaction drops context back below
`200,000`. Count progress without peeking, then read the `>=200k` comparison:

```
bun bench/reminder.ts --since <YYYY-MM-DD[THH:MM:SSZ]> --sessions ~/.claude*/projects/*/*.jsonl(N)
bun bench/reminder.ts --since <YYYY-MM-DD[THH:MM:SSZ]> ~/.claude*/projects/*/*.jsonl(N)
```

Read the count once, at the number of sessions fixed in step 2: an interval read again and again
until it clears zero will clear it by chance. The interval is taken over sessions, because a
session's replies follow one another's wording, so it narrows with more sessions, not with more
replies. With fewer than a few dozen sessions per guide it is usually too wide to settle anything
but a large difference.

What the count cannot see: whether the first reading still tells the reader what they need; that
takes the judge, on the tasks or on `resend.ts grade`. It also leaves out any session whose requests
are not recorded (Claude Code 2.1.300 to 2.1.334 record them), since the guide is read from the
recorded request.

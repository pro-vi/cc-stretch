// Drives the guide bench through its run-folder cases with the stand-in `claude` in this folder, and
// live.ts and resend.ts through transcripts written here, so they are checked without a model call.
// Exits 1 if a case did not hold.
//   bun bench/stub/check.ts
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GUIDE } from '../../hooks/guide.ts'
import { readManifest } from '../manifest.ts'
import { canonical } from '../requests.ts'
import { sessionOf } from '../transcripts.ts'

const STUB = new URL('.', import.meta.url).pathname
const AB = new URL('../ab.ts', import.meta.url).pathname
const LIVE = new URL('../live.ts', import.meta.url).pathname
const DEPTH = new URL('../depth.ts', import.meta.url).pathname
const RESEND = new URL('../resend.ts', import.meta.url).pathname
const REPLAY = new URL('../replay.ts', import.meta.url).pathname
const COVERAGE = new URL('../coverage.ts', import.meta.url).pathname
const NATIVE = new URL('../native.ts', import.meta.url).pathname
const REPORT = new URL('../report.ts', import.meta.url).pathname
const REMINDER = new URL('../reminder.ts', import.meta.url).pathname
const scratch = mkdtempSync(join(tmpdir(), 'cc-stretch-bench-check-'))
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Runs the bench, or another of its scripts, with the stand-in first on PATH; returns its exit status and output. */
function bench(args: string[], env: Record<string, string> = {}, script = AB) {
  const run = spawnSync('bun', [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env, PATH: `${STUB}:${process.env.PATH ?? ''}` } })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}
const tasks = (out: string, arm = 'g0', env: Record<string, string> = {}, limit = ['--limit', '2'], concurrency = '4') =>
  bench(['tasks', '--out', out, '--arm', arm, ...limit, '--writer', 'opus', '--judge', 'haiku', '--concurrency', concurrency], env)
const rowsIn = (out: string, file: string) =>
  readFileSync(join(out, file), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as { status: string; reason?: string })
const snapshot = (out: string) =>
  readdirSync(out).sort().map(name => `${name}:${createHash('sha256').update(readFileSync(join(out, name))).digest('hex')}`).join('\n')

let failed = 0
function check(name: string, holds: boolean, detail: string) {
  console.log(`${holds ? 'ok  ' : 'FAIL'} ${name}`)
  if (!holds) {
    failed += 1
    console.log(detail.split('\n').map(line => `     ${line}`).join('\n'))
  }
}

const styleRaw = readFileSync(new URL('../../output-styles/stretchtext.md', import.meta.url), 'utf8')
const styleBody = styleRaw.replace(/^---\n[\s\S]*?\n---\n+/, '').trim()
check(
  'output-styles/stretchtext.md keeps coding instructions on and matches hooks/guide.ts byte for byte',
  /^---\n[\s\S]*?\nkeep-coding-instructions:\s*true\n---\n/.test(styleRaw) && styleBody === GUIDE,
  styleBody.slice(0, 120),
)

// A fresh run freezes its inputs and grades every answer.
const fresh = join(scratch, 'fresh')
let r = tasks(fresh)
const ok = (out: string, file: string) => rowsIn(out, file).filter(row => row.status === 'ok').length
const expectedCodeHash = sha256(
  ['bench/grading.ts', 'bench/measure.ts', 'bench/messages.ts', 'hooks/layout.ts', 'hooks/parse.ts']
    .map(file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
    .join('\n'),
)
check(
  'a fresh run writes a manifest (with hooks/layout.ts in its input code hash), two answers and two grades',
  r.status === 0 &&
    readManifest(readFileSync(join(fresh, 'manifest.json'), 'utf8')).code === expectedCodeHash &&
    ok(fresh, 'answers.jsonl') === 2 &&
    ok(fresh, 'graded.jsonl') === 2,
  r.output,
)

// A resume with the same inputs has nothing left to do.
const before = snapshot(fresh)
r = tasks(fresh)
check('a resume with the same inputs adds no row', r.status === 0 && snapshot(fresh) === before, r.output)

// A resume with another guide is refused before any call, and changes no file.
r = tasks(fresh, 'g7')
check('a resume with another guide is refused and changes nothing', r.status === 1 && r.output.includes('these differ: arms.g0, arms.g7') && snapshot(fresh) === before, r.output)
r = tasks(join(scratch, 'unknown'), 'g99')
check('an arm that names no variant is refused before anything is written', r.status === 1 && r.output.includes('no guide variant') && !readdirSync(scratch).includes('unknown'), r.output)

// So is a resume under another version of Claude Code.
r = tasks(fresh, 'g0', { STUB_VERSION: '9.9.10 (Claude Code)' })
check('a resume under another Claude Code version is refused', r.status === 1 && r.output.includes('claude') && snapshot(fresh) === before, r.output)

// A judge answering outside its words, in its key verdicts or in its labels, leaves failures and
// never grades; a resume with a sound judge grades them.
for (const garbled of ['key', 'labels']) {
  const junk = join(scratch, `junk-${garbled}`)
  r = tasks(junk, 'g0', { STUB_JUDGE: garbled })
  check(`a judge confused in its ${garbled} leaves failure rows and no grade`, r.status === 1 && ok(junk, 'graded.jsonl') === 0 && rowsIn(junk, 'graded.jsonl').every(row => row.status === 'error'), r.output)
  r = tasks(junk)
  check(`after confused ${garbled}, a resume with a sound judge grades what failed`, r.status === 0 && ok(junk, 'graded.jsonl') === 2, r.output)
}

// A call answered by another model stops the run and grades nothing from it.
const changed = join(scratch, 'changed')
r = tasks(changed, 'g0', { STUB_FAIL_MATCH: 'parseDate' })
check('a refused writer call leaves a failure row', r.status === 1 && rowsIn(changed, 'answers.jsonl').some(row => row.status === 'error'), r.output)
r = tasks(changed, 'g0', { STUB_RESOLVE: '-v2' })
check('a writer answering as another model stops the run', r.status === 1 && rowsIn(changed, 'answers.jsonl').some(row => row.reason?.startsWith('model changed') === true), r.output)

// A call answered by another model stops the run there: the jobs after it are not started.
const halt = join(scratch, 'halt')
tasks(halt, 'g0', { STUB_FAIL_MATCH: 'parseDate|flaky upload' }, ['--limit', '3'])
r = tasks(halt, 'g0', { STUB_RESOLVE: '-v2' }, ['--limit', '3'], '1')
check('a model change stops the run before its other jobs', r.status === 1 && r.output.includes('stopped: a model changed') && r.output.includes('0 of 2 jobs finished'), r.output)

// Calls failing in a row stop a run before it has sent every job, and safety refusals are recorded as errors, never ok answers.
r = tasks(join(scratch, 'failing'), 'g0', { STUB_FAIL_MATCH: '.' }, ['--limit', '9'], '1')
check('eight calls failing in a row stop a run', r.status === 1 && r.output.includes('stopped: 8 calls failed in a row') && r.output.includes('0 of 9 jobs finished, 8 failed'), r.output)
const safetyDir = join(scratch, 'safety-refusal')
r = tasks(safetyDir, 'g0', { STUB_SAFETY_MATCH: '.' }, ['--limit', '9'], '1')
const safetyResume = tasks(safetyDir, 'g0', { STUB_SAFETY_MATCH: '.' }, ['--limit', '9'], '1')
check(
  'safety-classifier refusals count as failed calls, report safeguards in the stop line, and warn on resume before resending',
  r.status === 1 && ok(safetyDir, 'answers.jsonl') === 0 && r.output.includes('flagged by safety safeguards') &&
    safetyResume.status === 1 && safetyResume.output.includes('warning: resuming 8 previously safety-refused slot(s)'),
  `${r.output}\n${safetyResume.output}`,
)

// A resume cuts away a last line left by an interrupted write before appending, so its rows stay readable.
const cut = join(scratch, 'cut')
tasks(cut, 'g0', { STUB_JUDGE: 'key' })
appendFileSync(join(cut, 'graded.jsonl'), '{"arm":"g0","repeat":1,"id":"cut')
r = tasks(cut)
const cutReport = bench(['tasks-report', '--out', cut])
check('a resume after a cut line grades on, and its folder still reads', r.status === 0 && r.output.includes('dropped its last line') && cutReport.status === 0 && cutReport.output.includes('2 of 2 tasks graded'), `${r.output}\n${cutReport.output}`)

// A flag that is misspelt, or a count that is not a whole number of at least 1, stops before anything runs.
const typo = bench(['tasks', '--out', join(scratch, 'typo'), '--arm', 'g0', '--repeat', '2'])
const zero = bench(['tasks', '--out', join(scratch, 'zero'), '--arm', 'g0', '--concurrency', '0'])
check('a misspelt flag or a zero count is refused before anything is written', typo.status === 1 && typo.output.includes('--repeat') && zero.status === 1 && zero.output.includes('whole number') && !readdirSync(scratch).includes('typo') && !readdirSync(scratch).includes('zero'), `${typo.output}\n${zero.output}`)

// A report skips a last line cut short by an interrupted write, and says so.
appendFileSync(join(fresh, 'answers.jsonl'), '{"arm":"a","repeat":1,"id":"cut')
r = bench(['tasks-report', '--out', fresh])
check('a report skips a cut last line and says so', r.status === 0 && r.output.includes('cut short') && r.output.includes('2 of 2 tasks graded'), r.output)

// A report counts each layout rule per arm, with held-out tasks in a table of their own. The stand-in
// writer stretches each item of a memory, SQLite and Redis list, so only the cache task keeps its
// items visible, and the short tasks break the rule that they need no stretch.
const every = join(scratch, 'every')
r = tasks(every, 'g7', {}, [])
const report = bench(['tasks-report', '--out', every])
check(
  'a report counts each layout rule per arm, held-out tasks apart',
  r.status === 0 && report.status === 0 &&
    report.output.includes('Must-know points the skim carries') &&
    report.output.includes('All key points the full reply carries') &&
    report.output.includes('Layout rules, tasks for choosing a guide') && report.output.includes('Layout rules, held-out tasks') &&
    report.output.includes('| no-stretch-in-short-reply | 2 / 2 |') && report.output.includes('| items-stay-visible | 2 / 3 |') &&
    report.output.includes('| items-stay-visible | 3 / 3 |') && !report.output.includes('g7, 1, cache-options: items-stay-visible') &&
    // The stand-in's reply names no part of any series a task asks for.
    report.output.includes('| series-in-view | 9 / 9 |') && report.output.includes('| series-in-view | 4 / 4 |'),
  `${r.output}\n${report.output}`,
)

// A person's override shows beside the rule's own count, only for the answer it was made on.
const overrideArgs = (task: string, reason: string[]) => ['override', '--out', every, '--arm', 'g7', '--repeat', '1', '--task', task, '--rule', 'items-stay-visible', '--holds', 'true', ...reason]
r = bench(overrideArgs('keyboard-options', ['--reason', 'the band paragraph names its own option']))
check('an override is recorded for an answer that exists', r.status === 0 && r.output.includes('recorded'), r.output)
r = bench(overrideArgs('no-such-task', ['--reason', 'x']))
const s1 = r.status
r = bench(overrideArgs('cache-options', []))
const noRepeat = bench(['override', '--out', every, '--arm', 'g7', '--task', 'cache-options', '--rule', 'items-stay-visible', '--holds', 'true', '--reason', 'x'])
check('an override for no answer, with no reason, or with no repeat, is refused', s1 === 1 && r.status === 1 && r.output.includes('--reason is required') && noRepeat.status === 1 && noRepeat.output.includes('--repeat'), `${r.output}\n${noRepeat.output}`)
appendFileSync(join(every, 'overrides.jsonl'), `${JSON.stringify({ arm: 'g7', repeat: 1, id: 'auth-options', rule: 'items-stay-visible', holds: true, reason: 'made on an older answer', at: 'then', answer: 'not-this-text' })}\n`)
const adjudicated = bench(['tasks-report', '--out', every])
check(
  'a report shows raw and adjudicated counts, and every override with its reason',
  adjudicated.status === 0 && adjudicated.output.includes('| items-stay-visible | 2 / 3, 1 / 3 adjudicated |') &&
    adjudicated.output.includes('by a person: the band paragraph names its own option') &&
    adjudicated.output.includes('not applied as the answer changed since: made on an older answer') && adjudicated.output.includes('| items-stay-visible | 3 / 3 |'),
  adjudicated.output,
)

// A corpus run writes every reply's must-know points before any rewrite. A reply whose points failed
// gets no rewrite, the run exits 1, and a resume finishes it. The replies say what the stand-in's
// rewrite says, so its rewrites keep their content words.
const corpusFile = join(scratch, 'corpus.jsonl')
const plain = 'The options are below.\n\n- Memory is fast, but lost on restart.\n- SQLite persists locally, unshared.\n- Redis is shared across replicas.'
writeFileSync(corpusFile, [
  { id: 'p#s#1', project: 'p', session: 's', turn: 1, reply: plain },
  { id: 'p#s#2', project: 'p', session: 's', turn: 2, reply: `${plain} Second.` },
].map(row => JSON.stringify(row)).join('\n') + '\n')
const corpusRun = join(scratch, 'corpus-run')
const run = (env: Record<string, string> = {}) => bench(['run', '--out', corpusRun, '--corpus', corpusFile, '--arm', 'g0', '--repeats', '1'], env)
r = run({ STUB_FAIL_MATCH: '\\{"points"[\\s\\S]*Second' })
const rewritten = rowsIn(corpusRun, 'rewrites.jsonl').length
check('a corpus run rewrites only replies whose points exist, and exits 1', r.status === 1 && ok(corpusRun, 'points.jsonl') === 1 && rewritten === 1 && ok(corpusRun, 'judged.jsonl') === 1, r.output)
r = run()
const corpusReport = bench(['report', '--out', corpusRun, '--corpus', corpusFile])
check('a resume finishes the corpus run, and its report reads both replies', r.status === 0 && ok(corpusRun, 'judged.jsonl') === 2 && corpusReport.status === 0 && corpusReport.output.includes('labels on sections or lists') && corpusReport.output.includes('on the status block') && corpusReport.output.includes('2 of 2 replies judged'), `${r.output}\n${corpusReport.output}`)

// One run at a time per folder: a lock held by a live process refuses a second, and one left by a
// process that has gone is taken over.
const locked = join(scratch, 'locked')
mkdirSync(locked)
writeFileSync(join(locked, 'run.lock'), String(process.pid))
const held = tasks(locked)
writeFileSync(join(locked, 'run.lock'), '999999')
r = tasks(locked, 'g0', {}, ['--limit', '1'])
check('a folder another live run holds is refused, and a dead run\'s lock is taken over', held.status === 1 && held.output.includes('in use by another run') && r.status === 0, `${held.output}\n${r.output}`)

// A flag given twice, or a corpus command with no folders, stops before anything is written.
const twice = bench(['tasks', '--out', join(scratch, 'twice'), '--arm', 'g0', '--repeats', '2', '--repeats', '1'])
const twoArms = bench(['override', '--out', every, '--arm', 'g7', '--arm', 'g0', '--repeat', '1', '--task', 'cache-options', '--rule', 'items-stay-visible', '--holds', 'true', '--reason', 'x'])
const noDirs = bench(['corpus', '--corpus', join(scratch, 'empty.jsonl')])
check(
  'a flag given twice, two arms for one override, or a corpus with no folders, is refused',
  twice.status === 1 && twice.output.includes('given twice') && twoArms.status === 1 && twoArms.output.includes('--arm is given twice') && noDirs.status === 1 && !readdirSync(scratch).includes('empty.jsonl'),
  `${twice.output}\n${twoArms.output}\n${noDirs.output}`,
)

// A folder from before manifests, or with an unreadable one, is refused.
const old = join(scratch, 'old')
mkdirSync(old)
writeFileSync(join(old, 'answers.jsonl'), '{"arm":"a","repeat":1,"id":"brief","text":"x"}\n')
r = tasks(old)
check('a folder holding rows but no manifest is refused', r.status === 1 && r.output.includes('before run manifests'), r.output)
const broken = join(scratch, 'broken')
mkdirSync(broken)
writeFileSync(join(broken, 'manifest.json'), '{"command":"tasks"}')
r = tasks(broken)
check('an unreadable manifest is refused', r.status === 1 && r.output.includes('not a guide bench manifest'), r.output)

// A focused comparison names tasks without changing the shared task list or resuming another set.
const selected = join(scratch, 'selected')
const select = (...ids: string[]) => bench(['tasks', '--out', selected, '--arm', 'g7', ...ids.flatMap(id => ['--task', id])])
r = select('cache-options', 'brief')
const selectedIds = r.status === 0 ? readManifest(readFileSync(join(selected, 'manifest.json'), 'utf8')).tasks?.map(t => t.id) : []
check('named tasks run exactly the requested set in tasks.ts order', r.status === 0 && JSON.stringify(selectedIds) === JSON.stringify(['brief', 'cache-options']) && ok(selected, 'answers.jsonl') === 2, r.output)
const selectedBefore = r.status === 0 ? snapshot(selected) : ''
r = select('brief')
check('resuming with another task selection is refused without writes', selectedBefore !== '' && r.status === 1 && r.output.includes('tasks.cache-options') && snapshot(selected) === selectedBefore, r.output)
const unknownTask = join(scratch, 'unknown-task')
r = bench(['tasks', '--out', unknownTask, '--arm', 'g7', '--task', 'no-such-task'])
check('an unknown task is refused before creating a run', r.status === 1 && r.output.includes('no task named no-such-task') && !readdirSync(scratch).includes('unknown-task'), r.output)

// Private reproductions can be supplied without adding their text to the shared task corpus.
const taskFile = join(scratch, 'tasks.json')
const external = { id: 'external-task', question: 'Name the cache options.', evidence: 'Memory, SQLite and Redis are available.', key: { know: ['Memory, SQLite and Redis are available.'], defer: [], never: [] } }
writeFileSync(taskFile, JSON.stringify([external]))
const supplied = join(scratch, 'supplied')
const suppliedArgs = ['tasks', '--out', supplied, '--arm', 'g7', '--tasks', taskFile]
r = bench(suppliedArgs)
const suppliedIds = r.status === 0 ? readManifest(readFileSync(join(supplied, 'manifest.json'), 'utf8')).tasks?.map(t => t.id) : []
check('a supplied task file replaces the default task list', r.status === 0 && JSON.stringify(suppliedIds) === '["external-task"]' && ok(supplied, 'answers.jsonl') === 1, r.output)
const suppliedBefore = r.status === 0 ? snapshot(supplied) : ''
writeFileSync(taskFile, JSON.stringify([{ ...external, question: 'Explain the cache options.' }]))
r = bench(suppliedArgs)
check('changing a supplied task refuses resume without writes', suppliedBefore !== '' && r.status === 1 && r.output.includes('tasks.external-task') && snapshot(supplied) === suppliedBefore, r.output)
for (const input of [[], [external, external], [{ id: 'broken' }]]) {
  writeFileSync(taskFile, JSON.stringify(input))
  r = bench(['tasks', '--out', join(scratch, 'invalid-tasks'), '--arm', 'g7', '--tasks', taskFile])
  check('invalid supplied tasks are refused before creating a run', r.status === 1 && !readdirSync(scratch).includes('invalid-tasks'), r.output)
}

// A generation-only run must make no judge call, including point extraction.
// The stand-in refuses every grading prompt, so a stray call fails the run.
const noJudge = { STUB_FAIL_MATCH: 'Output only JSON|Write down, as a short numbered list' }
const blockedJudge = join(scratch, 'blocked-judge')
r = tasks(blockedJudge, 'g0', noJudge, ['--limit', '1'])
check('the no-judge test guard rejects a real grading attempt', r.status === 1 && ok(blockedJudge, 'answers.jsonl') === 1 && ok(blockedJudge, 'graded.jsonl') === 0, r.output)
const ungraded = join(scratch, 'ungraded')
const ungradedArgs = ['tasks', '--out', ungraded, '--arm', 'g0', '--arm', 'shortened', '--task', 'brief', '--judge', 'none']
r = bench(ungradedArgs, noJudge)
check('generation-only tasks write both answers without invoking a judge', r.status === 0 && ok(ungraded, 'answers.jsonl') === 2 && !existsSync(join(ungraded, 'graded.jsonl')), r.output)
const ungradedBefore = snapshot(ungraded)
r = bench(ungradedArgs, noJudge)
check('generation-only resume reuses completed answers', r.status === 0 && snapshot(ungraded) === ungradedBefore, r.output)
r = bench(['compare', '--out', ungraded], noJudge)
check('comparison shows both frozen guides and the saved answers without grades', r.status === 0 && readFileSync(join(ungraded, 'comparison.html'), 'utf8').includes('No scores or rankings'), r.output)
r = bench(['tasks-report', '--out', ungraded], noJudge)
check('a score report refuses an ungraded run', r.status === 1 && r.output.includes('this run has no grades'), r.output)
const incomplete = join(scratch, 'ungraded-incomplete')
r = bench(['tasks', '--out', incomplete, '--arm', 'g0', '--arm', 'shortened', '--task', 'brief', '--judge', 'none'], { STUB_FAIL_MATCH: '.' })
check('failed generations remain visible in a comparison', r.status === 1 && bench(['compare', '--out', incomplete]).status === 0 && readFileSync(join(incomplete, 'comparison.html'), 'utf8').includes('Generation failed:'), r.output)
const rawCorpus = join(scratch, 'ungraded-corpus.jsonl')
writeFileSync(rawCorpus, JSON.stringify({ id: 'one', project: 'sample', session: 'session', turn: 0, reply: 'Memory is fast. SQLite persists. Redis is shared.' }) + '\n')
const rawRun = join(scratch, 'ungraded-rewrites')
r = bench(['run', '--out', rawRun, '--corpus', rawCorpus, '--arm', 'g0', '--arm', 'shortened', '--repeats', '1', '--judge', 'none'], noJudge)
check('generation-only rewriting skips point extraction and every judge', r.status === 0 && ok(rawRun, 'rewrites.jsonl') === 2 && !existsSync(join(rawRun, 'points.jsonl')) && !existsSync(join(rawRun, 'judged.jsonl')), r.output)

// Live counts: transcripts written here as Claude Code 2.1.322 writes the rows live.ts reads, three
// sessions under the plugin's guide and three under a guide on trial, each with two long replies.
const TRIAL = GUIDE.replace('- Stretches nest:', '- Stretches may nest:')
if (TRIAL === GUIDE) throw new Error('the guide on trial must differ from the plugin\'s')
const trialFile = join(scratch, 'trial-guide.txt')
writeFileSync(trialFile, `${TRIAL}\n`)
const LONG = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ')
const KEPT = `${LONG} {{The build fails.|The build fails on a stale cache.}}`
const REWORDED = `${LONG} {{The build fails.|CI is broken by a stale cache.}}`
const liveDir = join(scratch, 'live')
mkdirSync(liveDir)
/** Writes a session's transcript into `dir`: its replies under `guide`, each on its day, the first followed by a reading note that names its stretch as opened. */
function transcript(dir: string, name: string, guide: string, replies: string[], days: string | string[], tail = '') {
  const rows: unknown[] = [{ type: 'api-request-shape', shapeHash: 'shape-1', shape: { system: [{ type: 'text', text: 'You are Claude Code.' }, { type: 'text', text: `Be brief.\n\n${guide}\n\nOther instructions.` }] } }]
  replies.forEach((reply, i) => {
    rows.push({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'What broke?' } })
    if (i === 1) rows.push({ type: 'attachment', attachment: { type: 'hook_additional_context', content: ['Stretchtext: since your last reply the reader opened "The build fails.".'] } })
    rows.push({ type: 'api-request', id: `request-${i}`, shapeHash: 'shape-1', params: { model: 'claude-opus-5-5' } })
    rows.push({ type: 'assistant', requestRef: `request-${i}`, timestamp: `${typeof days === 'string' ? days : days[i]}T10:00:00.000Z`, message: { role: 'assistant', content: [{ type: 'text', text: reply }], usage: { input_tokens: 10 } } })
  })
  // A request body's row is never parsed, so what follows its opening may be anything.
  const lines = [...rows.map(row => JSON.stringify(row)), '{"type":"api-request-blob", not JSON at all']
  writeFileSync(join(dir, `${name}.jsonl`), `${lines.join('\n')}\n${tail}`)
}
// The third session under the plugin's guide began before the day a trial might start, and wrote its second reply after it.
for (const n of [1, 2, 3]) transcript(liveDir, `shipped-${n}`, GUIDE, [REWORDED, n === 1 ? KEPT : REWORDED], n === 3 ? ['2026-01-01', '2026-01-05'] : '2026-01-05')
// The last line of a session still being written is cut short, and is skipped.
for (const n of [1, 2, 3]) transcript(liveDir, `trial-${n}`, TRIAL, [KEPT, KEPT], '2026-01-05', n === 1 ? '{"type":"assis' : '')
const liveFiles = readdirSync(liveDir).sort().map(name => join(liveDir, name))
const live = (args: string[], env: Record<string, string> = {}) => bench(args, env, LIVE)
r = live(['--guide', `candidate=${trialFile}`, ...liveFiles])
check(
  'live counts name each guide, count its replies by session and print the difference with its interval',
  r.status === 0 &&
    r.output.includes('in 6 transcripts.') &&
    r.output.includes('| | shipped | candidate |') &&
    r.output.includes('| replies, in sessions | 6, in 3 | 6, in 3 |') &&
    r.output.includes('| keeps-short-words | 5 of 6 (83%) | 0 of 6 (0%) |') &&
    r.output.includes('| links the reader opened, of links in view, where a reading note followed | 3 of 3 (100%) | 3 of 3 (100%) |') &&
    // Drawn again, the three shipped sessions break the rule in 3 to 6 of 6 replies, and all three draws land on the session with 1 of 2 once in 27.
    r.output.includes('- keeps-short-words: -83 (-100 to -50)'),
  r.output,
)
r = live(['--guide', `candidate=${trialFile}`, '--since', '2026-01-02', ...liveFiles])
check('live counts leave out a session begun before --since, the replies it wrote later too', r.status === 0 && r.output.includes('2 in sessions begun earlier') && r.output.includes('| replies, in sessions | 4, in 2 | 6, in 3 |'), r.output)
// Recorded product-test and release-film demo sessions are left out of live counts, and --since filters early demo sessions before counting them as demo exclusions.
const demoDir = join(scratch, 'live-demo')
mkdirSync(demoDir)
transcript(demoDir, 'demo-in-window', `This session is a recorded product demo for a general audience.\n\n${GUIDE}`, [KEPT], '2026-01-05')
transcript(demoDir, 'demo-early', `This session is a recorded product test.\n\n${GUIDE}`, [KEPT], '2026-01-01')
const demoLive = live(['--guide', `candidate=${trialFile}`, '--since', '2026-01-02', ...liveFiles, join(demoDir, 'demo-in-window.jsonl'), join(demoDir, 'demo-early.jsonl')])
check(
  'live counts exclude both product-test and film-demo sessions, counting only in-window guided demo turns under that exclusion',
  demoLive.status === 0 &&
    demoLive.output.includes('3 in sessions begun earlier, 1 in recorded test or demo sessions') &&
    demoLive.output.includes('| replies, in sessions | 4, in 2 | 6, in 3 |'),
  demoLive.output,
)
const sampleProjDir = join(scratch, 'sample-proj')
mkdirSync(sampleProjDir)
writeFileSync(
  join(sampleProjDir, 's1.jsonl'),
  [
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Q1' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: KEPT }] } }),
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Q2' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: LONG }] } }),
  ].join('\n') + '\n',
)
const sampledCorpusFile = join(scratch, 'sampled-corpus.jsonl')
const sampledCorpus = bench(['corpus', '--corpus', sampledCorpusFile, '--per-project', '5', sampleProjDir])
check(
  'corpus sampling skips replies that already hold an openable stretch',
  sampledCorpus.status === 0 && sampledCorpus.output.includes('froze 1 replies') && !readFileSync(sampledCorpusFile, 'utf8').includes('{{'),
  sampledCorpus.output,
)
r = live(['--guide', `candidate=${trialFile}`, '--sessions', ...liveFiles])
check('with --sessions, live counts print how many sessions each guide has and each rate can be taken over, and no rate', r.status === 0 && r.output.includes('| replies, in sessions | 6, in 3 | 6, in 3 |') && r.output.includes('| keeps-short-words | 3 | 3 |') && r.output.includes('| a reply under 40 words holds a stretch | 0 | 0 |') && r.output.includes('| a link in view is a label, by the judge | 3 | 3 |') && !r.output.includes('%'), r.output)
r = live(liveFiles)
check('a guide no name was given for is counted as unnamed', r.status === 0 && r.output.includes('| | shipped | unnamed |'), r.output)
const noDay = live(['--since', 'yesterday', ...liveFiles])
const noFile = live(['--guide', `candidate=${join(scratch, 'no-such-guide.txt')}`, ...liveFiles])
check('live counts refuse a --since that is no day and a --guide file that cannot be read', noDay.status === 1 && noDay.output.includes('YYYY-MM-DD') && noFile.status === 1 && noFile.output.includes('cannot read'), `${noDay.output}\n${noFile.output}`)

// Labels: the stand-in judge calls a short form that ends in a colon a label. The session under the
// plugin's guide holds one among its three links, and a closing block whose link is not counted.
const labelDir = join(scratch, 'labels')
mkdirSync(labelDir)
const PLAN = '{{The plan:|The plan: build, then ship.}}'
const CLOSING = '{{Status:|Status: built.\n\n---\n\n**Next** · ship\n\n---}}'
transcript(labelDir, 'shipped-a', GUIDE, [`${LONG} ${PLAN} ${KEPT}`, `${LONG} ${KEPT}\n\n${CLOSING}`], '2026-01-05')
// The trial session's second reply holds no link but its closing block's, so the judge is not asked about it.
transcript(labelDir, 'trial-a', TRIAL, [`${LONG} ${KEPT}`, `${LONG}\n\n${CLOSING}`], '2026-01-05')
const labelFiles = readdirSync(labelDir).sort().map(name => join(labelDir, name))
const verdictFile = join(scratch, 'verdicts.jsonl')
const labelled = (extra: string[], env: Record<string, string> = {}) => live(['--guide', `candidate=${trialFile}`, '--labels', verdictFile, ...extra, ...labelFiles], env)
const LABEL_ROW = '| a link in view is a label, by the judge | 1 of 3 (33%) | 0 of 1 (0%) |'
r = labelled(['--judge', 'haiku'], { STUB_JUDGE: 'labels' })
check('a judge confused in its labels is asked twice, and the replies go without a verdict', r.status === 0 && r.output.includes("0 have the judge's verdicts and 3 have none") && r.output.includes('| a link in view is a label, by the judge | none | none |') && !existsSync(verdictFile), r.output)
r = labelled(['--judge', 'haiku'])
check(
  'live counts ask the judge about each reply with a link in view, and count labels per link, a closing block\'s left out',
  r.status === 0 && r.output.includes("3 have the judge's verdicts (stub-haiku) and 0 have none") && r.output.includes(LABEL_ROW) && r.output.includes('- a link in view is a label, by the judge: -33 (-33 to -33)') && rowsIn(scratch, 'verdicts.jsonl').length === 3,
  r.output,
)
const savedVerdicts = readFileSync(verdictFile, 'utf8')
check('the saved verdicts hold no word of a reply', !savedVerdicts.includes('build') && !savedVerdicts.includes('word1'), savedVerdicts)
// A last line cut short by an interrupted write is dropped before the next verdict is added.
appendFileSync(verdictFile, '{"asked":"cut')
r = labelled(['--judge', 'haiku'], { STUB_FAIL_MATCH: '.' })
check('saved verdicts are read again without a call, past a last line cut short', r.status === 0 && r.output.includes(LABEL_ROW) && readFileSync(verdictFile, 'utf8') === savedVerdicts, r.output)
r = labelled([], { STUB_FAIL_MATCH: '.' })
const noLabels = live(['--judge', 'haiku', ...labelFiles])
check('without --judge the saved verdicts are counted, and --judge without --labels is refused', r.status === 0 && r.output.includes(LABEL_ROW) && noLabels.status === 1 && noLabels.output.includes('--labels'), `${r.output}\n${noLabels.output}`)
// With --sessions nothing is asked: a judge that would fail every call is never called, and no file is written.
const unasked = join(scratch, 'unasked.jsonl')
r = live(['--sessions', '--labels', unasked, '--judge', 'haiku', ...labelFiles], { STUB_FAIL_MATCH: '.' })
check('with --sessions the judge is not asked', r.status === 0 && !r.output.includes('asking') && !existsSync(unasked) && r.output.includes('| a link in view is a label, by the judge | 1 |'), r.output)
// A partial labels file (missing verdicts on eligible links) blocks any --target verdict instead of grading only judged replies,
// and inclusive keeps-short-words stays an active guardrail when a closing-block stretch drops gist words.
const partialVerdicts = join(scratch, 'partial-verdicts.jsonl')
writeFileSync(partialVerdicts, readFileSync(verdictFile, 'utf8').split('\n').slice(0, 1).join('\n') + '\n')
const partialTarget = live(['--guide', `candidate=${trialFile}`, '--labels', partialVerdicts, '--target', 'label', '--min-sessions', '1', ...labelFiles])
check(
  'missing label verdicts withhold --target adoption rather than computing on a partial subset',
  partialTarget.status === 0 && partialTarget.output.includes('KEEP BASE — 2 replies with a link in view have no saved label verdict'),
  partialTarget.output,
)
const closingDropDir = join(scratch, 'closing-drop-guard')
mkdirSync(closingDropDir)
const CLOSING_GIST_DROP = `${LONG} {{The build fails.|The build fails on a stale cache.}}\n\n{{Status: built today.|---\n\n**Next** · ship\n\n---}}`
transcript(closingDropDir, 'base-1', GUIDE, [`${LONG} ${PLAN}`, `${LONG} ${PLAN}`], '2026-01-05')
transcript(closingDropDir, 'cand-1', TRIAL, [CLOSING_GIST_DROP, CLOSING_GIST_DROP], '2026-01-05')
const closingDropVerdicts = join(scratch, 'closing-drop-verdicts.jsonl')
const closingDropRun = live([
  '--guide', `candidate=${trialFile}`, '--labels', closingDropVerdicts, '--judge', 'haiku',
  '--target', 'label', '--min-sessions', '1', '--margin', '50',
  join(closingDropDir, 'base-1.jsonl'), join(closingDropDir, 'cand-1.jsonl'),
])
check(
  'live --target keeps inclusive keeps-short-words as a guardrail so closing-block gist drops block adoption',
  closingDropRun.status === 0 && closingDropRun.output.includes('KEEP BASE — guardrail upper bound exceeds +50 points: keeps-short-words'),
  closingDropRun.output,
)
transcript(closingDropDir, 'late-1', GUIDE, [`${LONG} ${PLAN}`], '2026-01-10')
transcript(closingDropDir, 'continuing-1', GUIDE, [`${LONG} ${PLAN}`, `${LONG} ${PLAN}`], ['2026-01-05', '2026-01-10'])
const untilCountsFile = join(scratch, 'until-counts.jsonl')
const writeUntilCounts = live(['--write-counts', untilCountsFile, join(closingDropDir, 'base-1.jsonl'), join(closingDropDir, 'late-1.jsonl'), join(closingDropDir, 'continuing-1.jsonl')])
const untilFiltered = live(['--since', '2026-01-01', '--until', '2026-01-06', join(closingDropDir, 'base-1.jsonl'), join(closingDropDir, 'late-1.jsonl'), join(closingDropDir, 'continuing-1.jsonl')])
const untilFromCounts = live(['--since', '2026-01-01', '--until', '2026-01-06', '--counts', untilCountsFile])
const badUntilOrder = live(['--since', '2026-01-06', '--until', '2026-01-01', join(closingDropDir, 'base-1.jsonl')])
check(
  'live counts support --until to freeze a trial window (both directly and across --counts) and refuse --until earlier than --since',
  writeUntilCounts.status === 0 &&
    untilFiltered.status === 0 &&
    untilFiltered.output.includes('written through 2026-01-06') &&
    untilFiltered.output.includes('2 written after 2026-01-06') &&
    untilFromCounts.status === 0 &&
    untilFromCounts.output.includes('2 written after 2026-01-06') &&
    untilFromCounts.output.includes('| replies, in sessions | 3, in 2 |') &&
    badUntilOrder.status === 1 &&
    badUntilOrder.output.includes('earlier than --since'),
  `${untilFiltered.output}\n${untilFromCounts.output}\n${badUntilOrder.output}`,
)
// Paired within-session depth eliminates Simpson's paradox across sessions with different baseline stretch rates.
const depthDir = join(scratch, 'depth-simpson')
mkdirSync(depthDir)
function depthSession(name: string, turns: { text: string; tokens: number }[]) {
  const rows: unknown[] = [{ type: 'api-request-shape', shapeHash: 's1', shape: { system: [{ type: 'text', text: GUIDE }] } }]
  turns.forEach((t, i) => {
    rows.push({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: `Q${i}` } })
    rows.push({ type: 'api-request', id: `r${i}`, shapeHash: 's1', params: { model: 'claude-opus-5-5' } })
    rows.push({ type: 'assistant', requestRef: `r${i}`, message: { role: 'assistant', content: [{ type: 'text', text: t.text }], usage: { input_tokens: t.tokens } } })
  })
  writeFileSync(join(depthDir, `${name}.jsonl`), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
}
depthSession('always-stretched', [
  ...Array.from({ length: 10 }, () => ({ text: KEPT, tokens: 50_000 })),
  { text: KEPT, tokens: 250_000 },
])
depthSession('never-stretched', [
  { text: LONG, tokens: 50_000 },
  ...Array.from({ length: 10 }, () => ({ text: LONG, tokens: 450_000 })),
])
const corruptTranscript = join(depthDir, 'corrupt.jsonl')
writeFileSync(corruptTranscript, '{"not json\n{"also":1}\n')
const depthCsv = join(scratch, 'depth.csv')
const depthHtml = join(scratch, 'depth.html')
const depthOut = spawnSync(
  'bun',
  [DEPTH, '--csv', depthCsv, '--html', depthHtml, join(depthDir, 'always-stretched.jsonl'), join(depthDir, 'always-stretched.jsonl'), join(depthDir, 'never-stretched.jsonl'), join(demoDir, 'demo-in-window.jsonl'), corruptTranscript],
  { encoding: 'utf8' },
)
const nativeNodeOut = spawnSync('node', [NATIVE, join(depthDir, 'always-stretched.jsonl'), join(demoDir, 'demo-in-window.jsonl'), corruptTranscript], { encoding: 'utf8' })
const depthCsvText = existsSync(depthCsv) ? readFileSync(depthCsv, 'utf8') : ''
const depthHtmlText = existsSync(depthHtml) ? readFileSync(depthHtml, 'utf8') : ''
check(
  'depth.ts (under bun) and native.ts (under node) exclude demo sessions, deduplicate paths, survive corrupt transcripts, pair deep buckets within sessions, and emit CSV/HTML curves',
  depthOut.status === 0 &&
    depthOut.stdout.includes('1 more could not be read') &&
    depthOut.stdout.includes('1 recorded test or demo sessions left out') &&
    depthOut.stdout.includes('200k to 400k: 1 sessions, under 100k 100% -> 200k to 400k 100% (mean within-session change 0 pts)') &&
    depthOut.stdout.includes('400k and over: 1 sessions, under 100k 0% -> 400k and over 0% (mean within-session change 0 pts)') &&
    depthOut.stdout.includes('## claude-opus-5-5 (22 long guided replies, 11 stretched, in 2 sessions)') &&
    depthOut.stdout.includes('Within-session paired depth (<200k vs >=200k') &&
    depthOut.stdout.includes('Habit lock-in (consecutive turns') &&
    depthCsvText.includes('claude-opus-5-5,<100k,2,11,10,no-dangling-colon,0,10,0.000000') &&
    depthHtmlText.includes('<svg viewBox=') &&
    depthHtmlText.includes('Stretchtext Rule Adherence vs Context Depth') &&
    nativeNodeOut.status === 0 &&
    nativeNodeOut.stderr.includes('1 transcript(s) could not be read') &&
    nativeNodeOut.stdout.trim().split('\n').length === 11 &&
    !nativeNodeOut.stdout.includes('demo-in-window'),
  `${depthOut.stdout}\n${depthOut.stderr}\n${depthCsvText.slice(0, 400)}\n${nativeNodeOut.stdout}\n${nativeNodeOut.stderr}`,
)

// Requests sent again: transcripts written here as Claude Code 2.1.325 records its requests, each
// one's messages listed by hash as the tail added to the request before, under the digest of the
// whole. A prompt after the first is held only as a request's message, in a row of its own. The
// stand-in's reply drops a word of its closing gist unless the guide asks for the gist's line first,
// and it sends a request on to the receiver as Claude Code does.
const DROPPED = 'The build {{passes.|passes on a clean cache.}}\n\n{{Status: built; ship next.|---\n\n**Next** · deploy\n\n---}}'
function recorded(name: string, texts: string[]) {
  const shape = { system: [{ type: 'text', text: 'You are Claude Code.' }, { type: 'text', text: `Be brief.\n\n${GUIDE}\n\nOther instructions.` }], tools: [] }
  const shapeHash = sha256(canonical(shape, true))
  const params = { model: 'claude-opus-5-5', max_tokens: 1000, betas: ['beta-a', 'beta-b'], output_config: { effort: 'high' } }
  const rows: unknown[] = [{ type: 'api-request-shape', shapeHash, shape }]
  const messages: { role: string; content: { type: string; text: string; cache_control?: unknown }[] }[] = []
  texts.forEach((text, i) => {
    const prompt = { role: 'user', content: [{ type: 'text', text: `What broke, part ${i}?` }] }
    rows.push(i === 0 ? { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: prompt.content[0]?.text } } : { type: 'api-request-blob', hash: sha256(canonical(prompt, true)), message: prompt })
    // The request lists every message before this prompt but the last reply as kept from the request before.
    const keep = Math.max(0, messages.length - 1)
    messages.push(prompt)
    // The cache mark on the request's last message is recorded beside it, and is part of its digest alone.
    const mark = { type: 'ephemeral' }
    const sent = structuredClone(messages)
    const last = sent.at(-1)?.content[0]
    if (last !== undefined) last.cache_control = mark
    rows.push({
      type: 'api-request', id: `request-${i}`, shapeHash, params, ...(i > 0 && { base: `request-${i - 1}` }), keep,
      tail: messages.slice(keep).map(message => sha256(canonical(message, true))),
      cacheControl: [{ path: ['messages', messages.length - 1, 'content', 0], value: mark }], requestDigest: sha256(canonical({ ...params, ...shape, messages: sent })),
    })
    rows.push({ type: 'assistant', requestRef: `request-${i}`, version: '2.1.325', message: { id: `message-${i}`, role: 'assistant', content: [{ type: 'text', text }] } })
    messages.push({ role: 'assistant', content: [{ type: 'text', text }] })
  })
  const file = join(resendDir, `${name}.jsonl`)
  writeFileSync(file, `${rows.map(row => JSON.stringify(row)).join('\n')}\n`)
  return file
}
const resendDir = join(scratch, 'resend')
mkdirSync(resendDir)
// The second session's only closing stretch is in its second reply, behind a prompt no row of its own holds.
const sessions = [recorded('session-a', [DROPPED, DROPPED]), recorded('session-b', ['The build {{passes.|passes on a clean cache.}}', DROPPED]), recorded('session-c', ['The build {{passes.|passes on a clean cache.}}'])]
const resendOut = join(scratch, 'resend-out')
const resend = (args: string[], env: Record<string, string> = {}) => bench([args[0] ?? '', '--out', resendOut, ...args.slice(1)], env, RESEND)
r = resend(['cases', '--where', 'closing', ...sessions])
const frozenCases = existsSync(join(resendOut, 'cases.json')) ? readFileSync(join(resendOut, 'cases.json'), 'utf8') : ''
check(
  'the cases command freezes the first reply of each session whose closing block sits in a stretch, by its request\'s digest and with none of its text',
  r.status === 0 && r.output.includes('session-a.jsonl: 2 replies could be sent again, 1 taken') && r.output.includes('session-b.jsonl: 1 replies could be sent again, 1 taken') && r.output.includes('session-c.jsonl: 0 replies could be sent again') && r.output.includes('froze 2 cases') &&
    frozenCases.includes('"closing": "dropped"') && frozenCases.includes('"guide": "g0"') && !frozenCases.includes('built') && readFileSync(join(resendOut, 'guide-g0.txt'), 'utf8') === GUIDE,
  `${r.output}\n${frozenCases}`,
)
const frozenBefore = snapshot(resendOut)
r = resend(['cases', '--where', 'closing', ...sessions])
const unverified = resend(['run', '--arm', 'g0'])
check('a frozen set of cases is not frozen again, and the run command sends nothing before a request has been shown to arrive unchanged', r.status === 1 && r.output.includes('already frozen') && unverified.status === 1 && unverified.output.includes('run `verify` first') && snapshot(resendOut) === frozenBefore, `${r.output}\n${unverified.output}`)
r = resend(['verify'], { STUB_ALTER: '1' })
const altered = resend(['run', '--arm', 'g0'])
check('the verify command fails on a request that arrives with a field changed, and the run command stays refused', r.status === 1 && r.output.includes('these fields differ: extra') && altered.status === 1, `${r.output}\n${altered.output}`)
r = resend(['verify'])
const otherVersion = resend(['run', '--arm', 'g0'], { STUB_VERSION: '9.9.10 (Claude Code)' })
check(
  'the verify command passes one request for each model and effort, for the Claude Code version it ran under only',
  r.status === 0 && r.output.includes('case 0 (claude-opus-5-5, high effort) arrived as it was meant') && !r.output.includes('case 1') && otherVersion.status === 1 && otherVersion.output.includes('run `verify` first'),
  `${r.output}\n${otherVersion.output}`,
)
r = resend(['run', '--arm', 'g0', '--arm', 'closing-gist-first', '--repeats', '2'])
const toolRun = resend(['run', '--arm', 'series-short', '--repeats', '1', '--case', '0'], { STUB_TOOL_MATCH: 'briefly name every part' })
const again = resend(['run', '--arm', 'g0', '--arm', 'closing-gist-first', '--repeats', '2'])
const resendReport = resend(['report'])
check(
  'the run command sends each case under each arm with the guide swapped, a resume sends nothing again, and the report counts what became of the closing block',
  r.status === 0 && toolRun.status === 0 && toolRun.output.includes('case 0, series-short, repeat 1: asked for a tool') && again.status === 0 && !again.output.includes('case 0') &&
    // Arms are printed in the order guides.ts names them.
    resendReport.output.includes('2 cases, 9 requests sent under 9.9.9 (Claude Code)') &&
    resendReport.output.includes('| | g0 | series-short | closing-gist-first |') &&
    resendReport.output.includes('| asked for a tool | 0 | 1 | 0 |') &&
    resendReport.output.includes("| closing stretch begins with its gist's line | 0 | 0 | 4 |") &&
    resendReport.output.includes('| closing stretch drops a word of its gist | 4 | 0 | 0 |') &&
    resendReport.output.includes('- case 0 (claude-opus-5-5, g0, D): g0 DD | series-short t | closing-gist-first GG') &&
    resendReport.output.includes('- case 1 (claude-opus-5-5, g0, D): g0 DD | series-short - | closing-gist-first GG'),
  `${r.output}\n${toolRun.output}\n${again.output}\n${resendReport.output}`,
)
const kept = readdirSync(join(resendOut, 'replies'))
check('a run keeps its replies and no copy of a request', kept.length === 9 && kept.every(name => /^[01]-[a-z0-9-]+-\d\.json$/.test(name)) && !readdirSync(resendOut).some(name => name.includes('settings') || name.includes('lock')), `${kept.join('\n')}\n${readdirSync(resendOut).join('\n')}`)
// A reply is tied to the guide text it was sent under: the same arm name with another text is not counted as sent.
const otherText = resend(['run', '--arm', 'g0', '--guide', `g0=${trialFile}`])
check('the run command refuses a folder whose replies were sent under another text of the same arm', otherText.status === 1 && otherText.output.includes('sent under another guide text or Claude Code version') && readdirSync(join(resendOut, 'replies')).length === 9, otherText.output)
const noArm = resend(['run', '--arm', 'no-such-guide'])
const noWhere = bench(['cases', '--out', join(scratch, 'resend-where'), '--where', 'anything', ...sessions], {}, RESEND)
const colonSession = recorded('session-colon', ['The build {{passes.|passes on a clean cache.}}', '- {{Cause:|Cause: the matcher skipped split words.}}'])
const colonOut = join(scratch, 'resend-colon')
const colonPick = bench(['cases', '--out', colonOut, '--where', 'colon', colonSession, ...sessions], {}, RESEND)
check(
  'cases --where colon picks only replies that break no-dangling-colon',
  colonPick.status === 0 && colonPick.output.includes('session-colon.jsonl: 1 replies could be sent again, 1 taken') && colonPick.output.includes('froze 1 cases'),
  colonPick.output,
)
// --where keeps picks non-closing keeps-short-words drops, and --note injects <system-reminder> at prompt vs last user message and hashes on resume.
const keepsSession = (() => {
  const file = join(resendDir, 'session-keeps.jsonl')
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const canon = (value: unknown): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value)
    if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canon(Reflect.get(value, key))}`).join(',')}}`
  }
  const shape = { system: [{ type: 'text', text: GUIDE }], tools: [] }
  const shapeHash = sha(canon(shape))
  const mPrompt = { role: 'user', content: [{ type: 'text', text: 'Check why the cache broke.' }] }
  const mToolUse = { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'Read', input: {} }] }
  const mToolRes = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'ok' }] }
  const msgs = [mPrompt, mToolUse, mToolRes]
  const refs = msgs.map(m => sha(canon(m)))
  const params = { model: 'claude-opus-5-5', max_tokens: 1024, output_config: { effort: 'high' }, betas: [] }
  const requestDigest = sha(canon({ ...params, ...shape, messages: msgs }))
  const rows = [
    { type: 'api-request-shape', shapeHash, shape },
    ...msgs.map((message, i) => ({ type: 'api-request-blob', hash: refs[i], message })),
    { type: 'api-request', id: 'req-keeps', shapeHash, params, keep: 0, tail: refs, cacheControl: [], requestDigest },
    { type: 'assistant', requestRef: 'req-keeps', version: '9.9.9', message: { role: 'assistant', content: [{ type: 'text', text: 'The {{stale cache broke CI.|dependency manifest drifted across runs.}}' }] } },
  ]
  writeFileSync(file, `${rows.map(row => JSON.stringify(row)).join('\n')}\n`)
  return file
})()
const keepsOut = join(scratch, 'resend-keeps')
const noteFileA = join(scratch, 'note-a.txt')
const noteFileB = join(scratch, 'note-b.txt')
writeFileSync(noteFileA, 'Keep short words verbatim.\n')
writeFileSync(noteFileB, 'Different reminder text.\n')
const dumpPrompt = join(scratch, 'dump-prompt.json')
const dumpLast = join(scratch, 'dump-last.json')
const keepsPick = bench(['cases', '--out', keepsOut, '--where', 'keeps', keepsSession, ...sessions], {}, RESEND)
const keepsVerify = bench(['verify', '--out', keepsOut], {}, RESEND)
const runPromptNote = bench(['run', '--out', keepsOut, '--arm', 'prompt-hook', '--note', `prompt-hook=g0@prompt:${noteFileA}`, '--repeats', '1'], { STUB_DUMP_MESSAGES: dumpPrompt }, RESEND)
const runLastNote = bench(['run', '--out', keepsOut, '--arm', 'late-hook', '--note', `late-hook=g0@last:${noteFileA}`, '--repeats', '1'], { STUB_DUMP_MESSAGES: dumpLast }, RESEND)
const noteChanged = bench(['run', '--out', keepsOut, '--arm', 'prompt-hook', '--note', `prompt-hook=g0@prompt:${noteFileB}`, '--repeats', '1'], {}, RESEND)
const noteMoved = bench(['run', '--out', keepsOut, '--arm', 'prompt-hook', '--note', `prompt-hook=g0@last:${noteFileA}`, '--repeats', '1'], {}, RESEND)
const promptMsgs = existsSync(dumpPrompt) ? JSON.parse(readFileSync(dumpPrompt, 'utf8')) : []
const lastMsgs = existsSync(dumpLast) ? JSON.parse(readFileSync(dumpLast, 'utf8')) : []
check(
  'cases --where keeps and run --note inject <system-reminder> at prompt vs last user message and pin note hash on resume',
  keepsPick.status === 0 && keepsPick.output.includes('session-keeps.jsonl: 1 replies could be sent again, 1 taken') && keepsPick.output.includes('froze 1 cases') &&
    keepsVerify.status === 0 && runPromptNote.status === 0 && runLastNote.status === 0 &&
    promptMsgs[0]?.content?.[0]?.text === '<system-reminder>\nprompt.submit hook additional context: Keep short words verbatim.\n</system-reminder>\n' &&
    promptMsgs[0]?.content?.[1]?.text === 'Check why the cache broke.' &&
    promptMsgs[2]?.content?.length === 1 &&
    lastMsgs[0]?.content?.length === 1 &&
    lastMsgs[2]?.content?.[0]?.type === 'tool_result' &&
    lastMsgs[2]?.content?.[1]?.text === '<system-reminder>\nprompt.submit hook additional context: Keep short words verbatim.\n</system-reminder>\n' &&
    noteChanged.status === 1 && noteChanged.output.includes('sent under another guide text') &&
    noteMoved.status === 1 && noteMoved.output.includes('sent under another guide text'),
  `${keepsPick.output}\n${runPromptNote.output}\n${runLastNote.output}\n${noteChanged.output}\n${noteMoved.output}`,
)
const strayFlag = resend(['report', '--arm', 'g0'])
const noCommand = bench(['--out', resendOut], {}, RESEND)
check(
  'an arm that names no guide, a --where that names no kind of reply, a flag of another command and a missing command are refused',
  noArm.status === 1 && noArm.output.includes('names no guide') && noWhere.status === 1 && noWhere.output.includes('--where is one of') && !existsSync(join(scratch, 'resend-where')) &&
    strayFlag.status === 1 && strayFlag.output.includes('report takes no --arm') && noCommand.status === 1 && noCommand.output.includes('usage: bun bench/resend.ts'),
  `${noArm.output}\n${noWhere.output}\n${strayFlag.output}\n${noCommand.output}`,
)

// --no-tools requires verify --no-tools, suppresses tool calls, refuses mixed tool modes, and grade adds label and must-know point rows to report.
const noToolsOut = join(scratch, 'resend-no-tools')
const resendNt = (args: string[], env: Record<string, string> = {}) => bench([args[0] ?? '', '--out', noToolsOut, ...args.slice(1)], env, RESEND)
resendNt(['cases', '--where', 'closing', ...sessions])
const unverifiedNt = resendNt(['run', '--no-tools', '--arm', 'series-short', '--repeats', '1', '--case', '0'])
const verifyNt = resendNt(['verify', '--no-tools'])
const safetyNt = resendNt(['run', '--no-tools', '--arm', 'g0', '--repeats', '1', '--case', '0'], { STUB_SAFETY_MATCH: '.' })
resendNt(['verify'])
const mixedAfterFailedOnly = resendNt(['run', '--arm', 'g0', '--repeats', '1', '--case', '0'])
const runNt = resendNt(['run', '--no-tools', '--arm', 'g0', '--arm', 'series-short', '--repeats', '1', '--case', '0'], { STUB_TOOL_MATCH: 'briefly name every part' })
const mixedMode = resendNt(['run', '--arm', 'closing-gist-first', '--repeats', '1', '--case', '0'])
const armGuideSplit = resendNt(['run', '--no-tools', '--arm', 'g0', '--guide', `g0=${trialFile}`, '--repeats', '1', '--case', '1'])
const badControlGradeNt = resendNt(['grade', '--judge', 'sonnet', '--case', '0'], { STUB_BAD_CONTROL: '1' })
const badGradeNt = resendNt(['grade', '--judge', 'sonnet', '--case', '0'], { STUB_JUDGE: 'key' })
const gradeNt = resendNt(['grade', '--judge', 'sonnet', '--case', '0'])
// Mutate stored points for case 0 from 2 points to 3 points so saved grade has a stale point count, and verify grade re-grades cleanly instead of crashing.
const mutatedPoints = JSON.parse(readFileSync(join(noToolsOut, 'points.json'), 'utf8')) as { judge: string; points: Record<string, string[]> }
mutatedPoints.points['0'] = ['Memory is fast.', 'SQLite persists.', 'Redis is shared.']
writeFileSync(join(noToolsOut, 'points.json'), `${JSON.stringify(mutatedPoints, null, 2)}\n`)
const staleReportNt = resendNt(['report'])
const savedPointsRaw = readFileSync(join(noToolsOut, 'points.json'), 'utf8')
rmSync(join(noToolsOut, 'points.json'))
const orphanGradeReportNt = resendNt(['report'])
writeFileSync(join(noToolsOut, 'points.json'), savedPointsRaw)
const regradeNt = resendNt(['grade', '--judge', 'sonnet', '--case', '0'])
const reportNt = resendNt(['report'])
const g0GradePath = join(noToolsOut, 'grades', '0-g0-1.json')
const g0GradeRaw = readFileSync(g0GradePath, 'utf8')
writeFileSync(g0GradePath, JSON.stringify({ ...(JSON.parse(g0GradeRaw) as Record<string, unknown>), judge: 'opus' }, null, 2) + '\n')
const mixedJudgeReportNt = resendNt(['report'])
writeFileSync(g0GradePath, g0GradeRaw)
// Empty exit-0 replies under --no-tools are recorded as 'empty', kept across resumes (not overwritten), and counted separately in report.
const emptyNtOut = join(scratch, 'resend-empty-nt')
const resendEmpty = (args: string[], env: Record<string, string> = {}) => bench([args[0] ?? '', '--out', emptyNtOut, ...args.slice(1)], env, RESEND)
resendEmpty(['cases', '--where', 'closing', ...sessions])
resendEmpty(['verify', '--no-tools'])
const emptyFirst = resendEmpty(['run', '--no-tools', '--arm', 'g0', '--repeats', '1', '--case', '0'], { STUB_EMPTY_MATCH: '.' })
const emptyResume = resendEmpty(['run', '--no-tools', '--arm', 'g0', '--repeats', '1', '--case', '0'])
const emptyReport = resendEmpty(['report'])
check(
  '--no-tools requires verify --no-tools, guards failed/cross-case consistency, runs judge controls, re-grades stale point counts, and preserves empty replies',
  unverifiedNt.status === 1 && unverifiedNt.output.includes('verify --no-tools') &&
    verifyNt.status === 0 && safetyNt.status === 0 && safetyNt.output.includes('failed: stopped by a safety classifier') &&
    mixedAfterFailedOnly.status === 1 && mixedAfterFailedOnly.output.includes('--no-tools mode') &&
    runNt.status === 0 && runNt.output.includes('case 0, g0, repeat 1: replied') && runNt.output.includes('case 0, series-short, repeat 1: replied') &&
    mixedMode.status === 1 && mixedMode.output.includes('--no-tools mode') &&
    armGuideSplit.status === 1 && armGuideSplit.output.includes('another guide text') &&
    badControlGradeNt.status === 1 && badControlGradeNt.output.includes('judge controls failed') && !existsSync(join(noToolsOut, 'grades', '0-g0-99.json')) &&
    badGradeNt.status === 1 &&
    gradeNt.status === 0 &&
    staleReportNt.status === 0 && !staleReportNt.output.includes('skim carries top-3 must-know points') &&
    orphanGradeReportNt.status === 0 && !orphanGradeReportNt.output.includes('skim carries top-3 must-know points') &&
    regradeNt.status === 0 && regradeNt.output.includes('graded case 0, g0, repeat 1') &&
    reportNt.status === 0 &&
    mixedJudgeReportNt.status === 1 && mixedJudgeReportNt.output.includes('was graded by') &&
    reportNt.output.includes('| asked for a tool | 0 | 0 |') &&
    reportNt.output.includes('| skim carries top-3 must-know points | 100% | 100% |') &&
    emptyFirst.status === 0 && emptyFirst.output.includes('replied with no text') &&
    emptyResume.status === 0 && !emptyResume.output.includes('case 0') &&
    emptyReport.status === 0 && emptyReport.output.includes('| replied with no text | 1 |'),
  `${unverifiedNt.output}\n${mixedAfterFailedOnly.output}\n${armGuideSplit.output}\n${badControlGradeNt.output}\n${staleReportNt.output}\n${regradeNt.output}\n${reportNt.output}\n${emptyFirst.output}\n${emptyResume.output}\n${emptyReport.output}`,
)
// Paired subset in resend report weights each paired case equally across uneven surviving repeats instead of pooling by reply count.
const pairedWeightOut = join(scratch, 'resend-paired-weight')
const sessionsTwo = [
  recorded('session-p0', [DROPPED]),
  recorded('session-p1', [DROPPED]),
]
bench(['cases', '--out', pairedWeightOut, '--where', 'closing', ...sessionsTwo], {}, RESEND)
mkdirSync(join(pairedWeightOut, 'replies'), { recursive: true })
mkdirSync(join(pairedWeightOut, 'grades'), { recursive: true })
const g0Hash = sha256(GUIDE)
const ssHash = sha256(TRIAL)
const caseZeroDropped = 'One two three {{four.|four five six.}}\n\n{{Status: built; ship next.|---\n\n**Next** · deploy\n\n---}}'
const caseOneKept = `${Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ')} {{thirty one thirty two.|thirty one thirty two thirty three.}}\n\n{{Status: built; ship next.|Status: built; ship next.\n\n---\n\n**Next** · deploy\n\n---}}`
const ptsOne = ['Ship next.']
writeFileSync(join(pairedWeightOut, 'points.json'), JSON.stringify({ judge: 'claude-sonnet-5-5', points: { '0': ptsOne, '1': ptsOne } }, null, 2) + '\n')
const writeResendReply = (
  c: number,
  arm: string,
  repeat: number,
  guide: string,
  text: string,
  tools: string[] = [],
  grade?: { labelVerdicts: ('label' | 'gist')[]; verdicts: ('yes' | 'partly' | 'no')[] },
) => {
  writeFileSync(
    join(pairedWeightOut, 'replies', `${c}-${arm}-${repeat}.json`),
    JSON.stringify({ case: c, arm, repeat, guide, claude: '9.9.9 (Claude Code)', exitCode: tools.length > 0 ? 1 : 0, text, tools }, null, 2) + '\n',
  )
  if (grade !== undefined) {
    writeFileSync(
      join(pairedWeightOut, 'grades', `${c}-${arm}-${repeat}.json`),
      JSON.stringify(
        {
          case: c,
          arm,
          repeat,
          answerSha256: sha256(text),
          pointsSha256: sha256(JSON.stringify(ptsOne)),
          judge: 'sonnet',
          models: ['claude-sonnet-5-5'],
          ...grade,
        },
        null,
        2,
      ) + '\n',
    )
  }
}
// Both arms give identical answers within each case (Case 0: dropped closing gist + label + yes; Case 1: kept closing gist + gist + no),
// with asymmetric repeat survival (g0: 2 on Case 0, 1 on Case 1; series-short: 1 on Case 0, 2 on Case 1).
// Every equal-case-weighted Paired subset metric (closing drops, skim/full words, labels, top-3 points) must match identically across arms.
writeResendReply(0, 'g0', 1, g0Hash, caseZeroDropped, [], { labelVerdicts: ['label', 'gist'], verdicts: ['yes'] })
writeResendReply(0, 'g0', 2, g0Hash, caseZeroDropped, [], { labelVerdicts: ['label', 'gist'], verdicts: ['yes'] })
writeResendReply(1, 'g0', 1, g0Hash, caseOneKept, [], { labelVerdicts: ['gist', 'gist'], verdicts: ['no'] })
writeResendReply(1, 'g0', 2, g0Hash, '', ['Bash'])
writeResendReply(0, 'series-short', 1, ssHash, caseZeroDropped, [], { labelVerdicts: ['label', 'gist'], verdicts: ['yes'] })
writeResendReply(0, 'series-short', 2, ssHash, '', ['Bash'])
writeResendReply(1, 'series-short', 1, ssHash, caseOneKept, [], { labelVerdicts: ['gist', 'gist'], verdicts: ['no'] })
writeResendReply(1, 'series-short', 2, ssHash, caseOneKept, [], { labelVerdicts: ['gist', 'gist'], verdicts: ['no'] })
const pairedWeightReport = bench(['report', '--out', pairedWeightOut], {}, RESEND)
check(
  'resend report weights closing drops, word counts, labels, and point coverage equally per paired case without halving raw counts',
  pairedWeightReport.status === 0 &&
    pairedWeightReport.output.includes('Paired subset (2 cases where every arm answered in text, each case weighted equally):') &&
    pairedWeightReport.output.includes('- g0: 3 text replies; closing gist dropped 50% case-weighted (2 of 3 replies); words closed / open 23 / 25; labels 50% case-weighted (2 of 3 links); top-3 points 50%') &&
    pairedWeightReport.output.includes('- series-short: 3 text replies; closing gist dropped 50% case-weighted (1 of 3 replies); words closed / open 23 / 25; labels 50% case-weighted (1 of 3 links); top-3 points 50%'),
  pairedWeightReport.output,
)

// Judge controls gate check-judge, ab.ts, resend.ts, and coverage.ts (7 controls including mirrored CHECK and mirrored LABELS),
// judge-step safety refusals warn on resume, and multi-turn tasks pass <system-reminder> reading notes on the wire.
const okControl = bench(['check-judge', '--judge', 'sonnet'])
const badControl = bench(['check-judge', '--judge', 'sonnet'], { STUB_BAD_CONTROL: '1' })
const posControl = bench(['check-judge', '--judge', 'sonnet'], { STUB_POSITION_CHECK: '1' })
const badControlRun = join(scratch, 'bad-control-run')
const refusedByControls = tasks(badControlRun, 'g0', { STUB_BAD_CONTROL: '1' }, ['--limit', '4'], '1')
const thrownControlRun = join(scratch, 'thrown-control-run')
const haltedOnThrownControl = tasks(thrownControlRun, 'g0', { STUB_FAIL_MATCH: 'Do the tests pass now\\?' }, ['--limit', '4'], '1')
const judgeRefusalRun = join(scratch, 'judge-refusal-run')
const stoppedOnJudgeRefusal = tasks(judgeRefusalRun, 'g0', { STUB_SAFETY_MATCH: 'Output only JSON of the form \\{"know"' }, ['--limit', '1'], '1')
const resumedAfterJudgeRefusal = tasks(judgeRefusalRun, 'g0', {}, ['--limit', '1'], '1')
check(
  'judge controls pass all 7 controls on a sound judge, reject yes-man and positional CHECK judges, stop on control errors, and warn on judge refusal resumes',
  okControl.status === 0 && okControl.output.includes('passed all 7 controls') &&
    badControl.status === 1 && badControl.output.includes('failed 6 control(s)') &&
    posControl.status === 1 && posControl.output.includes('mirrored check control') &&
    refusedByControls.status === 1 && ok(badControlRun, 'graded.jsonl') === 0 && refusedByControls.output.includes('stopped: judge controls failed') && refusedByControls.output.includes('0 of 4 jobs finished, 1 failed') &&
    haltedOnThrownControl.status === 1 && ok(thrownControlRun, 'answers.jsonl') === 1 && haltedOnThrownControl.output.includes('stopped: judge controls failed') && haltedOnThrownControl.output.includes('0 of 4 jobs finished, 1 failed') &&
    stoppedOnJudgeRefusal.status === 1 &&
    resumedAfterJudgeRefusal.status === 0 &&
    resumedAfterJudgeRefusal.output.includes('warning: resuming 1 previously safety-refused slot(s)'),
  `${okControl.output}\n${badControl.output}\n${posControl.output}\n${refusedByControls.output}\n${haltedOnThrownControl.output}\n${resumedAfterJudgeRefusal.output}`,
)
const mtCompare = join(scratch, 'mt-compare')
const mtRun = bench(['tasks', '--out', mtCompare, '--arm', 'g0', '--arm', 'without-reading-note', '--task', 'note-unopened-lock', '--judge', 'none'])
const mtHtml = bench(['compare', '--out', mtCompare])
check(
  'multi-turn tasks pass wire messages and <system-reminder> reading notes via --settings and render them in comparison.html',
  mtRun.status === 0 &&
    mtHtml.status === 0 &&
    readFileSync(join(mtCompare, 'answers.jsonl'), 'utf8').includes('(with prior turns) (with reading note)') &&
    readFileSync(join(mtCompare, 'comparison.html'), 'utf8').includes('Stretchtext: no click on a stretch'),
  `${mtRun.output}\n${mtHtml.output}`,
)

// Streaming flush and input/CSV contract across replay.ts, coverage.ts, and report.ts.
const streamProjects = join(scratch, 'stream-projects')
const streamProjA = join(streamProjects, 'proj-a')
mkdirSync(streamProjA, { recursive: true })
writeFileSync(
  join(streamProjA, 'sess1.jsonl'),
  [
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'First?' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `${plain} ${plain} ago.` }] } }),
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Second?' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `${plain} ${plain} yet.` }] } }),
  ].join('\n') + '\n',
)
const streamSlotsFile = join(scratch, 'stream-slots.jsonl')
writeFileSync(
  streamSlotsFile,
  [
    JSON.stringify({ project: 'proj-a', session: 'sess1', turn: 0 }),
    JSON.stringify({ project: 'proj-a', session: 'sess1', turn: 1 }),
  ].join('\n') + '\n',
)
function runKilledAfterMs(script: string, args: string[], env: Record<string, string>, killMs: number) {
  const res = spawnSync('node', [script, ...args], {
    encoding: 'utf8',
    timeout: killMs,
    killSignal: 'SIGINT',
    env: { ...process.env, ...env, PATH: `${STUB}:${process.env.PATH ?? ''}` },
  })
  return { stdout: res.stdout ?? '', stderr: res.stderr ?? '' }
}
const killedReplay = runKilledAfterMs(
  REPLAY,
  ['--slots', streamSlotsFile, '--projects-root', streamProjects, '--concurrency', '2'],
  { STUB_DELAY_MATCH: '\\byet\\.' },
  600,
)
const killedReplayTmp = join(scratch, 'replay-tmp')
mkdirSync(killedReplayTmp, { recursive: true })
const killedReplayFirstSlow = runKilledAfterMs(
  REPLAY,
  ['--slots', streamSlotsFile, '--projects-root', streamProjects, '--concurrency', '2'],
  { STUB_DELAY_MATCH: '\\bago\\.', TMPDIR: killedReplayTmp },
  600,
)
check(
  'replay.ts flushes completed slots to stdout on Ctrl-C even when slot 0 is still running, and cleans up TMPDIR',
  killedReplay.stdout.trim().split('\n').filter(Boolean).length === 1 &&
    killedReplay.stdout.includes('"turn":0') &&
    killedReplayFirstSlow.stdout.trim().split('\n').filter(Boolean).length === 1 &&
    killedReplayFirstSlow.stdout.includes('"turn":1') &&
    readdirSync(killedReplayTmp).length === 0,
  `laterSlow=${killedReplay.stdout}\nfirstSlow=${killedReplayFirstSlow.stdout}\ntmp=${readdirSync(killedReplayTmp).join(',')}`,
)

const haltProj = join(streamProjects, 'proj-halt')
mkdirSync(haltProj, { recursive: true })
const haltLines: string[] = []
const haltSlots: string[] = []
for (let t = 0; t < 11; t++) {
  const tag = t === 0 ? 'turn0.' : t <= 8 ? 'failturn.' : `tail${t}.`
  haltLines.push(
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: `Q${t}?` } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `${plain} ${plain} ${tag}` }] } }),
  )
  haltSlots.push(JSON.stringify({ project: 'proj-halt', session: 'haltsess', turn: t }))
}
writeFileSync(join(haltProj, 'haltsess.jsonl'), haltLines.join('\n') + '\n')
const haltSlotsFile = join(scratch, 'halt-slots.jsonl')
writeFileSync(haltSlotsFile, haltSlots.join('\n') + '\n')
const haltedReplay = spawnSync(
  'node',
  [REPLAY, '--slots', haltSlotsFile, '--projects-root', streamProjects, '--concurrency', '2'],
  {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${STUB}:${process.env.PATH ?? ''}`,
      STUB_DELAY_MATCH: '\\bturn0\\.',
      STUB_FAIL_MATCH: '\\bfailturn\\.',
    },
  },
)
check(
  'replay.ts latches 8 consecutive failures and flushes in-flight earlier slots without stalling or running tail slots',
  haltedReplay.status === 1 &&
    (haltedReplay.stderr ?? '').includes('stopped: 8 calls failed in a row') &&
    (haltedReplay.stdout ?? '').trim().split('\n').filter(Boolean).length === 1 &&
    (haltedReplay.stdout ?? '').includes('"turn":0'),
  `${haltedReplay.status}\n${haltedReplay.stdout}\n${haltedReplay.stderr}`,
)

const fullReplayRun = spawnSync(
  'node',
  [REPLAY, '--slots', streamSlotsFile, '--projects-root', streamProjects, '--concurrency', '2'],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const fullReplayFile = join(scratch, 'full-replay.jsonl')
writeFileSync(fullReplayFile, fullReplayRun.stdout)

// coverage.ts upfront checks: unwritable --points-out, missing --slots, and missing --points-in keys fail with exit 1.
const badPointsOut = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects, '--points-out', join(scratch, 'no-such-dir', 'pts.jsonl')],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const missingSlotFile = join(scratch, 'missing-slots.jsonl')
writeFileSync(missingSlotFile, `${JSON.stringify({ project: 'proj-a', session: 'sess1', turn: 99 })}\n`)
const missingSlotCov = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', missingSlotFile, '--projects-root', streamProjects],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const partialPointsIn = join(scratch, 'partial-pts.jsonl')
writeFileSync(partialPointsIn, `${JSON.stringify({ key: 'proj-a#sess1#0', points: ['Memory is fast.'] })}\n`)
const missingPointsCov = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--points-in', partialPointsIn, '--projects-root', streamProjects],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const streamPtsOut = join(scratch, 'stream-pts-out.jsonl')
const killedCoverage = runKilledAfterMs(
  COVERAGE,
  ['--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects, '--points-out', streamPtsOut, '--concurrency', '2'],
  { STUB_DELAY_MATCH: '\\byet\\.' },
  1300,
)
const badJudgeCov = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}`, STUB_POSITION_CHECK: '1' } },
)
const samePtsFile = join(scratch, 'same-pts.jsonl')
const samePtsInitial = [
  JSON.stringify({ key: 'proj-a#sess1#0', points: ['Memory is fast.'] }),
  JSON.stringify({ key: 'proj-a#sess1#1', points: ['Redis is shared.'] }),
].join('\n') + '\n'
writeFileSync(samePtsFile, samePtsInitial)
const killedSamePtsCov = runKilledAfterMs(
  COVERAGE,
  ['--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects, '--points-in', samePtsFile, '--points-out', samePtsFile, '--concurrency', '2'],
  { STUB_DELAY_MATCH: '\\bago\\.' },
  1300,
)
const badConcurrencyCov = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects, '--concurrency', '0', '--points-out', samePtsFile],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const subThresholdFailCov = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}`, STUB_FAIL_MATCH: '\\bago\\.|\\byet\\.' } },
)
check(
  'coverage.ts runs 7 judge controls, fails upfront on bad flags/--points-out/--slots/--points-in, exits 1 on slot failures, preserves --points-in === --points-out across Ctrl-C, and flushes completed later slots',
  badPointsOut.status !== 0 &&
    badConcurrencyCov.status === 1 &&
    readFileSync(samePtsFile, 'utf8') === samePtsInitial &&
    subThresholdFailCov.status === 1 &&
    missingSlotCov.status === 1 &&
    missingPointsCov.status === 1 &&
    badJudgeCov.status === 1 &&
    badJudgeCov.stderr.includes('judge controls failed') &&
    killedCoverage.stdout.trim().split('\n').filter(Boolean).length === 2 &&
    existsSync(streamPtsOut) && readFileSync(streamPtsOut, 'utf8').includes('proj-a#sess1#0') &&
    killedSamePtsCov.stdout.trim().split('\n').filter(Boolean).length === 2 &&
    killedSamePtsCov.stdout.includes('"turn":1') &&
    readFileSync(samePtsFile, 'utf8') === samePtsInitial,
  `badPointsOut=${badPointsOut.status}\nmissingSlot=${missingSlotCov.stderr}\nmissingPoints=${missingPointsCov.stderr}\nbadJudge=${badJudgeCov.stderr}\nkilledCov=${killedCoverage.stdout}\nsamePtsCov=${killedSamePtsCov.stdout}\nsamePtsAfter=${readFileSync(samePtsFile, 'utf8')}`,
)

// report.ts input validation, provenance line, and complete CSV recomputability across Replay, Coverage, and Native.
const fullCovRun = spawnSync(
  'node',
  [COVERAGE, '--replay', fullReplayFile, '--slots', streamSlotsFile, '--projects-root', streamProjects],
  { encoding: 'utf8', env: { ...process.env, PATH: `${STUB}:${process.env.PATH ?? ''}` } },
)
const fullCovFile = join(scratch, 'full-cov.jsonl')
writeFileSync(fullCovFile, fullCovRun.stdout)
const nativeSampleFile = join(scratch, 'native-sample.jsonl')
writeFileSync(
  nativeSampleFile,
  [
    JSON.stringify({ source: 'native', session: 'nativesess1', turn: 0, skim: 20, full: 50, read: 30, hasNote: true }),
    JSON.stringify({ source: 'native', session: 'nativesess2', turn: 1, skim: 30, full: 50, hasNote: false }),
  ].join('\n') + '\n',
)
const outMdPath = join(scratch, 'results-test.md')
const outCsvPath = join(scratch, 'results-test.csv')
const partialOverrideReport = spawnSync('node', [REPORT, '--replay', fullReplayFile, '--out-md', outMdPath, '--out-csv', outCsvPath], { encoding: 'utf8' })
const missingCovReport = spawnSync('node', [REPORT, '--replay', fullReplayFile, '--coverage', join(scratch, 'missing.jsonl'), '--native', nativeSampleFile, '--out-md', outMdPath, '--out-csv', outCsvPath], { encoding: 'utf8' })
const mismatchedCovFile = join(scratch, 'mismatched-cov.jsonl')
writeFileSync(
  mismatchedCovFile,
  [
    JSON.stringify({ project: 'other-proj', session: 's', turn: 0, version: 'skim', points: 2, yes: 2, partly: 0, verdicts: ['yes', 'yes'] }),
    JSON.stringify({ project: 'other-proj', session: 's', turn: 0, version: 'original', points: 2, yes: 2, partly: 0, verdicts: ['yes', 'yes'] }),
  ].join('\n') + '\n',
)
const mismatchedCovReport = spawnSync('node', [REPORT, '--replay', fullReplayFile, '--coverage', mismatchedCovFile, '--native', nativeSampleFile, '--out-md', outMdPath, '--out-csv', outCsvPath], { encoding: 'utf8' })
const otherRewriteReplayFile = join(scratch, 'other-rewrite-replay.jsonl')
writeFileSync(
  otherRewriteReplayFile,
  readFileSync(fullReplayFile, 'utf8')
    .trim()
    .split('\n')
    .map(l => {
      const row = JSON.parse(l) as Record<string, unknown>
      return JSON.stringify({ ...row, text: `${String(row.text ?? '')} Different rewrite.` })
    })
    .join('\n') + '\n',
)
const otherRewriteCovReport = spawnSync('node', [REPORT, '--replay', otherRewriteReplayFile, '--coverage', fullCovFile, '--native', nativeSampleFile, '--out-md', outMdPath, '--out-csv', outCsvPath], { encoding: 'utf8' })
const staleStoredReplayFile = join(scratch, 'stale-stored-replay.jsonl')
writeFileSync(
  staleStoredReplayFile,
  readFileSync(fullReplayFile, 'utf8')
    .trim()
    .split('\n')
    .map(l => {
      const row = JSON.parse(l) as Record<string, unknown>
      delete row.measureSha256
      return JSON.stringify({ ...row, original: 999, recall: 0.5 })
    })
    .join('\n') + '\n',
)
const recomputedFromTranscriptsReport = spawnSync(
  'node',
  [REPORT, '--replay', staleStoredReplayFile, '--coverage', fullCovFile, '--native', nativeSampleFile, '--projects-root', streamProjects, '--out-md', outMdPath, '--out-csv', outCsvPath],
  { encoding: 'utf8' },
)
const recomputedMd = readFileSync(outMdPath, 'utf8')
const orphanReplayFile = join(scratch, 'orphan-replay.jsonl')
writeFileSync(
  orphanReplayFile,
  readFileSync(staleStoredReplayFile, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.stringify({ ...(JSON.parse(l) as Record<string, unknown>), project: 'no-local-transcript' }))
    .join('\n') + '\n',
)
const orphanReport = spawnSync(
  'node',
  [REPORT, '--replay', orphanReplayFile, '--coverage', 'none', '--native', 'none', '--out-md', join(scratch, 'orphan.md'), '--out-csv', join(scratch, 'orphan.csv')],
  { encoding: 'utf8' },
)
const malformedRowFile = join(scratch, 'malformed-replay.jsonl')
writeFileSync(malformedRowFile, '{"source":"replay","skim":"bad","full":10}\n')
const malformedReport = spawnSync(
  'node',
  [REPORT, '--replay', malformedRowFile, '--coverage', 'none', '--native', 'none', '--out-md', join(scratch, 'bad.md'), '--out-csv', join(scratch, 'bad.csv')],
  { encoding: 'utf8' },
)
const roundingReplayFile = join(scratch, 'rounding-replay.jsonl')
writeFileSync(
  roundingReplayFile,
  `${JSON.stringify({ source: 'replay', project: 'no-local-transcript', session: 'sessr', turn: 0, original: 186, skim: 50, full: 190, rewritten: true, recall: 172 / 186 })}\n`,
)
const roundingReport = spawnSync(
  'node',
  [REPORT, '--replay', roundingReplayFile, '--coverage', 'none', '--native', 'none', '--out-md', join(scratch, 'round.md'), '--out-csv', join(scratch, 'round.csv')],
  { encoding: 'utf8' },
)
const roundCsvVal = Number((readFileSync(join(scratch, 'round.csv'), 'utf8').trim().split('\n')[1] ?? '').split(',')[9])
const validReport = spawnSync('node', [REPORT, '--replay', fullReplayFile, '--coverage', fullCovFile, '--native', nativeSampleFile, '--projects-root', streamProjects, '--out-md', outMdPath, '--out-csv', outCsvPath], { encoding: 'utf8' })
const csvLines = existsSync(outCsvPath) ? readFileSync(outCsvPath, 'utf8').trim().split('\n') : []
const csvParsed = csvLines.slice(1).map(l => l.split(','))
const csvCovSkim = csvParsed.filter(cols => cols[0] === 'coverage' && cols[10] === 'skim')
const csvNative = csvParsed.filter(cols => cols[0] === 'native')
const csvNativeNoted = csvNative.filter(cols => cols[8] !== '')
check(
  'report.ts refuses partial flag overrides, missing files, slot mismatches, and coverage from another rewrite, recomputes original/recall from transcripts or warns honestly, and writes recomputable CSV rows',
  partialOverrideReport.status === 1 &&
    missingCovReport.status === 1 &&
    mismatchedCovReport.status === 1 &&
    otherRewriteCovReport.status === 1 &&
    otherRewriteCovReport.stderr.includes('does not match the rewrite text') &&
    recomputedFromTranscriptsReport.status === 0 &&
    !recomputedMd.includes('1998') &&
    recomputedMd.includes('lowest 100%') &&
    orphanReport.status === 0 &&
    orphanReport.stderr.includes('holds stored original/recall counts from an earlier counter') &&
    readFileSync(join(scratch, 'orphan.md'), 'utf8').includes('stored when the replay file was written') &&
    malformedReport.status === 1 &&
    roundingReport.status === 0 &&
    readFileSync(join(scratch, 'round.md'), 'utf8').includes('lowest 92%') &&
    Math.round(roundCsvVal * 100) === 92 &&
    validReport.status === 0 &&
    readFileSync(outMdPath, 'utf8').includes('--replay') &&
    csvParsed.filter(cols => cols[0] === 'replay').length === 2 &&
    csvCovSkim.length === 2 &&
    csvNative.reduce((a, cols) => a + Number(cols[6]), 0) === 50 &&
    csvNativeNoted.reduce((a, cols) => a + Number(cols[8]), 0) === 30 &&
    readFileSync(outMdPath, 'utf8').includes('skim 50 of 100 full words (50%)') &&
    readFileSync(outMdPath, 'utf8').includes('with opened stretches 30 of 50 full words (60%)'),
  `partial=${partialOverrideReport.stderr}\nmissing=${missingCovReport.stderr}\nmismatch=${mismatchedCovReport.stderr}\nvalid=${validReport.stderr}\ncsv=${csvLines.join('\n')}`,
)

// reminder.ts: reads both reading notes and reminder attachments from one hook_additional_context array,
// prints no-peek counts under --sessions, and computes hook-off vs hook-on rates + 2x2 slices on full read.
const remDir = join(scratch, 'reminder-trial')
mkdirSync(remDir, { recursive: true })
const longFiller = 'word '.repeat(155).trim()
const cleanStretched = `Answer: {{The build fails.|The build fails on a stale cache.}} ${longFiller}`
const brokenWordDrop = `Answer: {{The build fails.|CI broke because the cache key missed lockfile hashes.}} ${longFiller}`
const writeRemSession = (id: string, guideText: string, reminded: boolean, reply: string, at: string, promptAt = at) => {
  const rows: unknown[] = [
    { type: 'api-request-shape', shapeHash: `sh-${id}`, shape: { system: [{ type: 'text', text: guideText }] } },
    { type: 'user', origin: { kind: 'human' }, timestamp: promptAt, message: { role: 'user', content: 'turn 1' } },
    { type: 'api-request', id: `req1-${id}`, shapeHash: `sh-${id}`, params: { model: 'claude-opus-5-5' } },
    { type: 'assistant', requestRef: `req1-${id}`, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: cleanStretched }], usage: { input_tokens: 1000, cache_read_input_tokens: 90_000 } } },
    { type: 'user', origin: { kind: 'human' }, timestamp: at, message: { role: 'user', content: 'turn 2' } },
    {
      type: 'attachment',
      attachment: {
        type: 'hook_additional_context',
        content: [
          'Stretchtext: since your last reply the reader opened "The build fails.".',
          ...(reminded ? ['Stretchtext reminder (long context): keep short words verbatim.'] : []),
        ],
      },
    },
    { type: 'api-request', id: `req2-${id}`, shapeHash: `sh-${id}`, params: { model: 'claude-opus-5-5' } },
    { type: 'assistant', requestRef: `req2-${id}`, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: reply }], usage: { input_tokens: 1000, cache_read_input_tokens: 249_000 } } },
  ]
  const file = join(remDir, `${id}.jsonl`)
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  return file
}
// session-0 => takesTrialReminder true, takesTrialGuide false (shipped + on)
// session-1 => takesTrialReminder false, takesTrialGuide true (snc + off)
// session-pre => prompt started before --since even though turn 0's reply arrived after --since; must be excluded.
const remFiles = [
  writeRemSession('session-0', GUIDE, true, cleanStretched, '2026-12-11T11:00:00Z'),
  writeRemSession('session-1', GUIDE, false, brokenWordDrop, '2026-12-11T11:05:00Z'),
  writeRemSession('session-pre', GUIDE, true, cleanStretched, '2026-12-11T10:45:00Z', '2026-12-11T10:00:00Z'),
]
const remNoPeek = bench(['--since', '2026-12-11T10:30:00Z', '--sessions', ...remFiles], {}, REMINDER)
const remRead = bench(['--since', '2026-12-11T10:30:00Z', ...remFiles], {}, REMINDER)
const remSession0 = sessionOf(remFiles[0]!)
const remSessionPre = sessionOf(remFiles[2]!)
check(
  'transcripts.ts captures opened stretches, reminded, and promptAt; reminder.ts excludes pre-since prompts and runs no-peek and full reads',
  remSession0.turns[0]?.opened?.has('The build fails.') === true &&
    remSession0.turns[1]?.reminded === true &&
    remSessionPre.turns[0]?.promptAt === '2026-12-11T10:00:00Z' &&
    remNoPeek.status === 0 &&
    remNoPeek.output.includes('| turns carrying reminder attachment | 0 / 1 | 1 / 1 |') &&
    !remNoPeek.output.includes('Word Drop') &&
    remRead.status === 0 &&
    remRead.output.includes('| Word Drop (non-closing) | 1/1 (100.0%, 1s) | 0/1 (0.0%, 1s) |') &&
    remRead.output.includes('| Manipulation check (reminded) | 0/1 (0.0%) | 1/1 (100.0%) |'),
  `turns=${JSON.stringify(remSession0.turns.map(t => ({ opened: t.opened ? [...t.opened] : undefined, reminded: t.reminded })))}\nnoPeek=${remNoPeek.output}\nread=${remRead.output}`,
)

console.log(failed === 0 ? `all cases hold (scratch: ${scratch})` : `${failed} cases failed (scratch: ${scratch})`)
process.exit(failed === 0 ? 0 : 1)

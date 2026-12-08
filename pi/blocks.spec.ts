// Run with `npm run test:pi`. Named .spec.ts because `claude plugin test .` runs every *.test.ts
// under the folder against Claude Code's harness.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocksOf, drawBlock, drawBlockPlain, drawPlain, endsInTable, hasOpenable, isOpenableBlock, noteOf, ReplyState } from './blocks.ts'

const REPLY = [
  'The cache keeps each response for 10 minutes.',
  '',
  '## How a lookup works',
  '',
  '{{A lookup reads one key.|A lookup reads one key. The key is a hash.',
  '',
  '```ts',
  'redis.get(key)',
  '```',
  '}}',
  '',
  '## When entries expire',
  '',
  '{{Entries expire after 10 minutes.|Entries expire after 10 minutes. A deploy clears them.}}',
  '',
  '**Bottom line:** The cache stores each response.',
].join('\n')

test('a reply is cut into plain runs and one block for each paragraph holding a stretch, with its header', () => {
  const blocks = blocksOf(REPLY)

  assert.deepEqual(
    blocks.map(block => block.names),
    [[], ['A lookup reads one key.'], ['Entries expire after 10 minutes.'], []],
  )
  assert.equal(drawBlock(blocks[0]!, false), 'The cache keeps each response for 10 minutes.')
})

test('a closed block shows its short form between two openers', () => {
  assert.equal(drawBlock(blocksOf('{{Entries expire.|Entries expire. A deploy clears them.}}')[0]!, false), '» Entries expire. »')
})

test("a section under a header has its first mark before the header's title", () => {
  const block = blocksOf(REPLY)[2]!

  assert.equal(drawBlock(block, false), '## » When entries expire\n\nEntries expire after 10 minutes. »')
  assert.equal(drawBlock(block, true), '## « When entries expire\n\nEntries expire after 10 minutes. A deploy clears them. «')
})

test('a header keeps its own mark only above a paragraph that is one stretch', () => {
  const blocks = blocksOf('## Setup\n\nUse {{Redis|Redis 7}} here.\n\n## Notes\n\nPlain text.')

  assert.equal(drawBlock(blocks[0]!, false), '## Setup')
  assert.equal(drawBlock(blocks[1]!, false), 'Use » Redis » here.')
})

test('an open block shows its long form between two closers', () => {
  assert.equal(drawBlock(blocksOf('{{Entries expire.|Entries expire. A deploy clears them.}}')[0]!, true), '« Entries expire. A deploy clears them. «')
})

test('drawBlockPlain renders a block fully open with no stretch marks', () => {
  const block = blocksOf(REPLY)[2]!
  assert.equal(drawBlockPlain(block), '## When entries expire\n\nEntries expire after 10 minutes. A deploy clears them.')
})

test('the closer stands apart from a long form that ends in a code fence', () => {
  const open = drawBlock(blocksOf(REPLY)[1]!, true)

  assert.ok(open.endsWith('```\n\n«'), open)
})

test('the closer stands apart from a long form that ends in a GFM table with or without outer pipes', () => {
  const withoutTrailing = '{{One result.|One result.\n\n| Metric | Value |\n| --- | --- |\n| Reproductions | 2}}'
  const withTrailing = '{{One result.|One result.\n\n| Metric | Value |\n| --- | --- |\n| Reproductions | 2 |}}'
  const pipeLessOuter = '{{One result.|One result.\n\nMetric | Value\n--- | ---\nReproductions | 2}}'
  const inlineCodePipe = '{{One result.|Run `a | b`.}}'

  assert.ok(drawBlock(blocksOf(withoutTrailing)[0]!, true).endsWith('| Reproductions | 2\n\n«'))
  assert.ok(drawBlock(blocksOf(withTrailing)[0]!, true).endsWith('| Reproductions | 2 |\n\n«'))
  assert.ok(drawBlock(blocksOf(pipeLessOuter)[0]!, true).endsWith('Reproductions | 2\n\n«'))
  assert.equal(drawBlock(blocksOf(inlineCodePipe)[0]!, true), '« Run `a | b`. «')
})

test('endsInTable handles GFM variants and rejects interrupted or non-table trailing lines', () => {
  const positives = [
    '> | a | b |\n> | --- | --- |\n> | 1 | 2 |',
    '> a | b\n> --- | ---\n> 1 | 2',
    'a | b\n- | -\n1 | 2',
    'a | b\n-- | --\n1 | 2',
    'a | b\n--- | ---',
    'a |\n--- |\n1 |',
    '| a\n| ---\n| 1',
    'a | b\n--- | ---\nc\\\\|d',
    'a\\\\|b\n--- | ---\n1 | 2',
    'a | b\n--- | ---\n1 | 2\nplain',
    'a | b\n--- | ---\n1 \\| 2',
  ]
  for (const sample of positives) {
    assert.equal(endsInTable(sample), true, `expected table: ${JSON.stringify(sample)}`)
    const open = drawBlock(blocksOf(`{{Summary.|${sample}}}`)[0]!, true)
    assert.ok(open.startsWith('«\n\n'), `expected separated opener for ${JSON.stringify(sample)}: ${JSON.stringify(open)}`)
    assert.ok(open.endsWith('\n\n«'), `expected separated closer for ${JSON.stringify(sample)}: ${JSON.stringify(open)}`)
  }

  const negatives = [
    'a | b\n--- | ---\n# x | y',
    'a | b\n--- | ---\n- x | y',
    'a | b\n--- | ---\n> quote | bar',
    'a | b\n--- | ---\n---',
    '```\na | b\n--- | ---\nx | y',
    '--- | ---\n1 | 2',
    '| just a pipe',
    'a \\| b\n--- | ---\n1 | 2',
    'a | b\n--- | --- | ---\n1 | 2',
    'a\n---',
  ]
  for (const sample of negatives) {
    assert.equal(endsInTable(sample), false, `expected non-table: ${JSON.stringify(sample)}`)
  }
})

test('the first closer stands apart from a long form that starts with a list or a code fence', () => {
  const [list] = blocksOf('{{Two steps.|- Install it.\n- Run it.}}')
  const [fence] = blocksOf('{{One command.|```sh\nnpm test\n```}}')

  assert.equal(drawBlock(list!, true), '«\n\n- Install it.\n- Run it. «')
  assert.equal(drawBlock(fence!, true), '«\n\n```sh\nnpm test\n```\n\n«')
})

test('an open block opens the stretches inside its long form too', () => {
  const [block] = blocksOf('{{Outer.|Outer, with {{inner|inner detail}}.}}')

  assert.equal(drawBlock(block!, true), '« Outer, with inner detail. «')
})

test('a paragraph with several stretches opens as one block', () => {
  const [block] = blocksOf('Use {{Redis|Redis 7}} with {{a TTL|a TTL of 600 seconds}}.')

  assert.deepEqual(block!.names, ['Redis', 'a TTL'])
  assert.equal(drawBlock(block!, false), 'Use » Redis » with » a TTL ».')
  assert.equal(drawBlock(block!, true), 'Use « Redis 7 « with « a TTL of 600 seconds «.')
})

test('braces with no long form are text, and open nothing', () => {
  const [block] = blocksOf('Render {{name}} here.')

  assert.equal(isOpenableBlock(block!), false)
  assert.equal(hasOpenable('Render {{name}} here.'), false)
  assert.equal(drawBlock(block!, false), 'Render name here.')
})

test('braces in code open nothing', () => {
  assert.equal(hasOpenable('Write `{{a|b}}` in the reply.'), false)
  assert.equal(hasOpenable('```\n{{a|b}}\n```'), false)
})

test('a streaming reply shows the short form written so far and hides the long form', () => {
  assert.equal(drawPlain('Intro.\n\n{{A lookup re', false), 'Intro.\n\nA lookup re')
  assert.equal(drawPlain('Intro.\n\n{{A lookup.|A lookup. The key', false), 'Intro.\n\nA lookup.')
})

test('a finished reply with nothing to click is drawn open', () => {
  assert.equal(drawPlain('{{Short.|Short. And long.}}', true), 'Short. And long.')
})

test('a reply remembers what the reader opened after it is closed again', () => {
  const state = new ReplyState(REPLY)
  state.toggle(1)
  state.toggle(1)

  assert.equal(state.isOpen(1), false)
  assert.deepEqual(state.opened(), ['A lookup reads one key.'])
  assert.deepEqual(state.unopened(), ['Entries expire after 10 minutes.'])
})

test('opening everything opens only the blocks that hold a stretch', () => {
  const state = new ReplyState(REPLY)
  state.setAll(true)

  assert.equal(state.isAllOpen(), true)
  assert.deepEqual([0, 1, 2, 3].map(index => state.isOpen(index)), [false, true, true, false])
  assert.deepEqual(state.unopened(), [])
})

test('the note names what was opened and what was not', () => {
  assert.equal(
    noteOf(['A'], ['B', 'C']),
    'Stretchtext: since your last reply the reader opened "A". They did not open "B", "C".',
  )
  assert.equal(noteOf(['A'], []), 'Stretchtext: since your last reply the reader opened "A".')
  assert.match(noteOf([], ['B']) ?? '', /opened no stretch/)
  assert.equal(noteOf([], []), undefined)
})

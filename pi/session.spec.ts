// Run with `npm run test:pi`. Named .spec.ts because `claude plugin test .` runs every *.test.ts
// under the folder against Claude Code's harness.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Entry, newestReplies, NOTE, ownableTextParts, ownershipOf, REPLY, unreportedReplies } from './session.ts'

const prompt = (id: string): Entry => ({ type: 'message', id, message: { role: 'user' } })
const answer = (id: string): Entry => ({ type: 'message', id, message: { role: 'assistant' } })
const reply = (id: string): Entry => ({ type: 'custom', id, customType: REPLY, data: { text: id } })
const note = (id: string): Entry => ({ type: 'custom_message', id, customType: NOTE })
const ids = (entries: Entry[]) => entries.map(entry => entry.id)

test('the replies since the last prompt are unreported', () => {
  assert.deepEqual(ids(unreportedReplies([prompt('p1'), answer('a1'), reply('r1'), reply('r2')])), ['r1', 'r2'])
})

test('they are still found once pi has appended the prompt that starts the run', () => {
  assert.deepEqual(ids(unreportedReplies([prompt('p1'), reply('r1'), prompt('p2')])), ['r1'])
})

test('a note reports every reply before it, wherever pi appends the prompt', () => {
  assert.deepEqual(unreportedReplies([prompt('p1'), reply('r1'), prompt('p2'), note('n1'), answer('a2')]), [])
  assert.deepEqual(unreportedReplies([prompt('p1'), reply('r1'), note('n1'), prompt('p2'), answer('a2'), prompt('p3')]), [])
})

test('a reply after a note is unreported', () => {
  const branch = [prompt('p1'), reply('r1'), prompt('p2'), note('n1'), reply('r2'), prompt('p3')]

  assert.deepEqual(ids(unreportedReplies(branch)), ['r2'])
})

test('a reply two prompts back is not reported late', () => {
  assert.deepEqual(unreportedReplies([prompt('p1'), reply('r1'), prompt('p2'), answer('a2'), prompt('p3')]), [])
})

test('a completed plain reply stops fallback to an earlier stretched turn even before the next prompt is appended', () => {
  assert.deepEqual(unreportedReplies([prompt('p1'), reply('r1'), answer('a1'), prompt('p2'), answer('a2')]), [])
})

test('ownableTextParts rejects mixed plain-plus-stretch and thinking-plus-stretch assistant messages', () => {
  const has = (t: string) => t.includes('{{')
  assert.deepEqual(ownableTextParts([{ type: 'text', text: '{{A|B}}' }], has), ['{{A|B}}'])
  assert.equal(ownableTextParts([{ type: 'text', text: 'FIRST' }, { type: 'text', text: '{{A|B}}' }], has), undefined)
  assert.equal(ownableTextParts([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: '{{A|B}}' }], has), undefined)
  assert.deepEqual(ownableTextParts([{ type: 'thinking', thinking: '   ' }, { type: 'text', text: '{{A|B}}' }], has), ['{{A|B}}'])
})

test('ownershipOf marks a text unowned whenever an assistant occurrence lacks a paired stretch-reply entry', () => {
  const has = (t: string) => t.includes('{{')
  const msg = (id: string, text: string): Entry => ({ type: 'message', id, message: { role: 'assistant', content: [{ type: 'text', text }] } })
  const ownedOnce = ownershipOf([prompt('p1'), reply('{{A|B}}'), msg('a1', '{{A|B}}')], has)
  assert.deepEqual([...ownedOnce.owned], ['{{A|B}}'])
  assert.deepEqual([...ownedOnce.unowned], [])

  const repeatedWhileOff = ownershipOf([prompt('p1'), reply('{{A|B}}'), msg('a1', '{{A|B}}'), prompt('p2'), msg('a2', '{{A|B}}')], has)
  assert.deepEqual([...repeatedWhileOff.owned], [])
  assert.deepEqual([...repeatedWhileOff.unowned], ['{{A|B}}'])

  const orphanAcrossPrompt = ownershipOf([prompt('p1'), reply('{{A|B}}'), prompt('p2'), msg('a2', '{{A|B}}')], has)
  assert.deepEqual([...orphanAcrossPrompt.owned], [])
  assert.deepEqual([...orphanAcrossPrompt.unowned], ['{{A|B}}'])

  const orphanAcrossAssistant = ownershipOf([prompt('p1'), reply('{{A|B}}'), msg('a1', 'plain'), msg('a2', '{{A|B}}')], has)
  assert.deepEqual([...orphanAcrossAssistant.owned], [])
  assert.deepEqual([...orphanAcrossAssistant.unowned], ['{{A|B}}'])

  const droppedBeforeCompaction = ownershipOf([msg('a1', '{{A|B}}')], has)
  assert.deepEqual([...droppedBeforeCompaction.owned], [])
  assert.deepEqual([...droppedBeforeCompaction.unowned], ['{{A|B}}'])

  const persistedMixed = ownershipOf([
    prompt('p1'),
    reply('{{SECOND|SECOND LONG}}'),
    {
      type: 'message',
      id: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'FIRST' },
          { type: 'text', text: '{{SECOND|SECOND LONG}}' },
          { type: 'text', text: 'THIRD' },
        ],
      },
    },
  ], has)
  assert.deepEqual([...persistedMixed.owned], [])
  assert.deepEqual([...persistedMixed.unowned], ['{{SECOND|SECOND LONG}}'])

  const persistedThinkingMixed = ownershipOf([
    prompt('p1'),
    reply('{{SECOND|SECOND LONG}}'),
    {
      type: 'message',
      id: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'reasoning' },
          { type: 'text', text: '{{SECOND|SECOND LONG}}' },
        ],
      },
    },
  ], has)
  assert.deepEqual([...persistedThinkingMixed.owned], [])
  assert.deepEqual([...persistedThinkingMixed.unowned], ['{{SECOND|SECOND LONG}}'])

  const misorderedMultiPart = ownershipOf([
    prompt('p1'),
    reply('{{B|B1}}'),
    reply('{{A|A1}}'),
    {
      type: 'message',
      id: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '{{A|A1}}' },
          { type: 'text', text: '{{B|B1}}' },
        ],
      },
    },
  ], has)
  assert.deepEqual([...misorderedMultiPart.owned], [])
  assert.deepEqual([...misorderedMultiPart.unowned].sort(), ['{{A|A1}}', '{{B|B1}}'])

  const multiPartDemotedLater = ownershipOf([
    prompt('p1'),
    reply('{{B|B1}}'),
    reply('{{A|A1}}'),
    {
      type: 'message',
      id: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '{{B|B1}}' },
          { type: 'text', text: '{{A|A1}}' },
        ],
      },
    },
    prompt('p2'),
    msg('a2', '{{B|B1}}'),
  ], has)
  assert.deepEqual([...multiPartDemotedLater.owned], [])
  assert.deepEqual([...multiPartDemotedLater.unowned].sort(), ['{{A|A1}}', '{{B|B1}}'])

  const orphanAfterOwned = ownershipOf([
    prompt('p1'),
    reply('{{A|B}}'),
    msg('a1', '{{A|B}}'),
    prompt('p2'),
    reply('{{A|B}}'),
    msg('a2', 'plain'),
  ], has)
  assert.deepEqual([...orphanAfterOwned.owned], [])
  assert.deepEqual([...orphanAfterOwned.unowned], ['{{A|B}}'])

  const orderedMultiPart = ownershipOf([
    prompt('p1'),
    reply('{{A|A1}}'),
    reply('{{B|B1}}'),
    {
      type: 'message',
      id: 'a1',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '{{A|A1}}' },
          { type: 'text', text: '   ' },
          { type: 'text', text: '{{B|B1}}' },
        ],
      },
    },
  ], has)
  assert.deepEqual([...orderedMultiPart.owned], ['{{A|A1}}', '{{B|B1}}'])
  assert.deepEqual([...orderedMultiPart.unowned], [])
})

test('a session with no stretch reply has none to report', () => {
  assert.deepEqual(unreportedReplies([]), [])
  assert.deepEqual(unreportedReplies([prompt('p1'), answer('a1')]), [])
})

test('the newest replies are those of the last turn that has any', () => {
  const branch = [prompt('p1'), reply('r1'), prompt('p2'), reply('r2'), reply('r3'), prompt('p3'), answer('a3')]

  assert.deepEqual(ids(newestReplies(branch)), ['r2', 'r3'])
  assert.deepEqual(newestReplies([prompt('p1')]), [])
})

test('an entry of another extension is not a reply', () => {
  assert.deepEqual(newestReplies([{ type: 'custom', id: 'x', customType: 'other', data: { text: 't' } }]), [])
  assert.deepEqual(newestReplies([{ type: 'custom', id: 'x', customType: REPLY }]), [])
})

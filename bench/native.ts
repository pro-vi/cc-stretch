// Measures replies written with cc-stretch on, and what the reader actually opened.
//   node bench/native.ts <transcript.jsonl>... > bench/out/native.jsonl
import { measure } from './measure.ts'
import { isRecordedProductSession } from './requests.ts'
import { sessionOf } from './transcripts.ts'

let unread = 0
for (const path of process.argv.slice(2)) {
  let session: ReturnType<typeof sessionOf>
  try {
    session = sessionOf(path)
  } catch {
    unread += 1
    continue
  }
  if (isRecordedProductSession(session.systems.values())) continue
  for (const turn of session.turns) {
    if (!/\{\{[^{}|]+\|/.test(turn.reply)) continue
    const m = measure(turn.reply, turn.opened)
    console.log(JSON.stringify({ source: 'native', session: turn.session, turn: turn.index, ...m, hasNote: turn.opened !== undefined, opened: turn.opened ? [...turn.opened] : undefined }))
  }
}
if (unread > 0) console.error(`warning: ${unread} transcript(s) could not be read`)

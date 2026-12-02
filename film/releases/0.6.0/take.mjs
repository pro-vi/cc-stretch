// Records the take of the 0.6.0 film, a real session with the plugin. It opens the style toolbar and
// picks the tinted highlight with no marks, asks an engineering question and leaves the reply alone
// for a few seconds. Then it opens the second item of the reply's list with a click and closes it
// with a click on its «, puts a letter over each phrase with alt+↓ and types the letter of the
// list's last item, closes that one with alt+↑ and its letter, and tries other styles on the
// toolbar, back to the one it began with. Nothing is saved, so no setting changes.
// Writes out/releases/0.6.0/take.
//   node film/releases/0.6.0/take.mjs
// A reply differs from one session to the next, and the film stands on this one: its opening sets
// labels of the film's own writing (COPY.labels in cut.js, one for each phrase) against the phrases
// Claude wrote. Record a few times, moving each recording's folder aside before the next, and keep
// a take whose reply reads as a whole answer before any click, with a list of at least four items,
// each a phrase that states its step.
// The film also shows pictures of one reply in the Claude desktop app, which no script here makes:
// out/releases/0.6.0/pictures/desktop-closed.png, then desktop-a0.png and on for the steps of its
// third item growing open, and desktop-b0.png and on for its first. As done with Claude desktop
// 7.37095.0, whose sessions ran Claude Code 2.1.331: in a session of the desktop app, with its
// sidebar and side panel hidden, ask "Which four core pieces of Effect should I learn first?";
// record the window while clicking the reply's third item and then its first. Cut desktop-closed
// from a frame before the first click. For each click, sample the recording thirty times a second
// from the first frame in which the reply changed, and keep each picture that differs from the one
// before it: DESK_STEPS in cut.js holds, in thirtieths of a second, when each first shows. A
// picture caught while the app was mid-paint (letters of two states at once) is left out. Each
// picture runs from under the question to the foot of the prompt box. The crop below fits that
// reply in a window of 1244 by 844 points, recorded at twice that size with a margin of 68 pixels
// on each side; another reply or window needs its own, and PICTURE in cut.js is the crop's size,
// as LINKED there is each click's place on it.
//   ffmpeg -ss <seconds> -i <recording> -frames:v 1 -vf crop=1980:1056:320:540 desktop-closed.png
//   ffmpeg -ss <first change> -t 1.4 -i <recording> -vf fps=30,crop=1980:1056:320:540 step-%02d.png
import { ALT_DOWN, ALT_UP, REPO, sleep, startTake } from '../../recorder.mjs';

const OUT = `${REPO}/film/out/releases/0.6.0`;
// The session also loads the instruction files of the machine it runs on (as of Claude Code 2.1.333,
// which recorded the take); this text keeps the take to the question.
const APPEND = 'This session is a recorded product demo for a general audience. Write in English only, answer from the question alone without using any tools, and do not end replies with a status block or any closing summary.';
const QUESTION = 'How do I move a small Postgres database to a new server with almost no downtime?';
// The fourth swatch, a deep purple, as the screen reports its background.
const PURPLE = 'rgb(75,59,107)';

async function main() {
	// 41 rows: the reply with a phrase open and the toolbar stay on one screen, so nothing scrolls and
	// every row keeps its place through the take; rowOf stops the take if the question has left the
	// screen. The pane is split off the WezTerm window the take is started from (startTake in
	// recorder.mjs), so that window must be larger than the pane.
	const take = await startTake({ out: `${OUT}/take`, append: APPEND, cols: 80, rows: 41 });
	const lines = () => take.text().split('\n');
	const toolbarRow = (label) => lines().find((r) => r.startsWith(label)) ?? '';
	/** Where `word` sits on the toolbar row that starts with `label`, to click it. */
	function onToolbar(label, word) {
		const rows = lines(), row = rows.findIndex((r) => r.startsWith(label));
		const col = row < 0 ? -1 : rows[row].indexOf(word, label.length);
		if (col < 0) throw new Error(`no "${word}" on the ${label.trim()} row:\n${take.text()}`);
		return { row, col, end: col + word.length };
	}
	/**
	 * Clicks a word on the toolbar, then waits for its row to show it chosen, as `[word]`, or no longer
	 * so, and the screen to be still. Before the first reply the session reads a click as a cell
	 * (Claude Code 2.1.332), which `inCells` sends.
	 */
	async function pressToolbar(name, label, word, { isChosen = true, inCells = false } = {}) {
		await take.click(name, onToolbar(label, word), inCells);
		await take.waitFor(() => toolbarRow(label).includes(`[${word}]`) === isChosen, 10000, `${word} to be ${isChosen ? 'chosen' : 'let go'}`);
		await take.still();
		await sleep(1100);
	}
	/** The row a question starts on, which must still be on screen: a question longer than the pane is wide runs onto a second row. */
	const rowOf = (question) => {
		const row = lines().findIndex((r) => r.startsWith(`❯ ${question.slice(0, 40)}`));
		if (row === -1) throw new Error(`"${question}" is no longer on screen:\n${take.text()}`);
		return row;
	};
	// Under the tinted highlight with no marks, a closed stretch is a phrase on a colour of its own,
	// between the question and the toolbar.
	const closed = () => {
		const from = rowOf(QUESTION), to = lines().findIndex((r) => r.startsWith('marks '));
		return take.highlighted().filter((p) => p.row > from && p.row < to);
	};
	/** Presses `keys`, marks it as `name`, and gives the letters it put on the reply. */
	const lettersOver = async (name, keys) => {
		const letters = await take.press(name, keys), asked = rowOf(QUESTION);
		return letters.filter((l) => l.row > asked);
	};
	/** The closed stretches that are items of a list: the row's text before the stretch is only a list marker. */
	const items = () => {
		const rows = lines();
		return closed().filter((p) => /^\s*(?:\d+[.)]|[-•*])\s*$/.test(rows[p.row].slice(0, p.col)));
	};
	try {
		await take.ready();
		// The toolbar stays up through the take: a style it tries is drawn at once and kept while it is open.
		await take.type('/cc-stretch:style');
		await sleep(700);
		take.send('\r');
		await take.waitFor(() => /^highlight\s+\[no highlight\] colour tinted/m.test(take.text()), 15000, 'the toolbar');
		await take.still();
		await pressToolbar('tint', 'highlight ', 'tinted', { inCells: true });
		await pressToolbar('noMarks', 'marks ', 'underline', { isChosen: false, inCells: true });

		await take.ask(QUESTION);
		// Nobody clicks for a while: the film holds on the reply as it arrived.
		await sleep(3500);
		const list = items();
		if (list.length < 4) throw new Error(`the reply's list holds fewer than four closed stretches:\n${take.text()}`);
		// A click opens the list's second item, and a click on its « closes it. A closer is a « at the
		// end of text in a colour, its own or the long form's new words'; one among a long form's own
		// words is drawn plain.
		await take.click('open1', list[1]);
		await take.settle(1500, 15000);
		await sleep(2200);
		const closer = take.screen().flatMap((runs, row) => runs.filter((run) => run.text.trimEnd().endsWith('«') && run.fg !== null).map((run) => ({ row, col: run.col + run.text.lastIndexOf('«') })))[0];
		if (closer === undefined) throw new Error(`no « on screen:\n${take.text()}`);
		await take.click('close', { ...closer, end: closer.col + 1 });
		await take.settle(1500, 15000);
		await sleep(1800);

		// Letters over every phrase, and the letter of the list's last item typed. A letter stands on
		// its phrase's first cell.
		const last = items().at(-1);
		const letters = await lettersOver('letters', ALT_DOWN);
		const pick = letters.find((l) => l.row === last.row && Math.abs(l.col - last.col) <= 1);
		if (pick === undefined) throw new Error(`alt+down put no letter on the list's last item:\n${take.text()}`);
		await sleep(1600);
		take.mark('typed', pick);
		await take.type(pick.letter);
		await take.settle(1500, 15000);
		await sleep(2200);
		// Letters over each «: one, the phrase the letter opened. Its letter closes it.
		const [shut] = await lettersOver('letters2', ALT_UP);
		if (shut === undefined) throw new Error(`alt+up put no letter on the reply:\n${take.text()}`);
		await sleep(1400);
		take.mark('typed2', shut);
		await take.type(shut.letter);
		await take.settle(1500, 15000);
		await sleep(1800);
		take.mark('keyed');

		// Other styles, one click each, and back to the tinted highlight with no marks.
		await pressToolbar('colour', 'highlight ', 'colour');
		const highlightRow = lines().findIndex((r) => r.startsWith('highlight '));
		const purple = take.screen()[highlightRow]?.find((run) => run.bg === PURPLE);
		if (purple === undefined) throw new Error(`no purple swatch on the highlight row:\n${take.text()}`);
		await take.click('swatch', { row: highlightRow, col: purple.col, end: purple.col + 2 });
		await take.settle(600, 10000);
		await sleep(1100);
		await pressToolbar('underline', 'marks ', 'underline');
		await pressToolbar('none', 'highlight ', 'no highlight');
		await pressToolbar('bold', 'marks ', 'bold');
		await pressToolbar('tinted', 'highlight ', 'tinted');
		await pressToolbar('unbold', 'marks ', 'bold', { isChosen: false });
		await pressToolbar('bare', 'marks ', 'underline', { isChosen: false });
		await sleep(1200);
		take.mark('end');
	} finally {
		await take.finish();
	}
}

await main();
